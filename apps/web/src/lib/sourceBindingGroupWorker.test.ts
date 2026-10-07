import { expect, test } from 'bun:test';
import cases from '../../../../packages/source-import/test/source-binding-group-cases.json';
import { createSourceImportWorkerService } from './sourceImportWorkerService';
import type { WorkerGraphReview } from './sourceImportWorkerProtocol';
for (const language of ['javascript', 'python'] as const) for (const fixture of cases[language]) test(`worker blocks unmapped ordered bindings ${language}/${fixture.id}`, async () => {
  const service = createSourceImportWorkerService();
  const config = { language, source: fixture.source, fileName: `bindings.${language === 'python' ? 'py' : 'js'}`, mapStart: false, entryPolicy: 'library' as const };
  const preview = await service({ ...config, id: 1, kind: 'preview' });
  expect(preview).toMatchObject({ ok: true, result: { regions: [{ kind: 'candidate' }] } });
  const reviewed = await service({ ...config, id: 2, kind: 'review', regionIndex: 0 });
  expect(reviewed.ok).toBe(true);
  const review = (reviewed as { result: WorkerGraphReview }).result;
  expect(review.diagnostics.join(' ')).toContain('SOURCE_BINDING_GROUP_MAPPING_REQUIRED');
  expect(review.snapshot).toBeUndefined();
  expect(await service({ ...config, id: 3, kind: 'accept', receipt: review.receipt, snapshotJson: '{}' })).toMatchObject({ ok: false, error: 'STALE_REVIEW' });
});
