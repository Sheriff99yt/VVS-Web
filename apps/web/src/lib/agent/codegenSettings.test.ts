import { expect, test } from 'bun:test';
import { createEmptyProjectSnapshot, normalizeProjectSnapshot, validateFunctionBodyOwnership } from '@vvs/graph-types';
import { insertImplementNodeForFunction } from '../defineNodeSync';
import { emitProjectLikeCodePanel } from '../emitProjectCode';
import { callTool } from './toolRuntime';
import { buildCanvasContext } from './canvasContext';
import { formatAgentToolResult } from './transcriptFormat';

for (const language of ['javascript', 'python', 'csharp', 'go', 'cpp', 'rust', 'gdscript', 'verse'] as const) test(`agent ${language} project/graph codegen contexts share actual body ownership and persisted guards`, async () => {
  const project = createEmptyProjectSnapshot('python'), cls = project.classes[0];
  const fn = { kind: 'function' as const, id: 'agent-fn', name: 'agent_fn', classId: cls.id, binding: 'instance' as const, visibility: 'public' as const, overloads: [{ id: 'o', graphTabId: 'agent-body', parameters: [], returnType: 'void' }] };
  project.functions.push(fn);
  project.documents = insertImplementNodeForFunction(project.documents, cls, fn, undefined, project);
  const baseline = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!, original = emitProjectLikeCodePanel(baseline);
  for (const scope of ['project', 'graph']) {
    const changed = await callTool('set_codegen_settings', { scope, target_language: language, tab_id: 'agent-body' }, { snapshot: project, allowWrites: true });
    expect(changed.ok).toBe(true);
    const saved = normalizeProjectSnapshot(JSON.parse(JSON.stringify(changed.snapshot)))!;
    expect(validateFunctionBodyOwnership(saved)).toEqual([]);
    expect(saved.documents['agent-body'].nodes).toEqual(baseline.documents['agent-body'].nodes);
    if (scope === 'graph' || language !== 'python') expect(changed.affectedTabIds).toContain('agent-body');
    if (language !== 'python') expect(() => emitProjectLikeCodePanel(saved)).toThrow();
    const recovered = await callTool('set_codegen_settings', { scope, target_language: 'python', tab_id: 'agent-body' }, { snapshot: saved, allowWrites: true });
    const output = emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(recovered.snapshot)))!);
    expect(output.files).toEqual(original.files);
    expect(output.sourceMap).toEqual(original.sourceMap);
  }
  expect(project.targetLanguage).toBe('python');
});

test('agent codegen edits require writes and reject invalid scopes/targets/extensions without mutating', async () => {
  const snapshot = createEmptyProjectSnapshot(), original = JSON.stringify(snapshot);
  const denied = await callTool('set_codegen_settings', { scope: 'project', target_language: 'rust' }, { snapshot, allowWrites: false });
  expect(denied.ok).toBe(false);
  for (const args of [
    { scope: 'unknown', target_language: 'rust' }, { scope: 'project', target_language: '__proto__' },
    { scope: 'project', target_language: 'rust', file_extension: 'py' },
    { scope: 'project', target_language: 'rust', file_extension: 4 },
    { scope: 'graph', target_language: 'go', tab_id: 'missing' },
  ]) {
    const result = await callTool('set_codegen_settings', args, { snapshot, allowWrites: true });
    expect(result.ok).toBe(false); expect(result.snapshot).toBeUndefined();
  }
  expect(JSON.stringify(snapshot)).toBe(original);
});

test('agent graph read and prompt context distinguish explicit graph language from project defaults', async () => {
  const snapshot = createEmptyProjectSnapshot('python');
  const doc = snapshot.documents[snapshot.activeGraphTab];
  doc.metadata = { moduleName: '', extendsType: '', description: '', ...doc.metadata, targetLanguage: 'rust' };
  const result = await callTool('get_graph', {}, { snapshot, allowWrites: false });
  expect(result.data).toMatchObject({ targetLanguage: 'rust', projectTargetLanguage: 'python' });
  const prompt = buildCanvasContext(snapshot);
  expect(prompt).toContain('language: rust');
  expect(prompt).toContain('projectDefaultLanguage: python');
  expect(formatAgentToolResult('set_codegen_settings', { scope: 'project', targetLanguage: 'rust' })).toBe('Updated project defaults to rust.');
});
