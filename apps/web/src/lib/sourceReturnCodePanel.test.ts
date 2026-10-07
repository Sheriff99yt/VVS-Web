import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { analyzeProject, editSourceReturn, normalizeProjectSnapshot } from '@vvs/graph-types';
import { normalizedImportSyntax, reviewSourceReimport, acceptSourceReimport } from '@vvs/source-import/validation';
import saved from '../../../../packages/source-import/test/function-ending-graphs.fixture.json';
import { emitProjectLikeCodePanel } from './emitProjectCode';
import { applyFunctionUpdateToDocuments } from './symbolLifecycle';

for (const language of ['javascript', 'python'] as const) test(`edited Return Code panel, persistence, signature refresh and both conflicts ${language}`, async () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[language === 'javascript' ? 'js-bare' : 'py-bare']))!, fn = project.functions[0];
  const ret = project.documents[fn.id].nodes.find(node => node.data.kindId === 'flow_return')!;
  project.documents[fn.id] = editSourceReturn(project.documents[fn.id], ret.id, language, { form: 'value' }, project.functions);
  const invalid = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(analyzeProject(invalid).diagnostics.some(item => item.code === 'SOURCE_RETURN_VALUE_REQUIRED')).toBe(true);
  const node = project.documents[fn.id].nodes.find(node => node.id === ret.id)!;
  node.data.inlineValues[node.data.inputs.find(pin => pin.type !== 'execution')!.id] = 'edited';
  expect(analyzeProject(project).ok).toBe(true);
  project.documents = applyFunctionUpdateToDocuments(project.documents, fn);
  const output = emitProjectLikeCodePanel(project), generated = output.files[0].content;
  expect(output.sourceMap[ret.id]?.some(span => generated.split('\n')[span.startLine - 1].trimStart().startsWith('return '))).toBe(true);
  const expected = language === 'javascript' ? 'function done() { return "edited"; }' : 'def done():\n    return "edited"\n';
  if (language === 'javascript') {
    expect(normalizedImportSyntax(generated)).toBe(normalizedImportSyntax(expected));
    const native = spawnSync('bun', ['-e', 'import { parse } from "acorn"; const [a,b]=await Bun.stdin.json(); const syntax=s=>JSON.stringify(parse(s,{ecmaVersion:2022,sourceType:"module"}),(k,v)=>["start","end","raw"].includes(k)?undefined:v); if(syntax(a)!==syntax(b))throw new Error("ACORN_RETURN_AST");'], { cwd: resolve(import.meta.dir, '../../../../packages/source-import'), input: JSON.stringify([expected, generated]), encoding: 'utf8' });
    expect(native.status, native.stderr).toBe(0);
  }
  else {
    const native = spawnSync('python', ['-X', 'utf8', '-c', 'import ast,json,sys; assert sys.version_info[:2]==(3,11); a,b=json.load(sys.stdin); compile(b,"return.py","exec"); assert ast.dump(ast.parse(a))==ast.dump(ast.parse(b))'], { input: JSON.stringify([expected, generated]), encoding: 'utf8' });
    expect(native.status, native.stderr).toBe(0);
  }
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(emitProjectLikeCodePanel(loaded).files).toEqual(output.files);
  const incoming = language === 'javascript' ? 'function done() { return 8; }' : 'def done():\n    return 8\n';
  const review = await reviewSourceReimport(loaded, incoming, 'endings.' + (language === 'javascript' ? 'js' : 'py'));
  expect(review.diagnostics).toEqual([]); expect(review.conflicts).toHaveLength(1);
  expect(emitProjectLikeCodePanel(acceptSourceReimport(review, loaded, incoming, 'keep-graph')).files).toEqual(output.files);
  expect(emitProjectLikeCodePanel(acceptSourceReimport(review, loaded, incoming, 'use-source')).files[0].content).toContain('return 8');
  for (const node of Object.values(loaded.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(loaded).files).toEqual(output.files);
});
