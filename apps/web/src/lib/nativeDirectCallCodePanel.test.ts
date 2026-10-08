import { expect, test } from 'bun:test';
import { analyzeProject, normalizeProjectSnapshot, transactFunctionCall, type ProjectSnapshot } from '@vvs/graph-types';
import cases from '../../../../packages/source-import/test/native-direct-call-cases.json';
import { normalizedNativeScalarSyntax } from '../../../../packages/source-import/src/nativeScalarSyntax';
import { configureNativeInventoryRuntime } from '../../../../packages/source-import/test/nativeInventoryRuntime';
import { createSourceImportWorkerService } from './sourceImportWorkerService';
import type { WorkerGraphReview, WorkerNativeScalarPreview } from './sourceImportWorkerProtocol';
import { emitProjectLikeCodePanel } from './emitProjectCode';

configureNativeInventoryRuntime();
const languages = ['cpp', 'rust', 'gdscript'] as const;
const loaded = (project: ProjectSnapshot) => normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
const wires = (project: ProjectSnapshot) => Object.values(project.documents).flatMap(doc => doc.edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle]));
async function accepted(language: typeof languages[number], source: string) {
  const service = createSourceImportWorkerService();
  const request = { language, source, fileName: `calls.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`, mapStart: false, entryPolicy: 'library' as const };
  const previewResponse = await service({ ...request, id: 1, kind: 'preview' });
  expect(previewResponse.ok).toBe(true);
  const preview = (previewResponse as { result: WorkerNativeScalarPreview }).result;
  expect(preview.regions[0].kind).toBe('candidate');
  const response = await service({ ...request, id: 2, kind: 'review', regionIndex: 0 });
  expect(response.ok).toBe(true);
  const review = (response as { result: WorkerGraphReview }).result;
  expect(review.diagnostics).toEqual([]); expect(review.snapshot).toBeDefined();
  const acceptance = await service({ ...request, id: 3, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) });
  expect(acceptance.ok).toBe(true);
  return { project: loaded((acceptance as { result: ProjectSnapshot }).result), generated: review.generated };
}

for (const language of languages) for (const fixture of cases[language].filter(fixture => fixture.mapped)) test(`native direct calls worker and canonical Code panel ${language}/${fixture.id}`, async () => {
  const { project, generated } = await accepted(language, fixture.source);
  expect(project.functions.map(fn => fn.name)).toEqual(fixture.functions);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const output = emitProjectLikeCodePanel(project);
  expect(output.files).toHaveLength(1); expect(output.files[0].content).toBe(generated);
  expect(normalizedNativeScalarSyntax(generated, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
  const calls = Object.values(project.documents).flatMap(doc => doc.nodes.filter(node => node.data.kindId === 'vvs.project.call_function').map(node => ({ doc, node })))
    .sort((left, right) => (left.node.data.properties!.sourceOrigin as { start: number }).start - (right.node.data.properties!.sourceOrigin as { start: number }).start);
  expect(calls.map(({ node }) => node.data.properties!.functionName)).toEqual('calls' in fixture ? fixture.calls : []);
  for (const { doc, node } of calls) {
    const target = project.functions.find(fn => fn.id === node.data.graphBinding?.symbolId)!;
    expect(node.data.graphBinding?.overloadId).toBe(target.overloads[0].id);
    expect(output.sourceMap[node.id]?.length, node.id).toBeGreaterThan(0);
    for (const span of output.sourceMap[node.id]) { expect(span.startLine).toBeGreaterThan(0); expect(span.endLine).toBeGreaterThanOrEqual(span.startLine); }
    if (node.data.properties!.callPlacement === 'expression') {
      expect([...node.data.inputs, ...node.data.outputs].some(pin => pin.type === 'execution')).toBe(false);
      expect(doc.edges.filter(edge => edge.source === node.id)).toHaveLength(1);
    } else {
      expect(doc.edges.filter(edge => edge.target === node.id && edge.data?.pinType === 'execution')).toHaveLength(1);
      expect(doc.edges.filter(edge => edge.source === node.id && edge.data?.pinType !== 'execution')).toEqual([]);
    }
  }
  const noProvenance = structuredClone(project);
  for (const doc of Object.values(noProvenance.documents)) for (const node of doc.nodes) for (const key of ['sourceOrigin', 'sourceImport', 'sourceParameterOrigins', 'sourceCalleeOrigin', 'sourceCalleeDeclarationOrigin', 'sourceArgumentOrigins', 'sourceTargetOrigin', 'sourceDeclarationOrigin', 'sourceValueOrigin']) delete node.data.properties?.[key];
  expect(emitProjectLikeCodePanel(loaded(noProvenance)).files).toEqual(output.files);
});

for (const language of languages) test(`native direct calls saved target/mode edits retain operands and immutable history states ${language}`, async () => {
  const fixture = cases[language].find(fixture => fixture.id === 'composed')!;
  const { project } = await accepted(language, fixture.source), before = JSON.stringify(project), output = emitProjectLikeCodePanel(project);
  const caller = project.functions.find(fn => fn.name === 'update')!, doc = project.documents[caller.id];
  const call = doc.nodes.find(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.functionName === 'bump' && node.data.properties?.callPlacement === 'expression')!;
  for (const edit of [{ placement: 'statement' as const }, { functionId: project.functions.find(fn => fn.name === 'positive')!.id }]) {
    const transaction = transactFunctionCall(project, call.id, edit), invalid = loaded({ ...project, ...transaction });
    expect(wires(invalid)).toEqual(wires(project)); expect(JSON.stringify(project)).toBe(before);
    expect(analyzeProject(invalid).diagnostics.some(item => item.level === 'error')).toBe(true);
    expect(() => emitProjectLikeCodePanel(invalid)).toThrow();
    // Complete snapshots are the history contract: loading an authored invalid
    // state never runs a transaction or repairs the call's ports/arguments.
    const redo = loaded(invalid);
    expect(redo.documents).toEqual(invalid.documents); expect(() => emitProjectLikeCodePanel(redo)).toThrow();
    const undo = loaded(project);
    expect(emitProjectLikeCodePanel(undo).files).toEqual(output.files);
    const restore = transactFunctionCall(redo, call.id, { functionId: call.data.graphBinding!.symbolId, overloadId: call.data.graphBinding!.overloadId, placement: 'expression' });
    const recovered = loaded({ ...redo, ...restore });
    expect(wires(recovered)).toEqual(wires(project)); expect(emitProjectLikeCodePanel(recovered).files).toEqual(output.files);
  }
  for (const mutation of ['shared', 'missing-target', 'hidden-argument'] as const) {
    const invalid = structuredClone(project), current = invalid.documents[caller.id].nodes.find(node => node.id === call.id)!;
    if (mutation === 'shared') { const edge = invalid.documents[caller.id].edges.find(edge => edge.source === call.id)!; invalid.documents[caller.id].edges.push({ ...edge, id: edge.id + '-duplicate' }); }
    else if (mutation === 'hidden-argument') current.data.inlineValues[current.data.inputs[0].id] = 1;
    else { current.data.graphBinding!.symbolId = 'missing'; current.data.properties!.functionId = 'missing'; current.data.linkedGraphId = 'missing'; }
    const saved = loaded(invalid);
    expect(saved.documents[caller.id].nodes.find(node => node.id === call.id)!.data).toEqual(current.data);
    expect(analyzeProject(saved).diagnostics.some(item => item.level === 'error'), mutation).toBe(true);
    expect(() => emitProjectLikeCodePanel(saved), mutation).toThrow();
  }
});
