import { expect, test } from 'bun:test';
import { createNativeControlNodes, resolveNativeControlOwner } from './nativeControlCreation';
import { analyzeNativeScalarFunctionGraph } from './nativeScalarFunctionGraphs';
import { analyzeProject } from './analyze';
import { normalizeProjectSnapshot } from './snapshot';
import type { GraphNode } from './nodes';
import type { NativeScalarLanguage } from './nativeScalarContracts';
import { nativeControlProjectFixture } from '../../transpiler/test/nativeControlFixtures';

const languages = ['cpp', 'rust', 'gdscript'] as const;
function draft(language: NativeScalarLanguage, unit = true, condition = true) {
  const project = nativeControlProjectFixture(language, unit ? 'unit-empty' : 'all-return');
  const body = project.documents.sample, entry = body.nodes.find(node => node.data.kindId === 'function_entry')!;
  const template = body.nodes.find(node => node.data.kindId === 'flow_branch')!;
  const created: GraphNode = { ...structuredClone(template), id: 'created', position: { x: 300, y: 160 },
    data: { ...structuredClone(template.data), properties: { authorOption: 'keep' }, inlineValues: { condition: true } } };
  body.nodes = [entry, created];
  body.edges = [{ id: 'entry-created', source: entry.id, sourceHandle: 'exec_out', target: created.id, targetHandle: 'exec_in', data: { pinType: 'execution' } }];
  if (condition) body.edges.push({ id: 'flag-created', source: entry.id, sourceHandle: 'flag', target: created.id, targetHandle: 'condition', data: { pinType: 'data_boolean' } });
  return { project, created, input: { doc: body, currentTabId: 'sample', createdNodeIds: [created.id], language, functions: project.functions, documents: project.documents } };
}

for (const language of languages) test(`native created controls: ${language} actual body ownership and visible unit arms`, () => {
  const { project, created, input } = draft(language), before = structuredClone(project);
  const next = createNativeControlNodes(input);
  expect(project).toEqual(before);
  const branch = next.nodes.find(node => node.id === created.id)!;
  expect(branch.data.properties).toEqual({ authorOption: 'keep', nativeControlLanguage: language, nativeOwnerId: 'sample', nativeControlCreationVersion: 1, nativeControlStyle: 'statement', nativeHasAlternative: true });
  expect(branch.data.inlineValues).toEqual({});
  expect(branch.data.inputs.find(pin => pin.id === 'condition')?.required).toBe(true);
  const scopes = next.nodes.filter(node => node.data.kindId === 'native_scope');
  expect(scopes).toHaveLength(2);
  expect(scopes.every(node => node.data.properties?.nativeScopeStyle === (language === 'gdscript' ? 'suite' : 'block') && node.data.properties?.nativeScopeTail === false)).toBe(true);
  expect(next.nodes.filter(node => node.data.kindId === 'flow_return')).toEqual([]);
  expect(next.nodes.filter(node => node.data.kindId === 'source_pass')).toHaveLength(language === 'gdscript' ? 2 : 0);
  const changed = { ...project, documents: { ...project.documents, sample: next } };
  expect(analyzeProject(changed).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(changed)))!.documents.sample;
  expect(loaded.nodes.map(node => node.id)).toEqual(next.nodes.map(node => node.id));
  expect(loaded.edges).toEqual(next.edges);
  for (const node of next.nodes) {
    const saved = loaded.nodes.find(candidate => candidate.id === node.id)!;
    expect(saved.data.properties).toEqual(node.data.properties);
    expect(saved.data.inputs).toEqual(node.data.inputs);
    expect(saved.data.outputs).toEqual(node.data.outputs);
    expect(saved.data.inlineValues).toEqual(node.data.inlineValues);
  }
  expect(createNativeControlNodes({ ...input, doc: next })).toBe(next);
});

for (const language of languages) test(`native created controls: ${language} unknown persisted creation versions stay blocking without body repair`, () => {
  const { project, input } = draft(language);
  const next = createNativeControlNodes(input);
  next.nodes.find(node => node.id === 'created')!.data.properties!.nativeControlCreationVersion = 2;
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify({ ...project, documents: { ...project.documents, sample: next } })))!;
  expect(analyzeProject(loaded).diagnostics.some(item => item.code === 'NATIVE_CONTROL_OWNER' && item.level === 'error')).toBe(true);
  expect(createNativeControlNodes({ ...input, doc: loaded.documents.sample, documents: loaded.documents })).toBe(loaded.documents.sample);
  expect(loaded.documents.sample.nodes.find(node => node.id === 'created')!.data.properties!.nativeControlCreationVersion).toBe(2);
});

for (const language of languages) test(`native created controls: ${language} drafts retain required conditions and nonunit completion errors`, () => {
  const missingCondition = draft(language, true, false), next = createNativeControlNodes(missingCondition.input);
  expect(next.nodes.find(node => node.id === 'created')!.data.inlineValues).toEqual({});
  expect(next.edges.some(edge => edge.targetHandle === 'condition')).toBe(false);
  expect(() => analyzeNativeScalarFunctionGraph(missingCondition.project.documents['main-graph'].nodes[0].data, next, language)).toThrow('CONTROL_CONDITION_VALUE');
  const missingReturn = draft(language, false), unfinished = createNativeControlNodes(missingReturn.input);
  expect(unfinished.nodes.some(node => node.data.kindId === 'flow_return')).toBe(false);
  expect(() => analyzeNativeScalarFunctionGraph(missingReturn.project.documents['main-graph'].nodes[0].data, unfinished, language)).toThrow('CONTROL_BODY_OWNERSHIP');
});

for (const language of languages) test(`native created controls: ${language} deliberate saved arm deletion never creates replacement bodies`, () => {
  const { project, input } = draft(language), next = createNativeControlNodes(input);
  const removed = new Set(next.nodes.filter(node => ['native_scope', 'source_pass'].includes(String(node.data.kindId))).map(node => node.id));
  const deleted = { ...next, nodes: next.nodes.filter(node => !removed.has(node.id)), edges: next.edges.filter(edge => !removed.has(edge.source) && !removed.has(edge.target)) };
  expect(createNativeControlNodes({ ...input, doc: deleted })).toBe(deleted);
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify({ ...project, documents: { ...project.documents, sample: deleted } })))!;
  expect(loaded.documents.sample.nodes).toHaveLength(2);
  expect(analyzeProject(loaded).diagnostics.some(item => item.level === 'error' && item.code === 'NATIVE_SCALAR_FUNCTION_BODY')).toBe(true);
});

for (const language of languages) test(`native created controls: ${language} existing pending wires and options remain authored`, () => {
  const { input } = draft(language);
  input.doc.nodes[1].data.properties = { authorOption: 'keep', nativeControlStyle: 'statement', nativeHasAlternative: false };
  const authored = { id: 'pending', source: 'created', sourceHandle: 'true_exec', target: 'missing-authored-target', targetHandle: 'exec_in', data: { pinType: 'execution' as const }, selected: true };
  input.doc.edges.push(authored);
  const next = createNativeControlNodes(input);
  expect(next.edges.find(edge => edge.id === authored.id)).toBe(authored);
  expect(next.nodes.filter(node => node.data.kindId === 'native_scope')).toEqual([]);
  expect(next.nodes[1].data.properties?.nativeHasAlternative).toBe(false);
  expect(next.nodes[1].data.properties?.authorOption).toBe('keep');
  expect(next.nodes[0]).toBe(input.doc.nodes[0]);
});

for (const language of languages) test(`native created controls: ${language} deterministic allocation avoids every document node and edge ID`, () => {
  const { input } = draft(language);
  input.documents['main-graph'].nodes.push({ id: 'created-native-true_exec', type: 'vvs_comment_node', position: { x: 0, y: 0 }, data: { label: 'Reserved', category: 'Comment', inputs: [], outputs: [], inlineValues: {} } });
  input.documents['main-graph'].edges.push({ id: 'created-native-false_exec', source: 'external', target: 'external', data: { pinType: 'execution' } });
  const next = createNativeControlNodes(input);
  expect(next.nodes.some(node => node.id === 'created-native-true_exec-1')).toBe(true);
  expect(next.nodes.some(node => node.id === 'created-native-false_exec-1')).toBe(true);
  expect(new Set(next.nodes.map(node => node.id)).size).toBe(next.nodes.length);
  expect(new Set(next.edges.map(edge => edge.id)).size).toBe(next.edges.length);
  expect(createNativeControlNodes(input)).toEqual(next);
});

test('native created controls: creation IDs do not authorize rewriting an older or source-owned control', () => {
  const { input } = draft('gdscript');
  const older = { ...structuredClone(input.doc.nodes[1]), id: 'older', data: { ...structuredClone(input.doc.nodes[1].data), properties: { nativeControlLanguage: 'gdscript', nativeOwnerId: 'sample', nativeControlStyle: 'statement', nativeHasAlternative: true, nativeControlCreationVersion: 1 } } };
  const imported = { ...structuredClone(older), id: 'imported', data: { ...structuredClone(older.data), properties: { ...older.data.properties, nativeControlCreationVersion: undefined, sourceOrigin: { file: 'source.gd' } } } };
  input.doc.nodes.push(older, imported);
  const next = createNativeControlNodes({ ...input, createdNodeIds: ['created', 'older', 'imported'] });
  expect(next.nodes.find(node => node.id === 'older')).toBe(older);
  expect(next.nodes.find(node => node.id === 'imported')).toBe(imported);
  expect(next.edges.filter(edge => ['older', 'imported'].includes(edge.source))).toEqual([]);
});

for (const language of languages) for (const corruption of ['supplied owner', 'entry', 'function', 'overload', 'definition', 'target'] as const) test(`native created controls reject ${language} foreign ${corruption}`, () => {
  const { input } = draft(language);
  if (corruption === 'supplied owner') input.doc.nodes[1].data.properties!.nativeOwnerId = 'foreign';
  if (corruption === 'entry') input.doc.nodes[0].data.graphBinding!.symbolId = 'foreign';
  if (corruption === 'function') input.functions[0].binding = 'instance';
  if (corruption === 'overload') input.functions[0].overloads[0].graphTabId = 'other-body';
  if (corruption === 'definition') input.documents['main-graph'].nodes = [];
  if (corruption === 'target') input.doc.metadata = { ...input.doc.metadata!, targetLanguage: 'go' };
  const before = structuredClone(input.doc);
  expect(() => createNativeControlNodes(input)).toThrow();
  expect(input.doc).toEqual(before);
});

test('native created controls resolve actual owners and leave ordinary/foreign-language Branch nodes alone', () => {
  const { input } = draft('cpp');
  expect(resolveNativeControlOwner(input)!.ownerId).toBe('sample');
  for (const language of ['python', 'javascript', 'csharp', 'go', 'verse'] as const) expect(createNativeControlNodes({ ...input, language })).toBe(input.doc);
  delete input.doc.nodes[0].data.properties!.nativeSignatureLanguage;
  expect(resolveNativeControlOwner(input)).toBeUndefined();
  expect(createNativeControlNodes(input)).toBe(input.doc);
});

for (const kind of ['native_scope', 'native_empty'] as const) test(`native created controls: C++ standalone ${kind} retains its actual empty construct`, () => {
  const { project, input } = draft('cpp');
  const node = input.doc.nodes[1];
  node.data.kindId = kind; node.data.inputs = [{ id: 'exec_in', label: '', type: 'execution' }];
  node.data.outputs = [...(kind === 'native_scope' ? [{ id: 'body_exec', label: 'Body', type: 'execution' as const }] : []), { id: 'exec_out', label: '', type: 'execution' }];
  node.data.inlineValues = {};
  input.doc.edges = input.doc.edges.filter(edge => edge.targetHandle !== 'condition');
  const next = createNativeControlNodes(input);
  expect(next.nodes).toHaveLength(2); expect(next.edges).toEqual(input.doc.edges);
  expect(analyzeNativeScalarFunctionGraph(project.documents['main-graph'].nodes[0].data, next, 'cpp').statementIds).toEqual(['created']);
});

for (const language of languages) test(`native created controls: ${language} unsupported Scope/Empty contexts reject without mutations`, () => {
  const { input } = draft(language);
  input.doc.nodes[1].data.kindId = language === 'cpp' ? 'native_scope' : language === 'rust' ? 'native_empty' : 'native_scope';
  if (language === 'cpp') input.doc.nodes[1].data.properties!.nativeScopeStyle = 'embedded';
  const before = structuredClone(input.doc);
  expect(() => createNativeControlNodes(input)).toThrow();
  expect(input.doc).toEqual(before);
});

test('native created controls: an explicitly new GDScript arm Scope gets one visible Pass and preserves pending bodies', () => {
  const project = nativeControlProjectFixture('gdscript', 'unit-empty'), doc = project.documents.sample;
  const scope = doc.nodes.find(node => node.id === 'left')!;
  doc.nodes = doc.nodes.filter(node => node.id !== 'empty'); doc.edges = doc.edges.filter(edge => edge.target !== 'empty');
  scope.data.properties = { nativeScopeStyle: 'suite' };
  const input = { doc, currentTabId: 'sample', createdNodeIds: ['left'], language: 'gdscript' as const, functions: project.functions, documents: project.documents };
  const next = createNativeControlNodes(input);
  expect(next.nodes.filter(node => node.data.kindId === 'source_pass')).toHaveLength(1);
  expect(analyzeNativeScalarFunctionGraph(project.documents['main-graph'].nodes[0].data, next, 'gdscript').statementIds).toContain('left-native-pass');
  doc.edges.push({ id: 'body-authored', source: 'left', sourceHandle: 'body_exec', target: 'authored-missing', targetHandle: 'exec_in', data: { pinType: 'execution' } });
  expect(createNativeControlNodes(input).nodes.some(node => node.id === 'left-native-pass')).toBe(false);
});

test('native created controls: Rust tail Branch creation seeds both actual arm tail contexts', () => {
  const { project, input } = draft('rust');
  input.doc.nodes[1].data.properties!.nativeControlStyle = 'rust-tail';
  const next = createNativeControlNodes(input);
  expect(next.nodes.filter(node => node.data.kindId === 'native_scope').map(node => node.data.properties!.nativeScopeTail)).toEqual([true, true]);
  expect(analyzeProject({ ...project, documents: { ...project.documents, sample: next } }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
});
