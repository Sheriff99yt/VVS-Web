import { expect, test } from 'bun:test';
import { validateFunctionBodyOwnership } from './functionBodyOwnershipValidation';
import { createEmptyProjectSnapshot, normalizeProjectSnapshot } from './snapshot';
import { applyFunctionEntryBinding } from './functionBindings';

test('current function ownership independently blocks saved body/entry/binding/target/version mutations across eight languages', () => {
  for (const language of ['python', 'javascript', 'csharp', 'go', 'cpp', 'rust', 'gdscript', 'verse'] as const) {
    const project = createEmptyProjectSnapshot(language), home = project.documents[project.activeGraphTab];
    const fn = { kind: 'function' as const, id: 'fn', name: 'Function', classId: project.classes[0].id, binding: 'instance' as const, visibility: 'public' as const, overloads: [{ id: 'o', graphTabId: 'body', parameters: [], returnType: 'void' }] };
    project.functions.push(fn);
    home.nodes.push({ id: 'definition', type: 'vvs_standard_node', position: { x: 500, y: 40 }, data: { kindId: 'function_implement', label: 'Define', category: 'Functions', inputs: [], outputs: [], inlineValues: {}, properties: { symbolId: fn.id, sourceFunctionDefinitionVersion: 1 } } });
    project.documents.body = { nodes: [{ id: 'entry', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: applyFunctionEntryBinding({ label: fn.name, category: 'Functions', inputs: [], outputs: [], inlineValues: {} }, fn, 'o') }], edges: [], metadata: { moduleName: fn.name, extendsType: '', description: '', targetLanguage: language } };
    expect(validateFunctionBodyOwnership(project)).toEqual([]);
    expect(validateFunctionBodyOwnership(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toEqual([]);
    for (const mutation of ['missing', 'entry', 'function', 'overload', 'target', 'version', 'collision']) {
      const edited = structuredClone(project);
      if (mutation === 'missing') delete edited.documents.body;
      if (mutation === 'entry') edited.documents.body.nodes = [];
      if (mutation === 'function') edited.documents.body.nodes[0].data.graphBinding!.symbolId = 'foreign';
      if (mutation === 'overload') edited.documents.body.nodes[0].data.graphBinding!.overloadId = 'foreign';
      if (mutation === 'target') edited.documents.body.metadata!.targetLanguage = language === 'python' ? 'javascript' : 'python';
      if (mutation === 'version') edited.documents[edited.activeGraphTab].nodes.at(-1)!.data.properties!.sourceFunctionDefinitionVersion = 2;
      if (mutation === 'collision') edited.functions[0].overloads[0].graphTabId = edited.activeGraphTab;
      const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(edited)))!;
      expect(validateFunctionBodyOwnership(reloaded).length).toBeGreaterThan(0);
      if (mutation === 'missing') expect(reloaded.documents.body).toBeUndefined();
    }
  }
});
