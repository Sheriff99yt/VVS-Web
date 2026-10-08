import { expect, test } from 'bun:test';
import type { GraphEdge, GraphNode, VVSNodeData } from './nodes';
import type { FunctionSymbol, GraphDocument, VariableSymbol } from './symbols';
import type { PinType } from './pins';
import { applyFunctionCallBinding, applyFunctionEntryBinding, applyFunctionImplementBinding, applyFunctionReturnBinding } from './functionBindings';
import { readDirectScalarCall } from './nativeScalarCalls';
import { analyzeNativeRuntimeGraph } from './nativeRuntimeGraphs';
import { analyzeNativeScalarFunctionGraph } from './nativeScalarFunctionGraphs';
import { inferCSharpGraphValueExpression } from './csharpGraphExpressions';
import { inferCSharpLinearLocals } from './csharpLocalSemantics';
import { validateExpressionCallOwnership } from './expressionCallValidation';
import { nativeSignature } from './nativeSignatures';
import { transactFunctionCall } from './functionCallTransactions';
import { transactNativeScalarSignature } from './nativeScalarSignatureTransactions';
import { reconcileNativeScalarCallInferences } from './nativeInferenceReconciliation';
import { reconcileCSharpScalarInferences } from './csharpScalarInference';
import { editNativeScalarReturnType } from './nativeScalarSignatureEdits';
import { transactCSharpScalarSignature } from './csharpScalarSignatureTransactions';

type Language = 'cpp' | 'rust' | 'gdscript' | 'csharp';
const languages = ['cpp', 'rust', 'gdscript', 'csharp'] as const;
const exec = (id: string) => ({ id, label: '', type: 'execution' as const });
const node = (id: string, data: VVSNodeData): GraphNode => ({ id, type: 'vvs_standard_node', position: { x: 0, y: 0 }, data });
const blank = (kindId: string): VVSNodeData => ({ kindId, label: kindId, inputs: [], outputs: [], inlineValues: {}, properties: {} });
function edge(source: string, sourceHandle: string, target: string, targetHandle: string, pinType: PinType): GraphEdge {
  return { id: `${source}/${sourceHandle}/${target}/${targetHandle}`, source, sourceHandle, target, targetHandle, data: { pinType } };
}

/** Authored canvas fixture; expected facts do not come from source materialization. */
function fixture(language: Language, inferred = false) {
  const integer = language === 'rust' ? 'i32' : 'int', unit = language === 'rust' ? '()' : 'void';
  const functions: FunctionSymbol[] = [], documents: Record<string, GraphDocument> = { home: { nodes: [], edges: [], metadata: { targetLanguage: language } } }, variables: VariableSymbol[] = [];
  const home = documents.home;
  if (language === 'csharp') home.nodes.push(node('class', { ...blank('class_define'), properties: { classId: 'sample', symbolId: 'sample', name: 'Sample' } }));
  const addFunction = (id: string, parameterTypes: string[], result: string) => {
    const parameters = parameterTypes.map((type, index) => ({ id: `${id}-p${index}`, name: index ? 'input' : 'flag', mode: 'positional' as const, nativeType: type as 'bool' | 'int' | 'i32', authoredType: type, mutable: true }));
    const fn: FunctionSymbol = { kind: 'function', id, name: id, classId: 'sample', binding: language === 'csharp' ? 'static' : 'module', visibility: 'public', overloads: [{ id: 'o1', graphTabId: id, parameters: parameters.map(parameter => ({ id: parameter.id, label: parameter.name, type: parameter.nativeType === 'bool' ? 'data_boolean' : 'data_number' })), returnType: result === unit ? 'void' : result === 'bool' ? 'data_boolean' : 'data_number' }] };
    const definition = node(`${id}-define`, applyFunctionImplementBinding({ ...blank('function_implement'), properties: { nativeSignatureLanguage: language, nativeParameters: parameters, nativeReturnType: result, nativeAuthoredReturnType: result, functionName: id, isStatic: language === 'csharp' } }, fn, 'o1'));
    const previous = home.nodes.filter(candidate => candidate.data.kindId === 'function_implement').at(-1);
    home.nodes.push(definition);
    if (previous) home.edges.push(edge(previous.id, 'exec_out', definition.id, 'exec_in', 'execution'));
    const entry = node(`${id}-entry`, applyFunctionEntryBinding({ ...blank('function_entry'), properties: { nativeSignatureLanguage: language } }, fn, 'o1'));
    const doc: GraphDocument = { nodes: [entry], edges: [], metadata: { targetLanguage: language } };
    documents[id] = doc; functions.push(fn);
    return { fn, definition, entry, doc, parameters };
  };
  const literal = (id: string, token: string) => node(id, { ...blank('expr_native_literal'), outputs: [{ id: 'result', label: '', type: token === 'true' || token === 'false' ? 'data_boolean' : 'data_number' }], properties: { nativeLanguage: language, nativeForm: 'scalar', nativeDomain: language === 'csharp' ? token === 'true' || token === 'false' ? 'csharp-bool' : 'csharp-integer' : token === 'true' || token === 'false' ? 'native-bool' : 'native-integer', operandCount: 0, payload: token } });
  const addReturn = (owner: ReturnType<typeof addFunction>, source: string, handle: string, boolean: boolean) => {
    const returnHandle = language === 'csharp' ? 'return_val' : 'val';
    const data = { ...blank('flow_return'), inputs: [exec('exec_in'), { id: returnHandle, label: '', type: boolean ? 'data_boolean' as const : 'data_number' as const }], properties: { nativeReturnLanguage: language, nativeReturnStyle: 'explicit' } };
    const ret = node(`${owner.fn.id}-return`, language === 'csharp' ? applyFunctionReturnBinding(data, owner.fn, 'o1') : data);
    owner.doc.nodes.push(ret);
    owner.doc.edges.push(edge(owner.entry.id, 'exec_out', ret.id, 'exec_in', 'execution'), edge(source, handle, ret.id, returnHandle, boolean ? 'data_boolean' : 'data_number'));
    return ret;
  };
  const check = addFunction('Check', ['bool'], 'bool'); addReturn(check, check.entry.id, check.parameters[0].id, true);
  const count = addFunction('Count', ['bool'], integer), one = literal('one', '1'); count.doc.nodes.push(one); addReturn(count, one.id, 'result', false);
  const observe = addFunction('Observe', [integer], unit);
  if (language === 'gdscript') {
    observe.doc.nodes.push(node('observe-pass', { ...blank('source_pass'), inputs: [exec('exec_in')], outputs: [exec('exec_out')], properties: { sourcePassLanguage: language } }));
    observe.doc.edges.push(edge(observe.entry.id, 'exec_out', 'observe-pass', 'exec_in', 'execution'));
  }
  const caller = addFunction('Caller', ['bool', integer], inferred ? unit : 'bool');
  const call = node('call', applyFunctionCallBinding({ ...blank('vvs.project.call_function'), properties: { callPlacement: 'expression' } }, check.fn, 'o1'));
  caller.doc.nodes.push(call); caller.doc.edges.push(edge(caller.entry.id, caller.parameters[0].id, call.id, check.parameters[0].id, 'data_boolean'));
  const ret = inferred ? undefined : addReturn(caller, call.id, 'return_val', true);
  if (inferred) {
    for (const name of ['first', 'second']) {
      const mode = language === 'cpp' ? 'cpp-auto' : language === 'rust' ? 'rust-let' : 'gdscript-inferred';
      const declaration = node(name, { ...blank('var_define'), inputs: [exec('exec_in'), { id: 'value', label: '', type: 'data_boolean' }], outputs: [exec('exec_out')], properties: language === 'csharp'
        ? { symbolId: name, name, type: 'data_boolean', nativeLocalStyle: 'csharp-var', nativeType: 'var', isConst: false, declarationKind: 'var', hasInitializer: true }
        : { symbolId: name, name, type: 'data_boolean', nativeLocalLanguage: language, nativeOwnerId: caller.fn.id, nativeLocalStyle: `${language}-scalar`, nativeType: 'bool', nativeAuthoredType: language === 'cpp' ? 'auto' : language === 'rust' ? '' : ':=', nativeMutable: true, nativeInferenceMode: mode, isConst: false, hasInitializer: true } });
      caller.doc.nodes.push(declaration);
      variables.push({ kind: 'variable', id: name, name, type: 'data_boolean', graphTabId: caller.fn.id, classId: 'sample', binding: 'instance', visibility: 'private', flags: { readonly: false } });
    }
    const get = node('get-first', { ...blank('variable_get'), outputs: [{ id: 'val', label: '', type: 'data_boolean' }], graphBinding: { kind: 'variable_ref', symbolId: 'first' }, properties: { symbolId: 'first', variableName: 'first' } });
    caller.doc.nodes.push(get);
    caller.doc.edges.push(edge(caller.entry.id, 'exec_out', 'first', 'exec_in', 'execution'), edge('first', 'exec_out', 'second', 'exec_in', 'execution'), edge(call.id, 'return_val', 'first', 'value', 'data_boolean'), edge(get.id, 'val', 'second', 'value', 'data_boolean'));
  }
  return { language, integer, unit, functions, variables, documents, home, check, count, observe, caller, call, ret, literal };
}
function fact(f: ReturnType<typeof fixture>, root = f.call.id) {
  if (f.language === 'csharp') return inferCSharpGraphValueExpression(f.caller.doc, nativeSignature(f.caller.definition.data)!, f.caller.entry.id, root, 'return_val', 'default', new Set(), new Set(), new Map(), true, false, undefined, f);
  return analyzeNativeRuntimeGraph(f.caller.doc, root, f.language, { entryId: f.caller.entry.id, symbolId: f.caller.fn.id, parameters: f.caller.parameters, returnType: 'bool', callEnvironment: f });
}
function body(f: ReturnType<typeof fixture>) {
  if (f.language === 'csharp') return inferCSharpLinearLocals(f.caller.doc, nativeSignature(f.caller.definition.data)!, f.caller.entry.id, !!f.variables.length, f);
  return analyzeNativeScalarFunctionGraph(f.caller.definition.data, f.caller.doc, f.language, f);
}
function ownership(f: ReturnType<typeof fixture>) {
  return validateExpressionCallOwnership({ ...f, events: [], targetLanguage: f.language, projectDetails: { extendsType: '' } });
}

for (const language of languages) {
  test(`direct scalar call types come from actual visible Define ${language}`, () => {
    const f = fixture(language), saved = structuredClone(f.documents);
    expect(readDirectScalarCall(f.caller.doc, f.call.id, language, f).nativeReturnType).toBe('bool');
    expect(fact(f)).toMatchObject(language === 'csharp' ? { type: 'bool' } : { nativeType: 'bool', values: 'unknown' });
    expect(fact(f)).not.toHaveProperty('constant'); body(f); expect(ownership(f)).toEqual([]);
    expect(f.documents).toEqual(saved);
    expect(() => readDirectScalarCall(f.caller.doc, f.call.id, language, { functions: f.functions, documents: { ...f.documents, home: { ...f.home, nodes: f.home.nodes.filter(node => node.id !== f.check.definition.id) } } })).toThrow('DEFINE');
  });
  test(`native scalar call rejects hidden/missing/foreign ownership ${language}`, () => {
    const mutations: ((f: ReturnType<typeof fixture>) => void)[] = [
      f => { f.call.data.graphBinding!.overloadId = 'missing'; },
      f => { f.call.data.properties!.functionName = 'invented'; },
      f => { f.call.data.inlineValues![f.check.parameters[0].id] = true; },
      f => { f.caller.doc.edges = f.caller.doc.edges.filter(edge => edge.target !== f.call.id); },
      f => { f.caller.doc.edges.push({ ...f.caller.doc.edges.find(edge => edge.target === f.call.id)!, id: 'duplicate-arg' }); },
      f => { f.check.definition.data.properties!.nativeReturnType = f.integer; },
      f => { f.check.entry.data.graphBinding!.symbolId = 'foreign'; },
      f => { delete f.check.entry.data.properties!.nativeSignatureLanguage; },
      f => { f.call.data.inputs[0].id = 'invented-slot'; },
    ];
    for (const mutate of mutations) { const f = fixture(language); mutate(f); expect(() => fact(f)).toThrow(); }
  });
  test(`native scalar call occurrences remain nested and distinct ${language}`, () => {
    const f = fixture(language), nested = node('nested', applyFunctionCallBinding({ ...blank('vvs.project.call_function'), properties: { callPlacement: 'expression' } }, f.check.fn, 'o1'));
    f.caller.doc.nodes.push(nested);
    const output = f.caller.doc.edges.find(edge => edge.source === f.call.id && edge.target === f.ret!.id)!;
    output.source = nested.id;
    f.caller.doc.edges.push(edge(f.call.id, 'return_val', nested.id, f.check.parameters[0].id, 'data_boolean'));
    expect(fact(f, nested.id)).toMatchObject(language === 'csharp' ? { type: 'bool' } : { nativeType: 'bool', values: 'unknown' });
    body(f); expect(ownership(f)).toEqual([]);
    f.caller.doc.edges.push(edge(f.call.id, 'return_val', f.ret!.id, language === 'csharp' ? 'return_val' : 'val', 'data_boolean'));
    expect(ownership(f).some(diagnostic => diagnostic.message.includes('one consumer'))).toBe(true);
  });
  test(`scalar/unit statement calls require actual execution and no value reuse ${language}`, () => {
    const f = fixture(language), statement = node('statement', applyFunctionCallBinding({ ...blank('vvs.project.call_function'), properties: { callPlacement: 'statement' } }, f.observe.fn, 'o1'));
    f.caller.doc.nodes.push(statement);
    const continuation = f.caller.doc.edges.find(edge => edge.source === f.caller.entry.id && edge.data?.pinType === 'execution')!;
    continuation.source = statement.id;
    f.caller.doc.edges.push(edge(f.caller.entry.id, 'exec_out', statement.id, 'exec_in', 'execution'), edge(f.caller.entry.id, f.caller.parameters[1].id, statement.id, f.observe.parameters[0].id, 'data_number'));
    body(f); expect(ownership(f)).toEqual([]);
    statement.data.properties!.callPlacement = 'expression'; statement.data = applyFunctionCallBinding(statement.data, f.observe.fn, 'o1');
    expect(() => readDirectScalarCall(f.caller.doc, statement.id, language, f)).toThrow();
    expect(ownership(f).length).toBeGreaterThan(0);
  });
  test(`authored call rebind invalid arguments survives serialized reload and recovery ${language}`, () => {
    const f = fixture(language), previous = structuredClone(f.caller.doc.edges);
    const invalid = transactFunctionCall(f, f.call.id, { functionId: f.observe.fn.id });
    const loaded = { ...f, ...JSON.parse(JSON.stringify(invalid)) };
    loaded.caller = { ...f.caller, doc: loaded.documents.Caller };
    expect(loaded.caller.doc.edges.map((edge: GraphEdge) => [edge.id, edge.source, edge.sourceHandle, edge.target])).toEqual(previous.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target]));
    expect(loaded.caller.doc.nodes.find((node: GraphNode) => node.id === f.call.id)!.data.graphBinding!.symbolId).toBe('Observe');
    expect(ownership(loaded).length).toBeGreaterThan(0);
    const recovered = transactFunctionCall(loaded, f.call.id, { functionId: f.check.fn.id });
    const next = { ...f, ...recovered, caller: { ...f.caller, doc: recovered.documents.Caller }, call: recovered.documents.Caller.nodes.find(node => node.id === f.call.id)! };
    expect(fact(next)).toMatchObject(language === 'csharp' ? { type: 'bool' } : { nativeType: 'bool' });
    expect(ownership(next)).toEqual([]); body(next);
  });
  test(`call result rebind projects both inferred local indexes and reads atomically ${language}`, () => {
    const f = fixture(language, true), changed = transactFunctionCall(f, f.call.id, { functionId: f.count.fn.id });
    expect(changed.diagnostics).toEqual([]);
    expect(changed.variables.map(variable => variable.type)).toEqual(['data_number', 'data_number']);
    expect(changed.documents.Caller.nodes.find(node => node.id === 'get-first')!.data.outputs[0].type).toBe('data_number');
    expect(changed.documents.Caller.edges.find(edge => edge.source === 'get-first')!.data?.pinType).toBe('data_number');
    const invalid = transactFunctionCall({ ...f, ...changed }, f.call.id, { functionId: f.observe.fn.id });
    expect(invalid.diagnostics.length).toBeGreaterThan(0);
    expect(invalid.variables).toEqual(changed.variables);
    const restored = transactFunctionCall({ ...f, ...invalid }, f.call.id, { functionId: f.check.fn.id });
    expect(restored.diagnostics).toEqual([]);
    expect(restored.variables.map(variable => variable.type)).toEqual(['data_boolean', 'data_boolean']);
  });
  test(`call result recovery retains malformed preserved wire metadata ${language}`, () => {
    const f = fixture(language, true), changed = transactFunctionCall(f, f.call.id, { functionId: f.count.fn.id });
    expect(changed.diagnostics).toEqual([]);
    const invalid = transactFunctionCall({ ...f, ...changed }, f.call.id, { functionId: f.observe.fn.id });
    const malformed = structuredClone(invalid.documents), wire = malformed.Caller.edges.find(edge => edge.source === f.call.id)!;
    wire.data = { ...wire.data, pinType: 'data_string' };
    const authored = structuredClone(malformed.Caller.edges);
    const recovered = transactFunctionCall({ ...f, ...invalid, documents: malformed }, f.call.id, { functionId: f.check.fn.id });
    expect(recovered.diagnostics.length).toBeGreaterThan(0);
    const recoveredEdges = recovered.documents.Caller.edges;
    expect(recoveredEdges.find(edge => edge.id === wire.id)).toEqual(wire);
    expect(recoveredEdges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target])).toEqual(authored.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target]));
    // The explicit target edit legitimately remaps the supplied positional
    // argument slot. It must preserve every other authored wire field.
    expect(recoveredEdges).toEqual(authored.map(edge => edge.target === f.call.id && edge.targetHandle === f.observe.parameters[0].id
      ? { ...edge, targetHandle: f.check.parameters[0].id } : edge));
    expect(recovered.variables).toEqual(changed.variables);
    const loaded = { ...f, ...recovered, caller: { ...f.caller, doc: recovered.documents.Caller } };
    expect(ownership(loaded).some(diagnostic => diagnostic.message.includes('RESULT_WIRING'))).toBe(true);
  });
  test(`callee signature edit reconciles dependent callers from actual declared result ${language}`, () => {
    const f = fixture(language, true);
    const changed = language === 'csharp'
      ? transactCSharpScalarSignature(f, f.check.definition.id, { ...f.check.definition.data, properties: { ...f.check.definition.data.properties, nativeReturnType: 'int' } })
      : transactNativeScalarSignature(f, f.check.definition.id, editNativeScalarReturnType(f.check.definition.data, f.integer));
    const result = language === 'csharp' ? reconcileCSharpScalarInferences({ ...f, ...changed }) : reconcileNativeScalarCallInferences({ ...f, ...changed });
    // The old Boolean Return stays invalid; declared result deduction never
    // substitutes a callee body or establishes generation admission.
    if (language === 'csharp') { expect(result.diagnostics.length).toBeGreaterThan(0); expect(result.variables).toEqual(f.variables); }
    else {
      // Reconciliation is an editing transaction, not function-body admission;
      // the actual native analyzer still rejects the changed callee body.
      const definition = changed.documents.home.nodes.find(node => node.id === f.check.definition.id)!;
      expect(() => analyzeNativeScalarFunctionGraph(definition.data, changed.documents.Check, language, { ...f, ...changed })).toThrow();
      expect(result.variables.map(variable => variable.type)).toEqual(['data_number', 'data_number']);
    }
    const repaired = structuredClone(changed.documents), one = f.literal('repaired-one', '1');
    repaired.Check.nodes.push(one);
    const returnEdge = repaired.Check.edges.find(edge => edge.target === 'Check-return' && edge.data?.pinType !== 'execution')!;
    returnEdge.source = one.id; returnEdge.sourceHandle = 'result'; returnEdge.data = { pinType: 'data_number' };
    const recovered = language === 'csharp' ? reconcileCSharpScalarInferences({ ...f, ...changed, documents: repaired }) : reconcileNativeScalarCallInferences({ ...f, ...changed, documents: repaired });
    expect(recovered.diagnostics).toEqual([]);
    expect(recovered.variables.map(variable => variable.type)).toEqual(['data_number', 'data_number']);
    if (language !== 'csharp') expect(analyzeNativeScalarFunctionGraph(repaired.home.nodes.find(node => node.id === f.check.definition.id)!.data, repaired.Check, language, { ...f, ...changed, documents: repaired }).valueType).toBe(f.integer);
  });
}

test('C++ call declaration order is actual member-chain order', () => {
  const f = fixture('cpp');
  f.home.edges = [];
  expect(() => fact(f)).toThrow('CPP_DECLARATION_ORDER');
});

test('C++ declaration binds before its initializer call', () => {
  const f = fixture('cpp', true), declaration = f.caller.doc.nodes.find(node => node.id === 'first')!;
  declaration.data.properties!.name = 'Check';
  const read = f.caller.doc.nodes.find(node => node.id === 'get-first')!;
  read.data.properties!.variableName = 'Check';
  expect(() => body(f)).toThrow('SELF_INITIALIZER_CONTEXT');
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native calls preserve decorative comments without accepting substituted bodies ${language}`, () => {
  const f = fixture(language), comment = node('comment', { ...blank('comment'), kindId: undefined });
  comment.type = 'vvs_comment_node'; f.caller.doc.nodes.push(comment);
  const saved = structuredClone(f.caller.doc);
  body(f);
  expect(f.caller.doc).toEqual(saved);
  const substituted = { ...f.caller.doc, nodes: f.caller.doc.nodes.filter(candidate => candidate.id !== f.ret!.id) };
  expect(() => readDirectScalarCall(substituted, f.call.id, language, f)).toThrow('CALLER_OWNER');
});

for (const language of ['javascript', 'python', 'go'] as const) test(`generic ${language} expression calls retain actual supplied literal arguments`, () => {
  const f = fixture('cpp');
  for (const doc of Object.values(f.documents)) if (doc.metadata) doc.metadata.targetLanguage = language;
  for (const definition of f.home.nodes) if (definition.data.kindId === 'function_implement') {
    definition.data.properties!.nativeSignatureLanguage = language;
    delete definition.data.properties!.nativeAuthoredReturnType;
  }
  f.call.data.inlineValues[f.check.parameters[0].id] = true;
  f.caller.doc.edges = f.caller.doc.edges.filter(edge => edge.target !== f.call.id);
  const input = { ...f, events: [], targetLanguage: language, projectDetails: { extendsType: '' } };
  expect(validateExpressionCallOwnership(input)).toEqual([]);
  f.call.data.inlineValues.hidden = 'not a supplied pin';
  expect(validateExpressionCallOwnership(input).some(diagnostic => diagnostic.message.includes('HIDDEN_ARGUMENT'))).toBe(true);
  f.call.data.inlineValues = { 'arg-0': true };
  f.call.data.inputs = [{ id: 'arg-0', label: 'Argument', type: 'data_any' }];
  f.call.data.properties = { ...f.call.data.properties, nativeArgumentCount: '1', nativeCallLanguage: language };
  expect(validateExpressionCallOwnership(input).some(diagnostic => diagnostic.message.includes('ARGUMENT_BINDING'))).toBe(true);
});

for (const language of ['javascript', 'python', 'go'] as const) test(`generic ${language} saved parameter wires retain reviewed wildcard metadata`, () => {
  const f = fixture('cpp');
  for (const doc of Object.values(f.documents)) if (doc.metadata) doc.metadata.targetLanguage = language;
  for (const definition of f.home.nodes) if (definition.data.kindId === 'function_implement') definition.data.properties!.nativeSignatureLanguage = language;
  const argument = f.caller.doc.edges.find(edge => edge.target === f.call.id)!;
  argument.data = { pinType: 'data_any' };
  const saved = structuredClone(f.documents);
  const input = { ...f, events: [], targetLanguage: language, projectDetails: { extendsType: '' } };
  expect(validateExpressionCallOwnership(input)).toEqual([]);
  expect(f.documents).toEqual(saved);
  argument.data = { pinType: 'data_string' };
  expect(validateExpressionCallOwnership(input).some(diagnostic => diagnostic.message.includes('ARGUMENT_WIRING'))).toBe(true);
});
