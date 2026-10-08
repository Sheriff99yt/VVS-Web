import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { createEmptyProjectSnapshot, normalizeProjectSnapshot, patchGraphCodegenContext, validateFunctionBodyOwnership } from '@vvs/graph-types';
import { insertImplementNodeForFunction } from './defineNodeSync';
import { emitProjectLikeCodePanel } from './emitProjectCode';

test('native retarget preserves Python authored guards, blocks incompatible export and recovers canonical output after saved reload', () => {
  const project = createEmptyProjectSnapshot('python'), cls = project.classes[0];
  const fn = { kind: 'function' as const, id: 'retarget-method', name: 'retarget_method', classId: cls.id, binding: 'instance' as const, visibility: 'public' as const, overloads: [{ id: 'o', graphTabId: 'retarget-body', parameters: [], returnType: 'void' }] };
  project.functions.push(fn);
  project.documents = insertImplementNodeForFunction(project.documents, cls, fn, undefined, project);
  const reload = (documents: typeof project.documents) => normalizeProjectSnapshot(JSON.parse(JSON.stringify({ ...project, documents })))!;
  const baseline = reload(project.documents);
  const original = emitProjectLikeCodePanel(baseline), authored = baseline.documents['retarget-body'].nodes;
  for (const language of ['javascript', 'csharp', 'go', 'cpp', 'rust', 'gdscript', 'verse'] as const) {
    const moved = patchGraphCodegenContext(project.documents, 'retarget-body', project.functions, project, { targetLanguage: language });
    const saved = reload(moved.documents);
    expect(validateFunctionBodyOwnership(saved)).toEqual([]);
    expect(saved.documents['retarget-body'].nodes).toEqual(authored);
    expect(() => emitProjectLikeCodePanel(saved)).toThrow();
    const restored = patchGraphCodegenContext(saved.documents, 'retarget-body', saved.functions, project, { targetLanguage: undefined, targetFileExtension: undefined });
    const output = emitProjectLikeCodePanel(reload(restored.documents));
    expect(output.files).toEqual(original.files);
    expect(output.sourceMap).toEqual(original.sourceMap);
  }
  const checked = spawnSync('python', ['-X', 'utf8', '-c', 'import sys; assert sys.version_info[:2]==(3,11); compile(sys.stdin.read(),"retarget.py","exec")'], { input: original.files[0].content, encoding: 'utf8' });
  expect(checked.status, checked.stderr).toBe(0);
});
