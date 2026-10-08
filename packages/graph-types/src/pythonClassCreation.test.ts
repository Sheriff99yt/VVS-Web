import { expect, test } from 'bun:test';
import { analyzeProject } from './analyze';
import { createEmptyProjectSnapshot, normalizeProjectSnapshot, createClassHomeBootstrap } from './snapshot';
import { createPythonClassSuite } from './pythonClassCreation';
import { createClassSymbol, MAIN_GRAPH_CONTAINER_ID } from './symbols';

test('new Python project Start owns a visible body and class ownership survives deletion/reload', () => {
  const snapshot = createEmptyProjectSnapshot(), doc = snapshot.documents[MAIN_GRAPH_CONTAINER_ID];
  const pass = doc.nodes.find(node => node.data.kindId === 'source_pass')!;
  expect(pass).toBeDefined(); expect(doc.edges.some(edge => edge.target === pass.id)).toBe(true);
  expect(analyzeProject(snapshot).ok).toBe(true);
  doc.nodes = doc.nodes.filter(node => node.id !== pass.id); doc.edges = doc.edges.filter(edge => edge.target !== pass.id);
  for (const node of doc.nodes) delete node.data.properties?.sourceSuiteLanguage;
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(snapshot)))!;
  expect(reloaded.documents[MAIN_GRAPH_CONTAINER_ID].nodes.some(node => node.data.kindId === 'source_pass')).toBe(false);
  expect(analyzeProject(reloaded).diagnostics.some(item => item.code === 'PYTHON_BODY_REQUIRED')).toBe(true);
});

test('current bootstrap contexts retain native body rules across all eight languages', () => {
  const cls = createClassSymbol('Current', { id: 'current', containerId: MAIN_GRAPH_CONTAINER_ID });
  for (const language of ['python', 'javascript', 'csharp', 'go', 'cpp', 'rust', 'gdscript', 'verse'] as const) {
    const { document } = createClassHomeBootstrap(cls, undefined, language);
    expect(document.nodes.filter(node => node.data.kindId === 'source_pass')).toHaveLength(['python', 'gdscript'].includes(language) ? 1 : 0);
    expect(document.nodes.find(node => node.data.kindId === 'class_define')?.data.properties?.sourceClassLanguage).toBe(['python', 'gdscript'].includes(language) ? language : undefined);
    expect(createEmptyProjectSnapshot(language).targetLanguage).toBe(language);
  }
});

test('fresh empty class owns an explicit class Pass once, without overwriting malformed wiring', () => {
  const cls = createClassSymbol('Empty', { id: 'empty', containerId: MAIN_GRAPH_CONTAINER_ID });
  const { document } = createClassHomeBootstrap(cls);
  document.nodes = document.nodes.filter(node => node.data.kindId === 'class_define'); document.edges = [];
  const before = structuredClone(document), owner = document.nodes[0];
  const next = createPythonClassSuite(document, owner.id, cls, 'python');
  expect(document).toEqual(before);
  const pass = next.nodes.find(node => node.data.kindId === 'source_pass')!;
  expect(pass.data.properties).toEqual({ sourcePassLanguage: 'python', sourcePassPlacement: 'class', ownerClassId: cls.id });
  expect(next.edges).toHaveLength(1);
  next.nodes = next.nodes.filter(node => node.id !== pass.id); next.edges = [];
  expect(createPythonClassSuite(next, owner.id, cls, 'python')).toBe(next);
  document.edges.push({ id: 'bad', source: owner.id, target: 'missing', sourceHandle: 'exec_out', targetHandle: 'exec_in', data: { pinType: 'execution' } });
  const invalid = createPythonClassSuite(document, owner.id, cls, 'python');
  expect(invalid.nodes).toHaveLength(1); expect(invalid.edges).toEqual(document.edges);
});
