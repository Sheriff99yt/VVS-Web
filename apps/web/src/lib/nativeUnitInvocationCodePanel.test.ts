import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { analyzeProject, normalizeProjectSnapshot, transactFunctionCall, transactNativeUnitReturn, transactNativeScalarExpressionProperty, type ProjectSnapshot } from '@vvs/graph-types';
import { transpileGraph } from '@vvs/transpiler';
import fixtures from '../../../../packages/source-import/test/native-unit-invocation-cases.json';
import { configureNativeInventoryRuntime } from '../../../../packages/source-import/test/nativeInventoryRuntime';
import { normalizedNativeScalarSyntax } from '../../../../packages/source-import/src/nativeScalarSyntax';
import { acceptSourceReimport, reviewSourceReimport } from '../../../../packages/source-import/src/validation';
import { createSourceImportWorkerService } from './sourceImportWorkerService';
import type { WorkerGraphReview } from './sourceImportWorkerProtocol';
import { emitProjectLikeCodePanel } from './emitProjectCode';
import { loadProjectSnapshotFromPath, saveProjectSnapshotToPath } from './projectFolder/nodeIo';
import { compareOwnedCodePanelFunction } from '../../scripts/unit_invocation_acceptance_helpers';

configureNativeInventoryRuntime();
const reload = (project: ProjectSnapshot) => normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
const blocked = (project: ProjectSnapshot) => {
  const saved = reload(project);
  expect(saved.documents).toEqual(project.documents);
  expect(analyzeProject(saved).diagnostics.some(item => item.level === 'error')).toBe(true);
  expect(() => emitProjectLikeCodePanel(saved)).toThrow();
};
async function imported(language: 'cpp' | 'rust' | 'gdscript', fixture: { source: string }) {
  const service = createSourceImportWorkerService();
  const config = { language, source: fixture.source, fileName: `Units.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`, mapStart: false, entryPolicy: 'library' as const };
  const response = await service({ ...config, id: 1, kind: 'review', regionIndex: 0 });
  expect(response.ok).toBe(true);
  if (!response.ok) throw new Error(response.error);
  const review = response.result as WorkerGraphReview;
  expect(review.diagnostics).toEqual([]);
  expect(review.snapshot).toBeDefined();
  const accepted = await service({ ...config, id: 2, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) });
  expect(accepted.ok).toBe(true);
  if (!accepted.ok) throw new Error(accepted.error);
  return { project: accepted.result as ProjectSnapshot, review };
}

for (const language of ['cpp', 'rust', 'gdscript'] as const) for (const fixture of fixtures[language].filter(row => row.mapped)) {
  test(`native unit invocation disk Code panel ${language}/${fixture.id}`, async () => {
    const { project, review } = await imported(language, fixture);
    const directory = join(import.meta.dir, '../../../../scratch/unit-invocations/unit-projects', language + '-' + fixture.id);
    saveProjectSnapshotToPath(directory, project);
    const saved = loadProjectSnapshotFromPath(directory)!;
    expect(saved).toBeDefined();
    expect(saved.documents).toEqual(project.documents);
    const result = emitProjectLikeCodePanel(saved);
    expect(result.files).toHaveLength(1);
    expect(result.files[0].content).toBe(review.generated);
    expect(normalizedNativeScalarSyntax(result.files[0].content, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
    const nodes = Object.values(saved.documents).flatMap(doc => doc.nodes);
    const unitCalls = nodes.filter(node => node.data.properties?.callPlacement === 'unit-operand');
    const tails = nodes.filter(node => node.data.properties?.nativeInvocationStyle === 'rust-unit-tail');
    expect(unitCalls).toHaveLength(fixture.unitReturns ?? 0);
    expect(tails).toHaveLength(fixture.unitTails ?? 0);
    for (const call of unitCalls) {
      expect(call.data.properties?.nativeInvocationVersion).toBe(1);
      expect(call.data.outputs.map(pin => [pin.id, pin.type])).toEqual([['unit_out', 'unit_invocation']]);
      expect(call.data.inputs.some(pin => pin.type === 'execution')).toBe(false);
      const document = Object.values(saved.documents).find(doc => doc.nodes.some(node => node.id === call.id))!;
      const consumer = document.edges.filter(edge => edge.source === call.id);
      expect(consumer).toHaveLength(1);
      expect(consumer[0].sourceHandle).toBe('unit_out');
      expect(consumer[0].targetHandle).toBe('unit_call');
      const ret = document.nodes.find(node => node.id === consumer[0].target)!;
      expect(ret.data.kindId).toBe('flow_return');
      expect(ret.data.properties?.nativeInvocationVersion).toBe(1);
      expect(ret.data.properties?.nativeReturnStyle).toBe('explicit');
      expect(ret.data.properties?.nativeUnitReturnGroupDepth ?? 0).toBe('groupDepth' in fixture ? fixture.groupDepth : 0);
      if ('groupDepth' in fixture) expect(result.files[0].content).toContain(`return ${'('.repeat(fixture.groupDepth)}touch(input)${')'.repeat(fixture.groupDepth)}`);
      expect(result.sourceMap[call.id]?.length).toBeGreaterThan(0);
      expect(result.sourceMap[ret.id]?.length).toBeGreaterThan(0);
    }
    for (const tail of tails) {
      expect(tail.data.properties?.nativeInvocationVersion).toBe(1);
      expect(tail.data.properties?.callPlacement).toBe('statement');
      expect(result.sourceMap[tail.id]?.length).toBeGreaterThan(0);
    }
    for (const fn of saved.functions) {
      const tabId = fn.overloads[0].graphTabId ?? fn.id, doc = saved.documents[tabId];
      const body = transpileGraph({ ...saved, moduleName: saved.projectDetails.moduleName, extendsType: saved.projectDetails.extendsType,
        projectEvents: saved.events, nodes: doc.nodes, edges: doc.edges, tabId, targetLanguage: language });
      expect(compareOwnedCodePanelFunction(result.files[0].content, body.files[0].content, language, fn.name),
        `Function ${fn.name}\nModule:\n${result.files[0].content}\nPreview:\n${body.files[0].content}`).toBe(true);
      for (const node of doc.nodes.filter(node => node.data.properties?.callPlacement === 'unit-operand' || node.data.properties?.nativeInvocationStyle === 'rust-unit-tail' || node.data.kindId === 'flow_return'))
        expect(body.sourceMap[node.id]?.length).toBeGreaterThan(0);
    }
    const withoutSource = structuredClone(saved);
    for (const node of Object.values(withoutSource.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    expect(emitProjectLikeCodePanel(reload(withoutSource)).files).toEqual(result.files);
  });
}

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native unit invocation explicit edits survive invalid reload and recovery ${language}`, async () => {
  const fixture = fixtures[language].find(row => row.id === 'composed')!;
  const { project } = await imported(language, fixture);
  const baseline = emitProjectLikeCodePanel(project);
  const doc = Object.values(project.documents).find(doc => doc.nodes.some(node => node.data.properties?.callPlacement === 'unit-operand'))!;
  const call = doc.nodes.find(node => node.data.properties?.callPlacement === 'unit-operand')!;
  const ret = doc.nodes.find(node => node.id === doc.edges.find(edge => edge.source === call.id)!.target)!;
  const scalar = project.functions.find(fn => fn.name === 'step')!;
  const invalid = { ...project, ...transactFunctionCall(project, call.id, { functionId: scalar.id }) };
  expect(Object.values(invalid.documents).flatMap(doc => doc.edges).map(edge => edge.id)).toEqual(Object.values(project.documents).flatMap(doc => doc.edges).map(edge => edge.id));
  blocked(invalid);
  const recovered = { ...invalid, ...transactFunctionCall(reload(invalid), call.id, { functionId: call.data.graphBinding!.symbolId }) };
  expect(emitProjectLikeCodePanel(recovered).files).toEqual(baseline.files);
  const bare = { ...project, ...transactNativeUnitReturn(project, ret.id, { operand: 'bare' }) };
  expect(Object.values(bare.documents).flatMap(doc => doc.edges)).toEqual(Object.values(project.documents).flatMap(doc => doc.edges));
  blocked(bare);
  const restored = { ...bare, ...transactNativeUnitReturn(reload(bare), ret.id, { operand: 'unit-call' }) };
  expect(emitProjectLikeCodePanel(restored).files).toEqual(baseline.files);
  for (const mutation of ['missing-version', 'unknown-version', 'inline', 'shared', 'orphan', 'scalar-wire'] as const) {
    const draft = structuredClone(project), current = Object.values(draft.documents).find(doc => doc.nodes.some(node => node.id === call.id))!, selected = current.nodes.find(node => node.id === call.id)!;
    if (mutation === 'missing-version') delete selected.data.properties!.nativeInvocationVersion;
    else if (mutation === 'unknown-version') selected.data.properties!.nativeInvocationVersion = 99;
    else if (mutation === 'inline') current.nodes.find(node => node.id === ret.id)!.data.inlineValues = { unit_call: '' };
    else if (mutation === 'shared') current.edges.push({ ...current.edges.find(edge => edge.source === call.id)!, id: call.id + '-duplicate' });
    else if (mutation === 'orphan') current.edges = current.edges.filter(edge => edge.source !== call.id);
    else current.edges.find(edge => edge.source === call.id)!.data = { pinType: 'data_any' };
    blocked(draft);
  }
});

test('a Return grouping edit survives reload and participates in reimport conflicts', async () => {
  const fixture = fixtures.cpp.find(row => row.id === 'parenthesized-unit-return')!;
  const { project } = await imported('cpp', fixture);
  const ret = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.properties?.nativeUnitReturnGroupDepth === 1)!;
  const edited = reload({ ...project, ...transactNativeUnitReturn(project, ret.id, { operand: 'unit-call', groupDepth: 2 }) });
  expect(emitProjectLikeCodePanel(edited).files[0].content).toContain('return ((touch(input)));');
  const incoming = fixture.source.replace('return (touch(input));', 'return touch(input);');
  const review = await reviewSourceReimport(edited, incoming, 'Units.cpp');
  expect(review.diagnostics).toEqual([]);
  expect(review.conflicts).toHaveLength(1);
  expect(acceptSourceReimport(review, edited, incoming, 'keep-graph')).toEqual(edited);
  expect(emitProjectLikeCodePanel(acceptSourceReimport(review, edited, incoming, 'use-source')).files[0].content).toContain('return touch(input);');
});

test('a C++ void conversion remains visible and generation blocks if its Call is disconnected', async () => {
  const fixture = fixtures.cpp.find(row => row.id === 'void-conversion-return')!;
  const { project } = await imported('cpp', fixture);
  const doc = Object.values(project.documents).find(body => body.nodes.some(node => node.data.kindId === 'native_void_conversion'))!;
  const conversion = doc.nodes.find(node => node.data.kindId === 'native_void_conversion')!;
  const value = doc.edges.find(edge => edge.target === conversion.id)!;
  const owner = doc.edges.find(edge => edge.source === conversion.id)!;
  const output = emitProjectLikeCodePanel(reload(project));
  expect(output.files[0].content).toContain('return (void)step(input);');
  for (const id of [value.source, conversion.id, owner.target]) expect(output.sourceMap[id]?.length).toBeGreaterThan(0);
  doc.edges = doc.edges.filter(edge => edge.id !== value.id);
  blocked(project);
  doc.edges.push(value);
  expect(emitProjectLikeCodePanel(reload(project)).files).toEqual(output.files);
});

test('C++ scalar cast spelling edits preserve the operand, type, and source map through reload', async () => {
  const fixture = fixtures.cpp.find(row => row.id === 'scalar-c-style-cast')!;
  const { project } = await imported('cpp', fixture);
  const body = Object.values(project.documents).find(doc => doc.nodes.some(node => node.data.properties?.nativeTargetType === 'bool'))!;
  const cast = body.nodes.find(node => node.data.properties?.nativeTargetType === 'bool')!;
  expect(cast.data.properties?.nativeConversionStyle).toBe('c-style');
  const changed = transactNativeScalarExpressionProperty(project, cast.id, 'nativeConversionStyle', 'static-cast');
  const saved = reload({ ...project, ...changed });
  expect(Object.values(saved.documents).flatMap(doc => doc.edges)).toEqual(Object.values(project.documents).flatMap(doc => doc.edges));
  const result = emitProjectLikeCodePanel(saved);
  expect(result.files[0].content).toContain('return static_cast<bool>(input);');
  expect(result.sourceMap[cast.id]?.length).toBeGreaterThan(0);
  const invalid = structuredClone(saved);
  Object.values(invalid.documents).flatMap(doc => doc.nodes).find(node => node.id === cast.id)!.data.properties!.nativeConversionStyle = 'reinterpret_cast';
  blocked(invalid);
});
