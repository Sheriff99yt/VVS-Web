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
