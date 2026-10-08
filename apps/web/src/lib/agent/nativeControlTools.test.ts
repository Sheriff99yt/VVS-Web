import { expect, test } from 'bun:test';
import { analyzeProject, normalizeProjectSnapshot, createEmptyProjectSnapshot } from '@vvs/graph-types';
import { nativeControlProjectFixture } from '../../../../../packages/transpiler/test/nativeControlFixtures';
import { callTool } from './toolRuntime';

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`hosted native controls use actual owned creation: ${language}`, async () => {
  const snapshot = nativeControlProjectFixture(language, 'unit-empty');
  const before = structuredClone(snapshot);
  const listed = await callTool('list_available_nodes', { tab_id: 'sample' }, { snapshot, allowWrites: false });
  expect(listed.ok).toBe(true);
  const kinds = (listed.data as { nodes: { kindId: string }[] }).nodes.map(node => node.kindId);
  expect(kinds.includes('native_scope')).toBe(language !== 'gdscript');
  expect(kinds.includes('native_empty')).toBe(language === 'cpp');
  const created = await callTool('add_node', { kind_id: 'flow_branch', tab_id: 'sample', inline_values: { condition: true } }, { snapshot, allowWrites: true });
  expect(created.ok).toBe(true); expect(snapshot).toEqual(before);
  const id = (created.data as { node: { id: string } }).node.id;
  const body = created.snapshot!.documents.sample, node = body.nodes.find(node => node.id === id)!;
  expect(node.data.properties).toMatchObject({ nativeOwnerId: 'sample', nativeControlLanguage: language, nativeControlCreationVersion: 1 });
  expect(node.data.inlineValues).toEqual({});
  const arms = body.edges.filter(edge => edge.source === id && ['true_exec', 'false_exec'].includes(edge.sourceHandle ?? ''));
  expect(arms).toHaveLength(2);
  expect(arms.every(edge => body.nodes.find(node => node.id === edge.target)?.data.kindId === 'native_scope')).toBe(true);
  expect(body.nodes.filter(node => arms.some(edge => edge.target === node.id)).every(node => node.data.properties?.nativeOwnerId === 'sample')).toBe(true);
  const saved = normalizeProjectSnapshot(JSON.parse(JSON.stringify(created.snapshot)))!;
  expect(saved.documents.sample.nodes).toHaveLength(body.nodes.length);
  expect(analyzeProject(saved).diagnostics.some(item => item.level === 'error')).toBe(true);
  const scope = arms[0].target;
  const deleted = await callTool('remove_node', { node_id: scope, tab_id: 'sample' }, { snapshot: saved, allowWrites: true });
  expect(deleted.ok).toBe(true);
  expect(normalizeProjectSnapshot(JSON.parse(JSON.stringify(deleted.snapshot)))!.documents.sample.nodes.some(node => node.id === scope)).toBe(false);
  const foreign = structuredClone(snapshot);
  foreign.documents.sample.nodes.find(node => node.data.kindId === 'function_entry')!.data.graphBinding!.symbolId = 'foreign';
  const refused = await callTool('add_node', { kind_id: 'flow_branch', tab_id: 'sample' }, { snapshot: foreign, allowWrites: true });
  expect(refused.ok).toBe(false); expect(refused.snapshot).toBeUndefined(); expect(refused.error).toContain('NATIVE_CONTROL_OWNER');
});

test('hosted native scope discoverability and writes reject an unowned graph', async () => {
  const snapshot = createEmptyProjectSnapshot('cpp');
  const listed = await callTool('list_available_nodes', {}, { snapshot, allowWrites: false });
  expect((listed.data as { nodes: { kindId: string }[] }).nodes.some(node => ['native_scope', 'native_empty'].includes(node.kindId))).toBe(false);
  for (const kind_id of ['native_scope', 'native_empty']) {
    const refused = await callTool('add_node', { kind_id }, { snapshot, allowWrites: true });
    expect(refused.ok).toBe(false); expect(refused.snapshot).toBeUndefined();
  }
});
