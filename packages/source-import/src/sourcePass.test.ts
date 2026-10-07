import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { analyzeProject, normalizeProjectSnapshot } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import cases from '../test/source-pass-cases.json';
import saved from '../test/source-pass-graphs.fixture.json';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { previewPythonImport } from './python';
import { acceptSourceImportReview, reviewSourceImportGraph, reviewNativeScalarImportGraph, reviewSourceReimport, acceptSourceReimport } from './validation';
configureNativeInventoryRuntime();

for (const fixture of cases) test(`explicit pass sealed/source/native/persistence ${fixture.id}`, async () => {
  const file = fixture.language === 'python' ? 'pass.py' : 'pass.gd';
  const preview = await previewPythonImport(fixture.source);
  const review = fixture.language === 'python' ? reviewSourceImportGraph(preview, preview.regions.find(part => part.kind === 'candidate')!, file, false, 'library') : await reviewNativeScalarImportGraph(fixture.source, 'gdscript', file);
  expect(review.diagnostics).toEqual([]);
  const project = await acceptSourceImportReview(review, fixture.source, file, false, 'library');
  expect(project.documents).toEqual(saved[fixture.id as keyof typeof saved].documents);
  expect(Object.values(project.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'source_pass')).toHaveLength(fixture.count);
  if (fixture.language === 'python') {
    const native = spawnSync('python', ['-X', 'utf8', '-c', 'import ast,json,sys; assert sys.version_info[:2]==(3,11); a,b=json.load(sys.stdin); compile(a,"original.py","exec"); compile(b,"generated.py","exec"); assert ast.dump(ast.parse(a))==ast.dump(ast.parse(b))'], { input: JSON.stringify([fixture.source, review.generated]), encoding: 'utf8' });
    expect(native.status, native.stderr).toBe(0);
  }
  const same = await reviewSourceReimport(project, fixture.source, file);
  expect(same.diagnostics).toEqual([]); expect(same.conflicts).toEqual([]);
  expect(acceptSourceReimport(same, project, fixture.source).documents).toEqual(project.documents);
});

for (const id of ['py-empty', 'gd-unit'] as const) test(`pass mutation and deleted sole statement guard ${id}`, () => {
  const original = normalizeProjectSnapshot(structuredClone(saved[id]))!;
  for (const mutation of ['language', 'input', 'output', 'inline', 'binding', 'wire', 'delete']) {
    const project = structuredClone(original), doc = project.documents[project.functions[0].id], pass = doc.nodes.find(node => node.data.kindId === 'source_pass')!;
    if (mutation === 'language') pass.data.properties!.sourcePassLanguage = 'rust';
    if (mutation === 'input') pass.data.inputs.push({ id: 'val', label: 'Value', type: 'data_number' });
    if (mutation === 'output') pass.data.outputs.push({ id: 'val', label: 'Value', type: 'data_number' });
    if (mutation === 'inline') pass.data.inlineValues.val = 1;
    if (mutation === 'binding') pass.data.graphBinding = { kind: 'variable_ref', symbolId: 'hidden' };
    if (mutation === 'wire') doc.edges[0].data = { pinType: 'data_number' };
    if (mutation === 'delete') { doc.nodes = doc.nodes.filter(node => node !== pass); doc.edges = []; }
    for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    const errors = analyzeProject(project).diagnostics.filter(item => item.level === 'error');
    expect(errors.length, mutation).toBeGreaterThan(0);
    expect(() => transpileProject({ ...project, projectEvents: project.events }), mutation).toThrow();
  }
});

for (const fixture of cases.filter(item => item.language === 'gdscript' && item.id !== 'gd-unit')) test(`GDScript sequence conflict choices ${fixture.id}`, async () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[fixture.id as keyof typeof saved]))!;
  const doc = project.documents[project.functions[0].id], pass = doc.nodes.find(node => node.data.kindId === 'source_pass')!;
  const incomingEdge = doc.edges.find(edge => edge.target === pass.id && edge.data?.pinType === 'execution')!;
  const outgoing = doc.edges.find(edge => edge.source === pass.id && edge.data?.pinType === 'execution')!;
  incomingEdge.target = outgoing.target; incomingEdge.targetHandle = outgoing.targetHandle;
  doc.nodes = doc.nodes.filter(node => node.id !== pass.id); doc.edges = doc.edges.filter(edge => edge !== outgoing);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const incoming = fixture.source.replace(/func (\w+)/, 'func incoming_$1');
  const review = await reviewSourceReimport(project, incoming, 'pass.gd');
  expect(review.diagnostics).toEqual([]); expect(review.conflicts).toHaveLength(1);
  expect(() => acceptSourceReimport(review, project, incoming)).toThrow('REIMPORT_CONFLICT');
  expect(acceptSourceReimport(review, project, incoming, 'keep-graph').documents).toEqual(project.documents);
  const replaced = acceptSourceReimport(review, project, incoming, 'use-source');
  expect(replaced.functions[0].name).toStartWith('incoming_');
  expect(Object.values(replaced.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'source_pass')).toHaveLength(fixture.count);
});

for (const id of ['gd-ordered', 'gd-natural', 'gd-bare', 'gd-passes'] as const) test(`GDScript saved sequence guards ${id}`, () => {
  const original = normalizeProjectSnapshot(structuredClone(saved[id]))!;
  for (const mutation of ['language', 'input', 'output', 'inline', 'binding', 'wire', 'fanout', 'orphan', 'cycle', 'nonvoid']) {
    const project = structuredClone(original), doc = project.documents[project.functions[0].id], pass = doc.nodes.find(node => node.data.kindId === 'source_pass')!;
    if (mutation === 'language') pass.data.properties!.sourcePassLanguage = 'rust';
    if (mutation === 'input') pass.data.inputs.push({ id: 'value', label: 'Value', type: 'data_number' });
    if (mutation === 'output') pass.data.outputs = [];
    if (mutation === 'inline') pass.data.inlineValues.value = 1;
    if (mutation === 'binding') pass.data.graphBinding = { kind: 'variable_ref', symbolId: 'hidden' };
    if (mutation === 'wire') doc.edges.find(edge => edge.target === pass.id)!.data!.pinType = 'data_number';
    if (mutation === 'fanout') doc.edges.push({ ...doc.edges.find(edge => edge.target === pass.id)!, id: 'duplicate-flow' });
    if (mutation === 'orphan') doc.nodes.push({ ...structuredClone(pass), id: 'orphan' });
    if (mutation === 'cycle') doc.edges.push({ id: 'cycle', source: pass.id, sourceHandle: 'exec_out', target: pass.id, targetHandle: 'exec_in', data: { pinType: 'execution' } });
    if (mutation === 'nonvoid') {
      // Unit natural/bare bodies cannot become typed functions without an authored value Return.
      if (id === 'gd-ordered') continue;
      const definition = project.documents['main-graph'].nodes[0];
      definition.data.properties!.nativeReturnType = 'int'; definition.data.properties!.nativeAuthoredReturnType = 'int';
    }
    for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error').length, mutation).toBeGreaterThan(0);
    expect(() => transpileProject({ ...project, projectEvents: project.events }), mutation).toThrow();
  }
});

for (const source of [
  'func missing() -> int:\n    pass\n    pass\n',
  'func dead() -> void:\n    return\n    pass\n',
  'func hidden(a: int) -> int:\n    pass\n    return missing\n',
]) test(`GDScript source sequence rejection ${source}`, async () => {
  const review = await reviewNativeScalarImportGraph(source, 'gdscript', 'pass.gd');
  expect(review.snapshot).toBeUndefined(); expect(review.diagnostics.length).toBeGreaterThan(0);
});

for (const id of ['py-class-empty', 'py-class-members'] as const) test(`Python class Pass actual ownership guards ${id}`, () => {
  const original = normalizeProjectSnapshot(structuredClone(saved[id]))!;
  for (const mutation of ['placement', 'erase-placement', 'owner', 'class-language', 'retarget', 'input', 'inline', 'binding', 'disconnect', 'fanout', 'cycle', 'move-body', 'delete']) {
    const project = structuredClone(original), home = project.documents['main-graph'];
    const pass = home.nodes.find(node => node.data.kindId === 'source_pass')!;
    if (mutation === 'placement') pass.data.properties!.sourcePassPlacement = 'file';
    if (mutation === 'erase-placement') { delete pass.data.properties!.sourcePassPlacement; delete pass.data.properties!.ownerClassId; }
    if (mutation === 'owner') pass.data.properties!.ownerClassId = 'foreign';
    if (mutation === 'class-language') home.nodes[0].data.properties!.sourceClassLanguage = 'gdscript';
    if (mutation === 'retarget') { project.targetLanguage = 'gdscript'; home.metadata!.targetLanguage = 'gdscript'; }
    if (mutation === 'input') pass.data.inputs.push({ id: 'value', label: 'Value', type: 'data_any' });
    if (mutation === 'inline') pass.data.inlineValues.value = 'hidden';
    if (mutation === 'binding') pass.data.graphBinding = { kind: 'variable_ref', symbolId: 'hidden' };
    if (mutation === 'disconnect') home.edges = home.edges.filter(edge => edge.target !== pass.id);
    if (mutation === 'fanout') home.edges.push({ ...home.edges.find(edge => edge.target === pass.id)!, id: 'duplicate' });
    if (mutation === 'cycle') home.edges.push({ id: 'cycle', source: pass.id, sourceHandle: 'exec_out', target: pass.id, targetHandle: 'exec_in', data: { pinType: 'execution' } });
    if (mutation === 'move-body') {
      home.nodes = home.nodes.filter(node => node !== pass); home.edges = home.edges.filter(edge => edge.source !== pass.id && edge.target !== pass.id);
      project.documents['foreign-body'] = { nodes: [pass], edges: [] };
    }
    if (mutation === 'delete') {
      if (id !== 'py-class-empty') continue;
      home.nodes = home.nodes.filter(node => node !== pass); home.edges = [];
    }
    for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error').length, mutation).toBeGreaterThan(0);
    expect(() => transpileProject({ ...project, projectEvents: project.events }), mutation).toThrow();
  }
});

test('Python imported class method deletion cannot inject replacement Pass', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class-members']))!;
  const doc = project.documents[project.functions[0].id];
  doc.nodes = doc.nodes.filter(node => node.data.kindId === 'function_entry'); doc.edges = [];
  for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(analyzeProject(project).diagnostics.some(item => item.code === 'PYTHON_BODY_REQUIRED')).toBe(true);
  expect(() => transpileProject({ ...project, projectEvents: project.events })).toThrow();
});

for (const id of ['py-class-passes', 'py-class-members', 'py-class-composed'] as const) test(`Python class Pass deletion and both reimport choices ${id}`, async () => {
  const fixture = cases.find(item => item.id === id)!;
  const project = normalizeProjectSnapshot(structuredClone(saved[id]))!;
  const home = project.documents['main-graph'], pass = home.nodes.find(node => node.data.kindId === 'source_pass')!;
  const incomingEdge = home.edges.find(edge => edge.target === pass.id)!, outgoing = home.edges.find(edge => edge.source === pass.id)!;
  incomingEdge.target = outgoing.target; incomingEdge.targetHandle = outgoing.targetHandle;
  home.nodes = home.nodes.filter(node => node !== pass); home.edges = home.edges.filter(edge => edge !== outgoing);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const incoming = fixture.source.replace(/class (\w+)/, 'class Incoming$1');
  const review = await reviewSourceReimport(project, incoming, 'pass.py');
  expect(review.diagnostics).toEqual([]); expect(review.conflicts).toHaveLength(1);
  expect(() => acceptSourceReimport(review, project, incoming)).toThrow('REIMPORT_CONFLICT');
  expect(acceptSourceReimport(review, project, incoming, 'keep-graph').documents).toEqual(project.documents);
  const replaced = acceptSourceReimport(review, project, incoming, 'use-source');
  expect(replaced.classes[0].name).toStartWith('Incoming');
  expect(Object.values(replaced.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'source_pass')).toHaveLength(fixture.count);
});

test('Comment-only Python field declarations cannot supply a missing class body', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class-empty']))!;
  const home = project.documents['main-graph'], pass = home.nodes.find(node => node.data.kindId === 'source_pass')!;
  const cls = project.classes[0];
  project.variables.push({ kind: 'variable', id: 'field', name: 'field', classId: cls.id, binding: 'instance', visibility: 'public', type: 'data_number' });
  pass.data = { kindId: 'var_define', label: 'Declare field', category: 'Variables', inputs: [{ id: 'exec_in', label: '', type: 'execution' }], outputs: [{ id: 'exec_out', label: '', type: 'execution' }], inlineValues: {}, properties: { symbolId: 'field', name: 'field', type: 'data_number', declarationOnly: true, hasInitializer: false } };
  expect(analyzeProject(project).diagnostics.some(item => item.code === 'PYTHON_CLASS_BODY_REQUIRED')).toBe(true);
  expect(() => transpileProject({ ...project, projectEvents: project.events })).toThrow('PYTHON_CLASS_BODY_REQUIRED');
});

test('Python class imports without class-level Pass guard every new method body', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class']))!;
  const definitions = Object.values(project.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'function_implement');
  expect(definitions).toHaveLength(2);
  expect(definitions.every(node => node.data.properties?.sourceBodyLanguage === 'python')).toBe(true);
  for (const fn of project.functions) {
    const changed = structuredClone(project), doc = changed.documents[fn.id];
    doc.nodes = doc.nodes.filter(node => node.data.kindId === 'function_entry'); doc.edges = [];
    for (const node of Object.values(changed.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(changed)))!;
    expect(analyzeProject(reloaded).diagnostics.some(item => item.code === 'PYTHON_BODY_REQUIRED')).toBe(true);
    expect(() => transpileProject({ ...reloaded, projectEvents: reloaded.events })).toThrow('PYTHON_BODY_REQUIRED');
  }
});

test('Python class imports without class-level Pass guard removed members', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-class']))!;
  const home = project.documents['main-graph'];
  home.nodes = home.nodes.filter(node => node.data.kindId === 'class_define'); home.edges = [];
  for (const node of home.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(analyzeProject(project).diagnostics.some(item => item.code === 'PYTHON_CLASS_BODY_REQUIRED')).toBe(true);
  expect(() => transpileProject({ ...project, projectEvents: project.events })).toThrow();
});
