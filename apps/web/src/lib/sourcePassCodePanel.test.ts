import { expect, test } from 'bun:test';
import { normalizeProjectSnapshot } from '@vvs/graph-types';
import cases from '../../../../packages/source-import/test/source-pass-cases.json';
import saved from '../../../../packages/source-import/test/source-pass-graphs.fixture.json';
import { emitProjectLikeCodePanel } from './emitProjectCode';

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
  for (const node of home.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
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
