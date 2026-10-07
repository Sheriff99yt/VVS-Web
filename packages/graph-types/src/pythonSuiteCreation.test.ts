import { expect, test } from 'bun:test';
import { initializePythonDocumentSuites } from './pythonSuiteCreation';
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
  expect(invalid.nodes).toEqual(doc.nodes); expect(invalid.edges).toEqual(doc.edges);
});
