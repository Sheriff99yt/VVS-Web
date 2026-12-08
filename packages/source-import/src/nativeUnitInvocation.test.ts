import { expect, test } from 'bun:test';
import { analyzeNativeControlFunctionGraph, analyzeNativeScalarFunctionGraph, analyzeProject, normalizeProjectSnapshot, type ProjectSnapshot } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import cases from '../test/native-unit-invocation-cases.json';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { analyzeNativeLocalSourceBodies, nativeScalarSourceCallSites, type NativeLocalSourceStatement } from './nativeLocalSourceBodies';
import { analyzeNativeSourceSignatures } from './nativeSourceSignatures';
import { inferNativeScalarSourceExpression, nativeScalarSourceConstant } from './nativeScalarSourceExpression';
import { previewNativeScalarSourceGraphs } from './nativeScalarSourceGraphs';
import { normalizedNativeScalarSyntax } from './nativeScalarSyntax';

configureNativeInventoryRuntime();
const languages = ['cpp', 'rust', 'gdscript'] as const;
const flatten = (statements: readonly NativeLocalSourceStatement[]): NativeLocalSourceStatement[] => statements.flatMap(statement => [statement,
  ...(statement.kind === 'block' ? flatten(statement.statements) : statement.kind === 'branch'
    ? [...statement.arms.flatMap(arm => flatten([arm.body])), ...(statement.alternative ? flatten([statement.alternative]) : [])] : [])]);
const load = (snapshot: ProjectSnapshot) => normalizeProjectSnapshot(JSON.parse(JSON.stringify(snapshot)))!;
const options = (language: typeof languages[number], controlBodies = true) => ({ fileName: `UnitInvocations.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`,
  entryPolicy: 'library' as const, runtimeExpressions: true, localStatements: true, inferredLocals: true, groupedDeclarations: true, controlBodies });

for (const language of languages) for (const fixture of cases[language]) {
  test(`native unit invocation source ownership ${language}/${fixture.id}`, async () => {
    const headers = await analyzeNativeSourceSignatures(fixture.source, language);
    expect(headers.diagnostics).toEqual([]);
    const report = await analyzeNativeLocalSourceBodies(fixture.source, language, { controlBodies: true, inferredLocals: true });
    expect(report.source).toBe(fixture.source); expect(report.sourceSha256).toBe(headers.sourceSha256); expect(report.graphAdmission).toBe('blocked');
    const diagnostics = report.records.flatMap(record => record.diagnostic ? [record.diagnostic] : []);
    if (!fixture.mapped) {
      expect(diagnostics.some(item => item.code.includes('guard' in fixture ? fixture.guard : ''))).toBe(true);
      const rejected = await previewNativeScalarSourceGraphs(fixture.source, language, options(language));
      expect(rejected.source).toBe(fixture.source); expect(rejected.snapshot).toBeUndefined(); expect(rejected.status).toBe('unsupported');
      return;
    }
    expect(diagnostics).toEqual([]); expect(report.records.map(record => record.owner.name)).toEqual(fixture.functions);
    const statements = report.records.flatMap(record => flatten(record.statements!));
    const returns = statements.filter(statement => statement.kind === 'unit-return');
    const conversions = statements.filter(statement => statement.kind === 'void-conversion-return');
    expect(conversions).toHaveLength('voidConversions' in fixture ? fixture.voidConversions : 0);
    for (const statement of conversions) {
      expect(fixture.source.slice(statement.conversion.start, statement.conversion.end)).toBe('(void)step(input)');
      expect(statement.call.callee.nativeReturnType).toBe('int');
      expect(nativeScalarSourceCallSites([statement])[0].placement).toBe('expression');
    }
    const tails = statements.filter(statement => statement.kind === 'call-statement' && statement.style === 'rust-unit-tail');
    expect(returns).toHaveLength('unitReturns' in fixture ? fixture.unitReturns : 0);
    expect(tails).toHaveLength('unitTails' in fixture ? fixture.unitTails : 0);
    for (const statement of statements) expect(Object.isFrozen(statement)).toBe(true);
    for (const statement of [...returns, ...tails]) {
      if (statement.kind !== 'unit-return' && statement.kind !== 'call-statement') throw new Error('Expected actual invocation owner');
      expect(Object.isFrozen(statement.call)).toBe(true); expect(Object.isFrozen(statement.call.args)).toBe(true);
      expect(statement.call.callee.nativeReturnType).toBe(language === 'rust' ? '()' : 'void');
      expect(statement.call.callee).toEqual(headers.signatures.find(signature => signature.name === statement.call.callee.name));
      expect(nativeScalarSourceConstant(statement.call)).toBeUndefined();
      expect(() => inferNativeScalarSourceExpression(statement.call, language)).toThrow('UNIT_VALUE');
      if (statement.kind === 'unit-return') {
        expect(statement.style).toBe('explicit'); expect(statement.start).toBeLessThan(statement.call.start);
        expect(fixture.source.slice(statement.start, statement.end)).toMatch(/^return\s+\(*[A-Za-z_][A-Za-z0-9_]*\(/);
        expect(statement.groupDepth ?? 0).toBe('groupDepth' in fixture ? fixture.groupDepth : 0);
      } else expect(fixture.source.slice(statement.start, statement.end).trim().endsWith(';')).toBe(false);
      for (const argument of statement.call.args) expect(argument.kind === 'call' ? argument.callee.nativeReturnType : '').not.toBe(language === 'rust' ? '()' : 'void');
    }
    const sites = report.records.flatMap(record => nativeScalarSourceCallSites(record.statements!));
    expect(sites.filter(site => site.placement === 'unit-operand')).toHaveLength(returns.length);
    for (const site of sites) {
      expect(fixture.source.slice(site.call.calleeSpan.start, site.call.calleeSpan.end)).toBe(site.call.callee.name);
      expect(site.call.args).toHaveLength(site.call.callee.parameters.length);
      if (site.placement === 'unit-operand') expect(site.call.callee.nativeReturnType).toBe(language === 'rust' ? '()' : 'void');
    }
  });
  if (!fixture.mapped) continue;
  test(`native unit invocation visible materialization and source maps ${language}/${fixture.id}`, async () => {
    const preview = await previewNativeScalarSourceGraphs(fixture.source, language, options(language));
    expect(preview.diagnostics).toEqual([]); expect(preview.snapshot).toBeDefined(); expect(preview.graphAdmission).toBe('blocked');
    const project = load(preview.snapshot!), environment = { functions: project.functions, documents: project.documents };
    expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
    for (const fn of project.functions) {
      const definition = Object.values(project.documents).flatMap(document => document.nodes).find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn.id)!;
      const document = project.documents[fn.id];
      expect(() => analyzeNativeControlFunctionGraph(definition.data, document, language, environment)).not.toThrow();
      expect(() => analyzeNativeScalarFunctionGraph(definition.data, document, language, environment)).not.toThrow();
      for (const call of document.nodes.filter(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement === 'unit-operand')) {
        expect(call.data.properties?.nativeInvocationVersion).toBe(1); expect(call.data.properties?.nativeCallLanguage).toBe(language);
        expect(call.data.inputs.every(pin => pin.type !== 'execution' && pin.type !== 'unit_invocation')).toBe(true);
        expect(call.data.outputs.map(pin => [pin.id, pin.type])).toEqual([['unit_out', 'unit_invocation']]); expect(call.data.inlineValues).toEqual({});
        const uses = document.edges.filter(edge => edge.source === call.id);
        expect(uses).toHaveLength(1); expect(uses[0]).toMatchObject({ sourceHandle: 'unit_out', targetHandle: 'unit_call', data: { pinType: 'unit_invocation' } });
        const owner = document.nodes.find(node => node.id === uses[0].target)!;
        expect(owner.data.kindId).toBe('flow_return'); expect(owner.data.properties).toMatchObject({ nativeReturnLanguage: language, nativeReturnStyle: 'explicit', nativeInvocationVersion: 1 });
        expect(owner.data.inputs.map(pin => [pin.id, pin.type])).toEqual([['exec_in', 'execution'], ['unit_call', 'unit_invocation']]);
        const callOrigin = call.data.properties!.sourceOrigin as { start: number; end: number };
        const ownerOrigin = owner.data.properties!.sourceOrigin as { start: number; end: number };
        expect(ownerOrigin.start).toBeLessThan(callOrigin.start); expect(ownerOrigin.end).toBeGreaterThanOrEqual(callOrigin.end);
      }
      for (const tail of document.nodes.filter(node => node.data.properties?.nativeInvocationStyle === 'rust-unit-tail')) {
        expect(language).toBe('rust'); expect(tail.data.properties).toMatchObject({ callPlacement: 'statement', nativeInvocationVersion: 1 });
        expect(tail.data.outputs.map(pin => pin.type)).toEqual(['execution']);
        expect(document.edges.filter(edge => edge.source === tail.id)).toEqual([]);
      }
    }
    const output = transpileProject({ ...project, projectEvents: project.events });
    expect(output.files).toHaveLength(1);
    expect(normalizedNativeScalarSyntax(output.files[0].content, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
    if ('groupDepth' in fixture) expect(output.files[0].content).toContain(`return ${'('.repeat(fixture.groupDepth)}touch(input)${')'.repeat(fixture.groupDepth)}`);
    const ownedNodes = Object.values(project.documents).flatMap(document => document.nodes).filter(node => node.data.kindId !== 'function_entry');
    for (const node of ownedNodes) expect(output.sourceMap[node.id]?.length).toBeGreaterThan(0);
    const withoutProvenance = load(project);
    for (const document of Object.values(withoutProvenance.documents)) for (const node of document.nodes) for (const key of Object.keys(node.data.properties ?? {})) if (key.startsWith('source')) delete node.data.properties![key];
    expect(transpileProject({ ...withoutProvenance, projectEvents: withoutProvenance.events }).files).toEqual(output.files);
    const reloaded = load(project); expect(reloaded.documents).toEqual(project.documents);
    expect(transpileProject({ ...reloaded, projectEvents: reloaded.events }).files).toEqual(output.files);
  });
}

for (const id of ['scalar-scope-continuation', 'scalar-branch-continuation'] as const) test(`Rust unit region preserves enclosing scalar continuation ${id}`, async () => {
  const fixture = cases.rust.find(item => item.id === id)!;
  const report = await analyzeNativeLocalSourceBodies(fixture.source, 'rust', { controlBodies: true, inferredLocals: true });
  const update = report.records.find(record => record.owner.name === 'update')!;
  expect(update.diagnostic).toBeUndefined();
  const [region, result] = update.statements!;
  if (region.kind !== 'block' && region.kind !== 'branch') throw new Error('Expected actual nonterminal source region');
  expect(region.completes).toBe(false);
  if (region.kind === 'block') expect(region.tail).toBe(false);
  else { expect(region.style).toBe('statement'); expect(region.arms[0].body.kind).toBe('block'); if (region.arms[0].body.kind === 'block') expect(region.arms[0].body.tail).toBe(false); }
  const invocation = flatten([region]).find(statement => statement.kind === 'call-statement')!;
  expect(invocation).toMatchObject({ kind: 'call-statement', style: 'rust-unit-tail' });
  expect(result).toMatchObject({ kind: 'return', style: 'rust-tail', value: { kind: 'call', callee: { name: 'step' } } });
  const preview = await previewNativeScalarSourceGraphs(fixture.source, 'rust', options('rust'));
  expect(preview.diagnostics).toEqual([]);
  const project = load(preview.snapshot!), fn = project.functions.find(fn => fn.name === 'update')!, body = project.documents[fn.id];
  const controller = body.nodes.find(node => node.data.kindId === (id.includes('scope') ? 'native_scope' : 'flow_branch'))!;
  const continuation = body.edges.find(edge => edge.source === controller.id && edge.sourceHandle === 'exec_out')!;
  expect(body.nodes.find(node => node.id === continuation.target)?.data.kindId).toBe('flow_return');
  expect(body.nodes.filter(node => node.data.kindId === 'flow_return')).toHaveLength(1);
});

for (const [language, id] of [['cpp', 'direct-return'], ['rust', 'explicit-return'], ['rust', 'function-tail'], ['rust', 'semicolon-statement'], ['gdscript', 'void-return-operand']] as const) test(`flat native unit materialization retains invocation spelling ${language}/${id}`, async () => {
  const fixture = cases[language].find(item => item.id === id)!;
  const preview = await previewNativeScalarSourceGraphs(fixture.source, language, options(language, false));
  expect(preview.diagnostics).toEqual([]); expect(preview.snapshot).toBeDefined();
  const project = load(preview.snapshot!), output = transpileProject({ ...project, projectEvents: project.events });
  expect(normalizedNativeScalarSyntax(output.files[0].content, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
});
