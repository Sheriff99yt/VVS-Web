import { expect, test } from 'bun:test';
import { analyzeNativeControlFunctionGraph, inspectNativeControlFunctionFlow, analyzeNativeScalarFunctionGraph } from './nativeScalarFunctionGraphs';
import { nativeScalarSignaturePin } from './nativeScalarSignatures';
import { fixture, composed, allReturns } from '../test/nativeControlGraphScenarios';
import savedGraphs from '../test/native-control-graphs.fixture.json';
import type { GraphDocument } from './symbols';
import type { VVSNodeData } from './nodes';
import type { NativeScalarLanguage } from './nativeScalarContracts';

for (const language of ['cpp', 'rust', 'gdscript'] as const) {
  test(`native saved controls: ${language} nested joins and sibling lexical identities`, () => {
    const f = composed(language), before = JSON.stringify(f.doc);
    const result = analyzeNativeControlFunctionGraph(f.definition, f.doc, language);
    expect(result.valueType).toBe(f.integer); expect(result.graphAdmission).toBe('blocked');
    expect(result.locals?.map(local => local.id)).toEqual(['value', 'left-step', 'right-step']);
    expect(result.statementContexts?.['yes-set'].map(local => local.id)).toEqual(['value', 'left-step']);
    expect(result.statementContexts?.['right-set'].map(local => local.id)).toEqual(['value', 'right-step']);
    expect(result.statementContexts?.return.map(local => local.id)).toEqual(['value']);
    expect(Object.isFrozen(result.controlTree)).toBe(true); expect(Object.isFrozen(result.statementContexts)).toBe(true);
    expect(JSON.stringify(f.doc)).toBe(before);
    for (const node of f.doc.nodes) delete node.data.properties?.sourceOrigin;
    expect(analyzeNativeControlFunctionGraph(f.definition, JSON.parse(JSON.stringify(f.doc)), language)).toEqual(result);
    expect(analyzeNativeScalarFunctionGraph(f.definition, f.doc, language)).toEqual(result);
  });

  test(`native saved controls: ${language} every returned path owns its native type`, () => {
    const f = allReturns(language);
    expect(analyzeNativeControlFunctionGraph(f.definition, f.doc, language).valueType).toBe(f.integer);
    const changed = structuredClone(f.doc), last = changed.edges.find(edge => edge.target === 'right-return' && edge.targetHandle === 'val')!;
    last.sourceHandle = 'flag'; last.data!.pinType = 'data_boolean';
    expect(() => analyzeNativeControlFunctionGraph(f.definition, changed, language)).toThrow('VALUE_PORT');
    expect(inspectNativeControlFunctionFlow(f.definition, changed, language).valueType).toBeUndefined();
    expect(analyzeNativeScalarFunctionGraph(f.definition, f.doc, language).valueType).toBe(f.integer);
  });

  const mutations: Record<string, (f: ReturnType<typeof composed>) => void> = {
    'condition type': f => { f.doc.nodes.find(node => node.id === 'outer')!.data.inputs[1].type = 'data_number'; },
    'condition identity': f => { const edge = f.doc.edges.find(edge => edge.target === 'outer' && edge.targetHandle === 'condition')!; edge.sourceHandle = 'input'; edge.data!.pinType = 'data_number'; },
    'missing arm': f => { f.doc.edges = f.doc.edges.filter(edge => !(edge.source === 'outer' && edge.sourceHandle === 'false_exec')); },
    'duplicate arm': f => { f.exec('outer', 'left', 'false_exec'); },
    'sibling read': f => { const get = f.doc.nodes.find(node => node.id === 'right-get')!; get.data.properties!.symbolId = 'left-step'; get.data.graphBinding!.symbolId = 'left-step'; },
    'scope escape': f => { const get = f.doc.nodes.find(node => node.id === 'value-get')!; get.data.properties!.symbolId = 'left-step'; get.data.properties!.variableName = 'step'; get.data.graphBinding!.symbolId = 'left-step'; },
    'condition escape': f => { f.get('escaped-condition', 'left-step', 'step', 'data_boolean'); const edge = f.doc.edges.find(edge => edge.target === 'outer' && edge.targetHandle === 'condition')!; edge.source = 'escaped-condition'; edge.sourceHandle = 'val'; },
    'readonly assignment': f => { const declaration = f.doc.nodes.find(node => node.id === 'value')!; Object.assign(declaration.data.properties!, { nativeMutable: false, isConst: true, declarationKind: 'const' }); },
    'scope owner': f => { f.doc.nodes.find(node => node.id === 'left')!.data.properties!.nativeOwnerId = 'foreign'; },
    'declaration scope owner': f => { f.doc.nodes.find(node => node.id === 'left-step')!.data.properties!.scopeOwnerId = 'right'; },
    'scope target': f => { f.doc.nodes.find(node => node.id === 'left')!.data.properties!.nativeControlLanguage = 'go'; },
    'scope style': f => { f.doc.nodes.find(node => node.id === 'left')!.data.properties!.nativeScopeStyle = 'checked'; },
    'branch owner': f => { f.doc.nodes.find(node => node.id === 'outer')!.data.properties!.nativeOwnerId = 'foreign'; },
    'hidden condition': f => { f.doc.nodes.find(node => node.id === 'outer')!.data.inlineValues.condition = true; },
    'scope value wire': f => { f.value('entry', 'left', 'hidden'); },
    'orphan expression': f => { f.get('orphan', 'value', 'value'); },
    'orphan return': f => { f.ret('orphan'); },
    'duplicate id': f => { f.doc.nodes.push(structuredClone(f.doc.nodes[0])); },
    'foreign exec port': f => { f.doc.edges.find(edge => edge.source === 'left' && edge.sourceHandle === 'body_exec')!.sourceHandle = 'hidden_exec'; },
    'cross arm continuation': f => { f.exec('yes', 'right-step'); },
    'arm extra statement': f => { f.ret('extra'); f.exec('left', 'extra'); },
    'return language': f => { f.doc.nodes.find(node => node.id === 'return')!.data.properties!.nativeReturnLanguage = 'go'; },
    'statement cycle': f => { f.exec('right-set', 'outer'); },
    'empty alternative ownership': f => { f.doc.nodes.find(node => node.id === 'outer')!.data.properties!.nativeHasAlternative = false; },
  };
  for (const [name, mutate] of Object.entries(mutations)) test(`native saved control mutation: ${language}/${name}`, () => {
    const f = composed(language); mutate(f);
    expect(() => analyzeNativeControlFunctionGraph(f.definition, f.doc, language)).toThrow();
  });

  test(`native saved controls: ${language} returned arms exclude only their actual paths`, () => {
    const f = composed(language);
    f.doc.edges = f.doc.edges.filter(edge => edge.source !== 'left' || edge.sourceHandle !== 'body_exec');
    const remove = new Set(['left-step', 'nested', 'yes', 'no', 'yes-get', 'yes-set', 'no-get', 'no-set']);
    f.doc.nodes = f.doc.nodes.filter(node => !remove.has(node.id));
    f.doc.edges = f.doc.edges.filter(edge => !remove.has(edge.source) && !remove.has(edge.target));
    f.ret('early'); f.exec('left', 'early', 'body_exec');
    const result = analyzeNativeControlFunctionGraph(f.definition, f.doc, language);
    expect(result.statementContexts?.return.map(local => local.id)).toEqual(['value']);
    expect(result.statementIds).toContain('early'); expect(result.statementIds).toContain('return');
  });

  test(`native saved controls: ${language} complete branch rejects authored unreachable continuation`, () => {
    const f = allReturns(language); f.ret('extra'); f.exec('branch', 'extra');
    expect(() => analyzeNativeControlFunctionGraph(f.definition, f.doc, language)).toThrow('CONTROL_UNREACHABLE');
  });

  test(`native saved controls: ${language} nonunit missing completion rejects`, () => {
    const f = allReturns(language); f.doc.nodes = f.doc.nodes.filter(node => node.id !== 'right-return'); f.doc.edges = f.doc.edges.filter(edge => edge.target !== 'right-return');
    if (language === 'gdscript') { f.pass('right-pass'); f.exec('right', 'right-pass', 'body_exec'); }
    expect(() => analyzeNativeControlFunctionGraph(f.definition, f.doc, language)).toThrow('CONTROL_BODY_OWNERSHIP');
  });

  test(`native saved controls: ${language} explicit unit returns and native empty bodies`, () => {
    const f = fixture(language, true); f.branch('branch'); f.exec('entry', 'branch');
    f.scope('left'); f.scope('right'); f.exec('branch', 'left', 'true_exec'); f.exec('branch', 'right', 'false_exec');
    if (language === 'gdscript') { f.pass('pass'); f.exec('left', 'pass', 'body_exec'); }
    f.ret('right-return'); f.exec('right', 'right-return', 'body_exec');
    expect(analyzeNativeControlFunctionGraph(f.definition, f.doc, language).valueType).toBeUndefined();
  });
}

test('native saved controls: Rust typed tail context belongs to the actual branch arms', () => {
  const f = allReturns('rust', true);
  expect(analyzeNativeControlFunctionGraph(f.definition, f.doc, 'rust').valueType).toBe('i32');
  f.doc.nodes.find(node => node.id === 'right')!.data.properties!.nativeScopeTail = false;
  expect(() => analyzeNativeControlFunctionGraph(f.definition, f.doc, 'rust')).toThrow('CONTROL_ARM_TAIL');
  const changed = allReturns('rust'); changed.doc.nodes.find(node => node.id === 'right-return')!.data.properties!.nativeReturnStyle = 'rust-tail';
  expect(() => analyzeNativeControlFunctionGraph(changed.definition, changed.doc, 'rust')).toThrow('CONTROL_RETURN_CONTEXT');
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native saved controls: ${language} own lexical shadow rules`, () => {
  const f = fixture(language); f.declaration('outer', 'value'); f.exec('entry', 'outer');
  f.scope('block');
  if (language === 'gdscript') { f.branch('branch', false); f.exec('outer', 'branch'); f.exec('branch', 'block', 'true_exec'); }
  else f.exec('outer', 'block');
  f.declaration('inner', 'value', 'entry', true, 'block'); f.exec('block', 'inner', 'body_exec');
  if (language === 'gdscript') {
    f.get('outer-get', 'outer', 'value'); f.ret('return', 'outer-get'); f.exec('branch', 'return');
    expect(() => analyzeNativeControlFunctionGraph(f.definition, f.doc, language)).toThrow('DECLARATION_IDENTITY');
  } else {
    f.get('outer-get', 'outer', 'value'); f.ret('return', 'outer-get'); f.exec('block', 'return');
    expect(analyzeNativeControlFunctionGraph(f.definition, f.doc, language).statementContexts?.return.map(local => local.id)).toEqual(['outer']);
    const changed = fixture(language); changed.declaration('shadow', 'input'); changed.exec('entry', 'shadow'); changed.get('shadow-get', 'shadow', 'input'); changed.ret('return', 'shadow-get'); changed.exec('shadow', 'return');
    if (language === 'cpp') expect(() => analyzeNativeControlFunctionGraph(changed.definition, changed.doc, language)).toThrow('DECLARATION_IDENTITY');
    else expect(analyzeNativeControlFunctionGraph(changed.definition, changed.doc, language).locals?.[0].name).toBe('input');
  }
});

for (const language of ['cpp', 'rust'] as const) test(`native saved controls: ${language} shadow initializer resolves its native declaration point`, () => {
  const f = fixture(language); f.declaration('outer', 'value'); f.exec('entry', 'outer'); f.scope('scope'); f.exec('outer', 'scope');
  f.get('outer-read', 'outer', 'value'); f.declaration('inner', 'value', 'outer-read', true, 'scope'); f.exec('scope', 'inner', 'body_exec');
  f.get('final-read', 'outer', 'value'); f.ret('return', 'final-read'); f.exec('scope', 'return');
  if (language === 'cpp') expect(() => analyzeNativeControlFunctionGraph(f.definition, f.doc, language)).toThrow('SELF_INITIALIZER_CONTEXT');
  else expect(analyzeNativeControlFunctionGraph(f.definition, f.doc, language).statementContexts?.inner.map(local => local.id)).toEqual(['outer']);
});

test('native saved controls: GDScript has no standalone anonymous statement suite', () => {
  const f = fixture('gdscript', true); f.scope('suite'); f.exec('entry', 'suite'); f.pass('pass'); f.exec('suite', 'pass', 'body_exec');
  expect(() => analyzeNativeControlFunctionGraph(f.definition, f.doc, 'gdscript')).toThrow('CONTROL_SCOPE_CONTEXT');
});

test('native saved controls: actual else-if alternative stays outside invented scopes', () => {
  const f = allReturns('cpp');
  f.doc.nodes = f.doc.nodes.filter(node => !['right', 'right-return'].includes(node.id)); f.doc.edges = f.doc.edges.filter(edge => !['right', 'right-return'].includes(edge.target) && edge.source !== 'right');
  f.branch('else-if'); f.exec('branch', 'else-if', 'false_exec');
  for (const side of ['second', 'final']) { f.scope(side); f.exec('else-if', side, side === 'second' ? 'true_exec' : 'false_exec'); f.ret(`${side}-return`); f.exec(side, `${side}-return`, 'body_exec'); }
  expect(analyzeNativeControlFunctionGraph(f.definition, f.doc, 'cpp').statementIds).toContain('else-if');
});

// Fixed source names/type spellings correspond to the pinned control prerequisite
// domain; this test does not claim a source-to-graph or Code-panel comparison.
test('native saved controls: pin categories cannot substitute for exact native return types', () => {
  const f = allReturns('cpp');
  const parameter = (f.definition.properties!.nativeParameters as { nativeType: string; authoredType: string }[])[0];
  parameter.nativeType = 'long'; parameter.authoredType = 'long';
  expect(nativeScalarSignaturePin('long', 'cpp')).toBe('data_number');
  expect(() => analyzeNativeControlFunctionGraph(f.definition, f.doc, 'cpp')).toThrow('PARAMETER_VALUE');
});

for (const saved of savedGraphs) test(`native fixed saved control fixture: ${saved.language}/${saved.nativeCaseId}`, () => {
  const doc = saved.document as GraphDocument, language = saved.language as NativeScalarLanguage;
  const before = JSON.stringify(doc);
  const result = analyzeNativeControlFunctionGraph(saved.definition as VVSNodeData, doc, language);
  expect(result.controlTree?.length).toBeGreaterThan(0);
  expect(result.valueType).toBe(language === 'rust' ? 'i32' : 'int');
  expect(JSON.stringify(doc)).toBe(before);
  expect(analyzeNativeScalarFunctionGraph(saved.definition as VVSNodeData, doc, language)).toEqual(result);
});
