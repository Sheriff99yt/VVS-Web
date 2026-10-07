import { expect, test } from 'bun:test';
import { normalizeProjectSnapshot } from '@vvs/graph-types';
import saved from '../../../../packages/source-import/test/source-binding-group-graphs.fixture.json';
import cases from '../../../../packages/source-import/test/source-binding-group-cases.json';
import { normalizedImportSyntax } from '@vvs/source-import/validation';
import { normalizedPythonSyntax } from '../../../../packages/source-import/src/python';
import { emitProjectLikeCodePanel } from './emitProjectCode';
for (const language of ['javascript', 'python'] as const) for (const fixture of cases[language]) test(`binding group canonical Code panel ${language}/${fixture.id}`, () => {
  const key = `${language}/${fixture.id}` as keyof typeof saved;
  const project = normalizeProjectSnapshot(structuredClone(saved[key]))!;
  const result = emitProjectLikeCodePanel(project);
  const normalize = language === 'javascript' ? normalizedImportSyntax : normalizedPythonSyntax;
  expect(normalize(result.files[0].content)).toBe(normalize(fixture.source));
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(result.files);
});
