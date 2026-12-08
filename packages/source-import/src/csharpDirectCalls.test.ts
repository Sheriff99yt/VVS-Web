import { expect, test } from 'bun:test';
import { configureCSharpTestRuntime } from '../test/csharpRuntime';
import { CSHARP_DIRECT_CALL_CASES } from '../test/csharpDirectCallCases';
import { analyzeCSharpIntegralBindings } from './csharpBindings';
import { planCSharpIntegralClass } from './csharpPlan';
import { expressionCallSites } from './expressionEvaluation';
import { normalizedCSharpSyntax } from './csharpSyntax';
import { loadCSharpParser } from './nativeParser';
import { reviewCSharpImportGraph, acceptSourceImportReview, reviewSourceReimport, acceptSourceReimport } from './validation';
import { analyzeProject, nativeSignature, inferCSharpLinearLocals, normalizeProjectSnapshot, type ProjectSnapshot } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import type { ExpressionPlan, StatementPlan } from './contracts';
configureCSharpTestRuntime();

function expressionRoots(statement: StatementPlan): ExpressionPlan[] {
  switch (statement.kind) {
    case 'sequence': return statement.statements.flatMap(expressionRoots);
    case 'scope': return expressionRoots(statement.body);
    case 'branch': return [statement.condition, ...expressionRoots(statement.consequent), ...(statement.alternate ? expressionRoots(statement.alternate) : [])];
    case 'declaration-group': return statement.declarations.flatMap(expressionRoots);
    case 'declare': return [statement.value];
    case 'assign': case 'assign-parameter': case 'return': return statement.value ? [statement.value] : [];
    case 'call': return [statement.call];
    case 'declare-uninitialized': return [];
    default: throw new Error(`Unexpected C# statement ${statement.kind}`);
  }
}
const wireShape = (project: ProjectSnapshot) => Object.values(project.documents).flatMap(doc => doc.edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle]));

for (const spec of CSHARP_DIRECT_CALL_CASES) test(`C# direct scalar call source/native binding plan: ${spec.id}`, async () => {
  const report = await analyzeCSharpIntegralBindings(spec.source);
  if (spec.valid && spec.supported !== false || spec.analysisOnly) {
    expect(report.diagnostics).toEqual([]);
    expect(Object.isFrozen(report.calls)).toBe(true);
    for (const call of report.calls) {
      expect(spec.source.slice(call.callee.start, call.callee.end).replace(/^@/, '')).toBe(call.name);
      expect(spec.source.slice(call.callee.declaration.start, call.callee.declaration.end).replace(/^@/, '')).toBe(call.name);
      expect(call.arguments.every(argument => call.parameterTypes[argument.parameterIndex] === argument.parameterType)).toBe(true);
      expect(call.arguments.every(argument => argument.start >= call.start && argument.end <= call.end)).toBe(true);
      expect(Object.isFrozen(call.callee)).toBe(true); expect(Object.isFrozen(call.arguments)).toBe(true);
    }
  } else expect(report.diagnostics.length).toBeGreaterThan(0);
  if (!spec.valid || spec.supported === false) {
    await expect(planCSharpIntegralClass(spec.source, 'Calls.cs')).rejects.toThrow();
    const review = await reviewCSharpImportGraph(spec.source, 'Calls.cs');
    expect(review.snapshot).toBeUndefined(); expect(review.diagnostics.length).toBeGreaterThan(0); return;
  }
  const plan = await planCSharpIntegralClass(spec.source, 'Calls.cs');
  expect(plan.methods.map(method => method.name)).toEqual(spec.functions);
  const sites = plan.methods.flatMap(method => expressionRoots(method.body).flatMap(expressionCallSites));
  expect(sites.map(site => [site.call.start, site.call.end])).toEqual(report.calls.map(call => [call.start, call.end]));
  for (const site of sites) {
    const bound = report.calls.find(call => call.start === site.call.start && call.end === site.call.end)!;
    const target = plan.methods.find(method => method.id === site.call.functionId)!;
    expect(target.name.replace(/^@/, '')).toBe(bound.name);
    expect(target.parameters.map(parameter => parameter.nativeType)).toEqual(bound.parameterTypes);
    expect(bound.arguments.map(argument => target.parameters[argument.parameterIndex].name.replace(/^@/, ''))).toEqual(bound.arguments.map(argument => argument.parameterName));
    expect(site.call.args.map(argument => [argument.start, argument.end])).toEqual(bound.arguments.map(argument => [argument.start, argument.end]));
    expect(site.call.valueType).toBe(bound.resultType === 'void' ? 'unknown' : bound.resultType === 'bool' ? 'boolean' : 'number');
  }
  const review = await reviewCSharpImportGraph(spec.source, 'Calls.cs');
  expect(review.diagnostics).toEqual([]);
  const project = await acceptSourceImportReview(review, spec.source, 'Calls.cs', false, 'library');
  expect(analyzeProject(project).diagnostics.filter(diagnostic => diagnostic.level === 'error')).toEqual([]);
  const generated = transpileProject({ ...project, projectEvents: project.events });
  expect(normalizedCSharpSyntax(generated.files[0].content)).toBe(normalizedCSharpSyntax(spec.source));
  const calls = Object.values(project.documents).flatMap(doc => doc.nodes.filter(node => node.data.kindId === 'vvs.project.call_function'));
  expect(calls).toHaveLength(report.calls.length);
  for (const call of calls) {
    const bound = report.calls.find(item => item.start === (call.data.properties?.sourceOrigin as { start: number }).start)!;
    expect(call.data.properties?.callPlacement).toBe(bound.placement);
    expect(generated.sourceMap[call.id]?.length).toBeGreaterThan(0);
    if (bound.placement === 'expression') expect([...call.data.inputs, ...call.data.outputs].some(pin => pin.type === 'execution')).toBe(false);
  }
  const saved = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(transpileProject({ ...saved, projectEvents: saved.events }).files).toEqual(generated.files);
  const reimport = await reviewSourceReimport(saved, spec.source, 'Calls.cs');
  expect(reimport.diagnostics).toEqual([]); expect(acceptSourceReimport(reimport, saved, spec.source)).toEqual(saved);
  const withoutProvenance = structuredClone(saved);
  for (const doc of Object.values(withoutProvenance.documents)) for (const node of doc.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  const clean = normalizeProjectSnapshot(JSON.parse(JSON.stringify(withoutProvenance)))!;
  expect(transpileProject({ ...clean, projectEvents: clean.events }).files).toEqual(generated.files);
});

test('C# nested, repeated and conditional calls keep separate exact expression occurrences', async () => {
  const spec = CSHARP_DIRECT_CALL_CASES.find(spec => spec.id === 'repeated-eager-and-conditional')!;
  const plan = await planCSharpIntegralClass(spec.source, 'Calls.cs');
  const sites = expressionRoots(plan.methods[1].body).flatMap(expressionCallSites);
  expect(sites.map(site => spec.source.slice(site.call.start, site.call.end))).toEqual(Array(4).fill('Check(flag)'));
  expect(new Set(sites.map(site => site.call.start)).size).toBe(4);
  expect(sites.map(site => site.conditions.map(condition => [condition.owner.operator, condition.when]))).toEqual([[], [], [['||', 'falsy']], [['||', 'falsy'], ['&&', 'truthy']]]);
  const report = await analyzeCSharpIntegralBindings(spec.source);
  expect(report.observations.find(item => item.name === 'eager')!.expression).toEqual({ type: 'bool' });
  const composed = CSHARP_DIRECT_CALL_CASES.find(spec => spec.id === 'browser-module')!, composedPlan = await planCSharpIntegralClass(composed.source, 'Calls.cs');
  const nested = expressionRoots(composedPlan.methods.find(method => method.name === 'Compose')!.body).flatMap(expressionCallSites).filter(site => composed.source.slice(site.call.start, site.call.end).startsWith('Step(Step'));
  expect(nested).toHaveLength(1); expect(nested[0].call.args[0].kind).toBe('call');
});

test('C# calls preserve definite assignment and discard statement results without folding returns', async () => {
  const spec = CSHARP_DIRECT_CALL_CASES.find(spec => spec.id === 'browser-module')!;
  const review = await reviewCSharpImportGraph(spec.source, 'Calls.cs'), project = review.snapshot!;
  expect(project).toBeDefined();
  const fn = project.functions.find(fn => fn.name === 'Compose')!, body = project.documents[fn.id], entry = body.nodes.find(node => node.data.kindId === 'function_entry')!;
  const definition = project.documents['main-graph'].nodes.find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn.id)!;
  const flow = inferCSharpLinearLocals(body, nativeSignature(definition.data)!, entry.id, false, project);
  expect(flow.bindings.get(project.variables.find(variable => variable.name === 'enabled' && variable.graphTabId === fn.id)!.id)!.fact).toEqual({ type: 'bool' });
  const statements = body.nodes.filter(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement === 'statement');
  expect(statements.map(node => node.data.properties?.functionName)).toEqual(['Observe', 'Step']);
  expect(statements.every(node => body.edges.every(edge => edge.source !== node.id || edge.data?.pinType === 'execution'))).toBe(true);
  expect(wireShape(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toEqual(wireShape(project));
});

test('C# source invocation structural comparison preserves call arity, occurrences and conditional nesting', async () => {
  await loadCSharpParser();
  const source = 'public class Sample { public static bool Check(bool flag) { return flag; } public static bool Use(bool flag) { return flag && Check(flag); } }';
  // The pinned grammar reads `(flag) && ...` as a cast to identifier `flag`
  // followed by two address operators. Keep that unresolved source admission
  // distinction; redundant outer/call/argument groups are unambiguous here.
  expect(normalizedCSharpSyntax(source.replace('flag && Check(flag)', '(flag && (Check((flag))))'))).toBe(normalizedCSharpSyntax(source));
  expect(normalizedCSharpSyntax(source.replace(/\bCheck\b/g, '@Check').replace(/\bflag\b/g, '@flag'))).toBe(normalizedCSharpSyntax(source));
  expect(normalizedCSharpSyntax(source.replace('flag && Check(flag)', 'Check(flag) && flag'))).not.toBe(normalizedCSharpSyntax(source));
  expect(normalizedCSharpSyntax(source.replace('flag && Check(flag)', 'flag && Check(flag) && Check(flag)'))).not.toBe(normalizedCSharpSyntax(source));
  expect(() => normalizedCSharpSyntax(source.replace('Check(flag)', 'Sample.Check(flag)'))).toThrow('COMPARISON_UNSUPPORTED');
});

test('C# saved calls reject forged callee/argument/occurrence ownership and exact edits recover', async () => {
  const spec = CSHARP_DIRECT_CALL_CASES.find(spec => spec.id === 'browser-module')!;
  const review = await reviewCSharpImportGraph(spec.source, 'Calls.cs'), original = review.snapshot!;
  expect(original).toBeDefined();
  const fn = original.functions.find(fn => fn.name === 'Compose')!, baseline = transpileProject({ ...original, projectEvents: original.events }).files;
  for (const corruption of ['target index', 'target Define', 'slot', 'inline argument', 'shared occurrence', 'eager expression', 'statement result', 'callee static']) {
    const project = structuredClone(original), body = project.documents[fn.id];
    const call = body.nodes.find(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement === 'expression')!;
    const target = project.documents['main-graph'].nodes.find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === call.data.graphBinding?.symbolId)!;
    if (corruption === 'target index') project.functions = project.functions.filter(item => item.id !== call.data.graphBinding!.symbolId);
    if (corruption === 'target Define') project.documents['main-graph'].nodes = project.documents['main-graph'].nodes.filter(node => node.id !== target.id);
    if (corruption === 'slot') call.data.inputs.find(pin => pin.type !== 'execution')!.id = 'foreign';
    if (corruption === 'inline argument') call.data.inlineValues[call.data.inputs[0].id] = true;
    if (corruption === 'shared occurrence') { const edge = body.edges.find(edge => edge.source === call.id && edge.data?.pinType !== 'execution')!; body.edges.push({ ...edge, id: 'shared-occurrence' }); }
    if (corruption === 'eager expression') body.edges.push({ id: 'eager-call', source: body.nodes.find(node => node.data.kindId === 'function_entry')!.id, sourceHandle: 'exec_out', target: call.id, targetHandle: 'exec_in', data: { pinType: 'execution' } });
    if (corruption === 'statement result') {
      const statement = body.nodes.find(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement === 'statement' && node.data.outputs.some(pin => pin.type !== 'execution'))!;
      body.edges.push({ id: 'statement-use', source: statement.id, sourceHandle: 'return_val', target: call.id, targetHandle: call.data.inputs[0].id, data: { pinType: 'data_number' } });
    }
    if (corruption === 'callee static') target.data.properties!.isStatic = false;
    const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
    expect(analyzeProject(loaded).diagnostics.some(diagnostic => diagnostic.level === 'error'), corruption).toBe(true);
    expect(() => transpileProject({ ...loaded, projectEvents: loaded.events }), corruption).toThrow();
  }
  const recovered = normalizeProjectSnapshot(JSON.parse(JSON.stringify(original)))!;
  expect(transpileProject({ ...recovered, projectEvents: recovered.events }).files).toEqual(baseline);
  expect(wireShape(recovered)).toEqual(wireShape(original));
});

test('C# caller lexical declaration names cannot silently redirect saved static call identities', async () => {
  const spec = CSHARP_DIRECT_CALL_CASES.find(spec => spec.id === 'browser-module')!;
  const review = await reviewCSharpImportGraph(spec.source, 'Calls.cs'), project = review.snapshot!;
  expect(project).toBeDefined();
  const fn = project.functions.find(fn => fn.name === 'Compose')!, body = project.documents[fn.id];
  const variable = project.variables.find(variable => variable.name === 'enabled' && variable.graphTabId === fn.id)!;
  variable.name = 'Check';
  for (const node of body.nodes) {
    if (node.data.kindId === 'var_define' && node.data.properties?.symbolId === variable.id) node.data.properties.name = 'Check';
    if (['variable_get', 'variable_set'].includes(String(node.data.kindId)) && node.data.graphBinding?.symbolId === variable.id) node.data.properties!.variableName = 'Check';
  }
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(analyzeProject(loaded).diagnostics.some(diagnostic => diagnostic.level === 'error')).toBe(true);
  expect(() => transpileProject({ ...loaded, projectEvents: loaded.events })).toThrow();
});
