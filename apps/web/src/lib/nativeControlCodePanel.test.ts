import { expect, test } from 'bun:test';
import { analyzeProject, normalizeProjectSnapshot, transactNativeScalarLocal, reconcileNativeScalarInferences, transactNativeScalarExpressionProperty } from '@vvs/graph-types';
import { NATIVE_CONTROL_SCENARIOS, nativeControlProjectFixture } from '../../../../packages/transpiler/test/nativeControlFixtures';
import { emitProjectLikeCodePanel } from './emitProjectCode';
import { resolvePrintProfile, requireTemplate, renderTemplate } from '@vvs/syntax-packs';
import { nativeControlExpected } from '../../../../packages/transpiler/test/nativeControlExpected';

for (const { language, scenario } of NATIVE_CONTROL_SCENARIOS) test(`native control Code panel: ${language}/${scenario}`, () => {
  const project = nativeControlProjectFixture(language, scenario);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const output = emitProjectLikeCodePanel(project);
  expect(output.files).toHaveLength(1);
  const source = output.files[0].content;
  expect(source).not.toContain('(x)'); expect(source).not.toContain('null');
  expect(source).toContain(language === 'gdscript' ? 'if flag:' : language === 'cpp' ? 'if (flag)' : 'if flag');
  if (scenario === 'else-if' && language === 'gdscript') { expect(source).toContain('elif flag:'); expect(source).not.toContain('else:\n            if'); }
  if (scenario === 'typed-tail') { expect(source).not.toContain('return input;'); expect(source).toMatch(/^\s+input$/m); }
  if (scenario === 'empty-statement') expect(source).toMatch(/if \(flag\)\n\s+;\n/);
  if (scenario === 'unit-empty' && language !== 'gdscript') expect(source).not.toContain('pass');
  if (language !== 'gdscript') {
    const visibleBlocks = project.documents.sample.nodes.filter(node => node.data.kindId === 'native_scope' && node.data.properties?.nativeScopeStyle === 'block').length;
    expect(source.match(/{/g)?.length).toBe(visibleBlocks + 1);
    expect(source.match(/}/g)?.length).toBe(visibleBlocks + 1);
  }
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) {
    if (node.data.kindId === 'function_entry') continue;
    expect(output.sourceMap[node.id]?.length, node.id).toBeGreaterThan(0);
    for (const span of output.sourceMap[node.id]) {
      expect(span.startLine).toBeGreaterThan(0); expect(span.endLine).toBeLessThanOrEqual(source.split('\n').length);
      expect(span.endLine).toBeGreaterThanOrEqual(span.startLine);
      expect(span.startCol).toBeGreaterThan(0); expect(span.endCol).toBeLessThanOrEqual(source.split('\n')[span.endLine - 1].length + 1);
    }
  }
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(emitProjectLikeCodePanel(reloaded).files).toEqual(output.files);
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) for (const corruption of ['index scope', 'declaration scope', 'condition', 'missing scope', 'scope language', 'body owner']) test(`native control Code panel mutation: ${language}/${corruption}`, () => {
  const project = nativeControlProjectFixture(language, 'composed'), body = project.documents.sample;
  if (corruption === 'index scope') project.variables.find(variable => variable.id === 'left-step')!.scopedNodeId = 'right';
  if (corruption === 'declaration scope') body.nodes.find(node => node.id === 'left-step')!.data.properties!.scopeOwnerId = 'right';
  if (corruption === 'condition') { const value = body.edges.find(edge => edge.target === 'outer' && edge.targetHandle === 'condition')!; value.sourceHandle = 'input'; value.data!.pinType = 'data_number'; }
  if (corruption === 'missing scope') body.nodes = body.nodes.filter(node => node.id !== 'left');
  if (corruption === 'scope language') body.nodes.find(node => node.id === 'left')!.data.properties!.nativeControlLanguage = 'go';
  if (corruption === 'body owner') body.nodes[0].data.graphBinding!.symbolId = 'other';
  expect(analyzeProject(project).diagnostics.some(item => item.level === 'error')).toBe(true);
  expect(() => emitProjectLikeCodePanel(project)).toThrow();
});

test('native branch header packs preserve the visible condition span', () => {
  for (const language of ['cpp', 'rust', 'gdscript'] as const) {
    const profile = resolvePrintProfile(language);
    const rendered = renderTemplate(requireTemplate(profile, 'NativeIfHeader', language), { condition: { text: 'flag', spans: [{ nodeId: 'condition', start: 0, end: 4 }] } }, profile.layout);
    expect(rendered.text.slice(rendered.expressionSpans[0].start, rendered.expressionSpans[0].end)).toBe('flag');
  }
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native control local edit rejects foreign scope index: ${language}`, () => {
  const project = nativeControlProjectFixture(language, 'composed');
  project.variables.find(variable => variable.id === 'right-step')!.scopedNodeId = 'left';
  expect(() => transactNativeScalarLocal(project, 'right-step', { name: 'other_step' })).toThrow('INDEX_OWNER');
});

for (const { language, scenario } of NATIVE_CONTROL_SCENARIOS) test(`native control exact Code panel: ${language}/${scenario}`, () => {
  expect(emitProjectLikeCodePanel(nativeControlProjectFixture(language, scenario)).files[0].content).toBe(nativeControlExpected(language, scenario));
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native control inferred siblings retain separate identities: ${language}`, () => {
  const project = nativeControlProjectFixture(language, 'composed');
  for (const node of project.documents.sample.nodes.filter(node => node.data.kindId === 'var_define')) {
    node.data.properties = { ...node.data.properties, nativeInferenceMode: language === 'cpp' ? 'cpp-auto' : language === 'rust' ? 'rust-let' : 'gdscript-inferred', nativeAuthoredType: language === 'cpp' ? 'auto' : language === 'rust' ? '' : ':=' };
  }
  const transaction = reconcileNativeScalarInferences(project, 'sample-define');
  expect(transaction.diagnostics).toEqual([]);
  const changed = { ...project, ...transaction };
  expect(analyzeProject(changed).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  expect(changed.variables.filter(item => item.name === 'step').map(item => item.scopedNodeId).sort()).toEqual(['left', 'right']);
  expect(emitProjectLikeCodePanel(changed).files[0].content).toContain(language === 'cpp' ? 'const auto step = input;' : language === 'rust' ? 'let step = input;' : 'var step := input');
});

function inferredConditionFixture(language: 'cpp' | 'rust' | 'gdscript') {
  const project = nativeControlProjectFixture(language, 'all-return'), doc = project.documents.sample;
  doc.nodes.push({ id: 'inferred-value', type: 'vvs_standard_node', position: { x: 200, y: 0 }, data: {
    kindId: 'var_define', label: 'Declare value', inputs: [{ id: 'exec_in', label: '', type: 'execution' }, { id: 'value', label: '', type: 'data_number' }], outputs: [{ id: 'exec_out', label: '', type: 'execution' }], inlineValues: {},
    properties: { symbolId: 'value', name: 'value', type: 'data_number', hasInitializer: true, isConst: false, declarationKind: 'let', nativeLocalStyle: `${language}-scalar`, nativeLocalLanguage: language, nativeOwnerId: 'sample', nativeType: language === 'rust' ? 'i32' : 'int', nativeAuthoredType: language === 'cpp' ? 'auto' : language === 'rust' ? '' : ':=', nativeInferenceMode: language === 'cpp' ? 'cpp-auto' : language === 'rust' ? 'rust-let' : 'gdscript-inferred', nativeMutable: true }
  } }, { id: 'condition-get', type: 'vvs_standard_node', position: { x: 200, y: 180 }, data: { kindId: 'variable_get', label: 'Get value', inputs: [], outputs: [{ id: 'val', label: '', type: 'data_number' }], inlineValues: {}, properties: { symbolId: 'value', variableName: 'value' }, graphBinding: { kind: 'variable_ref', symbolId: 'value' } } }, {
    id: 'comparison', type: 'vvs_standard_node', position: { x: 400, y: 180 }, data: { kindId: 'expr_native_operator', label: 'Equal', inputs: [{ id: 'operand-0', label: '', type: 'data_any' }, { id: 'operand-1', label: '', type: 'data_any' }], outputs: [{ id: 'result', label: '', type: 'data_boolean' }], inlineValues: {}, properties: { nativeLanguage: language, nativeForm: 'binary', nativeDomain: 'native-bool', operandCount: 2, operator: '==' } }
  });
  project.variables = [{ kind: 'variable', id: 'value', name: 'value', type: 'data_number', classId: project.functions[0].classId, binding: 'instance', visibility: 'private', graphTabId: 'sample', flags: { readonly: false } }];
  doc.edges = doc.edges.filter(edge => !(edge.source === 'entry' && edge.target === 'branch'));
  doc.edges.push(
    { id: 'entry-local', source: 'entry', sourceHandle: 'exec_out', target: 'inferred-value', targetHandle: 'exec_in', data: { pinType: 'execution' } },
    { id: 'local-branch', source: 'inferred-value', sourceHandle: 'exec_out', target: 'branch', targetHandle: 'exec_in', data: { pinType: 'execution' } },
    { id: 'initializer', source: 'entry', sourceHandle: 'input', target: 'inferred-value', targetHandle: 'value', data: { pinType: 'data_number' } },
    { id: 'comparison-left', source: 'condition-get', sourceHandle: 'val', target: 'comparison', targetHandle: 'operand-0', data: { pinType: 'data_number' } },
    { id: 'comparison-right', source: 'entry', sourceHandle: 'input', target: 'comparison', targetHandle: 'operand-1', data: { pinType: 'data_number' } },
    { id: 'comparison-condition', source: 'comparison', sourceHandle: 'result', target: 'branch', targetHandle: 'condition', data: { pinType: 'data_boolean' } }
  );
  return project;
}

for (const language of ['rust', 'gdscript'] as const) test(`native condition inference rejects partial binding deduction: ${language}`, () => {
  const project = inferredConditionFixture(language);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const initializer = project.documents.sample.edges.find(edge => edge.id === 'initializer')!;
  initializer.sourceHandle = 'flag'; initializer.data!.pinType = 'data_boolean';
  const result = reconcileNativeScalarInferences(project, 'sample-define');
  expect(result.diagnostics[0]).toContain('BINARY_TYPE_MISMATCH');
  expect(result.documents).toBe(project.documents); expect(result.variables).toBe(project.variables);
  expect(project.documents.sample.nodes.find(node => node.id === 'inferred-value')!.data.properties!.nativeType).toBe(language === 'rust' ? 'i32' : 'int');
  expect(initializer.sourceHandle).toBe('flag');
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native condition operator edit diagnoses and recovers: ${language}`, () => {
  const project = inferredConditionFixture(language);
  const invalid = transactNativeScalarExpressionProperty(project, 'comparison', 'operator', '+');
  expect(invalid.diagnostics).toEqual(['NATIVE_INFERENCE_RECONCILIATION_CONDITION']);
  expect(invalid.documents.sample.nodes.find(node => node.id === 'comparison')!.data.properties!.operator).toBe('+');
  expect(invalid.documents.sample.nodes.find(node => node.id === 'comparison')!.data.outputs[0].type).toBe('data_boolean');
  const recovery = transactNativeScalarExpressionProperty({ ...project, ...invalid }, 'comparison', 'operator', '<');
  expect(recovery.diagnostics).toEqual([]);
  expect(emitProjectLikeCodePanel({ ...project, ...recovery }).files[0].content).toContain('value < input');
});
