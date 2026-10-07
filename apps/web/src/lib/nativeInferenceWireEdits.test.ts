import { expect, test } from 'bun:test';
import { normalizeProjectSnapshot, nativeInferenceEditRequiresProject, reconcileNativeInferenceDocumentEdit, transactNativeScalarLocal, transactNativeScalarSignature, editNativeScalarReturnType, applyWireConnection, evaluateWireConnection, analyzeNativeScalarFunctionGraph } from '@vvs/graph-types';
import { previewNativeScalarSourceGraphs } from '@vvs/source-import';
import { configureNativeInventoryRuntime } from '../../../../packages/source-import/test/nativeInventoryRuntime';
import { nativeInferenceEditFixtures } from '../../../../packages/source-import/test/nativeInferenceEditFixtures';
import { emitProjectLikeCodePanel } from './emitProjectCode';
import { cloneGraphSnapshot } from './graphHistory';
configureNativeInventoryRuntime();
for (const language of ['cpp', 'rust', 'gdscript'] as const) for (const kind of ['wire', 'typedLocal'] as const) test(`native ${kind} dependency/history/recovery ${language}`, async () => {
  const fixture = nativeInferenceEditFixtures[language];
  const preview = await previewNativeScalarSourceGraphs(fixture[kind], language, { fileName: `wire.${fixture.extension}`, entryPolicy: 'library', localStatements: true, inferredLocals: true });
  expect(preview.diagnostics).toEqual([]);
  const project = normalizeProjectSnapshot(JSON.parse(JSON.stringify(preview.snapshot)))!;
  const before = JSON.stringify(project), tabId = project.functions[0].id, doc = project.documents[tabId];
  const definition = project.documents['main-graph'].nodes.find(node => node.data.kindId === 'function_implement')!;
  const entry = doc.nodes.find(node => node.data.kindId === 'function_entry')!;
  const first = doc.nodes.find(node => node.data.kindId === 'var_define' && node.data.properties?.name === 'first')!;
  const flag = (definition.data.properties!.nativeParameters as { id: string; name: string }[]).find(param => param.name === 'flag')!;
  const attempt = { source: entry.id, sourceHandle: flag.id, target: first.id, targetHandle: 'value' };
  let current = project;
  if (kind === 'typedLocal') {
    expect(evaluateWireConnection(attempt, doc.nodes, doc.edges).ok).toBe(false);
    const edit = transactNativeScalarLocal(project, first.id, { authoredType: 'bool' });
    const reconciled = reconcileNativeInferenceDocumentEdit({ ...project, ...edit }, tabId);
    expect(reconciled.diagnostics).toEqual([]);
    current = { ...project, ...reconciled };
    expect(current.documents[tabId].nodes.filter(node => node.data.kindId === 'var_define').map(node => node.data.properties!.nativeType)).toEqual(['bool', 'bool']);
    expect(() => analyzeNativeScalarFunctionGraph(definition.data, current.documents[tabId], language)).toThrow();
  }
  const wire = applyWireConnection(attempt, current.documents[tabId].nodes, current.documents[tabId].edges, 'native-edited-wire');
  expect('error' in wire).toBe(false); if ('error' in wire) throw new Error(wire.error);
  const edited = { ...current, documents: { ...current.documents, [tabId]: { ...current.documents[tabId], edges: wire.edges } } };
  expect(nativeInferenceEditRequiresProject(current.documents[tabId], edited.documents[tabId])).toBe(true);
  const reconciled = reconcileNativeInferenceDocumentEdit(edited, tabId);
  expect(reconciled.diagnostics).toEqual([]);
  const next = { ...edited, ...reconciled };
  expect(next.documents[tabId].nodes.filter(node => node.data.kindId === 'var_define').map(node => node.data.properties!.nativeType)).toEqual(['bool', 'bool']);
  expect(next.variables.every(variable => variable.typeRef?.kind === 'builtin' && variable.typeRef.id === 'data_boolean')).toBe(true);
  expect(() => emitProjectLikeCodePanel(next)).toThrow();
  // History carries the original graph AND index; a graph-only undo would leave
  // these Boolean symbol mirrors behind after restoring numeric declarations.
  const snapshot = cloneGraphSnapshot(doc.nodes, doc.edges, 'Edit wires', tabId, { ...project, activeGraphTab: tabId });
  expect(snapshot.project!.variables).toEqual(project.variables);
  expect(emitProjectLikeCodePanel({ ...project, ...snapshot.project }).files).toEqual(emitProjectLikeCodePanel(project).files);
  const signature = transactNativeScalarSignature(next, definition.id, editNativeScalarReturnType(definition.data, 'bool'));
  const final = normalizeProjectSnapshot(JSON.parse(JSON.stringify({ ...next, ...signature, ...reconcileNativeInferenceDocumentEdit({ ...next, ...signature }, tabId) })))!;
  expect(emitProjectLikeCodePanel(final).files[0].content).toContain(kind === 'wire' ? (language === 'cpp' ? 'auto first = flag' : language === 'rust' ? 'let first = flag' : 'var first := flag') : 'first');
  const missing = structuredClone(final); missing.documents[tabId].edges = missing.documents[tabId].edges.filter(edge => edge.target !== first.id || edge.targetHandle !== 'value');
  const rejected = reconcileNativeInferenceDocumentEdit(missing, tabId);
  expect(rejected.diagnostics.length).toBe(1); expect(rejected.documents).toBe(missing.documents); expect(rejected.variables).toBe(missing.variables);
  const layout = structuredClone(doc); layout.nodes[0].position.x += 10; layout.nodes[0].selected = true;
  expect(nativeInferenceEditRequiresProject(doc, layout)).toBe(false);
  const foreign = structuredClone(final); foreign.functions[0].overloads[0].graphTabId = 'foreign';
  expect(reconcileNativeInferenceDocumentEdit(foreign, tabId).diagnostics[0]).toContain('OWNER');
  expect(JSON.stringify(project)).toBe(before);
});
