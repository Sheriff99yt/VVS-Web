import { expect, test } from 'bun:test';
import type { GraphEdge, GraphNode, VVSNodeData } from './nodes';
import type { FunctionSymbol, GraphDocument, VariableSymbol } from './symbols';
import type { PinType } from './pins';
import { pinsAreCompatible } from './pinCompatibility';
import { applyFunctionCallBinding, applyFunctionEntryBinding, applyFunctionImplementBinding, applyFunctionReturnBinding } from './functionBindings';
import { readDirectScalarCall } from './nativeScalarCalls';
import { readNativeUnitReturnInvocation, validateNativeUnitInvocationContracts, nativeUnitInvocationEditorProfile, transactNativeUnitReturn, editNativeUnitReturnData, UNIT_INVOCATION_INPUT, UNIT_INVOCATION_OUTPUT } from './nativeUnitInvocation';
import { analyzeNativeScalarFunctionGraph } from './nativeScalarFunctionGraphs';
import { validateExpressionCallOwnership } from './expressionCallValidation';
import { transactFunctionCall } from './functionCallTransactions';
import { transactNativeScalarSignature } from './nativeScalarSignatureTransactions';
import { editNativeScalarReturnType } from './nativeScalarSignatureEdits';
import { normalizeGraphNodeData } from './normalizeGraphNodeData';
import { evaluateWireConnection } from './graphCommands';
import { DATA_PIN_TYPE_OPTIONS, FUNCTION_RETURN_TYPE_OPTIONS, pinTypeDisplayName } from './typeNaming';

const exec = (id: string) => ({ id, label: '', type: 'execution' as const });
const blank = (kindId: string): VVSNodeData => ({ kindId, label: kindId, category: 'Flow Control', inputs: [], outputs: [], inlineValues: {}, properties: {} });
const node = (id: string, data: VVSNodeData): GraphNode => ({ id, type: 'vvs_standard_node', position: { x: 0, y: 0 }, data });
const edge = (source: string, sourceHandle: string, target: string, targetHandle: string, pinType: PinType): GraphEdge => ({ id: `${source}/${sourceHandle}/${target}/${targetHandle}`, source, sourceHandle, target, targetHandle, data: { pinType } });

/** Hand-authored visible graphs, independent from source materialization. */
function fixture(language: 'cpp' | 'rust' | 'gdscript') {
  const unit = language === 'rust' ? '()' : 'void', integer = language === 'rust' ? 'i32' : 'int';
  const functions: FunctionSymbol[] = [], variables: VariableSymbol[] = [], documents: Record<string, GraphDocument> = { home: { nodes: [], edges: [], metadata: { targetLanguage: language } } };
  const home = documents.home;
  const addFunction = (id: string, result: string, types = [integer]) => {
    const parameters = types.map((type, index) => ({ id: `${id}-p${index}`, name: index ? 'flag' : 'input', nativeType: type as 'i32' | 'int' | 'bool', authoredType: type, mode: 'positional' as const, mutable: true }));
    const fn: FunctionSymbol = { kind: 'function', id, name: id, classId: 'module', binding: 'module', visibility: 'public', overloads: [{ id: 'o1', graphTabId: id,
      parameters: parameters.map(p => ({ id: p.id, label: p.name, type: p.nativeType === 'bool' ? 'data_boolean' : 'data_number' })), returnType: result === unit ? 'void' : 'data_number' }] };
    const definition = node(`${id}-define`, applyFunctionImplementBinding({ ...blank('function_implement'), properties: { nativeSignatureLanguage: language,
      nativeParameters: parameters, nativeAuthoredReturnType: result, nativeReturnType: result, functionName: id } }, fn, 'o1'));
    const previous = home.nodes.at(-1); home.nodes.push(definition);
    if (previous) home.edges.push(edge(previous.id, 'exec_out', definition.id, 'exec_in', 'execution'));
    const entry = node(`${id}-entry`, applyFunctionEntryBinding({ ...blank('function_entry'), properties: { nativeSignatureLanguage: language } }, fn, 'o1'));
    const doc: GraphDocument = { nodes: [entry], edges: [], metadata: { targetLanguage: language } }; documents[id] = doc; functions.push(fn);
    return { fn, definition, entry, doc, parameters };
  };
  const step = addFunction('step', integer), scalarReturn = node('step-return', { ...blank('flow_return'), inputs: [exec('exec_in'), { id: 'val', label: '', type: 'data_number' }],
    properties: { nativeReturnLanguage: language, nativeReturnStyle: 'explicit' } });
  step.doc.nodes.push(scalarReturn); step.doc.edges.push(edge(step.entry.id, 'exec_out', scalarReturn.id, 'exec_in', 'execution'), edge(step.entry.id, step.parameters[0].id, scalarReturn.id, 'val', 'data_number'));
  const touch = addFunction('touch', unit), other = addFunction('other', unit), caller = addFunction('update', unit, [integer, 'bool']);
  if (language === 'gdscript') for (const owner of [touch, other]) {
    const pass = node(`${owner.fn.id}-pass`, { ...blank('source_pass'), inputs: [exec('exec_in')], outputs: [exec('exec_out')], properties: { sourcePassLanguage: language } });
    owner.doc.nodes.push(pass); owner.doc.edges.push(edge(owner.entry.id, 'exec_out', pass.id, 'exec_in', 'execution'));
  }
  const scalar = node('scalar-call', applyFunctionCallBinding({ ...blank('vvs.project.call_function'), properties: { callPlacement: 'expression', nativeCallLanguage: language } }, step.fn, 'o1'));
  const call = node('unit-call', applyFunctionCallBinding({ ...blank('vvs.project.call_function'), properties: { callPlacement: 'unit-operand', nativeCallLanguage: language, nativeInvocationVersion: 1 } }, touch.fn, 'o1'));
  const ret = node('unit-return', { ...blank('flow_return'), inputs: [exec('exec_in'), { ...UNIT_INVOCATION_INPUT }], properties: { nativeReturnLanguage: language, nativeReturnStyle: 'explicit', nativeInvocationVersion: 1 } });
  caller.doc.nodes.push(scalar, call, ret); caller.doc.edges.push(edge(caller.entry.id, 'exec_out', ret.id, 'exec_in', 'execution'),
    edge(caller.entry.id, caller.parameters[0].id, scalar.id, step.parameters[0].id, 'data_number'), edge(scalar.id, 'return_val', call.id, touch.parameters[0].id, 'data_number'), edge(call.id, 'unit_out', ret.id, 'unit_call', 'unit_invocation'));
  return { language, integer, unit, functions, variables, documents, home, step, touch, other, caller, scalar, call, ret, returnNodeId: ret.id, addFunction };
}
function analysis(f: ReturnType<typeof fixture>) { return analyzeNativeScalarFunctionGraph(f.caller.definition.data, f.caller.doc, f.language, f); }
function input(f: ReturnType<typeof fixture>) { return { ...f, events: [], targetLanguage: f.language, projectDetails: { extendsType: '' } }; }
function loaded(f: ReturnType<typeof fixture>, changed: { documents: Record<string, GraphDocument>; functions?: FunctionSymbol[]; variables?: VariableSymbol[] }) {
  const retained = JSON.parse(JSON.stringify(changed));
  return { ...f, ...retained, caller: { ...f.caller, definition: retained.documents.home.nodes.find((n: GraphNode) => n.id === f.caller.definition.id)!, doc: retained.documents.update },
    call: retained.documents.update.nodes.find((n: GraphNode) => n.id === f.call.id)!, ret: retained.documents.update.nodes.find((n: GraphNode) => n.id === f.returnNodeId)! } as ReturnType<typeof fixture>;
}

test('unit invocation compatibility is exact before scalar wildcards and TypeRefs', () => {
  const types: PinType[] = ['execution', 'data_any', 'data_number', 'data_boolean', 'data_string', 'data_object', 'data_array'];
  for (const type of types) { expect(pinsAreCompatible('unit_invocation', type)).toBe(false); expect(pinsAreCompatible(type, 'unit_invocation')).toBe(false); }
  const ref = { kind: 'builtin' as const, id: 'data_number' as const };
  expect(pinsAreCompatible('unit_invocation', 'unit_invocation')).toBe(true);
  expect(pinsAreCompatible('unit_invocation', 'data_any', ref, ref)).toBe(false);
  expect(pinsAreCompatible('unit_invocation', 'unit_invocation', ref, ref)).toBe(false);
  expect(DATA_PIN_TYPE_OPTIONS.some(option => String(option.value) === 'unit_invocation')).toBe(false);
  expect(FUNCTION_RETURN_TYPE_OPTIONS.some(option => option.value === 'unit_invocation')).toBe(false);
  expect(pinTypeDisplayName('unit_invocation')).toBe('invocation');
});

test('new authored calls inherit the project language when changing to a unit operand', () => {
  const f = fixture('gdscript');
  f.caller.doc.metadata = {};
  f.call.data = applyFunctionCallBinding({ ...blank('vvs.project.call_function'), properties: { callPlacement: 'statement' } }, f.touch.fn, 'o1');
  const changed = transactFunctionCall(input(f), f.call.id, { placement: 'unit-operand' });
  const call = changed.documents.update.nodes.find(candidate => candidate.id === f.call.id)!;
  expect(call.data.properties).toMatchObject({ callPlacement: 'unit-operand', nativeCallLanguage: 'gdscript', nativeInvocationVersion: 1 });
  expect(call.data.outputs).toEqual([UNIT_INVOCATION_OUTPUT]);
});
test('unit wiring allows only direct authored ownership and rejects shared or rerouted occurrences', () => {
  const f = fixture('cpp'), attempt = { source: f.call.id, sourceHandle: 'unit_out', target: f.ret.id, targetHandle: 'unit_call' };
  expect(evaluateWireConnection(attempt, f.caller.doc.nodes, f.caller.doc.edges).ok).toBe(true);
  const extra = node('second-return', structuredClone(f.ret.data)); f.caller.doc.nodes.push(extra);
  expect(evaluateWireConnection({ ...attempt, target: extra.id }, f.caller.doc.nodes, f.caller.doc.edges).ok).toBe(false);
  extra.data.inputs[1].type = 'data_any'; expect(evaluateWireConnection({ ...attempt, target: extra.id }, f.caller.doc.nodes, []).ok).toBe(false);
  const reroute = node('reroute', { ...blank('reroute'), pinType: 'unit_invocation', inputs: [{ id: 'in', label: '', type: 'unit_invocation' }], outputs: [{ id: 'out', label: '', type: 'unit_invocation' }] });
  reroute.type = 'vvs_reroute_node'; f.caller.doc.nodes.push(reroute);
  expect(evaluateWireConnection({ ...attempt, target: reroute.id, targetHandle: 'in' }, f.caller.doc.nodes, []).ok).toBe(false);
});
test('constructed unit Call and Return ownership pins remain independent through edits and signature projection', () => {
  const first = fixture('cpp'), second = fixture('cpp');
  expect(first.call.data.outputs[0]).not.toBe(second.call.data.outputs[0]);
  first.call.data.outputs[0].type = 'data_any';
  first.call.data.outputs[0].typeRef = { kind: 'builtin', id: 'data_number' };
  first.ret.data.inputs[1].type = 'data_any';
  delete first.ret.data.inputs[1].required;
  const fresh = fixture('rust');
  expect(second.call.data.outputs[0]).toEqual(UNIT_INVOCATION_OUTPUT);
  expect(second.ret.data.inputs[1]).toEqual(UNIT_INVOCATION_INPUT);
  expect(fresh.call.data.outputs[0]).toEqual(UNIT_INVOCATION_OUTPUT);
  expect(fresh.ret.data.inputs[1]).toEqual(UNIT_INVOCATION_INPUT);
  analysis(second); analysis(fresh);

  const returnedA = editNativeUnitReturnData(blank('flow_return'), 'cpp', { operand: 'unit-call' }, 'void');
  const returnedB = editNativeUnitReturnData(blank('flow_return'), 'cpp', { operand: 'unit-call' }, 'void');
  const bound = applyFunctionReturnBinding(returnedA, second.caller.fn, 'o1');
  expect(bound.inputs[1]).not.toBe(returnedA.inputs[1]);
  bound.inputs[1].type = 'data_any';
  returnedA.inputs[1].required = false;
  expect(returnedB.inputs[1]).toEqual(UNIT_INVOCATION_INPUT);

  const projected = transactNativeScalarSignature(second, second.caller.definition.id, editNativeScalarReturnType(second.caller.definition.data, second.integer));
  projected.documents.update.nodes.find(n => n.id === second.ret.id)!.data.inputs[1].type = 'data_any';
  const restored = transactNativeUnitReturn(second, second.ret.id, { operand: 'unit-call' });
  expect(restored.documents.update.nodes.find(n => n.id === second.ret.id)!.data.inputs[1]).toEqual(UNIT_INVOCATION_INPUT);
  expect(second.ret.data.inputs[1]).toEqual(UNIT_INVOCATION_INPUT);
  expect(UNIT_INVOCATION_OUTPUT).toEqual({ id: 'unit_out', label: 'Invocation', type: 'unit_invocation' });
  expect(UNIT_INVOCATION_INPUT).toEqual({ id: 'unit_call', label: 'Invocation', type: 'unit_invocation', required: true });
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) {
  test(`native unit Return owns its actual invocation and nested scalar argument ${language}`, () => {
    const f = fixture(language), saved = structuredClone(f.documents);
    expect(readNativeUnitReturnInvocation(f.caller.doc, f.ret.id, language, f, f.unit)).toMatchObject({ callId: f.call.id, nativeReturnType: f.unit });
    expect(analysis(f).statementIds).toEqual([f.ret.id]);
    expect(validateNativeUnitInvocationContracts(input(f))).toEqual([]);
    expect(validateExpressionCallOwnership(input(f))).toEqual([]);
    expect(f.documents).toEqual(saved);
    f.caller.doc.edges = f.caller.doc.edges.filter(e => e.source !== f.call.id);
    expect(readDirectScalarCall(f.caller.doc, f.call.id, language, f, 'unit-operand').nativeReturnType).toBe(f.unit);
    expect(() => analysis(f)).toThrow('UNIT_RETURN_OWNERSHIP');
  });
  test(`native unit saved ownership and version guards survive reload ${language}`, () => {
    const mutations: ((f: ReturnType<typeof fixture>) => void)[] = [
      f => { delete f.call.data.properties!.nativeInvocationVersion; }, f => { delete f.ret.data.properties!.nativeInvocationVersion; },
      f => { f.call.data.properties!.nativeInvocationVersion = 2; }, f => { f.ret.data.properties!.nativeInvocationVersion = '1'; },
      f => { f.call.data.properties!.nativeInvocationStyle = 'rust-unit-tail'; }, f => { f.ret.data.properties!.nativeReturnStyle = 'rust-tail'; },
      f => { f.ret.data.inlineValues.unit_call = 0; }, f => { f.call.data.inlineValues[f.touch.parameters[0].id] = 1; },
      f => { f.call.data.outputs[0].type = 'data_any'; }, f => { f.ret.data.inputs[1].type = 'data_any'; },
      f => { delete f.ret.data.inputs[1].required; }, f => { f.call.data.outputs[0].typeRef = { kind: 'builtin', id: 'data_number' }; },
      f => { f.caller.doc.edges.push({ ...f.caller.doc.edges.find(e => e.source === f.call.id)!, id: 'shared-invocation' }); },
      f => { f.caller.doc.edges.find(e => e.source === f.call.id)!.data!.pinType = 'data_any'; },
      f => { f.call.data = applyFunctionCallBinding(f.call.data, f.step.fn, 'o1'); f.caller.doc.edges.find(e => e.target === f.call.id)!.targetHandle = f.step.parameters[0].id; },
      f => { f.caller.doc.edges.find(e => e.target === f.call.id)!.source = f.caller.entry.id; f.caller.doc.edges.find(e => e.target === f.call.id)!.sourceHandle = f.caller.parameters[1].id; f.caller.doc.edges.find(e => e.target === f.call.id)!.data!.pinType = 'data_boolean'; },
      f => { f.home.nodes = f.home.nodes.filter(n => n.id !== f.touch.definition.id); },
    ];
    for (const mutate of mutations) {
      const f = fixture(language); mutate(f);
      const reloaded = loaded(f, { documents: f.documents }), saved = structuredClone(reloaded.documents);
      expect(() => analysis(reloaded)).toThrow(); expect(reloaded.documents).toEqual(saved);
    }
  });
  test(`unit callee and mode transactions preserve invalid edges and explicit recovery ${language}`, () => {
    const f = fixture(language), edges = structuredClone(f.caller.doc.edges);
    const compatible = transactFunctionCall(f, f.call.id, { functionId: f.other.fn.id });
    const rebound = loaded(f, compatible); analysis(rebound);
    expect(rebound.caller.doc.edges).toEqual(edges.map(e => e.target === f.call.id ? { ...e, targetHandle: f.other.parameters[0].id } : e));
    const invalid = loaded(rebound, transactFunctionCall(rebound, f.call.id, { functionId: f.step.fn.id }));
    expect(invalid.call.data.outputs).toEqual(f.call.data.outputs); expect(() => analysis(invalid)).toThrow();
    expect(invalid.caller.doc.edges.map(e => e.id)).toEqual(edges.map(e => e.id));
    const targetRecovered = loaded(invalid, transactFunctionCall(invalid, f.call.id, { functionId: f.touch.fn.id })); analysis(targetRecovered);
    const wrongMode = loaded(targetRecovered, transactFunctionCall(targetRecovered, f.call.id, { placement: 'statement' }));
    expect(() => analysis(wrongMode)).toThrow(); expect(wrongMode.caller.doc.edges).toEqual(edges);
    const recovered = loaded(wrongMode, transactFunctionCall(wrongMode, f.call.id, { placement: 'unit-operand' })); analysis(recovered);
    expect(recovered.caller.doc.edges).toEqual(edges); expect(recovered.call.data.properties!.nativeInvocationVersion).toBe(1);
  });
  test(`native unit Return operand transaction retains authored invalid save and recovery ${language}`, () => {
    const f = fixture(language), edges = structuredClone(f.caller.doc.edges);
    expect(nativeUnitInvocationEditorProfile(f, f.ret.id)).toMatchObject({ language, kind: 'return', returnOperands: ['bare', 'unit-call'] });
    const invalid = loaded(f, transactNativeUnitReturn(f, f.ret.id, { operand: 'bare' }));
    expect(invalid.ret.data.inputs).toEqual([exec('exec_in')]); expect(invalid.caller.doc.edges).toEqual(edges); expect(() => analysis(invalid)).toThrow();
    expect(nativeUnitInvocationEditorProfile(invalid, f.ret.id)?.returnOperands).toEqual(['bare', 'unit-call']);
    const restored = loaded(invalid, transactNativeUnitReturn(invalid, f.ret.id, { operand: 'unit-call' })); analysis(restored); expect(restored.caller.doc.edges).toEqual(edges);
  });
  test(`callee and caller signature edits retain authored unit position ${language}`, () => {
    const f = fixture(language), parameter = f.caller.parameters[0];
    const write = node('parameter-write', { ...blank('parameter_set'), inputs: [exec('exec_in'), { id: 'val', label: 'New Value', type: 'data_number', required: true }], outputs: [exec('exec_out')],
      graphBinding: { kind: 'parameter_ref', symbolId: f.caller.fn.id, overloadId: 'o1', parameterId: parameter.id }, properties: { functionId: f.caller.fn.id, overloadId: 'o1', parameterId: parameter.id,
        parameterName: parameter.name, nativeParameterLanguage: language, nativeType: f.integer, nativeMutable: true, assignmentOperator: '=' } });
    f.caller.doc.nodes.push(write); f.caller.doc.edges.find(e => e.target === f.ret.id && e.data?.pinType === 'execution')!.source = write.id;
    f.caller.doc.edges.push(edge(f.caller.entry.id, 'exec_out', write.id, 'exec_in', 'execution'), edge(f.caller.entry.id, parameter.id, write.id, 'val', 'data_number'));
    analysis(f); const edges = structuredClone(f.caller.doc.edges);
    const callee = loaded(f, transactNativeScalarSignature(f, f.touch.definition.id, editNativeScalarReturnType(f.touch.definition.data, f.integer)));
    expect(callee.call.data.outputs).toEqual(f.call.data.outputs); expect(callee.caller.doc.edges).toEqual(edges); expect(() => analysis(callee)).toThrow();
    const caller = loaded(f, transactNativeScalarSignature(f, f.caller.definition.id, editNativeScalarReturnType(f.caller.definition.data, f.integer)));
    expect(caller.ret.data.inputs).toEqual(f.ret.data.inputs); expect(caller.caller.doc.edges).toEqual(edges); expect(() => analysis(caller)).toThrow('UNIT_RETURN_CONTRACT');
    const restored = loaded(caller, transactNativeScalarSignature(caller, f.caller.definition.id, editNativeScalarReturnType(caller.caller.definition.data, f.unit))); analysis(restored);
  });
  test(`explicit invocation creation and generic normalization do not default saved versions ${language}`, () => {
    const f = fixture(language);
    delete f.call.data.properties!.nativeInvocationVersion;
    const normalized = normalizeGraphNodeData(f.call.data); expect(normalized.properties!.nativeInvocationVersion).toBeUndefined();
    expect(nativeUnitInvocationEditorProfile(f, f.call.id)?.placements).toContain('unit-operand');
    const created = loaded(f, transactFunctionCall(f, f.call.id, { placement: 'unit-operand' })); analysis(created);
    expect(created.call.data.outputs[0].type).toBe('unit_invocation');
  });
}

test('GDScript explicit unit Return supports native ownership and editing without Rust tail or scalar coercion', () => {
  const f = fixture('gdscript'), unitWire = f.caller.doc.edges.find(edge => edge.source === f.call.id)!;
  expect(readNativeUnitReturnInvocation(f.caller.doc, f.ret.id, 'gdscript', f, 'void').nativeReturnType).toBe('void');
  expect(nativeUnitInvocationEditorProfile(f, f.call.id)?.unitStyles).toBeUndefined();
  expect(evaluateWireConnection({ source: f.call.id, sourceHandle: 'unit_out', target: f.ret.id, targetHandle: 'unit_call' }, f.caller.doc.nodes, f.caller.doc.edges).ok).toBe(true);
  expect(() => transactFunctionCall(f, f.call.id, { placement: 'statement', invocationStyle: 'rust-unit-tail' })).toThrow('CALL_EDIT_NATIVE_INVOCATION');
  expect(unitWire.data?.pinType).toBe('unit_invocation');
  const first = transactNativeUnitReturn(f, f.ret.id, { operand: 'unit-call' }), second = transactNativeUnitReturn(f, f.ret.id, { operand: 'unit-call' });
  first.documents.update.nodes.find(node => node.id === f.ret.id)!.data.inputs[1].type = 'data_any';
  expect(second.documents.update.nodes.find(node => node.id === f.ret.id)!.data.inputs[1]).toEqual(UNIT_INVOCATION_INPUT);
  const fresh = fixture('gdscript');
  f.call.data.outputs[0].type = 'data_any'; expect(fresh.call.data.outputs[0]).toEqual(UNIT_INVOCATION_OUTPUT); analysis(fresh);
  expect(() => readDirectScalarCall(fresh.caller.doc, fresh.call.id, 'gdscript', fresh, 'expression')).toThrow();
});

function rustTailFixture(region: 'function' | 'scope' | 'branch') {
  const f = fixture('rust'); f.caller.doc.nodes = f.caller.doc.nodes.filter(n => ![f.ret.id, f.scalar.id].includes(n.id));
  f.caller.doc.edges = [];
  f.call.data.properties = { ...f.call.data.properties, callPlacement: 'statement', nativeInvocationStyle: 'rust-unit-tail', nativeInvocationVersion: 1 };
  f.call.data = applyFunctionCallBinding(f.call.data, f.touch.fn, 'o1');
  f.caller.doc.edges.push(edge(f.caller.entry.id, f.caller.parameters[0].id, f.call.id, f.touch.parameters[0].id, 'data_number'));
  if (region === 'function') f.caller.doc.edges.push(edge(f.caller.entry.id, 'exec_out', f.call.id, 'exec_in', 'execution'));
  else {
    // Both containers complete a unit region, then the scalar caller continues.
    const changed = transactNativeScalarSignature(f, f.caller.definition.id, editNativeScalarReturnType(f.caller.definition.data, 'i32'));
    f.functions = changed.functions; f.documents = changed.documents; f.home = f.documents.home; f.caller.doc = f.documents.update;
    f.caller.definition = f.home.nodes.find(n => n.id === f.caller.definition.id)!; f.call = f.caller.doc.nodes.find(n => n.id === f.call.id)!;
    const scope = node('unit-scope', { ...blank('native_scope'), inputs: [exec('exec_in')], outputs: [exec('body_exec'), exec('exec_out')],
      properties: { nativeControlLanguage: 'rust', nativeOwnerId: f.caller.fn.id, nativeScopeStyle: 'block', nativeScopeTail: false } });
    const ret = node('later-scalar-return', { ...blank('flow_return'), inputs: [exec('exec_in'), { id: 'val', label: '', type: 'data_number' }], properties: { nativeReturnLanguage: 'rust', nativeReturnStyle: 'rust-tail' } });
    f.caller.doc.nodes.push(scope, ret); f.caller.doc.edges.push(edge(scope.id, 'body_exec', f.call.id, 'exec_in', 'execution'), edge(f.caller.entry.id, f.caller.parameters[0].id, ret.id, 'val', 'data_number'));
    if (region === 'scope') f.caller.doc.edges.push(edge(f.caller.entry.id, 'exec_out', scope.id, 'exec_in', 'execution'), edge(scope.id, 'exec_out', ret.id, 'exec_in', 'execution'));
    else {
      const branch = node('nonterminal-branch', { ...blank('flow_branch'), inputs: [exec('exec_in'), { id: 'condition', label: '', type: 'data_boolean' }], outputs: [exec('true_exec'), exec('false_exec'), exec('exec_out')],
        properties: { nativeControlLanguage: 'rust', nativeOwnerId: f.caller.fn.id, nativeControlStyle: 'statement', nativeHasAlternative: false } });
      f.caller.doc.nodes.push(branch); f.caller.doc.edges.push(edge(f.caller.entry.id, 'exec_out', branch.id, 'exec_in', 'execution'), edge(f.caller.entry.id, f.caller.parameters[1].id, branch.id, 'condition', 'data_boolean'), edge(branch.id, 'true_exec', scope.id, 'exec_in', 'execution'), edge(branch.id, 'exec_out', ret.id, 'exec_in', 'execution'));
    }
  }
  return f;
}
for (const region of ['function', 'scope', 'branch'] as const) test(`Rust unit tail finishes its actual ${region} region without terminating enclosing scalar flow`, () => {
  const f = rustTailFixture(region), saved = structuredClone(f.documents), result = analysis(f);
  expect(result.valueType).toBe(region === 'function' ? undefined : 'i32'); expect(f.documents).toEqual(saved);
  expect(validateNativeUnitInvocationContracts(input(f))).toEqual([]);
  const changed = transactFunctionCall(f, f.call.id, { invocationStyle: 'statement' }), plain = loaded(f, changed);
  expect(plain.caller.doc.nodes.some(node => node.id === f.returnNodeId)).toBe(false);
  expect(plain.call.data.properties!.nativeInvocationStyle).toBeUndefined(); analysis(plain);
  const restored = loaded(plain, transactFunctionCall(plain, f.call.id, { invocationStyle: 'rust-unit-tail' })); analysis(restored);
  expect(restored.caller.doc.nodes.some(node => node.id === f.returnNodeId)).toBe(false);
  expect(restored.caller.doc.edges).toEqual(saved.update.edges);
});
test('Rust unit tails reject nonfinal, scalar-target, unknown and absent version contracts', () => {
  for (const mutate of [
    (f: ReturnType<typeof fixture>) => { delete f.call.data.properties!.nativeInvocationVersion; },
    (f: ReturnType<typeof fixture>) => { f.call.data.properties!.nativeInvocationVersion = 2; },
    (f: ReturnType<typeof fixture>) => { f.call.data.properties!.nativeInvocationStyle = 'unknown'; },
    (f: ReturnType<typeof fixture>) => { f.call.data = applyFunctionCallBinding(f.call.data, f.step.fn, 'o1'); f.caller.doc.edges.find(e => e.target === f.call.id && e.data?.pinType !== 'execution')!.targetHandle = f.step.parameters[0].id; },
    (f: ReturnType<typeof fixture>) => { const ret = node('after-tail', { ...blank('flow_return'), inputs: [exec('exec_in')], properties: { nativeReturnStyle: 'explicit', nativeReturnLanguage: 'rust' } }); f.caller.doc.nodes.push(ret); f.caller.doc.edges.push(edge(f.call.id, 'exec_out', ret.id, 'exec_in', 'execution')); },
  ]) { const f = rustTailFixture('function'); mutate(f); expect(() => analysis(f)).toThrow(); }
});
test('unit invocation markers and ownership pins outside actual native owners remain blocking', () => {
  for (const language of ['javascript', 'python', 'go', 'csharp', 'cpp', 'rust', 'gdscript', 'verse'] as const) {
    const documents: Record<string, GraphDocument> = { home: { nodes: [node('forged', { ...blank('expr_native_literal'), outputs: [{ id: 'unit_out', label: '', type: 'unit_invocation' }], properties: { nativeInvocationVersion: 1 } })], edges: [], metadata: { targetLanguage: language } } };
    expect(validateNativeUnitInvocationContracts({ documents, functions: [], variables: [], events: [], targetLanguage: language, projectDetails: { extendsType: '' } }).length).toBeGreaterThan(0);
  }
  const f = rustTailFixture('function'); f.caller.doc.edges = f.caller.doc.edges.filter(e => e.data?.pinType !== 'execution');
  expect(validateNativeUnitInvocationContracts(input(f)).some(d => d.message.includes('UNIT_TAIL_CONTEXT'))).toBe(true);
});
