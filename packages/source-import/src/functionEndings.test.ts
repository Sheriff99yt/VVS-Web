import { expect, test } from 'bun:test';
import { parse } from 'acorn';
import { spawnSync } from 'node:child_process';
import { analyzeProject, applyFunctionReturnBinding, normalizeProjectSnapshot } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import cases from '../test/function-ending-cases.json';
import saved from '../test/function-ending-graphs.fixture.json';
import { previewJavaScriptImport } from './parser';
import { previewPythonImport } from './python';
import { acceptSourceImportReview, acceptSourceReimport, reviewSourceImportGraph, reviewSourceReimport } from './validation';

for (const fixture of cases) test(`authored function endings: ${fixture.id}`, async () => {
  const preview = await (fixture.language === 'python' ? previewPythonImport : previewJavaScriptImport)(fixture.source);
  const file = 'endings.' + (fixture.language === 'python' ? 'py' : 'js');
  const program = fixture.program === true;
  const review = reviewSourceImportGraph(preview, preview.regions.find(region => region.kind === 'candidate')!, file, program, program ? 'program' : 'library');
  expect(review.diagnostics).toEqual([]);
  const project = await acceptSourceImportReview(review, fixture.source, file, program, program ? 'program' : 'library');
  expect(project.documents).toEqual(saved[fixture.id as keyof typeof saved].documents);
  const returns = Object.values(project.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'flow_return');
  expect(returns).toHaveLength(fixture.returns);
  const bare = returns.filter(node => node.data.properties?.sourceReturnForm === 'bare');
  expect(bare).toHaveLength(fixture.bare);
  expect(bare.every(node => node.data.inputs.length === 1 && node.data.inputs[0].type === 'execution')).toBe(true);
  expect(project.functions.every(fn => fn.overloads.every(overload => overload.returnType !== 'void'))).toBe(true);
  if (fixture.language === 'javascript') {
    const syntax = (source: string) => JSON.stringify(parse(source, { ecmaVersion: 2022, sourceType: 'module' }), (key, value) => ['start', 'end', 'raw'].includes(key) ? undefined : Array.isArray(value) ? value.filter(item => item?.type !== 'EmptyStatement') : value);
    expect(syntax(review.generated)).toBe(syntax(fixture.source));
  } else {
    const native = spawnSync('python', ['-X', 'utf8', '-c', 'import ast,json,sys; assert sys.version_info[:2]==(3,11); a,b=json.load(sys.stdin); compile(a,"original.py","exec"); compile(b,"generated.py","exec"); assert ast.dump(ast.parse(a))==ast.dump(ast.parse(b))'], { input: JSON.stringify([fixture.source, review.generated]), encoding: 'utf8' });
    expect(native.status, native.stderr).toBe(0);
  }
  const same = await reviewSourceReimport(project, fixture.source, file);
  expect(same.diagnostics).toEqual([]); expect(same.conflicts).toEqual([]);
  expect(acceptSourceReimport(same, project, fixture.source).documents).toEqual(project.documents);
});

for (const language of ['javascript', 'python'] as const) test(`bare returns survive signature edits and reject hidden payloads: ${language}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[language === 'javascript' ? 'js-bare' : 'py-bare']))!;
  const fn = project.functions[0], doc = project.documents[fn.id], ret = doc.nodes.find(node => node.data.kindId === 'flow_return')!;
  const changed = structuredClone(fn); changed.overloads[0].returnType = 'data_number';
  expect(applyFunctionReturnBinding(ret.data, changed).inputs).toEqual(ret.data.inputs);
  for (const mutate of [
    () => { ret.data.properties!.sourceReturnLanguage = 'rust'; },
    () => { ret.data.properties!.sourceReturnForm = 'invented'; },
    () => { ret.data.inputs.push({ id: 'val', type: 'data_number', label: 'Value' }); },
    () => { ret.data.inlineValues = { val: 42 }; },
    () => { ret.data.outputs.push({ id: 'val', type: 'data_number', label: 'Value' }); },
    () => { doc.edges.push({ id: 'hidden', source: doc.nodes[0].id, sourceHandle: 'val', target: ret.id, targetHandle: 'val', data: { pinType: 'data_number' } }); },
  ]) {
    const original = structuredClone(doc);
    mutate();
    for (const node of doc.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    expect(analyzeProject(project).diagnostics.some(item => item.code === 'SOURCE_RETURN_FORM')).toBe(true);
    expect(() => transpileProject({ ...project, projectEvents: project.events })).toThrow('SOURCE_RETURN_FORM');
    Object.assign(doc, original);
    // Keep the captured return identity while restoring the rest of the document.
    Object.assign(ret, doc.nodes.find(node => node.id === ret.id)!);
    doc.nodes = doc.nodes.map(node => node.id === ret.id ? ret : node);
  }
});

for (const [language, source] of [
  ['javascript', 'function bad() { return; let a = 1; }'],
  ['python', 'def bad():\n    return\n    a = 1\n'],
  ['python', 'def empty():\n    pass\n'],
] as const) test(`unsupported endings remain guarded ${language}: ${source}`, async () => {
  const preview = await (language === 'python' ? previewPythonImport : previewJavaScriptImport)(source);
  const region = preview.regions.find(region => region.kind === 'candidate');
  const review = region && reviewSourceImportGraph(preview, region, 'guard.' + (language === 'python' ? 'py' : 'js'), false, 'library');
  expect(review?.snapshot).toBeUndefined();
  expect(Boolean(preview.diagnostics.length || preview.regions.some(part => part.reason) || review?.diagnostics.length)).toBe(true);
});
