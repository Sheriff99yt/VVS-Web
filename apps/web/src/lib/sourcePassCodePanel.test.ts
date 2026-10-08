import { spawnSync } from 'node:child_process';
import { bootstrapClassHomeDocuments, insertClassDefineNode, insertImplementNodeForFunction } from './defineNodeSync';
import { expect, test } from 'bun:test';
import { createEmptyProjectSnapshot, createClassSymbol, createProgramEntryEvent, MAIN_GRAPH_CONTAINER_ID, createPythonNodeSuites, editSourcePassPlacement, normalizeProjectSnapshot } from '@vvs/graph-types';
import cases from '../../../../packages/source-import/test/source-pass-cases.json';
import saved from '../../../../packages/source-import/test/source-pass-graphs.fixture.json';
import { emitProjectLikeCodePanel } from './emitProjectCode';
import { createRerouteNode } from './graphWiring';
import { createFunctionGraph, functionBodyHasDefinition } from './graphDefaults';

for (const fixture of cases) test(`disk Pass owns its actual Code-panel line ${fixture.id}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[fixture.id as keyof typeof saved]))!;
  const result = emitProjectLikeCodePanel(project);
  const passes = Object.values(project.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'source_pass');
  expect(passes).toHaveLength(fixture.count);
  for (const pass of passes) {
    expect(result.sourceMap[pass.id]).toHaveLength(1);
    const span = result.sourceMap[pass.id]![0];
    expect(result.files[0].content.split('\n').slice(span.startLine - 1, span.endLine).join('\n').trim()).toBe('pass');
  }
  for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(result.files);
});

test('Python class Pass belongs to each actual class in one Code-panel module', () => {
  const first = normalizeProjectSnapshot(structuredClone(saved['py-class-empty']))!;
  const second = normalizeProjectSnapshot(structuredClone(saved['py-class-passes']))!;
  const cls = second.classes[0]; cls.id = 'second-class';
  first.classes.push(cls);
  const home = first.documents['main-graph'];
  const nodes = second.documents['main-graph'].nodes.map(node => {
    const copy = structuredClone(node); copy.id = 'second-' + copy.id;
    if (copy.data.kindId === 'class_define') { copy.data.properties!.symbolId = cls.id; copy.data.properties!.classId = cls.id; }
    if (copy.data.kindId === 'source_pass') copy.data.properties!.ownerClassId = cls.id;
    return copy;
  });
  const tail = home.nodes.at(-1)!;
  home.nodes.push(...nodes);
  home.edges.push(...second.documents['main-graph'].edges.map(edge => ({ ...edge, id: 'second-' + edge.id, source: 'second-' + edge.source, target: 'second-' + edge.target })));
  home.edges.push({ id: 'next-class', source: tail.id, sourceHandle: 'exec_out', target: nodes[0].id, targetHandle: 'exec_in', data: { pinType: 'execution' } });
  const result = emitProjectLikeCodePanel(first);
  expect(result.files).toHaveLength(1);
  expect(result.files[0].content).toContain('class Empty:\n    pass');
  expect(result.files[0].content).toContain('class Quiet:\n    pass\n    pass');
  for (const node of home.nodes.filter(node => node.data.kindId === 'source_pass')) expect(result.sourceMap[node.id]).toHaveLength(1);
  for (const node of home.nodes) { delete node.data.properties?.sourceClassOwnershipVersion; delete node.data.properties?.sourceClassLanguage; }
  const upgraded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(first)))!;
  expect(upgraded.documents['main-graph'].nodes.filter(node => node.data.kindId === 'class_define').every(node => node.data.properties?.sourceClassOwnershipVersion === 1)).toBe(true);
  expect(emitProjectLikeCodePanel(upgraded)).toEqual(result);
  first.documents = upgraded.documents;
  for (const node of first.documents['main-graph'].nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(first)))!).files).toEqual(result.files);
});

test('Python empty class saved deletion blocks canonical output after reload', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class-empty']))!;
  const home = project.documents['main-graph'];
  home.nodes = home.nodes.filter(node => node.data.kindId !== 'source_pass'); home.edges = [];
  for (const node of home.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(() => emitProjectLikeCodePanel(reloaded)).toThrow('PYTHON_CLASS_BODY_REQUIRED');
});


test('Pass placement edits block/save/reload and recover actual Code-panel ownership', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class-empty']))!;
  const home = project.documents['main-graph'], pass = home.nodes.find(node => node.data.kindId === 'source_pass')!;
  const original = emitProjectLikeCodePanel(project);
  project.documents['main-graph'] = editSourcePassPlacement(home, pass.id, 'python', 'main-graph', { placement: 'body' }, project.classes);
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(() => emitProjectLikeCodePanel(reloaded)).toThrow('SOURCE_PASS_PLACEMENT');
  reloaded.documents['main-graph'] = editSourcePassPlacement(reloaded.documents['main-graph'], pass.id, 'python', 'main-graph', { placement: 'class', ownerClassId: project.classes[0].id }, project.classes);
  for (const node of Object.values(reloaded.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  const result = emitProjectLikeCodePanel(reloaded);
  expect(result.files).toEqual(original.files); expect(result.sourceMap[pass.id]).toHaveLength(1);
});

for (const id of ['py-class-members', 'py-class-composed'] as const) test(`Class Pass and methods have distinct ordered canvas positions ${id}`, () => {
  const home = saved[id].documents['main-graph'];
  const members = home.nodes.filter(node => ['class_define', 'source_pass', 'function_implement'].includes(node.data.kindId));
  expect(new Set(members.map(node => `${node.position.x}:${node.position.y}`)).size).toBe(members.length);
  expect(members.every(node => node.position.y === 0)).toBe(true);
});

test('legacy Python class ownership preserves output/spans and blocks deleted method reload', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class']))!;
  const original = emitProjectLikeCodePanel(project);
  for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) {
    delete node.data.properties?.sourceClassOwnershipVersion;
    delete node.data.properties?.sourceClassLanguage;
    delete node.data.properties?.sourceBodyLanguage;
  }
  const upgraded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(emitProjectLikeCodePanel(upgraded)).toEqual(original);
  const fn = upgraded.functions[0], body = upgraded.documents[fn.id];
  body.nodes = body.nodes.filter(node => node.data.kindId === 'function_entry'); body.edges = [];
  for (const node of Object.values(upgraded.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceImport; delete node.data.properties?.sourceOrigin; }
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(upgraded)))!;
  expect(reloaded.documents[fn.id].nodes).toHaveLength(1);
  expect(() => emitProjectLikeCodePanel(reloaded)).toThrow('PYTHON_BODY_REQUIRED');
  const guarded = normalizeProjectSnapshot(structuredClone(saved['py-class-empty']))!;
  delete guarded.documents['main-graph'].nodes.find(node => node.data.kindId === 'class_define')!.data.properties?.sourceClassLanguage;
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(guarded)))!)).toThrow('SOURCE_CLASS_BODY_VERSION');
});

for (const id of ['py-empty', 'py-class'] as const) test(`actual routed body preserves Code-panel statements and blocks routing-only saved reload ${id}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[id]))!;
  const original = emitProjectLikeCodePanel(project), doc = project.documents[project.functions[0].id];
  const entry = doc.nodes.find(node => node.data.kindId === 'function_entry')!;
  const originalEdge = doc.edges.find(edge => edge.source === entry.id && edge.sourceHandle === 'exec_out')!;
  doc.nodes.push(createRerouteNode({ x: 300, y: 80 }, 'execution', 'body-route'));
  doc.edges = [...doc.edges.filter(edge => edge.id !== originalEdge.id), { ...originalEdge, target: 'body-route', targetHandle: 'in' }, { ...originalEdge, id: 'routed-body', source: 'body-route', sourceHandle: 'out' }];
  expect(emitProjectLikeCodePanel(project)).toEqual(original);
  for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toEqual(original);
  doc.edges = doc.edges.filter(edge => edge.id !== 'routed-body');
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toThrow('PYTHON_BODY_REQUIRED');
  doc.edges.push({ ...originalEdge, id: 'recovered-body', source: 'body-route', sourceHandle: 'out' });
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toEqual(original);
});

test('source-owned composed nested suite cannot replace removed statements with hidden Pass', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class-composed']))!;
  const original = emitProjectLikeCodePanel(project);
  const doc = Object.values(project.documents).find(doc => doc.nodes.some(node => node.data.kindId === 'flow_branch'))!;
  const branch = doc.nodes.find(node => node.data.kindId === 'flow_branch')!;
  const originalEdges = structuredClone(doc.edges);
  doc.edges = doc.edges.filter(edge => edge.source !== branch.id || edge.sourceHandle !== 'true_exec');
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toThrow('SOURCE_SUITE_REQUIRED');
  doc.edges = originalEdges;
  expect(emitProjectLikeCodePanel(project)).toEqual(original);
});

test('new Python function tabs have visible default Pass and reload cannot recreate a deleted default', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-empty']))!;
  const fn = project.functions[0];
  const home = project.documents['main-graph'];
  for (const node of home.nodes) { delete node.data.properties?.nativeSignatureLanguage; delete node.data.properties?.nativeParameters; delete node.data.properties?.sourceImport; delete node.data.properties?.sourceOrigin; }
  project.documents[fn.id] = createFunctionGraph(fn.name, { targetLanguage: 'python' }, { tabId: fn.id, functions: project.functions });
  const pass = project.documents[fn.id].nodes.find(node => node.data.kindId === 'source_pass')!;
  expect(pass).toBeDefined();
  const emitted = emitProjectLikeCodePanel(project);
  expect(emitted.sourceMap[pass.id]).toHaveLength(1);
  expect(emitted.files[0].content).toContain('pass');
  const doc = project.documents[fn.id]; doc.nodes = doc.nodes.filter(node => node.id !== pass.id); doc.edges = [];
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(reloaded.documents[fn.id].nodes.some(node => node.data.kindId === 'source_pass')).toBe(false);
  expect(() => emitProjectLikeCodePanel(reloaded)).toThrow('PYTHON_BODY_REQUIRED');
});

test('created nested Python control suites own Code-panel spans and saved deletion blocks without provenance', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class-composed']))!;
  const bodyId = Object.keys(project.documents).find(id => project.documents[id].nodes.some(node => node.data.kindId === 'flow_branch'))!;
  const doc = project.documents[bodyId], branch = doc.nodes.find(node => node.data.kindId === 'flow_branch')!;
  const oldTargets = new Set(doc.edges.filter(edge => edge.source === branch.id && edge.sourceHandle === 'true_exec').map(edge => edge.target));
  doc.edges = doc.edges.filter(edge => edge.source !== branch.id || edge.sourceHandle !== 'true_exec');
  doc.nodes = doc.nodes.filter(node => !oldTargets.has(node.id));
  project.documents[bodyId] = createPythonNodeSuites(doc, [branch.id], 'python');
  const created = project.documents[bodyId].nodes.find(node => node.id.startsWith(branch.id + '-visible-'))!;
  const result = emitProjectLikeCodePanel(project);
  expect(result.sourceMap[created.id]).toHaveLength(1);
  const span = result.sourceMap[created.id]![0];
  expect(result.files[0].content.split('\n').slice(span.startLine - 1, span.endLine).join('\n').trim()).toBe('pass');
  for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(result.files);
  const changed = project.documents[bodyId]; changed.nodes = changed.nodes.filter(node => node.id !== created.id); changed.edges = changed.edges.filter(edge => edge.target !== created.id && edge.source !== created.id);
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toThrow('SOURCE_SUITE_REQUIRED');
});

test('current Python blank project and additional class handlers own Code-panel Pass lines', () => {
  const project = createEmptyProjectSnapshot();
  const added = createClassSymbol('Added', { id: 'added', containerId: MAIN_GRAPH_CONTAINER_ID });
  const entry = createProgramEntryEvent({ id: 'added-start', classId: added.id });
  project.classes.push(added); project.events.push(entry);
  project.documents = bootstrapClassHomeDocuments(project.documents, added, entry, 'some-function', 'python');
  const result = emitProjectLikeCodePanel(project);
  const passes = project.documents[MAIN_GRAPH_CONTAINER_ID].nodes.filter(node => node.data.kindId === 'source_pass');
  expect(passes).toHaveLength(3); // Existing Start, new empty-class default and new Start.
  for (const pass of passes) expect(result.sourceMap[pass.id]).toHaveLength(1);
  const native = spawnSync('python', ['-X', 'utf8', '-c', 'import sys; assert sys.version_info[:2]==(3,11); compile(sys.stdin.read(), "current.py", "exec")'], { input: result.files[0].content, encoding: 'utf8' });
  expect(native.status, native.stderr).toBe(0);
  const doc = project.documents[MAIN_GRAPH_CONTAINER_ID]; doc.nodes = doc.nodes.filter(node => node.id !== passes[2].id); doc.edges = doc.edges.filter(edge => edge.target !== passes[2].id);
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toThrow('PYTHON_BODY_REQUIRED');
});

test('current Python empty class Declare has a visible class Pass and deletion blocks after reload', () => {
  const project = createEmptyProjectSnapshot(), cls = createClassSymbol('Empty', { id: 'empty', containerId: MAIN_GRAPH_CONTAINER_ID });
  project.classes.push(cls); project.documents = insertClassDefineNode(project.documents, cls, MAIN_GRAPH_CONTAINER_ID, 'python');
  const doc = project.documents[MAIN_GRAPH_CONTAINER_ID], pass = doc.nodes.find(node => node.data.properties?.ownerClassId === cls.id)!;
  const result = emitProjectLikeCodePanel(project);
  expect(result.sourceMap[pass.id]).toHaveLength(1);
  doc.nodes = doc.nodes.filter(node => node.id !== pass.id); doc.edges = doc.edges.filter(edge => edge.target !== pass.id);
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toThrow('PYTHON_CLASS_BODY_REQUIRED');
});

test('current Define/body transaction owns canonical output and missing/retargeted body reload stays blocked', () => {
  const project = createEmptyProjectSnapshot(), cls = project.classes[0];
  const fn = { kind: 'function' as const, id: 'created-method', name: 'created_method', classId: cls.id, binding: 'instance' as const, visibility: 'public' as const, overloads: [{ id: 'created-overload', graphTabId: 'created-body', parameters: [], returnType: 'void' }] };
  project.functions.push(fn);
  project.documents = insertImplementNodeForFunction(project.documents, cls, fn, 'unrelated', { targetLanguage: 'python' });
  const pass = project.documents['created-body'].nodes.find(node => node.data.kindId === 'source_pass')!;
  const result = emitProjectLikeCodePanel(project);
  expect(result.files[0].content).toContain('def created_method(');
  expect(result.sourceMap[pass.id]).toHaveLength(1);
  const native = spawnSync('python', ['-X', 'utf8', '-c', 'import sys; assert sys.version_info[:2]==(3,11); compile(sys.stdin.read(), "defined.py", "exec")'], { input: result.files[0].content, encoding: 'utf8' });
  expect(native.status, native.stderr).toBe(0);
  const removed = structuredClone(project); delete removed.documents['created-body'];
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(removed)))!;
  expect(functionBodyHasDefinition(reloaded.documents, reloaded.functions, 'created-body')).toBe(true);
  expect(() => emitProjectLikeCodePanel(reloaded)).toThrow('FUNCTION_BODY_REQUIRED');
  const foreign = structuredClone(project); foreign.documents['created-body'].metadata!.targetLanguage = 'javascript';
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(foreign)))!)).toThrow('FUNCTION_BODY_LANGUAGE');
  const unbound = structuredClone(project), entry = unbound.documents['created-body'].nodes.find(node => node.data.kindId === 'function_entry')!;
  entry.data.graphBinding!.symbolId = 'foreign';
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(unbound)))!)).toThrow('FUNCTION_BODY_OWNER');
});
