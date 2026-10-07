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
