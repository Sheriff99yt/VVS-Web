import { expect, test } from 'bun:test';
import saved from '../../source-import/test/source-pass-graphs.fixture.json';
import { editSourcePassPlacement } from './sourcePassPlacement';
import { analyzeProject } from './analyze';
import { normalizeProjectSnapshot } from './snapshot';

for (const id of ['py-class-empty', 'py-class-members'] as const) test(`Pass placement preserves saved graph and authored wires ${id}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[id]))!;
  const home = project.documents['main-graph'], pass = home.nodes.find(node => node.data.kindId === 'source_pass')!;
  const original = JSON.stringify(project);
  const body = editSourcePassPlacement(home, pass.id, 'python', 'main-graph', { placement: 'body' }, project.classes);
  expect(JSON.stringify(project)).toBe(original); expect(body.edges).toEqual(home.edges);
  expect(body.nodes.find(node => node.id === pass.id)!.data.properties?.ownerClassId).toBeUndefined();
  project.documents['main-graph'] = body;
  expect(analyzeProject(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).diagnostics.some(item => item.code === 'SOURCE_PASS_PLACEMENT')).toBe(true);
  project.documents['main-graph'] = editSourcePassPlacement(body, pass.id, 'python', 'main-graph', { placement: 'class', ownerClassId: project.classes[0].id }, project.classes);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  expect(project.documents['main-graph'].nodes.find(node => node.id === pass.id)!.position).toEqual(pass.position);
});

test('Pass scope transaction rejects foreign targets/owners/payload without mutation', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class-empty']))!;
  const home = project.documents['main-graph'], pass = home.nodes.find(node => node.data.kindId === 'source_pass')!;
  const original = JSON.stringify(project);
  for (const language of ['javascript', 'csharp', 'go', 'cpp', 'rust', 'verse', 'gdscript'] as const) expect(() => editSourcePassPlacement(home, pass.id, language, 'main-graph', { placement: 'class', ownerClassId: project.classes[0].id }, project.classes)).toThrow();
  expect(() => editSourcePassPlacement(home, pass.id, 'python', 'wrong-tab', { placement: 'class', ownerClassId: project.classes[0].id }, project.classes)).toThrow();
  expect(() => editSourcePassPlacement(home, pass.id, 'python', 'main-graph', { placement: 'class', ownerClassId: 'missing' }, project.classes)).toThrow();
  const offCanvas = { ...home, nodes: home.nodes.filter(node => node.data.kindId !== 'class_define') };
  expect(() => editSourcePassPlacement(offCanvas, pass.id, 'python', 'main-graph', { placement: 'class', ownerClassId: project.classes[0].id }, project.classes)).toThrow();
  for (const mutation of ['value', 'pin', 'wire', 'binding']) {
    const doc = structuredClone(home), node = doc.nodes.find(node => node.id === pass.id)!;
    if (mutation === 'value') node.data.inlineValues.value = 0;
    if (mutation === 'pin') node.data.inputs.push({ id: 'value', label: 'Value', type: 'data_any' });
    if (mutation === 'wire') doc.edges.find(edge => edge.target === pass.id)!.data!.pinType = 'data_number';
    if (mutation === 'binding') node.data.graphBinding = { kind: 'variable_ref', symbolId: 'foreign' };
    const before = JSON.stringify(doc);
    expect(() => editSourcePassPlacement(doc, pass.id, 'python', 'main-graph', { placement: 'body' }, project.classes)).toThrow();
    expect(JSON.stringify(doc)).toBe(before);
  }
  expect(JSON.stringify(project)).toBe(original);
});

test('GDScript native body placement retains its actual execution sequence', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['gd-ordered']))!;
  const fn = project.functions[0], doc = project.documents[fn.id], pass = doc.nodes.find(node => node.data.kindId === 'source_pass')!;
  const body = editSourcePassPlacement(doc, pass.id, 'gdscript', fn.id, { placement: 'body' }, project.classes);
  expect(body).toEqual(doc);
  expect(() => editSourcePassPlacement(doc, pass.id, 'gdscript', fn.id, { placement: 'class', ownerClassId: project.classes[0].id }, project.classes)).toThrow();
  project.documents[fn.id] = body;
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
});
