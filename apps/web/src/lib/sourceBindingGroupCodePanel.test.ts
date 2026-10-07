import { expect, test } from 'bun:test';
import { analyzeProject, defineNodeSymbolId, editSourceDeclarationGroup, normalizeProjectSnapshot } from '@vvs/graph-types';
import saved from '../../../../packages/source-import/test/source-binding-group-graphs.fixture.json';
import cases from '../../../../packages/source-import/test/source-binding-group-cases.json';
import { normalizedImportSyntax } from '@vvs/source-import/validation';
import { normalizedPythonSyntax } from '../../../../packages/source-import/src/python';
import { applyVariableRenameToDocuments } from './symbolLifecycle';
import { emitProjectLikeCodePanel } from './emitProjectCode';
for (const language of ['javascript', 'python'] as const) for (const fixture of cases[language]) test(`binding group canonical Code panel ${language}/${fixture.id}`, () => {
  const key = `${language}/${fixture.id}` as keyof typeof saved;
  const project = normalizeProjectSnapshot(structuredClone(saved[key]))!;
  const result = emitProjectLikeCodePanel(project);
  const normalize = language === 'javascript' ? normalizedImportSyntax : normalizedPythonSyntax;
  expect(normalize(result.files[0].content)).toBe(normalize(fixture.source));
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(result.files);
});

for (const language of ['javascript', 'python'] as const) for (const fixture of cases[language]) test(`rename preserves binding-group value ownership ${language}/${fixture.id}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[`${language}/${fixture.id}` as keyof typeof saved]))!;
  const declaration = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'var_define' && node.data.properties?.sourceBindingOwner)!;
  const symbol = project.variables.find(variable => variable.id === defineNodeSymbolId(declaration))!;
  const renamed = { ...symbol, name: 'editedBinding' };
  const documents = applyVariableRenameToDocuments(project.documents, renamed);
  const edited = { ...project, variables: project.variables.map(variable => variable.id === symbol.id ? renamed : variable), documents };
  expect(analyzeProject(edited).ok).toBe(true);
  expect(emitProjectLikeCodePanel(edited).files[0].content).toContain('editedBinding');
  expect(Object.values(documents).flatMap(doc => doc.nodes).find(node => node.id === declaration.id)!.data.inputs).toEqual(declaration.data.inputs);
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(edited)))!).files).toEqual(emitProjectLikeCodePanel(edited).files);
});

test('Code panel blocks authored readonly-group writes and recovers with the shared keyword', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['javascript/ordered-let-update']))!;
  const tabId = project.functions[0].id, group = project.documents[tabId].nodes.find(node => node.data.kindId === 'source_binding_group')!;
  const edit = editSourceDeclarationGroup(project.documents[tabId], project.variables, group.id, 'const');
  const invalid = { ...project, variables: edit.variables, documents: { ...project.documents, [tabId]: edit.document } };
  expect(analyzeProject(invalid).ok).toBe(false);
  expect(() => emitProjectLikeCodePanel(invalid)).toThrow();
  const restore = editSourceDeclarationGroup(edit.document, edit.variables, group.id, 'let');
  expect(emitProjectLikeCodePanel({ ...project, variables: restore.variables, documents: { ...project.documents, [tabId]: restore.document } }).files[0].content).toContain('let first =');
});
