import { expect, test } from 'bun:test';
import { applyFunctionReturnBinding, normalizeProjectSnapshot } from '@vvs/graph-types';
import { acceptSourceReimport, reviewSourceReimport } from '@vvs/source-import/validation';
import saved from '../../../../packages/source-import/test/function-ending-graphs.fixture.json';
import cases from '../../../../packages/source-import/test/function-ending-cases.json';
import { emitProjectLikeCodePanel } from './emitProjectCode';

for (const fixture of cases) test(`disk Code panel owns actual endings ${fixture.id}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[fixture.id as keyof typeof saved]))!;
  const before = emitProjectLikeCodePanel(project);
  const nodes = Object.values(project.documents).flatMap(doc => doc.nodes);
  for (const ret of nodes.filter(node => node.data.kindId === 'flow_return')) {
    expect(before.sourceMap[ret.id]).toHaveLength(1);
    if (ret.data.properties?.sourceReturnForm === 'bare') {
      const span = before.sourceMap[ret.id]![0];
      expect(before.files[0].content.split('\n').slice(span.startLine - 1, span.endLine).join('\n').trim()).toBe(fixture.language === 'python' ? 'return' : 'return;');
    }
  }
  for (const node of nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(before.files);
});

for (const language of ['javascript', 'python'] as const) test(`edited ending graph preserves both reimport choices ${language}`, async () => {
  const fixture = cases.find(item => item.id === (language === 'javascript' ? 'js-bare' : 'py-bare'))!;
  const project = normalizeProjectSnapshot(structuredClone(saved[fixture.id as keyof typeof saved]))!;
  const doc = project.documents[project.functions[0].id], ret = doc.nodes.find(node => node.data.kindId === 'flow_return')!;
  doc.nodes.push({ id: 'authored-comment', type: 'vvs_comment_node', position: { x: 0, y: -80 }, data: { label: 'Comment', category: 'Comment', inputs: [], outputs: [], inlineValues: {}, properties: { commentMemberIds: [ret.id], commentText: 'graph ending edit' } } });
  if (language === 'python') {
    delete ret.data.properties!.sourceReturnForm; delete ret.data.properties!.sourceReturnLanguage;
    ret.data = applyFunctionReturnBinding(ret.data, project.functions[0]);
    ret.data.inlineValues[ret.data.inputs.find(pin => pin.type !== 'execution')!.id] = 1;
  }
  const incoming = fixture.source.replace('done', 'incomingDone'), file = 'endings.' + (language === 'python' ? 'py' : 'js');
  const review = await reviewSourceReimport(project, incoming, file);
  expect(review.diagnostics).toEqual([]); expect(review.conflicts).toHaveLength(1);
  expect(emitProjectLikeCodePanel(acceptSourceReimport(review, project, incoming, 'keep-graph')).files[0].content).toContain('graph ending edit');
  const replaced = acceptSourceReimport(review, project, incoming, 'use-source');
  expect(emitProjectLikeCodePanel(replaced).files[0].content).toContain('incomingDone');
  expect(Object.values(replaced.documents).flatMap(body => body.nodes).filter(node => node.data.kindId === 'flow_return')).toHaveLength(1);
});
