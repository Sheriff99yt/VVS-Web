import { expect, test } from 'bun:test';
import saved from '../../source-import/test/source-pass-graphs.fixture.json';
import { analyzeProject } from './analyze';
import { normalizeProjectSnapshot } from './snapshot';
import type { GraphNode } from './nodes';

const route = (): GraphNode => ({ id: 'route', type: 'vvs_reroute_node', position: { x: 280, y: 80 }, data: { label: '', category: 'Routing', pinType: 'execution', inputs: [{ id: 'in', label: '', type: 'execution' }], outputs: [{ id: 'out', label: '', type: 'execution' }], inlineValues: {} } });

for (const id of ['py-empty', 'py-class', 'gd-unit'] as const) test(`routing cannot replace a native body statement ${id}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[id]))!;
  const doc = project.documents[project.functions[0].id], entry = doc.nodes.find(node => node.data.kindId === 'function_entry')!;
  doc.nodes = [entry, route()];
  doc.edges = [{ id: 'empty', source: entry.id, sourceHandle: 'exec_out', target: 'route', targetHandle: 'in', data: { pinType: 'execution' } }];
  for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceImport; delete node.data.properties?.sourceOrigin; }
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(analyzeProject(reloaded).diagnostics.some(item => item.code === (id === 'gd-unit' ? 'SOURCE_BODY_REQUIRED' : 'PYTHON_BODY_REQUIRED'))).toBe(true);
  expect(reloaded.documents[project.functions[0].id].nodes).toHaveLength(2);
});

test('native Python routing reaches Pass and does not invent a body after a routing cycle', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['py-empty']))!;
  const doc = project.documents[project.functions[0].id], edge = doc.edges[0];
  const pass = doc.nodes.find(node => node.data.kindId === 'source_pass')!;
  doc.nodes.push(route());
  doc.edges = [{ ...edge, target: 'route', targetHandle: 'in' }, { ...edge, id: 'routed-pass', source: 'route', sourceHandle: 'out', target: pass.id }];
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  doc.edges[1] = { ...doc.edges[1], target: 'route', targetHandle: 'in' };
  expect(analyzeProject(project).diagnostics.some(item => item.code === 'PYTHON_BODY_REQUIRED')).toBe(true);
});

test('required and explicitly wired optional Python suites survive saved invalid reload and recover', () => {
  for (const kind of ['flow_branch', 'flow_while', 'flow_for', 'flow_try', 'flow_switch']) {
    const project = normalizeProjectSnapshot(structuredClone(saved['py-empty']))!;
    const doc = project.documents[project.functions[0].id], entry = doc.nodes.find(node => node.data.kindId === 'function_entry')!, pass = doc.nodes.find(node => node.data.kindId === 'source_pass')!;
    const handles = kind === 'flow_branch' ? ['true_exec', 'false_exec'] : kind === 'flow_try' ? ['try_exec', 'catch_exec', 'finally_exec'] : kind === 'flow_switch' ? ['case_0', 'default_exec'] : ['body_exec'];
    const control: GraphNode = { id: 'control', type: 'vvs_standard_node', position: { x: 400, y: 80 }, data: { kindId: kind, label: kind, category: 'Flow Control', inputs: [{ id: 'exec_in', label: '', type: 'execution' }], outputs: handles.map(id => ({ id, label: '', type: 'execution' })), inlineValues: {} } };
    doc.nodes = [entry, control, pass, route()];
    doc.edges = [{ id: 'entry', source: entry.id, sourceHandle: 'exec_out', target: control.id, targetHandle: 'exec_in', data: { pinType: 'execution' } }, ...handles.map(handle => ({ id: handle, source: control.id, sourceHandle: handle, target: pass.id, targetHandle: 'exec_in', data: { pinType: 'execution' as const } }))];
    expect(analyzeProject(project).diagnostics.some(item => item.code === 'SOURCE_SUITE_REQUIRED')).toBe(false);
    for (const handle of handles) {
      const invalid = structuredClone(project);
      invalid.documents[project.functions[0].id].edges.find(edge => edge.id === handle)!.target = 'route';
      invalid.documents[project.functions[0].id].edges.find(edge => edge.id === handle)!.targetHandle = 'in';
      const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(invalid)))!;
      expect(analyzeProject(reloaded).diagnostics.some(item => item.code === 'SOURCE_SUITE_REQUIRED' && item.nodeId === 'control' && item.message.includes(handle))).toBe(true);
    }
  }
});
