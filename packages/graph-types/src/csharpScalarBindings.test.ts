import { expect, test } from 'bun:test';
import type { FunctionSymbol, GraphDocument, VariableSymbol } from './symbols';
import type { GraphNode, GraphEdge, VVSNodeData } from './nodes';
import { csharpScalarAssignable, csharpScalarLocal } from './csharpScalarSemantics';
import { csharpScalarMutation, inferCSharpLinearLocals } from './csharpLocalSemantics';
import { nativeSignature, CSHARP_INTEGRAL_PINS, CSHARP_SCALAR_PINS } from './nativeSignatures';
import { transactCSharpScalarSignature } from './csharpScalarSignatureTransactions';
import { transactCSharpScalarLocal } from './csharpScalarLocalTransactions';
import { transactCSharpScalarExpressionProperty } from './csharpScalarExpressionTransactions';
import { editCSharpLocalInitializer } from './csharpLocalInitializer';
import { editCSharpDeclarationGroup } from './csharpDeclarationGroups';

/** Hand-authored canvas ownership; does not derive expected facts from source import. */
function fixture(literal = false, returns = false) {
  const fn: FunctionSymbol = { kind: 'function', id: 'test', name: 'Test', binding: 'static', visibility: 'public', classId: 'sample', overloads: [{ id: 'o1', parameters: [{ id: 'flag', label: 'flag', type: 'data_boolean' }], returnType: returns ? 'data_boolean' : 'void', graphTabId: 'test' }] };
  const node = (id: string, data: VVSNodeData): GraphNode => ({ id, type: 'vvs_standard_node', position: { x: 0, y: 0 }, data });
  const exec = (id: string) => ({ id, label: '', type: 'execution' as const });
  const edge = (source: string, sourceHandle: string, target: string, targetHandle: string, execution = false): GraphEdge => ({ id: `${source}/${sourceHandle}/${target}/${targetHandle}`, source, sourceHandle, target, targetHandle, data: { pinType: execution ? 'execution' : 'data_boolean' } });
  const graphBinding = { kind: 'call_function' as const, symbolId: 'test', overloadId: 'o1' };
  const definition = node('define', { label: 'Define Test', kindId: 'function_implement', inputs: [exec('exec_in')], outputs: [exec('exec_out')], inlineValues: {}, graphBinding, properties: { nativeSignatureLanguage: 'csharp', isStatic: true, name: 'Test', nativeReturnType: returns ? 'bool' : 'void', nativeParameters: [{ id: 'flag', name: 'flag', mode: 'positional', nativeType: 'bool' }] } });
  const body: GraphDocument = { metadata: { targetLanguage: 'csharp' }, nodes: [node('entry', { label: 'Test', kindId: 'function_entry', inputs: [], outputs: [exec('exec_out'), { id: 'flag', label: 'flag', type: 'data_boolean' }], inlineValues: {}, graphBinding, properties: { nativeSignatureLanguage: 'csharp' } })], edges: [] };
  const variables: VariableSymbol[] = [];
  for (const id of ['first', 'second']) {
    variables.push({ kind: 'variable', id, name: id, type: 'data_boolean', classId: 'sample', graphTabId: 'test', binding: 'instance', visibility: 'private', flags: { readonly: false } });
    body.nodes.push(node(id, { label: `Declare ${id}`, kindId: 'var_define', inputs: [exec('exec_in'), { id: 'value', label: 'Initializer', type: 'data_boolean', required: true }], outputs: [exec('exec_out')], inlineValues: {}, properties: { symbolId: id, name: id, type: 'data_boolean', nativeLocalStyle: 'csharp-var', nativeType: 'var', isConst: false, declarationKind: 'var', hasInitializer: true } }));
  }
  body.nodes.push(node('get-first', { label: 'Get first', kindId: 'variable_get', inputs: [], outputs: [{ id: 'val', label: 'Value', type: 'data_boolean' }], inlineValues: {}, graphBinding: { kind: 'variable_ref', symbolId: 'first' }, properties: { symbolId: 'first', variableName: 'first' } }));
  body.edges.push(edge('entry', 'exec_out', 'first', 'exec_in', true), edge('first', 'exec_out', 'second', 'exec_in', true), edge('get-first', 'val', 'second', 'value'));
  if (literal) {
    body.nodes.push(node('literal', { label: 'True', kindId: 'expr_native_literal', inputs: [], outputs: [{ id: 'result', label: 'Result', type: 'data_boolean' }], inlineValues: {}, properties: { nativeLanguage: 'csharp', nativeForm: 'scalar', nativeDomain: 'csharp-bool', operandCount: 0, payload: 'true' } }));
    body.edges.push(edge('literal', 'result', 'first', 'value'));
  } else body.edges.push(edge('entry', 'flag', 'first', 'value'));
  if (returns) {
    body.nodes.push(node('get-second', { label: 'Get second', kindId: 'variable_get', inputs: [], outputs: [{ id: 'val', label: 'Value', type: 'data_boolean' }], inlineValues: {}, graphBinding: { kind: 'variable_ref', symbolId: 'second' }, properties: { symbolId: 'second', variableName: 'second' } }), node('return', { label: 'Return', kindId: 'flow_return', inputs: [exec('exec_in'), { id: 'return_val', label: 'Return', type: 'data_boolean' }], outputs: [], inlineValues: {}, graphBinding, properties: {} }));
    body.edges.push(edge('second', 'exec_out', 'return', 'exec_in', true), edge('get-second', 'val', 'return', 'return_val'));
  }
  const home: GraphDocument = { metadata: { targetLanguage: 'csharp' }, nodes: [node('class', { label: 'Sample', kindId: 'class_define', inputs: [], outputs: [exec('exec_out')], inlineValues: {}, properties: { symbolId: 'sample', name: 'Sample' } }), definition], edges: [] };
  return { functions: [fn], variables, documents: { 'main-graph': home, test: body } };
}
const definition = (project: ReturnType<typeof fixture>) => project.documents['main-graph'].nodes.find(node => node.id === 'define')!.data;
const wires = (project: ReturnType<typeof fixture>) => project.documents.test.edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle]);

test('C# scalar Boolean facts are exact and keep old numeric helpers strict', () => {
  expect(CSHARP_SCALAR_PINS.bool).toBe('data_boolean'); expect(Object.hasOwn(CSHARP_INTEGRAL_PINS, 'bool')).toBe(false);
  expect(csharpScalarAssignable({ type: 'bool', constant: true }, 'bool')).toEqual({ type: 'bool', constant: true });
  expect(csharpScalarLocal('bool', false, { type: 'bool', constant: true }).read).toEqual({ type: 'bool' });
  expect(csharpScalarLocal('bool', true, { type: 'bool', constant: false }).read).toEqual({ type: 'bool', constant: false });
  expect(() => csharpScalarAssignable({ type: 'int', constant: '0' }, 'bool')).toThrow('BOOLEAN_ASSIGNMENT');
  expect(() => csharpScalarAssignable({ type: 'bool' }, 'int')).toThrow('BOOLEAN_ASSIGNMENT');
  expect(() => csharpScalarLocal('bool', true, { type: 'bool' })).toThrow('CONST_INITIALIZER');
  expect(csharpScalarMutation('bool', false, '=', { type: 'bool' })).toEqual({ type: 'bool' });
  for (const operator of ['&=', '|=', '^=', '++']) expect(() => csharpScalarMutation('bool', false, operator, { type: 'bool' })).toThrow('BOOLEAN_MUTATION_UNSUPPORTED');
});

test('C# signature edit projects Boolean to integer through the actual Entry and inferred chain', () => {
  const original = fixture(), edited = structuredClone(definition(original));
  edited.properties!.nativeParameters = [{ id: 'flag', name: 'flag', mode: 'positional', nativeType: 'int' }];
  const next = transactCSharpScalarSignature(original, 'define', edited);
  expect(next.diagnostics).toEqual([]); expect(next.variables.map(variable => variable.type)).toEqual(['data_number', 'data_number']);
  expect(next.documents.test.nodes.find(node => node.id === 'entry')!.data.outputs.find(pin => pin.id === 'flag')!.type).toBe('data_number');
  expect(next.documents.test.nodes.find(node => node.id === 'get-first')!.data.outputs[0].type).toBe('data_number');
  expect(wires(next)).toEqual(wires(original));
  const signature = nativeSignature(definition(next))!;
  expect(inferCSharpLinearLocals(next.documents.test, signature, 'entry', true).bindings.get('second')!.fact).toEqual({ type: 'int' });
});

test('C# scalar signature edit updates an existing canonical parameter typeRef and reverses it', () => {
  const original = fixture();
  original.functions[0].overloads[0].parameters[0].typeRef = { kind: 'builtin', id: 'data_boolean' };
  const edited = structuredClone(definition(original));
  edited.properties!.nativeParameters = [{ id: 'flag', name: 'flag', mode: 'positional', nativeType: 'int' }];
  const integer = transactCSharpScalarSignature(original, 'define', edited);
  expect(integer.diagnostics).toEqual([]);
  expect(integer.functions[0].overloads[0].parameters[0]).toMatchObject({ type: 'data_number', typeRef: { kind: 'builtin', id: 'data_number' } });
  const reloaded = JSON.parse(JSON.stringify(integer)) as typeof original;
  const restored = transactCSharpScalarSignature(reloaded, 'define', definition(original));
  expect(restored.functions[0].overloads[0].parameters[0]).toMatchObject({ type: 'data_boolean', typeRef: { kind: 'builtin', id: 'data_boolean' } });
  expect(restored.variables.map(variable => variable.type)).toEqual(['data_boolean', 'data_boolean']);
  expect(wires(restored)).toEqual(wires(original));
});

test('C# invalid signature draft survives reload with atomic dependent mirrors and recovers', () => {
  const original = fixture(false, true), edited = structuredClone(definition(original));
  edited.properties!.nativeParameters = [{ id: 'flag', name: 'flag', mode: 'positional', nativeType: 'int' }];
  const invalid = transactCSharpScalarSignature(original, 'define', edited);
  expect(invalid.diagnostics.length).toBeGreaterThan(0); expect(invalid.variables.map(variable => variable.type)).toEqual(['data_boolean', 'data_boolean']);
  const loaded = JSON.parse(JSON.stringify(invalid)) as typeof original;
  expect(() => inferCSharpLinearLocals(loaded.documents.test, nativeSignature(definition(loaded))!, 'entry')).toThrow();
  const fixed = structuredClone(definition(loaded)); fixed.properties!.nativeReturnType = 'int';
  const recovered = transactCSharpScalarSignature(loaded, 'define', fixed);
  expect(recovered.diagnostics).toEqual([]); expect(recovered.variables.map(variable => variable.type)).toEqual(['data_number', 'data_number']);
  expect(wires(recovered)).toEqual(wires(original));
});

test('C# local style and type edits retain authored invalid values and recover', () => {
  const original = fixture(), invalid = transactCSharpScalarLocal(original, 'first', { style: 'csharp-const' });
  expect(invalid.diagnostics[0]).toContain('CONST_INITIALIZER'); expect(invalid.variables[0].flags!.readonly).toBe(true);
  const loaded = JSON.parse(JSON.stringify(invalid)) as typeof original;
  const typed = transactCSharpScalarLocal(loaded, 'first', { style: 'csharp-typed', nativeType: 'bool' });
  expect(typed.diagnostics).toEqual([]); expect(typed.variables[0].flags!.readonly).toBe(false);
  const badType = transactCSharpScalarLocal(typed, 'first', { nativeType: 'int' });
  expect(badType.diagnostics[0]).toContain('BOOLEAN_ASSIGNMENT');
  const fixed = transactCSharpScalarLocal(JSON.parse(JSON.stringify(badType)), 'first', { nativeType: 'bool' });
  expect(fixed.diagnostics).toEqual([]); expect(wires(fixed)).toEqual(wires(original));
});

test('C# literal domain edits reconcile the full var chain only after the authored token is valid', () => {
  const original = fixture(true), integerDomain = transactCSharpScalarExpressionProperty(original, 'literal', 'nativeDomain', 'csharp-integer');
  expect(integerDomain.diagnostics.length).toBeGreaterThan(0); expect(integerDomain.variables.map(variable => variable.type)).toEqual(['data_boolean', 'data_boolean']);
  const integer = transactCSharpScalarExpressionProperty(JSON.parse(JSON.stringify(integerDomain)), 'literal', 'payload', '1');
  expect(integer.diagnostics).toEqual([]); expect(integer.variables.map(variable => variable.type)).toEqual(['data_number', 'data_number']);
  const booleanDomain = transactCSharpScalarExpressionProperty(integer, 'literal', 'nativeDomain', 'csharp-bool');
  expect(booleanDomain.diagnostics.length).toBeGreaterThan(0); expect(booleanDomain.variables.map(variable => variable.type)).toEqual(['data_number', 'data_number']);
  const boolean = transactCSharpScalarExpressionProperty(JSON.parse(JSON.stringify(booleanDomain)), 'literal', 'payload', 'true');
  expect(boolean.diagnostics).toEqual([]); expect(boolean.variables.map(variable => variable.type)).toEqual(['data_boolean', 'data_boolean']);
  expect(wires(boolean)).toEqual(wires(original));
  expect(() => transactCSharpScalarExpressionProperty(original, 'literal', 'operator', '+')).toThrow('FORM');
  expect(() => transactCSharpScalarExpressionProperty(original, 'get-first', 'nativeDomain', 'csharp-integer')).toThrow('NODE');
});

test('C# invalid dependent typed local prevents partial inference after a literal edit', () => {
  const original = fixture(true);
  const typed = transactCSharpScalarLocal(original, 'second', { style: 'csharp-typed', nativeType: 'bool' });
  const badDomain = transactCSharpScalarExpressionProperty(typed, 'literal', 'nativeDomain', 'csharp-integer');
  const badWrite = transactCSharpScalarExpressionProperty(badDomain, 'literal', 'payload', '1');
  expect(badWrite.diagnostics[0]).toContain('BOOLEAN_ASSIGNMENT');
  expect(badWrite.variables.map(variable => variable.type)).toEqual(['data_boolean', 'data_boolean']);
  const recovered = transactCSharpScalarLocal(badWrite, 'second', { nativeType: 'int' });
  expect(recovered.diagnostics).toEqual([]); expect(recovered.variables.map(variable => variable.type)).toEqual(['data_number', 'data_number']);
});

test('C# local initializer edits expose a required Boolean pin without a hidden default', () => {
  const original = fixture(true), typed = transactCSharpScalarLocal(original, 'first', { style: 'csharp-typed', nativeType: 'bool' });
  const absent = editCSharpLocalInitializer(typed.documents.test, 'first', false);
  expect(absent.nodes.some(node => node.id === 'literal')).toBe(false);
  const enabled = editCSharpLocalInitializer(absent, 'first', true), local = enabled.nodes.find(node => node.id === 'first')!;
  expect(local.data.inputs.find(pin => pin.id === 'value')).toMatchObject({ type: 'data_boolean', required: true });
  expect(local.data.inlineValues).toEqual({}); expect(enabled.edges.some(edge => edge.target === 'first' && edge.targetHandle === 'value')).toBe(false);
});

test('C# group edits project shared Boolean types and readonly mirrors together', () => {
  const original = fixture(true), doc = original.documents.test;
  doc.nodes.push({ id: 'group', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: { label: 'Group', kindId: 'csharp_declaration_group', inputs: [{ id: 'exec_in', label: '', type: 'execution' }], outputs: [{ id: 'declarations_exec', label: '', type: 'execution' }, { id: 'exec_out', label: '', type: 'execution' }], inlineValues: {}, properties: { nativeType: 'bool', groupStyle: 'typed' } } });
  for (const node of doc.nodes.filter(node => ['first', 'second'].includes(node.id))) node.data.properties = { ...node.data.properties, groupOwnerId: 'group', nativeLocalStyle: 'csharp-typed', nativeType: 'bool' };
  const firstEdge = doc.edges.find(edge => edge.target === 'first' && edge.data!.pinType === 'execution')!; firstEdge.source = 'group'; firstEdge.sourceHandle = 'declarations_exec';
  doc.edges.push({ id: 'entry-group', source: 'entry', sourceHandle: 'exec_out', target: 'group', targetHandle: 'exec_in', data: { pinType: 'execution' } });
  const edited = editCSharpDeclarationGroup(doc, original.variables, 'group', 'int', 'const');
  expect(edited.variables.map(variable => [variable.type, variable.flags!.readonly])).toEqual([['data_number', true], ['data_number', true]]);
  expect(edited.document.nodes.find(node => node.id === 'get-first')!.data.outputs[0].type).toBe('data_number');
  expect(() => inferCSharpLinearLocals(edited.document, nativeSignature(definition(original))!, 'entry', true)).toThrow('BOOLEAN_ASSIGNMENT');
  const recovered = editCSharpDeclarationGroup(edited.document, edited.variables, 'group', 'bool', 'typed');
  expect(inferCSharpLinearLocals(recovered.document, nativeSignature(definition(original))!, 'entry', true).bindings.get('second')!.fact).toEqual({ type: 'bool' });
});

test('C# transactions reject a duplicate declaration index and foreign scope ownership', () => {
  for (const corrupt of [
    (project: ReturnType<typeof fixture>) => { project.variables.push(structuredClone(project.variables[0])); },
    (project: ReturnType<typeof fixture>) => { project.variables[0].scopedNodeId = 'foreign'; },
  ]) { const project = fixture(); corrupt(project); expect(() => transactCSharpScalarLocal(project, 'first', { style: 'csharp-typed' })).toThrow('INDEX_OWNER'); }
});
