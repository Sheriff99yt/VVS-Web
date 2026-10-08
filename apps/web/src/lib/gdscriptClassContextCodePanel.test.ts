import { expect, test } from 'bun:test';
import { analyzeProject, normalizeProjectSnapshot, MAIN_GRAPH_CONTAINER_ID } from '@vvs/graph-types';
import { emitProjectLikeCodePanel } from './emitProjectCode';
import { gdscriptClassContextFixture, GDSCRIPT_CONTEXT_CASES } from './gdscriptClassContextFixtures';

for (const kind of GDSCRIPT_CONTEXT_CASES) test(`GDScript current creation and saved Code-panel class context ${kind}`, () => {
  const project = gdscriptClassContextFixture(kind);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const result = emitProjectLikeCodePanel(project);
  expect(result.files).toHaveLength(1);
  const code = result.files[0].content;
  expect(code).toContain(kind.startsWith('script') ? 'class_name Probe' : 'class Probe:');
  if (kind.endsWith('handler') || kind.endsWith('method')) expect(code).toContain(kind.startsWith('script') ? '\nfunc on_start() -> void:\n    pass' : '\n    func on_start() -> void:\n        pass');
  if (kind.endsWith('method')) expect(code).toContain(kind.startsWith('script') ? '\nfunc probe() -> void:\n    pass' : '\n    func probe() -> void:\n        pass');
  if (kind === 'script-composed-method') {
    expect(code).toContain('class_name Probe');
    expect(code).toContain('\nvar value = 1');
    expect(code).toContain('class ContextBase:\n    pass');
    expect(code).toContain('class Child extends ContextBase:\n    pass');
  }
  for (const node of Object.values(project.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'source_pass')) {
    expect(result.sourceMap[node.id]).toHaveLength(1);
    const span = result.sourceMap[node.id]![0];
    expect(code.split('\n').slice(span.startLine - 1, span.endLine).join('\n').trim()).toBe('pass');
  }
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(result.files);
  const home = project.documents[MAIN_GRAPH_CONTAINER_ID];
  for (const doc of Object.values(project.documents)) { doc.nodes = doc.nodes.filter(node => node.data.kindId !== 'source_pass'); doc.edges = doc.edges.filter(edge => doc.nodes.some(node => node.id === edge.source) && doc.nodes.some(node => node.id === edge.target)); }
  const invalid = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(Object.values(invalid.documents).flatMap(doc => doc.nodes).some(node => node.data.kindId === 'source_pass')).toBe(false);
  if (!['script-empty', 'script-pass'].includes(kind)) expect(() => emitProjectLikeCodePanel(invalid)).toThrow();
  else expect(emitProjectLikeCodePanel(invalid).files[0].content).toContain('class_name Probe');
  home.nodes.find(node => node.data.kindId === 'class_define')!.data.properties!.gdscriptClassContext = 'unknown';
  expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!)).toThrow('GDSCRIPT_CLASS_CONTEXT');
});
