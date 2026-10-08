import { expect, test } from 'bun:test';
import { createEmptyProjectSnapshot, normalizeProjectSnapshot } from './snapshot';
import { applyFunctionEntryBinding } from './functionBindings';
import { patchGraphCodegenContext } from './graphRetarget';
import { validateFunctionBodyOwnership } from './functionBodyOwnershipValidation';
import type { FunctionSymbol, TargetLanguage } from './symbols';

const languages = ['javascript', 'python', 'csharp', 'go', 'cpp', 'rust', 'gdscript', 'verse'] as const;
function fixture(language: TargetLanguage) {
  const project = createEmptyProjectSnapshot(language);
  const fn: FunctionSymbol = { kind: 'function', id: 'fn', name: 'Function', classId: project.classes[0].id, binding: 'instance', visibility: 'public', overloads: [
    { id: 'first', graphTabId: 'body-first', parameters: [], returnType: 'void' },
    { id: 'second', graphTabId: 'body-second', parameters: [], returnType: 'void' },
  ] };
  project.functions.push(fn);
  project.documents[project.activeGraphTab].nodes.push({ id: 'definition', type: 'vvs_standard_node', position: { x: 400, y: 0 }, data: { kindId: 'function_implement', label: 'Define', category: 'Functions', inputs: [], outputs: [], inlineValues: {}, properties: { symbolId: fn.id, sourceFunctionDefinitionVersion: 1 } } });
  for (const overload of fn.overloads) project.documents[overload.graphTabId!] = {
    nodes: [{ id: overload.id + '-entry', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: applyFunctionEntryBinding({ label: fn.name, category: 'Functions', inputs: [], outputs: [], inlineValues: {} }, fn, overload.id) }], edges: [],
    metadata: { moduleName: fn.name, extendsType: '', description: '', targetLanguage: language, sourceFileName: 'original.source' },
  };
  project.documents.unrelated = { nodes: [], edges: [], metadata: { moduleName: 'Other', extendsType: '', description: '', targetLanguage: 'cpp', targetFileExtension: 'h' } };
  return project;
}

for (const from of languages) test(`explicit ${from} retarget preserves authored graphs across all eight native contexts`, () => {
  const project = fixture(from);
  expect(validateFunctionBodyOwnership(project)).toEqual([]);
  for (const to of languages) for (const selected of [project.activeGraphTab, 'body-second']) {
    const result = patchGraphCodegenContext(project.documents, selected, project.functions, project, { targetLanguage: to, targetFileExtension: 'custom' });
    expect(result.hostTabId).toBe(project.activeGraphTab);
    expect(new Set(result.affectedTabIds)).toEqual(new Set([project.activeGraphTab, 'body-first', 'body-second']));
    expect(result.documents.unrelated).toBe(project.documents.unrelated);
    for (const id of result.affectedTabIds) {
      expect(result.documents[id].metadata?.targetLanguage).toBe(to);
      expect(result.documents[id].nodes).toBe(project.documents[id].nodes);
      expect(result.documents[id].edges).toBe(project.documents[id].edges);
    }
    expect(result.documents['body-first'].metadata?.sourceFileName).toBe('original.source');
    const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify({ ...project, documents: result.documents })))!;
    expect(validateFunctionBodyOwnership(reloaded)).toEqual([]);
    expect(project.documents['body-first'].metadata?.targetLanguage).toBe(from);
  }
});

test('reset from an owned body clears host/body overrides; file extension alone stays local', () => {
  const project = fixture('javascript');
  const retarget = patchGraphCodegenContext(project.documents, 'body-first', project.functions, project, { targetLanguage: 'rust', targetFileExtension: 'rs' });
  const reset = patchGraphCodegenContext(retarget.documents, 'body-second', project.functions, project, { targetLanguage: undefined, targetFileExtension: undefined });
  for (const id of reset.affectedTabIds) {
    expect(reset.documents[id].metadata?.targetLanguage).toBeUndefined();
    expect(reset.documents[id].metadata?.targetFileExtension).toBeUndefined();
  }
  expect(validateFunctionBodyOwnership({ ...project, documents: reset.documents })).toEqual([]);
  const extension = patchGraphCodegenContext(retarget.documents, 'body-first', project.functions, project, { targetFileExtension: 'custom' });
  expect(extension.affectedTabIds).toEqual(['body-first']);
  expect(extension.documents[project.activeGraphTab]).toBe(retarget.documents[project.activeGraphTab]);
});

test('retarget does not reconstruct missing bodies, repair entries or select conflicting owners', () => {
  const project = fixture('javascript');
  delete project.documents['body-first'];
  project.documents['body-second'].nodes[0].data.graphBinding!.symbolId = 'foreign';
  const edited = patchGraphCodegenContext(project.documents, project.activeGraphTab, project.functions, project, { targetLanguage: 'go' });
  expect(edited.documents['body-first']).toBeUndefined();
  expect(edited.documents['body-second'].nodes[0].data.graphBinding!.symbolId).toBe('foreign');
  expect(validateFunctionBodyOwnership({ ...project, documents: edited.documents }).map(d => d.code)).toContain('FUNCTION_BODY_REQUIRED');
  expect(validateFunctionBodyOwnership({ ...project, documents: edited.documents }).map(d => d.code)).toContain('FUNCTION_BODY_OWNER');
  project.documents.otherHost = { ...project.documents[project.activeGraphTab], nodes: structuredClone(project.documents[project.activeGraphTab].nodes) };
  const conflict = patchGraphCodegenContext(project.documents, project.activeGraphTab, project.functions, project, { targetLanguage: 'rust' });
  expect(conflict.documents['body-second']).toBe(project.documents['body-second']);
  expect(validateFunctionBodyOwnership({ ...project, documents: conflict.documents }).map(d => d.code)).toContain('FUNCTION_BODY_LANGUAGE');
});
