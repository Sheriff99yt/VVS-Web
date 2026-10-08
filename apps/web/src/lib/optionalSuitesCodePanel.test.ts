import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { createEmptyProjectSnapshot, normalizeProjectSnapshot, type GraphNode, type GraphEdge } from '@vvs/graph-types';
import { emitProjectLikeCodePanel } from './emitProjectCode';
const execIn = { id: 'exec_in', label: '', type: 'execution' as const }, execOut = { id: 'exec_out', label: '', type: 'execution' as const };
const edge = (id: string, source: string, sourceHandle: string, target: string, targetHandle = 'exec_in'): GraphEdge => ({ id, source, sourceHandle, target, targetHandle, data: { pinType: 'execution' } });
const node = (id: string, kindId: string, outputs: string[], inlineValues = {}): GraphNode => ({ id, type: 'vvs_standard_node', position: { x: 400, y: 80 }, data: { label: kindId, category: 'Flow Control', kindId, inputs: [execIn], outputs: outputs.map(id => ({ ...execOut, id })), inlineValues, properties: {} } });
for (const mode of ['else', 'default', 'catch', 'finally'] as const) test(`unmarked ${mode} presence survives normalized Code-panel deletion and recovery`, () => {
  const project = createEmptyProjectSnapshot('python'), doc = project.documents[project.activeGraphTab];
  const handler = doc.nodes.find(node => node.data.kindId === 'event_define')!, pass = doc.nodes.find(node => node.data.kindId === 'source_pass')!;
  for (const node of doc.nodes) for (const key of ['sourceSuiteLanguage', 'sourceClassLanguage', 'sourceClassOwnershipVersion', 'sourceBodyLanguage']) delete node.data.properties?.[key];
  if (doc.metadata) delete doc.metadata.pythonSuiteVersion;
  const owner = mode === 'else' ? node('optional-owner', 'flow_branch', ['true_exec', 'false_exec', 'exec_out'], { condition: true })
    : mode === 'default' ? node('optional-owner', 'flow_switch', ['case_0', 'default_exec', 'exec_out'], { selector: 0 })
    : node('optional-owner', 'flow_try', ['try_exec', 'catch_exec', 'finally_exec', 'exec_out']);
  if (mode === 'else') owner.data.inputs.push({ id: 'condition', label: 'Condition', type: 'data_boolean' });
  if (mode === 'default') { owner.data.inputs.push({ id: 'selector', label: 'Selector', type: 'data_number' }); owner.data.properties = { case0: '0' }; }
  const optional = structuredClone(pass); optional.id = 'optional-pass'; optional.position = { x: 660, y: 200 };
  doc.nodes.push(owner, optional);
  doc.edges = doc.edges.filter(edge => edge.target !== pass.id);
  const primary = mode === 'else' ? 'true_exec' : mode === 'default' ? 'case_0' : 'try_exec';
  const handle = mode === 'else' ? 'false_exec' : mode === 'default' ? 'default_exec' : mode === 'catch' ? 'catch_exec' : 'finally_exec';
  doc.edges.push(edge('to-owner', handler.id, 'exec_out', owner.id), edge('primary', owner.id, primary, pass.id), edge('optional', owner.id, handle, optional.id));
  if (mode === 'catch') { const finallyPass = structuredClone(pass); finallyPass.id = 'finally-pass'; doc.nodes.push(finallyPass); doc.edges.push(edge('finally', owner.id, 'finally_exec', finallyPass.id)); }
  const saveReload = (value: typeof project) => normalizeProjectSnapshot(JSON.parse(JSON.stringify(value)))!;
  const result = emitProjectLikeCodePanel(saveReload(project));
  expect(result.files[0].content).toContain(mode === 'default' ? 'case _:' : mode === 'catch' ? 'except' : mode + ':');
  expect(result.sourceMap[optional.id]).toHaveLength(1);
  const native = spawnSync('python', ['-X', 'utf8', '-c', 'import sys; assert sys.version_info[:2]==(3,11); compile(sys.stdin.read(),"optional.py","exec")'], { input: result.files[0].content, encoding: 'utf8' });
  expect(native.status, native.stderr).toBe(0);
  const route = structuredClone(project), routeDoc = route.documents[project.activeGraphTab];
  routeDoc.nodes = routeDoc.nodes.filter(node => node.id !== optional.id);
  routeDoc.nodes.push({ id: 'optional-route', type: 'vvs_reroute_node', position: optional.position, data: { label: '', category: 'Routing', inputs: [{ ...execIn, id: 'in' }], outputs: [{ ...execOut, id: 'out' }], inlineValues: {} } });
  routeDoc.edges.find(edge => edge.id === 'optional')!.target = 'optional-route'; routeDoc.edges.find(edge => edge.id === 'optional')!.targetHandle = 'in';
  const loaded = saveReload(route);
  expect(loaded.documents[project.activeGraphTab].edges.find(edge => edge.id === 'optional')!.sourceHandle).toBe(handle);
  expect(() => emitProjectLikeCodePanel(loaded)).toThrow('SOURCE_SUITE_REQUIRED');
  expect(loaded.documents[project.activeGraphTab].nodes.some(node => node.id === optional.id)).toBe(false);
  const gated = structuredClone(project), gatedNode = gated.documents[project.activeGraphTab].nodes.find(node => node.id === optional.id)!;
  gatedNode.data = { ...gatedNode.data, kindId: 'vvs.project.import_module', label: 'Import unused', properties: { modulePath: 'unused', targetLanguages: 'javascript' } };
  expect(() => emitProjectLikeCodePanel(saveReload(gated))).toThrow('SOURCE_SUITE_REQUIRED');
  expect(emitProjectLikeCodePanel(saveReload(project)).files[0].content).toBe(result.files[0].content);
});
