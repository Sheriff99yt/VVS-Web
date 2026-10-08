import { expect, test } from 'bun:test';
import { analyzeProject } from './analyze';
import { createEmptyProjectSnapshot, normalizeProjectSnapshot } from './snapshot';
import { createPythonNodeSuites, initializePythonDocumentSuites } from './pythonSuiteCreation';
import { createPythonClassSuite } from './pythonClassCreation';
import { MAIN_GRAPH_CONTAINER_ID, type GraphDocument } from './symbols';

test('GDScript controls receive native visible defaults once and preserve invalid wires', () => {
  for (const [kind, handles] of Object.entries({ function_entry: ['exec_out'], event_define: ['exec_out'], flow_branch: ['true_exec'], flow_for: ['body_exec'], flow_foreach: ['body_exec'], flow_while: ['body_exec'], flow_switch: ['case_0', 'case_1'] })) {
    const doc: GraphDocument = { nodes: [{ id: 'created', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: { kindId: kind, label: kind, category: 'Flow Control', inputs: [], outputs: handles.map(id => ({ id, label: '', type: 'execution' })), inlineValues: {} } }], edges: [] };
    const before = structuredClone(doc), next = initializePythonDocumentSuites(doc, 'gdscript');
    expect(doc).toEqual(before); expect(next.metadata?.gdscriptSuiteVersion).toBe(1);
    expect(next.edges.map(edge => edge.sourceHandle)).toEqual(handles);
    expect(next.nodes.filter(node => node.data.kindId === 'source_pass').every(node => node.data.properties?.sourcePassLanguage === 'gdscript')).toBe(true);
    const deleted = { ...next, nodes: next.nodes.filter(node => node.data.kindId !== 'source_pass'), edges: [] };
    expect(initializePythonDocumentSuites(deleted, 'gdscript')).toBe(deleted);
    expect(createPythonNodeSuites(deleted, ['created'], 'gdscript')).toEqual(deleted);
    doc.edges = [{ id: 'bad', source: 'created', sourceHandle: handles[0], target: 'missing', targetHandle: 'exec_in', data: { pinType: 'execution' } }];
    expect(createPythonNodeSuites(doc, ['created'], 'gdscript').edges[0]).toEqual(doc.edges[0]);
  }
});

test('GDScript inner-class deletion, root emptiness, context and version guards survive reload', () => {
  const project = createEmptyProjectSnapshot('gdscript'), cls = project.classes[0];
  const home = project.documents[MAIN_GRAPH_CONTAINER_ID], owner = home.nodes.find(node => node.data.kindId === 'class_define')!;
  home.nodes = [owner]; home.edges = []; project.events = [];
  delete owner.data.properties!.sourceClassOwnershipVersion; delete owner.data.properties!.sourceClassLanguage;
  project.documents[MAIN_GRAPH_CONTAINER_ID] = createPythonClassSuite(home, owner.id, cls, 'gdscript');
  expect(analyzeProject(project).ok).toBe(true);
  const guarded = project.documents[MAIN_GRAPH_CONTAINER_ID]; guarded.nodes = guarded.nodes.filter(node => node.data.kindId !== 'source_pass'); guarded.edges = [];
  let loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(analyzeProject(loaded).diagnostics.some(item => item.code === 'GDSCRIPT_CLASS_BODY_REQUIRED')).toBe(true);
  expect(loaded.documents[MAIN_GRAPH_CONTAINER_ID].nodes).toHaveLength(1);
  guarded.nodes[0].data.properties!.gdscriptClassContext = 'script';
  loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(analyzeProject(loaded).ok).toBe(true);
  guarded.nodes[0].data.properties!.gdscriptClassContext = 'unknown';
  expect(analyzeProject(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).diagnostics.some(item => item.code === 'GDSCRIPT_CLASS_CONTEXT')).toBe(true);
  guarded.nodes[0].data.properties!.gdscriptClassContext = 'script';
  guarded.metadata = { moduleName: '', extendsType: '', description: '', gdscriptSuiteVersion: 2 as 1 };
  expect(analyzeProject(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).diagnostics.some(item => item.code === 'GDSCRIPT_SUITE_VERSION')).toBe(true);
});

test('GDScript borrowed Try receives no native creation defaults', () => {
  const doc: GraphDocument = { nodes: [{ id: 'try', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: { kindId: 'flow_try', label: 'Try', category: 'Flow Control', inputs: [], outputs: ['try_exec', 'catch_exec'].map(id => ({ id, label: '', type: 'execution' })), inlineValues: {} } }], edges: [] };
  expect(createPythonNodeSuites(doc, ['try'], 'gdscript')).toEqual(doc);
});
