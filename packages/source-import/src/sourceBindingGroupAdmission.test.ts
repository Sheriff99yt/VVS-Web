import { expect, test } from 'bun:test';
import { normalizeProjectSnapshot, editSourceDeclarationGroup, defineNodeSymbolId } from '@vvs/graph-types';
import cases from '../test/source-binding-group-cases.json';
import { previewJavaScriptImport } from './parser';
import { previewPythonImport } from './python';
import { reviewSourceImportGraph, acceptSourceImportReview, reviewSourceReimport, acceptSourceReimport } from './validation';
for (const language of ['javascript', 'python'] as const) for (const fixture of cases[language]) test(`sealed binding groups persist and reimport ${language}/${fixture.id}`, async () => {
  const fileName = `bindings.${language === 'python' ? 'py' : 'js'}`;
  const preview = await (language === 'javascript' ? previewJavaScriptImport : previewPythonImport)(fixture.source);
  const review = reviewSourceImportGraph(preview, preview.regions.find(region => region.kind === 'candidate')!, fileName, false, 'library');
  expect(review.diagnostics).toEqual([]);
  const accepted = await acceptSourceImportReview(review, fixture.source, fileName, false, 'library');
  let current = normalizeProjectSnapshot(JSON.parse(JSON.stringify(accepted)))!;
  const tabId = current.functions[0].id, doc = current.documents[tabId], group = doc.nodes.find(node => node.data.kindId === 'source_binding_group')!;
  if (language === 'javascript') {
    const edit = editSourceDeclarationGroup(doc, current.variables, group.id, 'let');
    current = { ...current, variables: edit.variables, documents: { ...current.documents, [tabId]: edit.document } };
  } else {
    const node = doc.nodes.find(node => node.data.kindId === 'var_define' && node.data.properties?.sourceBindingOwner)!, id = defineNodeSymbolId(node)!;
    current.variables = current.variables.map(variable => variable.id === id ? { ...variable, name: 'editedFirst' } : variable);
    for (const document of Object.values(current.documents)) for (const node of document.nodes) if ((node.data.graphBinding?.symbolId ?? node.data.properties?.symbolId) === id) node.data.properties = { ...node.data.properties, name: 'editedFirst', variableName: 'editedFirst' };
  }
  const same = await reviewSourceReimport(current, fixture.source, fileName);
  expect(same.diagnostics).toEqual([]); expect(same.conflicts).toEqual([]);
  expect(acceptSourceReimport(same, current, fixture.source).documents).toEqual(current.documents);
  const incoming = fixture.source.replaceAll('chain', 'incomingChain');
  const changed = await reviewSourceReimport(current, incoming, fileName);
  expect(changed.diagnostics).toEqual([]);
  if (fixture.id !== 'ordered-let-update') { // This fixture already authored let, so changing let to let produces no conflict.
    expect(changed.conflicts).toHaveLength(1);
    expect(() => acceptSourceReimport(changed, current, incoming)).toThrow('REIMPORT_CONFLICT');
    expect(acceptSourceReimport(changed, current, incoming, 'keep-graph').documents).toEqual(current.documents);
  }
  const replaced = acceptSourceReimport(changed, current, incoming, 'use-source');
  expect(replaced.functions[0].name).toBe('incomingChain');
  expect(Object.values(replaced.documents).some(document => document.nodes.some(node => node.data.kindId === 'source_binding_group'))).toBe(true);
  await expect(acceptSourceImportReview({ ...review }, fixture.source, fileName, false, 'library')).rejects.toThrow('STALE_REVIEW');
});
