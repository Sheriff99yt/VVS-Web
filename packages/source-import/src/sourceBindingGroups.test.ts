import { expect, test } from 'bun:test';
import { parse } from 'acorn';
import { spawnSync } from 'node:child_process';
import cases from '../test/source-binding-group-cases.json';
import { previewJavaScriptImport } from './parser';
import { planJavaScriptFunction } from './javascriptMappings';
import { previewPythonImport, planPythonFunction } from './python';
import { reviewSourceImportGraph } from './validation';
import type { StatementPlan } from './contracts';
function groups(plan: StatementPlan): Extract<StatementPlan, { kind: 'binding-group' }>[] {
  if (plan.kind === 'binding-group') return [plan];
  if (plan.kind === 'sequence') return plan.statements.flatMap(groups);
  if (plan.kind === 'branch') return [...groups(plan.consequent), ...(plan.alternate ? groups(plan.alternate) : [])];
  return [];
}
for (const language of ['javascript', 'python'] as const) for (const fixture of cases[language]) test(`ordered source binding facts ${language}/${fixture.id}`, async () => {
  if (language === 'javascript') parse(fixture.source, { ecmaVersion: 2022, sourceType: 'module' });
  else {
    const native = spawnSync('python', ['-X', 'utf8', '-c', 'import ast,sys; assert sys.version_info[:2]==(3,11); compile(ast.parse(sys.stdin.read()),"binding.py","exec")'], { input: fixture.source, encoding: 'utf8' });
    expect(native.status, native.stderr).toBe(0);
  }
  const preview = await (language === 'javascript' ? previewJavaScriptImport : previewPythonImport)(fixture.source);
  const candidate = preview.regions.find(region => region.kind === 'candidate')!;
  expect(candidate).toBeDefined();
  const plan = language === 'javascript' ? planJavaScriptFunction(preview, candidate, 'bindings.js', false, 'library') : planPythonFunction(preview, 'bindings.py', 'library', false);
  const ordered = groups(plan.methods[0].body);
  expect(ordered).toHaveLength(fixture.id === 'sibling-block-bindings' ? 2 : 1);
  for (const group of ordered) {
  expect(fixture.source.slice(group.start, group.end)).toContain('first');
  if (group.form === 'javascript-declaration') {
    expect(group.declarations.map(item => item.local.name)).toEqual(fixture.names);
    expect(new Set(group.declarations.map(item => item.local.id)).size).toBe(group.declarations.length);
    expect(group.declarations.every(item => fixture.source.slice(item.start, item.end).startsWith(item.local.name))).toBe(true);
    const second = group.declarations[1].value;
    expect(second.kind).toBe('binary');
    if (second.kind === 'binary') expect(second.left).toMatchObject({ kind: 'local', localId: group.declarations[0].local.id });
  } else {
    expect(group.targets.map(target => target.kind)).toEqual((fixture as typeof cases.python[number]).roles);
    expect(group.targets.map(target => fixture.source.slice(target.start, target.end))).toEqual(fixture.names);
    expect('value' in group.targets[0]).toBe(false); // One RHS, never one copy per target.
    if (fixture.id === 'repeated-target') expect(group.targets[1]).toMatchObject({ kind: 'assign', localId: group.targets[0].kind === 'declare' ? group.targets[0].local.id : '' });
    if (fixture.id === 'existing-and-new') {
      expect(group.value).toMatchObject({ kind: 'native', form: 'binary', operator: '+' });
      if (group.value.kind === 'native') expect(group.value.operands[0]).toMatchObject({ kind: 'local', localId: group.targets[0].kind === 'assign' ? group.targets[0].localId : '' });
    }
  }
  }
  const review = reviewSourceImportGraph(preview, candidate, `bindings.${language === 'python' ? 'py' : 'js'}`, false, 'library');
  expect(review.diagnostics).toEqual([]);
  expect(review.snapshot).toBeDefined();
  expect(preview.source).toBe(fixture.source);
});
for (const [language, source] of [
 ['javascript', 'function chain(a) { const first = second, second = Number(a); return first; }'],
 ['javascript', 'function chain(a) { const first = first, second = Number(a); return second; }'],
 ['javascript', 'function chain(a) { const first = Number(a), Number = 1; return first; }'],
 ['javascript', 'function chain(a) { const a = 1, second = a; return second; }'],
 ['python', 'def chain(a):\n    first = second = first\n    return second\n'],
 ['python', 'def chain(a):\n    first = float = float(a)\n    return first\n'],
 ['python', 'def chain(a):\n    a = second = float(a)\n    return second\n'],
 ['python', 'def chain(a):\n    first = 0.0\n    first = second = True\n    return second\n'],
 ['python', 'def chain(a):\n    first, second = a\n    return second\n'],
] as const) test(`source binding group preserves scope guard: ${source}`, async () => {
  const preview = await (language === 'javascript' ? previewJavaScriptImport : previewPythonImport)(source);
  const region = preview.regions.find(region => region.kind === 'candidate');
  const review = region && reviewSourceImportGraph(preview, region, `guard.${language === 'python' ? 'py' : 'js'}`, false, 'library');
  expect(review?.snapshot).toBeUndefined();
  const diagnostics = review?.diagnostics.join(' ') ?? preview.diagnostics.join(' ');
  expect(diagnostics.length).toBeGreaterThan(0);
  expect(diagnostics).not.toContain('SOURCE_BINDING_GROUP_MAPPING_REQUIRED');
  expect(preview.source).toBe(source);
});
