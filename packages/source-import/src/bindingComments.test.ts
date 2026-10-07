import { expect, test } from 'bun:test';
import { parse } from 'acorn';
import cases from '../test/binding-comment-cases.json';
import saved from '../test/binding-comment-graphs.fixture.json';
import { previewJavaScriptImport } from './parser';
import { reviewSourceImportGraph, acceptSourceImportReview, reviewSourceReimport, acceptSourceReimport } from './validation';

for (const fixture of cases) test(`binding comment receipt/native AST/persistence/reimport ${fixture.id}`, async () => {
  const preview = await previewJavaScriptImport(fixture.source);
  const review = reviewSourceImportGraph(preview, preview.regions.find(region => region.kind === 'candidate')!, 'comments.js', false, 'library');
  expect(review.diagnostics).toEqual([]);
  const normalize = (source: string) => JSON.stringify(parse(source, { ecmaVersion: 2022, sourceType: 'module' }), (key, value) => ['start', 'end', 'raw'].includes(key) ? undefined : Array.isArray(value) ? value.filter(item => item?.type !== 'EmptyStatement') : value);
  expect(normalize(review.generated)).toBe(normalize(fixture.source));
  const project = await acceptSourceImportReview(review, fixture.source, 'comments.js', false, 'library');
  expect(project.documents).toEqual(saved[fixture.id as keyof typeof saved].documents);
  const comment = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.type === 'vvs_comment_node')!;
  comment.data.properties!.commentText = 'graph comment edit\nstill an explanation';
  const same = await reviewSourceReimport(project, fixture.source, 'comments.js');
  expect(same.diagnostics).toEqual([]); expect(same.conflicts).toEqual([]);
  expect(acceptSourceReimport(same, project, fixture.source).documents).toEqual(project.documents);
  const incoming = fixture.source.replace(fixture.texts[0], 'source comment edit\nsource explanation');
  const changed = await reviewSourceReimport(project, incoming, 'comments.js');
  expect(changed.diagnostics).toEqual([]); expect(changed.conflicts).toHaveLength(1);
  expect(acceptSourceReimport(changed, project, incoming, 'keep-graph').documents).toEqual(project.documents);
  const replaced = acceptSourceReimport(changed, project, incoming, 'use-source');
  expect(Object.values(replaced.documents).flatMap(doc => doc.nodes).some(node => typeof node.data.properties?.commentText === 'string' && node.data.properties.commentText.trim() === 'source comment edit\nsource explanation')).toBe(true);
});
