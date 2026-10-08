import { expect, test } from 'bun:test';
import cases from '../test/native-control-source-cases.json';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { analyzeNativeLocalSourceBodies, type NativeLocalSourceStatement } from './nativeLocalSourceBodies';
import { analyzeNativeLocalBindings } from './nativeLocalBindings';
import { materializeNativeLocalBody } from './nativeLocalMaterialize';
import { previewNativeScalarSourceGraphs } from './nativeScalarSourceGraphs';
configureNativeInventoryRuntime();
for (const language of ['cpp', 'rust', 'gdscript'] as const) for (const fixture of cases[language]) test(`native control source tree: ${language}/${fixture.id}`, async () => {
  const report = await analyzeNativeLocalSourceBodies(fixture.source, language, { controlBodies: true, inferredLocals: true });
  const mapped = !report.headerDiagnostics.length && !!report.records.length && report.records.every(record => record.statements && !record.diagnostic);
  expect(mapped, JSON.stringify(report.records)).toBe(fixture.mapped);
  expect(report.graphAdmission).toBe('blocked'); expect(report.source).toBe(fixture.source);
  if (fixture.mapped) {
    const bindings = await analyzeNativeLocalBindings(fixture.source, language);
    expect(bindings.diagnostics).toEqual([]);
    const visit = (statement: NativeLocalSourceStatement): void => {
      expect(Object.isFrozen(statement)).toBe(true); expect(statement.end).toBeGreaterThanOrEqual(statement.start);
      if (statement.kind === 'block') { expect(Object.isFrozen(statement.statements)).toBe(true); statement.statements.forEach(visit); }
      if (statement.kind === 'branch') {
        expect(Object.isFrozen(statement.arms)).toBe(true);
        for (const arm of statement.arms) { expect(arm.fact.nativeType).toBe('bool'); expect(Object.isFrozen(arm.condition)).toBe(true); visit(arm.body); }
        if (statement.alternative) visit(statement.alternative);
      }
      if (statement.kind === 'declaration') expect(bindings.bindings.some(binding => binding.id === statement.binding.id)).toBe(true);
    };
    report.records.forEach(record => record.statements!.forEach(visit));
    const preview = await previewNativeScalarSourceGraphs(fixture.source, language, { fileName: 'Control.' + ({ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]), entryPolicy: 'library', runtimeExpressions: true, localStatements: true, inferredLocals: true });
    expect(preview.snapshot).toBeUndefined(); expect(preview.diagnostics.length).toBeGreaterThan(0);
  } else expect(report.records.some(record => record.diagnostic?.code.includes((fixture as { diagnostic: string }).diagnostic))).toBe(true);
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`nested control facts cannot bypass visible materialization: ${language}`, async () => {
  const fixture = cases[language].find(item => item.id === 'all-return')!;
  const report = await analyzeNativeLocalSourceBodies(fixture.source, language, { controlBodies: true });
  const statements = report.records[0].statements!;
  expect(statements[0].kind).toBe('branch');
  const entry = { id: 'entry', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: { label: 'Entry', inputs: [], outputs: [], properties: {}, inlineValues: {} } };
  expect(() => materializeNativeLocalBody(statements, language, { nodes: [entry], edges: [] }, entry.data, { entryId: 'entry', symbolId: 'owner', parameters: [], returnType: language === 'rust' ? 'i32' : 'int' }, report.sourceSha256, 'global')).toThrow('CONTROL_MAPPING_REQUIRED');
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native nested ownership preserves exact Unicode spans: ${language}`, async () => {
  const fixture = cases[language].find(item => item.id === 'nested-joins')!;
  const report = await analyzeNativeLocalSourceBodies(fixture.source, language, { controlBodies: true });
  expect(report.records[0].diagnostic).toBeUndefined();
  const visit = (statement: NativeLocalSourceStatement): void => {
    expect(statement.start).toBeGreaterThanOrEqual(fixture.source.indexOf(language === 'rust' ? 'fn ' : language === 'gdscript' ? 'func ' : 'int '));
    expect(statement.end).toBeLessThanOrEqual(fixture.source.length);
    expect(fixture.source.slice(statement.start, statement.end).trim().length).toBeGreaterThan(0);
    if (statement.kind === 'block') {
      expect(statement.syntaxKind).toBe({ cpp: 'compound_statement', rust: 'block', gdscript: 'body' }[language]);
      expect(statement.scopeId).not.toBe(''); statement.statements.forEach(visit);
    }
    if (statement.kind === 'branch') {
      for (const arm of statement.arms) {
        expect(fixture.source.slice(arm.condition.start, arm.condition.end)).toMatch(/flag|input > 1/);
        visit(arm.body);
      }
      if (statement.alternative) visit(statement.alternative);
    }
  };
  report.records[0].statements!.forEach(visit);
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native source block tail context remains authored: ${language}`, async () => {
  const source = cases[language].find(item => item.id === (language === 'rust' ? 'tail-branch' : 'all-return'))!.source;
  const report = await analyzeNativeLocalSourceBodies(source, language, { controlBodies: true });
  expect(report.records[0].diagnostic).toBeUndefined();
  const branch = report.records[0].statements![0];
  expect(branch.kind).toBe('branch');
  if (branch.kind !== 'branch') throw new Error('Expected actual authored branch');
  for (const arm of branch.arms) {
    expect(arm.body.kind).toBe('block');
    if (arm.body.kind === 'block') expect(arm.body.tail).toBe(language === 'rust');
  }
});
