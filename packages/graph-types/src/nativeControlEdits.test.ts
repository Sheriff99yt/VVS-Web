import { expect, test } from 'bun:test';
import { nativeControlEditorProfile, transactNativeControl } from './nativeControlEdits';
import { analyzeProject } from './analyze';
import { normalizeProjectSnapshot } from './snapshot';
import { nativeControlProjectFixture } from '../../transpiler/test/nativeControlFixtures';

const languages = ['cpp', 'rust', 'gdscript'] as const;
test('native control inspector: standalone Rust typed block tails stay authored and recover after reload', () => {
  const project = nativeControlProjectFixture('rust', 'typed-tail'), body = project.documents.sample;
  const scope = structuredClone(body.nodes.find(node => node.id === 'left')!);
  scope.id = 'standalone';
  body.nodes.push(scope);
  body.edges.find(edge => edge.source === 'entry' && edge.sourceHandle === 'exec_out')!.target = scope.id;
  body.edges.push({ id: 'standalone-body', source: scope.id, sourceHandle: 'body_exec', target: 'branch', targetHandle: 'exec_in', data: { pinType: 'execution' } });
  expect(nativeControlEditorProfile(project, scope.id)?.fields).toEqual(['scopeTail']);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const original = structuredClone(project), edited = transactNativeControl(project, scope.id, { scopeTail: false });
  expect(project).toEqual(original);
  expect(edited.documents.sample.edges).toEqual(original.documents.sample.edges);
  expect(edited.documents.sample.nodes.filter(node => node.data.kindId === 'flow_return').map(node => node.data.properties)).toEqual(original.documents.sample.nodes.filter(node => node.data.kindId === 'flow_return').map(node => node.data.properties));
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify({ ...project, ...edited })))!;
  expect(loaded.documents.sample.nodes.find(node => node.id === scope.id)!.data.properties!.nativeScopeTail).toBe(false);
  expect(analyzeProject(loaded).diagnostics.some(item => item.level === 'error')).toBe(true);
  const recovered = transactNativeControl(loaded, scope.id, { scopeTail: true });
  expect(analyzeProject({ ...loaded, ...recovered }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
});
for (const language of languages) test(`native control inspector: ${language} owned arm tail context remains derived from its Branch`, () => {
  const project = nativeControlProjectFixture(language, 'all-return');
  expect(nativeControlEditorProfile(project, 'left')?.fields.includes('scopeTail')).toBe(false);
  expect(() => transactNativeControl(project, 'left', { scopeTail: true })).toThrow('SCOPE_TAIL');
});
for (const language of languages) test(`native control inspector: ${language} exposes effective native fields and hides owner IDs`, () => {
  const project = nativeControlProjectFixture(language, 'composed');
  const branch = nativeControlEditorProfile(project, 'outer')!, scope = nativeControlEditorProfile(project, 'left')!;
  expect(branch).toEqual({ kind: 'branch', language, scopeStyles: [], branchStyles: language === 'rust' ? ['statement', 'rust-tail'] : ['statement'], fields: language === 'rust' ? ['branchStyle', 'hasAlternative'] : ['hasAlternative'] });
  expect(scope).toEqual({ kind: 'scope', language, scopeStyles: language === 'cpp' ? ['block', 'embedded'] : language === 'rust' ? ['block'] : ['suite'], branchStyles: [], fields: language === 'cpp' ? ['scopeStyle'] : [] });
  expect(JSON.stringify([branch, scope])).not.toContain('nativeOwnerId');
  expect(nativeControlEditorProfile(project, 'value')).toBeUndefined();
});

test('native control inspector: C++ visible embedded statement and Block retain authored wiring on spelling edits', () => {
  const project = nativeControlProjectFixture('cpp', 'all-return'), before = structuredClone(project);
  project.documents.sample.nodes.find(node => node.id === 'left')!.data.properties!.authorOption = 'retain';
  const edited = transactNativeControl(project, 'left', { scopeStyle: 'block' });
  expect(project.documents.sample.nodes.find(node => node.id === 'left')!.data.properties!.nativeScopeStyle).toBe('embedded');
  expect(edited.documents.sample.edges).toEqual(before.documents.sample.edges);
  expect(edited.documents.sample.nodes.find(node => node.id === 'left')!.data.properties).toMatchObject({ nativeScopeStyle: 'block', nativeOwnerId: 'sample', authorOption: 'retain' });
  expect(analyzeProject({ ...project, ...edited }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const restored = transactNativeControl({ ...project, ...edited }, 'left', { scopeStyle: 'embedded' });
  expect(analyzeProject({ ...project, ...restored }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
});

test('native control inspector: a semantically invalid C++ embedded body stays visible and can recover to Block', () => {
  const project = nativeControlProjectFixture('cpp', 'composed'), original = structuredClone(project);
  const invalid = transactNativeControl(project, 'left', { scopeStyle: 'embedded' }), changed = { ...project, ...invalid };
  expect(changed.documents.sample.nodes.map(node => node.id)).toEqual(original.documents.sample.nodes.map(node => node.id));
  expect(changed.documents.sample.edges).toEqual(original.documents.sample.edges);
  expect(changed.variables).toEqual(original.variables);
  expect(analyzeProject(changed).diagnostics.some(item => item.level === 'error')).toBe(true);
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(changed)))!;
  expect(loaded.documents.sample.nodes.find(node => node.id === 'left')!.data.properties!.nativeScopeStyle).toBe('embedded');
  const recovered = transactNativeControl(loaded, 'left', { scopeStyle: 'block' });
  expect(analyzeProject({ ...loaded, ...recovered }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
});

for (const language of languages) test(`native control inspector: ${language} alternatives preserve deliberate invalid edges and recover after reload`, () => {
  const project = nativeControlProjectFixture(language, 'all-return'), before = structuredClone(project);
  const edited = transactNativeControl(project, 'branch', { hasAlternative: false }), changed = { ...project, ...edited };
  expect(project).toEqual(before);
  expect(changed.documents.sample.edges).toEqual(before.documents.sample.edges);
  expect(changed.documents.sample.nodes).toHaveLength(before.documents.sample.nodes.length);
  expect(analyzeProject(changed).diagnostics.some(item => item.level === 'error')).toBe(true);
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(changed)))!;
  expect(loaded.documents.sample.nodes.find(node => node.id === 'branch')!.data.properties!.nativeHasAlternative).toBe(false);
  const recovered = transactNativeControl(loaded, 'branch', { hasAlternative: true });
  expect(analyzeProject({ ...loaded, ...recovered }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
});

for (const scenario of ['all-return', 'typed-tail'] as const) test(`native control inspector: Rust ${scenario} Branch tail updates only actual arm-scope contexts`, () => {
  const project = nativeControlProjectFixture('rust', scenario), before = structuredClone(project);
  const edited = transactNativeControl(project, 'branch', { branchStyle: scenario === 'all-return' ? 'rust-tail' : 'statement' });
  const changed = { ...project, ...edited }, tail = scenario === 'all-return';
  expect(project).toEqual(before);
  expect(changed.documents.sample.edges).toEqual(before.documents.sample.edges);
  expect(changed.documents.sample.nodes.filter(node => node.data.kindId === 'native_scope').map(node => node.data.properties!.nativeScopeTail)).toEqual([tail, tail]);
  expect(changed.documents.sample.nodes.filter(node => node.data.kindId === 'flow_return').map(node => node.data.properties)).toEqual(before.documents.sample.nodes.filter(node => node.data.kindId === 'flow_return').map(node => node.data.properties));
  expect(analyzeProject(changed).diagnostics.some(item => item.level === 'error')).toBe(!tail);
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(changed)))!;
  const recovered = transactNativeControl(loaded, 'branch', { branchStyle: 'rust-tail' });
  expect(analyzeProject({ ...loaded, ...recovered }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
});

test('native control inspector: Rust direct else-if remains a direct Branch alternative without invented Scope nodes', () => {
  const project = nativeControlProjectFixture('rust', 'else-if'), original = structuredClone(project.documents.sample);
  const edited = transactNativeControl(project, 'branch', { branchStyle: 'rust-tail' });
  expect(edited.documents.sample.nodes.map(node => node.id)).toEqual(original.nodes.map(node => node.id));
  expect(edited.documents.sample.edges).toEqual(original.edges);
  expect(edited.documents.sample.nodes.find(node => node.id === 'left')!.data.properties!.nativeScopeTail).toBe(true);
  expect(edited.documents.sample.nodes.find(node => node.id === 'else-if')!.data.properties!.nativeControlStyle).toBe('rust-tail');
  expect(edited.documents.sample.nodes.filter(node => node.data.kindId === 'native_scope').every(node => node.data.properties!.nativeScopeTail === true)).toBe(true);
  expect(analyzeProject({ ...project, ...edited }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const restored = transactNativeControl({ ...project, ...edited }, 'branch', { branchStyle: 'statement' });
  expect(restored.documents.sample.nodes.filter(node => node.data.kindId === 'native_scope').every(node => node.data.properties!.nativeScopeTail === false)).toBe(true);
  expect(restored.documents.sample.nodes.find(node => node.id === 'else-if')!.data.properties!.nativeControlStyle).toBe('statement');
  expect(restored.documents.sample.nodes.filter(node => node.data.kindId === 'flow_return').map(node => node.data.properties)).toEqual(original.nodes.filter(node => node.data.kindId === 'flow_return').map(node => node.data.properties));
  expect(analyzeProject({ ...project, ...restored }).diagnostics.filter(item => item.level === 'error')).toEqual([]);
});

test('native control inspector: Rust false-linked Branch chains reject foreign/shared owners without partial edits', () => {
  for (const corruption of ['foreign', 'shared']) {
    const project = nativeControlProjectFixture('rust', 'else-if');
    if (corruption === 'foreign') project.documents.sample.nodes.find(node => node.id === 'else-if')!.data.properties!.nativeOwnerId = 'other';
    else project.documents.sample.edges.push({ id: 'shared-alternative', source: 'entry', sourceHandle: 'exec_out', target: 'else-if', targetHandle: 'exec_in', data: { pinType: 'execution' } });
    const before = structuredClone(project);
    expect(() => transactNativeControl(project, 'branch', { branchStyle: 'rust-tail' })).toThrow('ARM_OWNER');
    expect(project).toEqual(before);
  }
});

for (const language of languages) test(`native control inspector: ${language} missing alternatives and conditions are not reconstructed by option edits`, () => {
  const project = nativeControlProjectFixture(language, 'all-return'), body = project.documents.sample;
  body.edges = body.edges.filter(edge => !(edge.source === 'branch' && edge.sourceHandle === 'false_exec') && edge.targetHandle !== 'condition');
  const before = structuredClone(body), edited = transactNativeControl(project, 'branch', { hasAlternative: true });
  expect(edited.documents.sample.edges).toEqual(before.edges);
  expect(edited.documents.sample.nodes).toHaveLength(before.nodes.length);
  expect(analyzeProject({ ...project, ...edited }).diagnostics.some(item => item.level === 'error')).toBe(true);
});

for (const language of languages) for (const corruption of ['control owner', 'entry owner', 'body owner', 'scope index', 'scope mirror', 'foreign scope mirrors', 'definition', 'target', 'reference owner'] as const) test(`native control inspector rejects ${language} ${corruption}`, () => {
  const project = nativeControlProjectFixture(language, 'composed');
  if (corruption === 'control owner') project.documents.sample.nodes.find(node => node.id === 'outer')!.data.properties!.nativeOwnerId = 'other';
  if (corruption === 'entry owner') project.documents.sample.nodes.find(node => node.id === 'entry')!.data.graphBinding!.symbolId = 'other';
  if (corruption === 'body owner') project.functions[0].overloads[0].graphTabId = 'other';
  if (corruption === 'scope index') project.variables.find(variable => variable.id === 'left-step')!.scopedNodeId = 'right';
  if (corruption === 'scope mirror') project.documents.sample.nodes.find(node => node.id === 'left-step')!.data.properties!.scopeOwnerId = 'right';
  if (corruption === 'foreign scope mirrors') { project.variables.find(variable => variable.id === 'left-step')!.scopedNodeId = 'right'; project.documents.sample.nodes.find(node => node.id === 'left-step')!.data.properties!.scopeOwnerId = 'right'; }
  if (corruption === 'definition') project.documents['main-graph'].nodes = [];
  if (corruption === 'target') project.documents.sample.metadata = { ...project.documents.sample.metadata!, targetLanguage: 'go' };
  if (corruption === 'reference owner') project.documents['main-graph'].nodes.push(structuredClone(project.documents.sample.nodes.find(node => node.id === 'right-get')!));
  const before = structuredClone(project);
  expect(() => transactNativeControl(project, 'outer', { hasAlternative: true })).toThrow();
  expect(project).toEqual(before);
});

for (const language of languages) test(`native control inspector: ${language} foreign fields and borrowed scope/tail spellings reject`, () => {
  const project = nativeControlProjectFixture(language, 'all-return');
  expect(() => transactNativeControl(project, 'branch', { nativeOwnerId: 'other' } as never)).toThrow('EDIT');
  expect(() => transactNativeControl(project, 'branch', { scopeStyle: 'block' })).toThrow('EDIT');
  expect(() => transactNativeControl(project, 'left', { hasAlternative: true })).toThrow('EDIT');
  expect(() => transactNativeControl(project, 'left', { scopeStyle: language === 'gdscript' ? 'block' : 'suite' })).toThrow('SCOPE_STYLE');
  if (language !== 'rust') expect(() => transactNativeControl(project, 'branch', { branchStyle: 'rust-tail' })).toThrow('BRANCH_STYLE');
});

test('native control inspector: Rust tail changes reject foreign or shared arm Scope owners atomically', () => {
  for (const corruption of ['foreign', 'shared']) {
    const project = nativeControlProjectFixture('rust', 'all-return');
    if (corruption === 'foreign') project.documents.sample.nodes.find(node => node.id === 'left')!.data.properties!.nativeOwnerId = 'other';
    else project.documents.sample.edges.push({ id: 'shared-arm', source: 'entry', sourceHandle: 'exec_out', target: 'left', targetHandle: 'exec_in', data: { pinType: 'execution' } });
    const before = structuredClone(project);
    expect(() => transactNativeControl(project, 'branch', { branchStyle: 'rust-tail' })).toThrow('ARM_OWNER');
    expect(project).toEqual(before);
  }
});

test('native control inspector: C++ Empty Statement is owner-aware and has no language-inapplicable fields', () => {
  const project = nativeControlProjectFixture('cpp', 'empty-statement');
  expect(nativeControlEditorProfile(project, 'empty')).toEqual({ kind: 'empty', language: 'cpp', scopeStyles: [], branchStyles: [], fields: [] });
  expect(transactNativeControl(project, 'empty', {}).documents).toEqual(project.documents);
  expect(() => transactNativeControl(project, 'empty', { scopeStyle: 'embedded' })).toThrow('EDIT');
});
