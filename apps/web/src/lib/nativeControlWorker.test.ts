import { expect, test } from 'bun:test';
import { configureNativeInventoryRuntime } from '../../../../packages/source-import/test/nativeInventoryRuntime';
import cases from '../../../../packages/source-import/test/native-control-source-cases.json';
import { createSourceImportWorkerService } from './sourceImportWorkerService';
import type { WorkerGraphReview, WorkerNativeScalarPreview } from './sourceImportWorkerProtocol';
import { normalizeProjectSnapshot, analyzeProject } from '@vvs/graph-types';
import { emitProjectLikeCodePanel } from './emitProjectCode';
configureNativeInventoryRuntime();

for (const language of ['cpp', 'rust', 'gdscript'] as const) for (const fixture of cases[language].filter(item => item.mapped && item.id !== 'nested-joins')) test(`native controls worker source receipt: ${language}/${fixture.id}`, async () => {
  const service = createSourceImportWorkerService();
  const config = { language, source: fixture.source, fileName: `controls.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`, mapStart: false, entryPolicy: 'library' as const };
  const previewResponse = await service({ ...config, id: 1, kind: 'preview' });
  expect(previewResponse.ok).toBe(true);
  const preview = (previewResponse as { result: WorkerNativeScalarPreview }).result;
  expect(preview.regions[0].kind).toBe('candidate'); expect('snapshot' in preview).toBe(false); expect('receipt' in preview).toBe(false);
  const response = await service({ ...config, id: 2, kind: 'review', regionIndex: 0 });
  expect(response.ok).toBe(true);
  const review = (response as { result: WorkerGraphReview }).result;
  expect(review.diagnostics).toEqual([]); expect(review.snapshot).toBeDefined();
  const stale = structuredClone(review.snapshot!);
  const scope = Object.values(stale.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'native_scope');
  if (scope) scope.data.properties!.nativeOwnerId = 'foreign';
  else stale.projectDetails.moduleName = 'foreign';
  expect(await service({ ...config, id: 3, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(stale) })).toMatchObject({ ok: false, error: 'STALE_REVIEW' });
  expect(await service({ ...config, id: 4, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot), source: fixture.source + ' ' })).toMatchObject({ ok: false });
  const accepted = await service({ ...config, id: 5, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) });
  expect(accepted).toMatchObject({ ok: true, result: { targetLanguage: language } });
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify((accepted as { result: unknown }).result)))!;
  expect(analyzeProject(reloaded).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  expect(emitProjectLikeCodePanel(reloaded).files[0].content).toBe(review.generated);
  expect(await service({ ...config, id: 6, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) })).toMatchObject({ ok: false, error: 'STALE_REVIEW' });
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native controls worker keeps unrepresented source comments blocked: ${language}`, async () => {
  const service = createSourceImportWorkerService();
  const source = cases[language].find(item => item.id === 'nested-joins')!.source;
  const response = await service({ id: 1, kind: 'preview', source, language });
  expect(response.ok).toBe(true);
  const preview = (response as { result: WorkerNativeScalarPreview }).result;
  expect(preview.regions[0].kind).toBe('unresolved');
  expect(preview.diagnostics.some(item => item.includes('COMMENT_MAPPING_REQUIRED'))).toBe(true);
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native controls worker supersession and language ownership: ${language}`, async () => {
  const service = createSourceImportWorkerService();
  const config = { language, source: cases[language].find(item => item.id === 'all-return')!.source, fileName: `controls.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`, mapStart: false, entryPolicy: 'library' as const };
  const obsolete = service({ ...config, id: 1, kind: 'review', regionIndex: 0 });
  const recent = service({ id: 2, kind: 'preview', language: 'javascript', source: 'function sample(){ return 1; }' });
  expect(await obsolete).toMatchObject({ ok: false, error: 'IMPORT_SUPERSEDED' }); expect((await recent).ok).toBe(true);
  const review = (await service({ ...config, id: 3, kind: 'review', regionIndex: 0 }) as { result: WorkerGraphReview }).result;
  expect(await service({ ...config, id: 4, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot), language: 'javascript' })).toMatchObject({ ok: false, error: 'STALE_LANGUAGE' });
  expect(await service({ ...config, id: 5, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) })).toMatchObject({ ok: true });
});
