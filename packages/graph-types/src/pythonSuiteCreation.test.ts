import { expect, test } from 'bun:test';
import { initializePythonDocumentSuites, createPythonNodeSuites } from './pythonSuiteCreation';
import { normalizeProjectSnapshot } from './snapshot';
import { analyzeProject } from './analyze';
import type { GraphDocument } from './symbols';
import saved from '../../source-import/test/source-pass-graphs.fixture.json';

function empty(): GraphDocument { return { nodes: [{ id: 'entry', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: { kindId: 'function_entry', label: 'Function', category: 'Events', inputs: [], outputs: [{ id: 'exec_out', label: '', type: 'execution' }], inlineValues: {} } }], edges: [] }; }

test('visible Python defaults are deterministic, immutable, once-only and preserve deliberate deletion', () => {
  const doc = empty(), before = structuredClone(doc);
  const next = initializePythonDocumentSuites(doc, 'python');
  expect(doc).toEqual(before); expect(next.nodes).toHaveLength(2); expect(next.edges).toHaveLength(1);
  expect(next.nodes[1].data.properties).toEqual({ sourcePassLanguage: 'python' });
  expect(initializePythonDocumentSuites(doc, 'python')).toEqual(next);
  expect(initializePythonDocumentSuites(next, 'python')).toBe(next);
  next.nodes = next.nodes.slice(0, 1); next.edges = [];
  expect(initializePythonDocumentSuites(next, 'python')).toBe(next);
});

test('source-owned missing bodies and foreign languages never receive migration statements', () => {
  const source = initializePythonDocumentSuites(empty(), 'python', true);
  expect(source.nodes).toHaveLength(1); expect(source.edges).toEqual([]); expect(source.metadata?.pythonSuiteVersion).toBe(1);
  for (const language of ['javascript', 'csharp', 'go', 'cpp', 'rust', 'gdscript', 'verse'] as const) { const doc = empty(); expect(initializePythonDocumentSuites(doc, language)).toBe(doc); }
  const project = normalizeProjectSnapshot(structuredClone(saved['py-empty']))!;
  const doc = project.documents[project.functions[0].id]; delete doc.metadata?.pythonSuiteVersion;
  doc.nodes = doc.nodes.filter(node => node.data.kindId === 'function_entry'); doc.edges = [];
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(loaded.documents[project.functions[0].id].nodes).toHaveLength(1);
  expect(analyzeProject(loaded).diagnostics.some(item => item.code === 'PYTHON_BODY_REQUIRED')).toBe(true);
});

test('current created body preserves deletion on load and unknown versions block', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-empty']))!;
  const bodyId = project.functions[0].id;
  project.documents[bodyId] = initializePythonDocumentSuites(empty(), 'python');
  project.documents[bodyId].nodes = project.documents[bodyId].nodes.slice(0, 1); project.documents[bodyId].edges = [];
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(reloaded.documents[bodyId].nodes).toHaveLength(1);
  expect(analyzeProject(reloaded).diagnostics.some(item => item.code === 'PYTHON_BODY_REQUIRED')).toBe(true);
  const unknown = JSON.parse(JSON.stringify(reloaded)); unknown.documents[bodyId].metadata.pythonSuiteVersion = 2;
  const future = normalizeProjectSnapshot(unknown)!;
  expect(future.documents[bodyId].metadata?.pythonSuiteVersion as number).toBe(2);
  expect(analyzeProject(future).diagnostics.some(item => item.code === 'PYTHON_SUITE_VERSION')).toBe(true);
});

test('initialization creates only unwired required control bodies and preserves authored routing', () => {
  const doc = empty(); doc.nodes[0].data.kindId = 'flow_branch'; doc.nodes[0].data.outputs = [{ id: 'true_exec', label: '', type: 'execution' }, { id: 'false_exec', label: '', type: 'execution' }];
  const next = initializePythonDocumentSuites(doc, 'python');
  expect(next.edges.map(edge => edge.sourceHandle)).toEqual(['true_exec']);
  doc.edges.push({ id: 'authored', source: 'entry', sourceHandle: 'true_exec', target: 'missing-route', targetHandle: 'in', data: { pinType: 'execution' } });
  const invalid = initializePythonDocumentSuites(doc, 'python');
  expect(invalid.nodes).toHaveLength(doc.nodes.length); expect(invalid.nodes[0].data.properties?.sourceSuiteLanguage).toBe('python'); expect(invalid.edges).toEqual(doc.edges);
});

test('new controls initialize only their own required suites inside an existing versioned document', () => {
  const original = initializePythonDocumentSuites(empty(), 'python');
  original.nodes = original.nodes.slice(0, 1); original.edges = [];
  for (const [kind, handles] of Object.entries({ flow_branch: ['true_exec'], flow_while: ['body_exec'], flow_for: ['body_exec'], flow_switch: ['case_0', 'case_1'], flow_try: ['try_exec', 'catch_exec'], event_define: ['exec_out'] })) {
    const node = { ...empty().nodes[0], id: 'created', data: { ...empty().nodes[0].data, kindId: kind, outputs: handles.map(id => ({ id, label: '', type: 'execution' as const })) } };
    const doc = { ...original, nodes: [...original.nodes, node] }, before = structuredClone(doc);
    const next = createPythonNodeSuites(doc, ['created'], 'python');
    expect(doc).toEqual(before);
    expect(next.nodes.filter(node => node.data.kindId === 'source_pass')).toHaveLength(handles.length);
    expect(next.edges.map(edge => edge.sourceHandle)).toEqual(handles);
    expect(next.edges.every(edge => edge.source === 'created')).toBe(true);
    expect(next.nodes[0]).toEqual(original.nodes[0]); // No recreation of the deliberately emptied old root.
    expect(next.metadata).toBe(doc.metadata);
    const deleted = { ...next, nodes: next.nodes.filter(node => node.data.kindId !== 'source_pass'), edges: [] };
    expect(createPythonNodeSuites(deleted, ['created'], 'python')).toEqual(deleted);
    expect(new Set(next.nodes.map(node => node.id)).size).toBe(next.nodes.length);
    for (const language of ['javascript', 'csharp', 'go', 'cpp', 'rust', 'gdscript', 'verse'] as const) expect(createPythonNodeSuites(doc, ['created'], language)).toBe(doc);
  }
});

test('created controls preserve pending authored wires and survive deletion without load repair', () => {
  const doc = empty(); doc.nodes[0].data.kindId = 'flow_branch'; doc.nodes[0].data.outputs = [{ id: 'true_exec', label: '', type: 'execution' }];
  doc.nodes.push({ ...empty().nodes[0], id: 'entry-visible-true_exec' });
  const next = createPythonNodeSuites(doc, ['entry'], 'python');
  expect(next.edges[0].target).toBe('entry-visible-true_exec-1');
  const project = normalizeProjectSnapshot(structuredClone(saved['py-empty']))!;
  const bodyId = project.functions[0].id;
  project.documents[bodyId] = { nodes: next.nodes.filter(node => node.data.kindId !== 'source_pass'), edges: [] };
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(analyzeProject(reloaded).diagnostics.some(item => item.code === 'SOURCE_SUITE_REQUIRED' && item.nodeId === 'entry')).toBe(true);
  expect(reloaded.documents[bodyId].nodes.some(node => node.data.kindId === 'source_pass')).toBe(false);
  reloaded.documents[bodyId].metadata = { moduleName: '', extendsType: '', description: '', targetLanguage: 'javascript' };
  expect(analyzeProject(reloaded).diagnostics.some(item => item.code === 'SOURCE_SUITE_LANGUAGE')).toBe(true);
  doc.edges.push({ id: 'pending', source: 'entry', sourceHandle: 'true_exec', target: 'entry-visible-true_exec', targetHandle: 'exec_in', data: { pinType: 'execution' } });
  expect(createPythonNodeSuites(doc, ['entry'], 'python').edges).toEqual(doc.edges);
});
