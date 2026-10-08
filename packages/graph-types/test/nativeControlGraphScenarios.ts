import type { NativeScalarLanguage } from '../src/nativeScalarContracts';
import type { GraphNode, VVSNodeData } from '../src/nodes';
import type { PinType } from '../src/pins';
import type { GraphDocument } from '../src/symbols';

// Independently authored graph scenarios. These deliberately do not call source
// planning/materialization or use its binding/span records as saved facts.
function fixture(language: NativeScalarLanguage, unit = false) {
  const integer = language === 'rust' ? 'i32' : 'int', result = unit ? language === 'rust' ? '()' : 'void' : integer;
  const parameters = [{ id: 'input', name: 'input', nativeType: integer, authoredType: integer, mutable: language !== 'rust' }, { id: 'flag', name: 'flag', nativeType: 'bool', authoredType: 'bool', mutable: language !== 'rust' }];
  const definition: VVSNodeData = { kindId: 'function_implement', label: 'Sample', inputs: [], outputs: [], inlineValues: {}, graphBinding: { kind: 'call_function', symbolId: 'sample' }, properties: { functionName: 'sample', nativeSignatureLanguage: language, nativeParameters: parameters, nativeAuthoredReturnType: result, nativeReturnType: result } };
  const doc: GraphDocument = { nodes: [], edges: [] };
  const add = (id: string, kindId: string, properties: Record<string, unknown>, inputs: [string, PinType][], outputs: [string, PinType][]) => {
    const node: GraphNode = { id, type: 'vvs_standard_node', position: { x: doc.nodes.length * 160, y: 0 }, data: { kindId, label: id, inputs: inputs.map(([id, type]) => ({ id, type, label: id })), outputs: outputs.map(([id, type]) => ({ id, type, label: id })), properties, inlineValues: {} } };
    doc.nodes.push(node); return node;
  };
  const edge = (source: string, sourceHandle: string, target: string, targetHandle: string, pinType: PinType) => doc.edges.push({ id: `${source}-${sourceHandle}-${target}-${targetHandle}`, source, sourceHandle, target, targetHandle, data: { pinType } });
  const exec = (source: string, target: string, sourceHandle = 'exec_out') => edge(source, sourceHandle, target, 'exec_in', 'execution');
  const value = (source: string, target: string, targetHandle = 'val', sourceHandle = source === 'entry' ? 'input' : 'val', type: PinType = 'data_number') => edge(source, sourceHandle, target, targetHandle, type);
  const entry = add('entry', 'function_entry', { nativeSignatureLanguage: language }, [], [['exec_out', 'execution'], ['input', 'data_number'], ['flag', 'data_boolean']]);
  entry.data.graphBinding = { kind: 'call_function', symbolId: 'sample' };
  const scope = (id: string, tail = false, embedded = false) => add(id, 'native_scope', { nativeControlLanguage: language, nativeOwnerId: 'sample', nativeScopeStyle: embedded ? 'embedded' : language === 'gdscript' ? 'suite' : 'block', ...(tail ? { nativeScopeTail: true } : {}) }, [['exec_in', 'execution']], [['body_exec', 'execution'], ['exec_out', 'execution']]);
  const branch = (id: string, alternative = true, tail = false) => {
    const node = add(id, 'flow_branch', { nativeControlLanguage: language, nativeOwnerId: 'sample', nativeControlStyle: tail ? 'rust-tail' : 'statement', nativeHasAlternative: alternative }, [['exec_in', 'execution'], ['condition', 'data_boolean']], [['true_exec', 'execution'], ['false_exec', 'execution'], ['exec_out', 'execution']]);
    value('entry', id, 'condition', 'flag', 'data_boolean'); return node;
  };
  const declaration = (id: string, name: string, from = 'entry', mutable = true, scopeOwnerId?: string) => {
    const node = add(id, 'var_define', { symbolId: id, name, type: 'data_number', hasInitializer: true, isConst: !mutable, declarationKind: mutable ? 'let' : 'const', nativeLocalStyle: `${language}-scalar`, nativeLocalLanguage: language, nativeOwnerId: 'sample', nativeType: integer, nativeAuthoredType: integer, nativeMutable: mutable, ...(scopeOwnerId ? { scopeOwnerId } : {}) }, [['exec_in', 'execution'], ['value', 'data_number']], [['exec_out', 'execution']]);
    value(from, id, 'value'); return node;
  };
  const get = (id: string, declarationId: string, name: string, type: PinType = 'data_number') => {
    const node = add(id, 'variable_get', { symbolId: declarationId, variableName: name }, [], [['val', type]]);
    node.data.graphBinding = { kind: 'variable_ref', symbolId: declarationId }; return node;
  };
  const assign = (id: string, declarationId: string, name: string, from: string) => {
    const node = add(id, 'variable_set', { symbolId: declarationId, variableName: name, assignmentOperator: '=' }, [['exec_in', 'execution'], ['val', 'data_number']], [['exec_out', 'execution']]);
    node.data.graphBinding = { kind: 'variable_ref', symbolId: declarationId }; value(from, id); return node;
  };
  const ret = (id: string, from = 'entry', tail = false) => {
    add(id, 'flow_return', { nativeReturnLanguage: language, nativeReturnStyle: tail ? 'rust-tail' : 'explicit' }, [['exec_in', 'execution'], ...(!unit ? [['val', 'data_number']] as [string, PinType][] : [])], []);
    if (!unit) value(from, id);
  };
  const pass = (id: string) => add(id, language === 'gdscript' ? 'source_pass' : 'native_empty', language === 'gdscript' ? { sourcePassLanguage: language } : { nativeControlLanguage: language, nativeOwnerId: 'sample' }, [['exec_in', 'execution']], [['exec_out', 'execution']]);
  return { language, integer, definition, doc, add, exec, value, scope, branch, declaration, get, assign, ret, pass };
}

function composed(language: NativeScalarLanguage) {
  const f = fixture(language);
  f.declaration('value', 'value'); f.exec('entry', 'value');
  f.branch('outer'); f.exec('value', 'outer');
  f.scope('left'); f.scope('right'); f.exec('outer', 'left', 'true_exec'); f.exec('outer', 'right', 'false_exec');
  f.declaration('left-step', 'step', 'entry', true, 'left'); f.exec('left', 'left-step', 'body_exec');
  f.branch('nested'); f.exec('left-step', 'nested');
  for (const side of ['yes', 'no']) {
    f.scope(side); f.exec('nested', side, side === 'yes' ? 'true_exec' : 'false_exec');
    f.get(`${side}-get`, 'left-step', 'step'); f.assign(`${side}-set`, 'value', 'value', `${side}-get`); f.exec(side, `${side}-set`, 'body_exec');
  }
  f.declaration('right-step', 'step', 'entry', language === 'gdscript', 'right'); f.exec('right', 'right-step', 'body_exec');
  f.get('right-get', 'right-step', 'step'); f.assign('right-set', 'value', 'value', 'right-get'); f.exec('right-step', 'right-set');
  f.get('value-get', 'value', 'value'); f.ret('return', 'value-get'); f.exec('outer', 'return');
  return f;
}

function allReturns(language: NativeScalarLanguage, tail = false) {
  const f = fixture(language);
  f.branch('branch', true, tail); f.exec('entry', 'branch');
  for (const side of ['left', 'right']) {
    f.scope(side, tail, language === 'cpp' && side === 'left'); f.exec('branch', side, side === 'left' ? 'true_exec' : 'false_exec');
    f.ret(`${side}-return`, 'entry', tail); f.exec(side, `${side}-return`, 'body_exec');
  }
  return f;
}

export { fixture, composed, allReturns };
