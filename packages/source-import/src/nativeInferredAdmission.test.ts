import { expect, test } from 'bun:test';
import { normalizeProjectSnapshot, transactNativeScalarLocal } from '@vvs/graph-types';
import { reviewNativeScalarImportGraph, acceptSourceImportReview, reviewSourceReimport, acceptSourceReimport } from './validation';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { nativeInferredGraphFixtures } from '../test/nativeInferredGraphFixtures';
import cases from '../test/native-inferred-local-cases.json';
configureNativeInventoryRuntime();
for (const language of ['cpp', 'rust', 'gdscript'] as const) {
  for (const fixture of nativeInferredGraphFixtures[language]) test(`sealed inferred source fidelity and conflicts ${language}/${fixture.id}`, async () => {
    const fileName = `inferred.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`;
    const review = await reviewNativeScalarImportGraph(fixture.source, language, fileName);
    expect(review.diagnostics).toEqual([]); expect(review.snapshot).toBeDefined();
    const accepted = await acceptSourceImportReview(review, fixture.source, fileName, false, 'library');
    const saved = normalizeProjectSnapshot(JSON.parse(JSON.stringify(accepted)))!;
    const declarations = Object.values(saved.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'var_define');
    expect(declarations.every(node => node.data.properties?.nativeInferenceMode === { cpp: 'cpp-auto', rust: 'rust-let', gdscript: 'gdscript-inferred' }[language])).toBe(true);
    const declaration = declarations.at(-1)!;
    const current = { ...saved, ...transactNativeScalarLocal(saved, declaration.id, { name: 'editedLocal' }) };
    const same = await reviewSourceReimport(current, fixture.source, fileName);
    expect(same.diagnostics).toEqual([]); expect(same.conflicts).toEqual([]);
    expect(acceptSourceReimport(same, current, fixture.source).documents).toEqual(current.documents);
    const incoming = fixture.source.replaceAll('probe', 'incomingProbe');
    const conflict = await reviewSourceReimport(current, incoming, fileName);
    expect(conflict.diagnostics).toEqual([]); expect(conflict.conflicts).toHaveLength(1);
    expect(() => acceptSourceReimport(conflict, current, incoming)).toThrow('REIMPORT_CONFLICT');
    expect(acceptSourceReimport(conflict, current, incoming, 'keep-graph').documents).toEqual(current.documents);
    const replaced = acceptSourceReimport(conflict, current, incoming, 'use-source');
    expect(replaced.functions[0].name).toBe('incomingProbe');
    expect(replaced.variables.some(variable => variable.name === 'editedLocal')).toBe(false);
    expect(Object.values(replaced.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'var_define').every(node => !!node.data.properties?.nativeInferenceMode)).toBe(true);
    await expect(acceptSourceImportReview({ ...review }, fixture.source, fileName, false, 'library')).rejects.toThrow('STALE_REVIEW');
    const tampered = await reviewNativeScalarImportGraph(fixture.source, language, fileName);
    Object.values(tampered.snapshot!.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'var_define')!.data.properties!.nativeType = 'foreign';
    await expect(acceptSourceImportReview(tampered, fixture.source, fileName, false, 'library')).rejects.toThrow('STALE_REVIEW');
  });
  for (const fixture of cases[language].filter(fixture => !('types' in fixture))) test(`unmapped native inference remains atomic ${language}/${fixture.id}`, async () => {
    const review = await reviewNativeScalarImportGraph(fixture.source, language, `unsupported.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`);
    expect(review.snapshot).toBeUndefined(); expect(review.diagnostics.length).toBeGreaterThan(0);
    await expect(acceptSourceImportReview(review, fixture.source, 'unsupported', false, 'library')).rejects.toThrow('STALE_REVIEW');
  });
}
