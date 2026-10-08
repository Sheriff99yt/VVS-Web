import { expect, test } from 'bun:test';
import { analyzeNativeScalarFunctionGraph, analyzeProject, normalizeProjectSnapshot, type ProjectSnapshot } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import cases from '../test/native-direct-call-cases.json';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { analyzeNativeSourceSignatures } from './nativeSourceSignatures';
import { analyzeNativeLocalBindings } from './nativeLocalBindings';
import { analyzeNativeLocalSourceBodies, nativeScalarSourceCallSites, type NativeLocalSourceStatement } from './nativeLocalSourceBodies';
import { inferNativeScalarSourceExpression, nativeScalarSourceConstant, type NativeScalarSourceExpression } from './nativeScalarSourceExpression';
import { previewNativeScalarSourceGraphs } from './nativeScalarSourceGraphs';
import { normalizedNativeScalarSyntax } from './nativeScalarSyntax';

configureNativeInventoryRuntime();
const languages = ['cpp', 'rust', 'gdscript'] as const;
type Call = Extract<NativeScalarSourceExpression, { kind: 'call' }>;
const expressionCalls = (tree: NativeScalarSourceExpression): Call[] => tree.kind === 'call' ? [tree, ...tree.args.flatMap(expressionCalls)]
  : tree.kind === 'binary' ? [...expressionCalls(tree.left), ...expressionCalls(tree.right)]
    : tree.kind === 'parameter' || tree.kind === 'local' || tree.kind === 'literal' ? [] : expressionCalls(tree.operand);
const statementCalls = (statement: NativeLocalSourceStatement): Call[] => statement.kind === 'block' ? statement.statements.flatMap(statementCalls)
  : statement.kind === 'branch' ? [...statement.arms.flatMap(arm => [...expressionCalls(arm.condition), ...statementCalls(arm.body)]), ...(statement.alternative ? statementCalls(statement.alternative) : [])]
    : statement.kind === 'declaration' ? expressionCalls(statement.initializer) : statement.kind === 'call-statement' ? expressionCalls(statement.call)
      : statement.kind === 'assignment' || statement.kind === 'parameter-assignment' || statement.kind === 'return' ? expressionCalls(statement.value) : [];
const load = (project: ProjectSnapshot) => normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;

for (const type of ['bool', 'auto'] as const) test(`CPP call initializer respects its own declarator binding ${type}`, async () => {
  const source = `bool check(bool flag) { return flag; }\nbool update(bool flag) { ${type} check = check(flag); return check; }\n`;
  const calleeStart = source.indexOf('check(flag)');
  const bindings = await analyzeNativeLocalBindings(source, 'cpp');
  expect(bindings.diagnostics).toHaveLength(1);
  expect(bindings.diagnostics[0]).toMatchObject({ code: 'NATIVE_SOURCE_CALL_CALLEE_SHADOW', status: 'invalid',
    start: calleeStart, end: calleeStart + 'check'.length });
  const local = bindings.bindings.find(binding => binding.kind === 'local' && binding.name === 'check')!;
  expect(local.start).toBeLessThan(calleeStart); expect(local.declaredType).toBe(type);
  const bodies = await analyzeNativeLocalSourceBodies(source, 'cpp', { inferredLocals: true, controlBodies: true });
  expect(bodies.records[0].diagnostic).toBeUndefined(); expect(bodies.records[0].statements).toBeDefined();
  expect(bodies.records[1].statements).toBeUndefined();
  expect(bodies.records[1].diagnostic).toMatchObject({ code: 'NATIVE_SOURCE_CALL_CALLEE_SHADOW',
    start: calleeStart, end: calleeStart + 'check'.length });
});

test('Rust call initializer resolves the prior visible binding before introducing its local', async () => {
  const helper = 'fn check(flag: bool) -> bool { flag }\n';
  const source = `${helper}fn update(flag: bool) -> bool { let check = check(flag); check }\n`;
  const bindings = await analyzeNativeLocalBindings(source, 'rust');
  expect(bindings.diagnostics).toEqual([]);
  const bodies = await analyzeNativeLocalSourceBodies(source, 'rust', { inferredLocals: true, controlBodies: true });
  expect(bodies.records.map(record => record.diagnostic)).toEqual([undefined, undefined]);
  const declaration = bodies.records[1].statements![0], result = bodies.records[1].statements![1];
  if (declaration.kind !== 'declaration' || declaration.initializer.kind !== 'call' || result.kind !== 'return' || result.value.kind !== 'local') throw new Error('Expected actual function call initializer and new local return');
  expect(declaration.initializer.callee.name).toBe('check'); expect(declaration.initializer.callee.start).toBe(0);
  expect(declaration.inferenceMode).toBe('rust-let'); expect(declaration.nativeType).toBe('bool');
  expect(result.value.bindingId).toBe(declaration.binding.id);

  const shadowed = `${helper}fn update(flag: bool) -> bool { let check = true; let check = check(flag); check }\n`;
  const calleeStart = shadowed.indexOf('check(flag)');
  const rejectedBindings = await analyzeNativeLocalBindings(shadowed, 'rust');
  expect(rejectedBindings.diagnostics).toHaveLength(1);
  expect(rejectedBindings.diagnostics[0]).toMatchObject({ code: 'NATIVE_SOURCE_CALL_CALLEE_SHADOW', status: 'invalid',
    start: calleeStart, end: calleeStart + 'check'.length });
  const rejected = await analyzeNativeLocalSourceBodies(shadowed, 'rust', { inferredLocals: true, controlBodies: true });
  expect(rejected.records[0].diagnostic).toBeUndefined(); expect(rejected.records[0].statements).toBeDefined();
  expect(rejected.records[1].statements).toBeUndefined();
  expect(rejected.records[1].diagnostic).toMatchObject({ code: 'NATIVE_SOURCE_CALL_CALLEE_SHADOW',
    start: calleeStart, end: calleeStart + 'check'.length });
});

for (const language of languages) for (const fixture of cases[language]) {
  test(`native direct call source contract ${language}/${fixture.id}`, async () => {
    const headers = await analyzeNativeSourceSignatures(fixture.source, language);
    expect(headers.diagnostics).toEqual([]);
    const bodies = await analyzeNativeLocalSourceBodies(fixture.source, language, { controlBodies: true, inferredLocals: true });
    if (!fixture.mapped) {
      expect(bodies.records.some(record => record.diagnostic?.code.includes('guard' in fixture ? fixture.guard : ''))).toBe(true);
      return;
    }
    expect(bodies.records.map(record => record.owner.name)).toEqual(fixture.functions);
    expect(bodies.records.flatMap(record => record.diagnostic ? [record.diagnostic] : [])).toEqual([]);
    const calls = bodies.records.flatMap(record => record.statements!.flatMap(statementCalls));
    expect(bodies.records.flatMap(record => nativeScalarSourceCallSites(record.statements!).map(site => site.call))).toEqual(calls);
    expect(calls.map(call => call.callee.name)).toEqual('calls' in fixture ? fixture.calls : []);
    for (const call of calls) {
      const callee = headers.signatures.find(signature => signature.name === call.callee.name)!;
      expect(call.callee).toEqual(callee); expect(Object.isFrozen(call)).toBe(true); expect(Object.isFrozen(call.args)).toBe(true);
      expect(fixture.source.slice(call.calleeSpan.start, call.calleeSpan.end)).toBe(callee.name);
      expect(call.args).toHaveLength(callee.parameters.length);
      expect(nativeScalarSourceConstant(call)).toBeUndefined();
      if (callee.nativeReturnType === (language === 'rust' ? '()' : 'void')) expect(() => inferNativeScalarSourceExpression(call, language)).toThrow('UNIT_VALUE');
      else expect(inferNativeScalarSourceExpression(call, language).fact.nativeType).toBe(callee.nativeReturnType);
    }
    if (fixture.id === 'composed') {
      const update = bodies.records.find(record => record.owner.name === 'update')!;
      const branch = update.statements!.find(statement => statement.kind === 'branch')!;
      if (branch.kind !== 'branch') throw new Error('Expected authored branch');
      expect(expressionCalls(branch.arms[0].condition).map(call => call.callee.name)).toEqual(['positive']);
      const initializer = update.statements!.find(statement => statement.kind === 'declaration' && statement.binding.name === 'value')!;
      if (initializer.kind !== 'declaration' || initializer.initializer.kind !== 'call') throw new Error('Expected authored call initializer');
      expect(initializer.initializer.args[0].kind).toBe('call');
      expect(initializer.inferenceMode).toBe({ cpp: 'cpp-auto', rust: 'rust-let', gdscript: 'gdscript-inferred' }[language]);
    }
  });
  if (!fixture.mapped) continue;
  test(`native direct call saved graph occurrences and source fidelity ${language}/${fixture.id}`, async () => {
    const preview = await previewNativeScalarSourceGraphs(fixture.source, language, { fileName: `calls.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`,
      entryPolicy: 'library', runtimeExpressions: true, localStatements: true, inferredLocals: true, groupedDeclarations: true, controlBodies: true });
    expect(preview.diagnostics).toEqual([]); expect(preview.snapshot).toBeDefined();
    const project = load(preview.snapshot!), environment = { functions: project.functions, documents: project.documents };
    expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
    for (const fn of project.functions) {
      const definition = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn.id)!;
      expect(() => analyzeNativeScalarFunctionGraph(definition.data, project.documents[fn.id], language, environment)).not.toThrow();
    }
    const calls = Object.values(project.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'vvs.project.call_function')
      .sort((left, right) => Number((left.data.properties!.sourceOrigin as { start: number }).start) - Number((right.data.properties!.sourceOrigin as { start: number }).start));
    expect(calls.map(call => call.data.properties!.functionName)).toEqual('calls' in fixture ? fixture.calls : []);
    for (const call of calls) {
      const fn = project.functions.find(fn => fn.id === call.data.graphBinding?.symbolId)!;
      expect(call.data.graphBinding?.overloadId).toBe(fn.overloads[0].id);
      expect(Object.keys(call.data.inlineValues)).toEqual([]);
      const at = call.data.properties!.sourceCalleeOrigin as { start: number; end: number };
      expect(fixture.source.slice(at.start, at.end)).toBe(fn.name);
      if (fn.overloads[0].returnType === 'void') {
        expect(call.data.properties!.callPlacement).toBe('statement');
        expect(call.data.outputs.some(pin => pin.type !== 'execution')).toBe(false);
      }
    }
    const result = transpileProject({ ...project, projectEvents: project.events });
    expect(result.files).toHaveLength(1);
    expect(normalizedNativeScalarSyntax(result.files[0].content, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
    for (const call of calls) expect(result.sourceMap[call.id]?.length).toBeGreaterThan(0);
    const withoutOrigins = structuredClone(project);
    for (const doc of Object.values(withoutOrigins.documents)) for (const node of doc.nodes) for (const key of ['sourceImport', 'sourceOrigin', 'sourceCalleeOrigin', 'sourceCalleeDeclarationOrigin', 'sourceArgumentOrigins', 'sourceParameterOrigins', 'sourceTargetOrigin', 'sourceDeclarationOrigin', 'sourceValueOrigin']) delete node.data.properties?.[key];
    expect(transpileProject({ ...withoutOrigins, projectEvents: withoutOrigins.events }).files[0].content).toBe(result.files[0].content);
  });
}
