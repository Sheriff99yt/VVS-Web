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
