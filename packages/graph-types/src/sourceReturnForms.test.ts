import { expect, test } from 'bun:test';
import saved from '../../source-import/test/function-ending-graphs.fixture.json';
import { editSourceReturn } from './sourceReturnForms';
import { analyzeProject } from './analyze';
import { applyFunctionReturnBinding } from './functionBindings';
import { normalizeProjectSnapshot } from './snapshot';

for (const language of ['javascript', 'python'] as const) test(`Return forms preserve authored data and unfinished state ${language}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[language === 'javascript' ? 'js-bare' : 'py-bare']))!;
  const fn = project.functions[0], doc = project.documents[fn.id], ret = doc.nodes.find(node => node.data.kindId === 'flow_return')!;
  const original = JSON.stringify(doc);
  const value = editSourceReturn(doc, ret.id, language, { form: 'value' }, project.functions);
  expect(JSON.stringify(doc)).toBe(original);
  project.documents[fn.id] = value;
  expect(analyzeProject(project).diagnostics.some(item => item.code === 'SOURCE_RETURN_VALUE_REQUIRED')).toBe(true);
  const node = value.nodes.find(node => node.id === ret.id)!, pin = node.data.inputs.find(pin => pin.type !== 'execution')!;
  expect(node.data.inlineValues).toEqual({}); expect(value.edges).toEqual(doc.edges);
  for (const authored of [0, false, '', 'value']) {
    node.data.inlineValues[pin.id] = authored;
    expect(analyzeProject(project).ok).toBe(true);
    expect(() => editSourceReturn(value, ret.id, language, { form: 'bare' }, project.functions)).toThrow('Clear the return value');
  }
  const cleared = editSourceReturn(value, ret.id, language, { clearValue: true }, project.functions);
  expect(cleared.nodes.find(node => node.id === ret.id)!.data.inlineValues).toEqual({});
  const bare = editSourceReturn(cleared, ret.id, language, { form: 'bare' }, project.functions);
  expect(bare.nodes.find(node => node.id === ret.id)!.data.inputs).toHaveLength(1);
  expect(applyFunctionReturnBinding(bare.nodes.find(node => node.id === ret.id)!.data, fn).inputs).toHaveLength(1);
});

for (const language of ['javascript', 'python'] as const) test(`clearing Return input retains its expression and execution effects ${language}`, () => {
  const project = normalizeProjectSnapshot(structuredClone(saved[language === 'javascript' ? 'js-mixed-fallthrough' : 'py-mixed-fallthrough']))!;
  const fn = project.functions[0], doc = project.documents[fn.id], ret = doc.nodes.find(node => node.data.kindId === 'flow_return' && node.data.inputs.some(pin => pin.type !== 'execution'))!;
  const before = JSON.stringify(doc), incoming = doc.edges.filter(edge => edge.target === ret.id && edge.data?.pinType !== 'execution');
  expect(incoming.length).toBeGreaterThan(0);
  const wired = editSourceReturn(doc, ret.id, language, { form: 'value' }, project.functions);
  project.documents[fn.id] = wired;
  expect(wired.edges).toEqual(doc.edges);
  expect(analyzeProject(project).ok).toBe(true);
  expect(() => editSourceReturn(doc, ret.id, language, { form: 'bare' }, project.functions)).toThrow();
  expect(JSON.stringify(doc)).toBe(before);
  const cleared = editSourceReturn(doc, ret.id, language, { clearValue: true }, project.functions);
  expect(cleared.nodes.map(node => node.id)).toEqual(doc.nodes.map(node => node.id));
  expect(cleared.edges).toEqual(doc.edges.filter(edge => !incoming.includes(edge)));
  const bare = editSourceReturn(cleared, ret.id, language, { form: 'bare' }, project.functions);
  project.documents[fn.id] = bare;
  expect(analyzeProject(project).ok).toBe(true);
});

test('Return form editing is unavailable for other native target contracts', () => {
  const project = normalizeProjectSnapshot(structuredClone(saved['js-bare']))!, doc = project.documents[project.functions[0].id], node = doc.nodes.find(node => node.data.kindId === 'flow_return')!;
  for (const language of ['cpp', 'rust', 'gdscript', 'go', 'csharp', 'verse'] as const) expect(() => editSourceReturn(doc, node.id, language, { form: 'value' }, project.functions)).toThrow();
});
