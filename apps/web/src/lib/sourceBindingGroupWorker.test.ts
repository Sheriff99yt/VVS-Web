import { expect, test } from 'bun:test';
import cases from '../../../../packages/source-import/test/source-binding-group-cases.json';
import { createSourceImportWorkerService } from './sourceImportWorkerService';
import type { WorkerGraphReview } from './sourceImportWorkerProtocol';
for (const language of ['javascript', 'python'] as const) for (const fixture of cases[language]) test(`worker admits visible ordered bindings ${language}/${fixture.id}`, async () => {
  const service = createSourceImportWorkerService();
  const config = { language, source: fixture.source, fileName: `bindings.${language === 'python' ? 'py' : 'js'}`, mapStart: false, entryPolicy: 'library' as const };
  const preview = await service({ ...config, id: 1, kind: 'preview' });
  expect(preview).toMatchObject({ ok: true, result: { regions: [{ kind: 'candidate' }] } });
  const reviewed = await service({ ...config, id: 2, kind: 'review', regionIndex: 0 });
  expect(reviewed.ok).toBe(true);
  const review = (reviewed as { result: WorkerGraphReview }).result;
  expect(review.diagnostics).toEqual([]);
  expect(review.snapshot).toBeDefined();
  expect(await service({ ...config, id: 3, kind: 'accept', receipt: review.receipt, snapshotJson: '{}' })).toMatchObject({ ok: false, error: 'STALE_REVIEW' });
  expect(await service({ ...config, id: 4, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) })).toMatchObject({ ok: true });
  expect(await service({ ...config, id: 5, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) })).toMatchObject({ ok: false, error: 'STALE_REVIEW' });
});
