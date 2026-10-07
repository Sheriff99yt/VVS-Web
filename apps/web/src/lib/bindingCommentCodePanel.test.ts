import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { analyzeProject, normalizeProjectSnapshot, type GraphNode } from '@vvs/graph-types';
import { normalizedImportSyntax, reviewCSharpImportGraph, reviewNativeScalarImportGraph, reviewSourceImportGraph } from '@vvs/source-import/validation';
import { previewJavaScriptImport, previewPythonImport } from '@vvs/source-import';
import saved from '../../../../packages/source-import/test/binding-comment-graphs.fixture.json';
import sources from '../../../../packages/source-import/test/binding-comment-cases.json';
import groups from '../../../../packages/source-import/test/source-binding-group-graphs.fixture.json';
import { CSHARP_GROUP_CASES } from '../../../../packages/source-import/test/csharpGroupCases';
import { configureCSharpTestRuntime } from '../../../../packages/source-import/test/csharpRuntime';
import { configureNativeInventoryRuntime } from '../../../../packages/source-import/test/nativeInventoryRuntime';
import { emitProjectLikeCodePanel } from './emitProjectCode';
configureCSharpTestRuntime(); configureNativeInventoryRuntime();

for (const fixture of sources) test(`disk Code panel preserves grouped comment ownership ${fixture.id}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[fixture.id as keyof typeof saved]))!;
  const result = emitProjectLikeCodePanel(project);
  expect(normalizedImportSyntax(result.files[0].content)).toBe(normalizedImportSyntax(fixture.source));
  for (const doc of Object.values(project.documents)) for (const comment of doc.nodes.filter(node => node.type === 'vvs_comment_node')) {
    const range = result.sourceMap[comment.id]![0];
    expect(range).toBeDefined();
    const lines = result.files[0].content.split('\n').slice(range.startLine - 1, range.endLine);
    expect(lines.every(line => line.trimStart().startsWith('//'))).toBe(true);
    expect(lines.every(line => line.startsWith('    '))).toBe(true);
    if (fixture.id === 'nested-child') expect(lines.every(line => line.startsWith('        '))).toBe(true);
  }
  expect(emitProjectLikeCodePanel(project, { emitUserComments: false }).files[0].content).not.toContain('//');
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(result.files);
});

const authoredComment = (target: GraphNode, id: string): GraphNode => ({ id, type: 'vvs_comment_node', position: { x: 0, y: -500 }, data: { label: 'Comment', category: 'Comment', inputs: [], outputs: [], inlineValues: {}, properties: { commentMemberIds: [target.id], commentText: 'owned explanation\r\nreturn MISSING_BINDING;\u2028final explanation' } } });
for (const language of ['javascript', 'python', 'csharp', 'cpp'] as const) test(`declarator child author comments stay in their lexical function ${language}`, async () => {
  const project = language === 'javascript' || language === 'python' ? normalizeProjectSnapshot(structuredClone(groups[language === 'javascript' ? 'javascript/ordered-const' : 'python/repeated-target']))!
    : (language === 'csharp' ? await reviewCSharpImportGraph(CSHARP_GROUP_CASES[0].source, 'Groups.cs')
      : await reviewNativeScalarImportGraph('int probe(int a) { auto first = a, second = first + 1; return second; }', 'cpp', 'group.cpp')).snapshot!;
  expect(project).toBeDefined();
  const entry = Object.entries(project.documents).find(([, doc]) => doc.nodes.some(node => ['source_binding_group', 'csharp_declaration_group', 'native_declaration_group'].includes(String(node.data.kindId))))!;
  const [tabId, doc] = entry, child = doc.nodes.filter(node => node.data.properties?.groupOwnerId && ['var_define', 'variable_set'].includes(String(node.data.kindId))).at(-1)!;
  doc.nodes.push(authoredComment(child, 'owned-comment'));
  expect(analyzeProject(project).ok, JSON.stringify(analyzeProject(project).diagnostics)).toBe(true);
  const result = emitProjectLikeCodePanel(project), content = result.files[0].content;
  const range = result.sourceMap['owned-comment']![0];
  const lines = content.split('\n').slice(range.startLine - 1, range.endLine);
  expect(lines).toHaveLength(3);
  expect(lines.every(line => line.startsWith('    ') && line.trimStart().startsWith(language === 'python' ? '#' : '//'))).toBe(true);
  expect(range.endLine).toBeLessThan(result.sourceMap[child.id]![0].startLine);
  expect(project.documents[tabId].nodes.find(node => node.id === child.id)).toBe(child);
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(result.files);
  if (language === 'python') {
    const native = spawnSync('python', ['-X', 'utf8', '-c', 'import ast,json,sys; assert sys.version_info[:2]==(3,11); a,b=json.load(sys.stdin); assert ast.dump(ast.parse(a))==ast.dump(ast.parse(b)); compile(b,"comment.py","exec")'], { input: JSON.stringify([emitProjectLikeCodePanel(project, { emitUserComments: false }).files[0].content, content]), encoding: 'utf8' });
    expect(native.status, native.stderr).toBe(0);
  }
});

for (const language of ['javascript', 'python'] as const) test(`loop index/header comments print before the loop ${language}`, async () => {
  const source = language === 'javascript' ? 'function sum(a) { let total = Number(a); for (let index = 0; index < 4; index++) { total += index; } return total; }'
    : 'def sum():\n    total = 0\n    for index in range(4):\n        total = total + index\n    return total\n';
  const preview = await (language === 'javascript' ? previewJavaScriptImport : previewPythonImport)(source);
  const review = reviewSourceImportGraph(preview, preview.regions.find(region => region.kind === 'candidate')!, `loop.${language === 'javascript' ? 'js' : 'py'}`, false, 'library');
  expect(review.diagnostics).toEqual([]);
  const project = review.snapshot!, doc = project.documents[project.functions[0].id];
  const loop = doc.nodes.find(node => node.data.kindId === 'flow_for')!, edge = doc.edges.find(edge => edge.source === loop.id && edge.sourceHandle === 'init_exec')!;
  doc.nodes.push(authoredComment(doc.nodes.find(node => node.id === edge.target)!, 'header-comment'));
  const result = emitProjectLikeCodePanel(project);
  expect(result.sourceMap['header-comment']![0].endLine).toBeLessThan(result.sourceMap[loop.id]![0].startLine);
});
