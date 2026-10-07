import type { GraphDocument, VariableSymbol } from './symbols';
import { defineNodeSymbolId } from './defineNodes';

export class SourceBindingGroupError extends Error {
  constructor(code: string) { super(`SOURCE_BINDING_GROUP_${code}`); }
}
/** Actual visible ordered ownership, never cached source or symbol order. */
export function sourceBindingGroup(doc: GraphDocument, groupId: string, language: string, variables: VariableSymbol[] = []) {
  const fail = (code: string): never => { throw new SourceBindingGroupError(code); };
  const owner = doc.nodes.find(node => node.id === groupId), p = owner?.data.properties;
  if (owner?.data.kindId !== 'source_binding_group') return fail('OWNER');
  const form = p?.bindingForm;
  if ((form !== 'javascript-declaration' || language !== 'javascript') && (form !== 'python-assignment-chain' || language !== 'python')) return fail('LANGUAGE');
  if (form === 'javascript-declaration' && !['let', 'const'].includes(String(p?.declarationKind))) return fail('MODE');
  const values = doc.edges.filter(edge => edge.target === groupId && edge.data?.pinType !== 'execution');
  if (form === 'javascript-declaration' && (values.length || owner.data.inputs.some(pin => pin.type !== 'execution') || Object.keys(owner.data.inlineValues ?? {}).length)) return fail('VALUE');
  if (form === 'python-assignment-chain' && (values.length > 1 || (values.length > 0 && Object.hasOwn(owner.data.inlineValues ?? {}, 'value')) || values.some(edge => edge.targetHandle !== 'value') || (!values.length && !Object.hasOwn(owner.data.inlineValues ?? {}, 'value')) || owner.data.inputs.filter(pin => pin.type !== 'execution').length !== 1 || !owner.data.inputs.some(pin => pin.id === 'value' && pin.type !== 'execution'))) return fail('VALUE');
  const targets: GraphDocument['nodes'] = [], chain: GraphDocument['nodes'] = [], seen = new Set([groupId]);
  let current = groupId, handle = 'bindings_exec';
  for (;;) {
    const outgoing = doc.edges.filter(edge => edge.source === current && edge.sourceHandle === handle && edge.data?.pinType === 'execution');
    if (!outgoing.length) break;
    if (outgoing.length !== 1 || outgoing[0].targetHandle !== 'exec_in' || seen.has(outgoing[0].target) || chain.length >= 128) return fail('FLOW');
    const node = doc.nodes.find(node => node.id === outgoing[0].target);
    if (!node || node.data.properties?.groupOwnerId !== groupId || doc.edges.filter(edge => edge.target === node.id && edge.data?.pinType === 'execution').length !== 1) return fail('MEMBER');
    const kind = node.data.kindId;
    if (kind === 'vvs.project.call_function' && form === 'javascript-declaration') {
      if (doc.edges.filter(edge => edge.source === node.id && edge.data?.pinType !== 'execution').length !== 1) return fail('CALL_OWNER');
    } else {
      if (kind !== 'var_define' && !(kind === 'variable_set' && form === 'python-assignment-chain')) return fail('TARGET');
      const id = kind === 'var_define' ? defineNodeSymbolId(node) : node.data.graphBinding?.symbolId ?? node.data.properties?.symbolId;
      if (!id) return fail('BINDING');
      if (variables.length && !variables.some(variable => variable.id === id && variable.graphTabId && variable.name === node.data.properties?.name && (form !== 'javascript-declaration' || (variable.flags?.readonly === true) === (p?.declarationKind === 'const')))) return fail('BINDING');
      if (form === 'javascript-declaration' && (node.data.properties?.declarationKind !== p?.declarationKind || node.data.properties?.isConst !== (p?.declarationKind === 'const') || node.data.properties?.hasInitializer !== true || !node.data.inputs.some(pin => pin.id === 'value'))) return fail('DECLARATOR');
      if (form === 'javascript-declaration') {
        const initializers = doc.edges.filter(edge => edge.target === node.id && edge.data?.pinType !== 'execution');
        const inline = Object.hasOwn(node.data.inlineValues ?? {}, 'value');
        if (initializers.length !== (inline ? 0 : 1) || initializers.some(edge => edge.targetHandle !== 'value')) return fail('INITIALIZER');
      }
      if (form === 'python-assignment-chain' && (node.data.inputs.some(pin => pin.type !== 'execution') || doc.edges.some(edge => edge.target === node.id && edge.data?.pinType !== 'execution') || Object.keys(node.data.inlineValues ?? {}).length || (kind === 'var_define' && node.data.properties?.hasInitializer !== false) || (kind === 'variable_set' && node.data.properties?.assignmentOperator !== '='))) return fail('TARGET_VALUE');
      targets.push(node);
    }
    chain.push(node); seen.add(node.id); current = node.id; handle = 'exec_out';
  }
  if (targets.length < 2 || targets.length > 32 || (chain.length && chain.at(-1)?.data.kindId === 'vvs.project.call_function')) return fail('ARITY');
  if (doc.nodes.filter(node => node.data.properties?.groupOwnerId === groupId).some(node => !seen.has(node.id))) return fail('ORPHAN');
  if (form === 'javascript-declaration') {
    let preceding: string[] = [];
    for (const member of chain) {
      if (member.data.kindId === 'vvs.project.call_function') { preceding.push(member.id); continue; }
      const calls: string[] = [];
      const visit = (id: string, path = new Set<string>()): void => {
        if (path.has(id) || path.size > 512) return fail('CALL_CYCLE');
        const node = doc.nodes.find(node => node.id === id); if (!node) return fail('CALL_OWNER');
        if (['variable_get', 'function_entry'].includes(String(node.data.kindId))) return;
        for (const pin of node.data.inputs.filter(pin => pin.type !== 'execution')) for (const edge of doc.edges.filter(edge => edge.target === id && edge.targetHandle === pin.id)) visit(edge.source, new Set([...path, id]));
        if (node.data.kindId === 'vvs.project.call_function') {
          if (doc.edges.filter(edge => edge.source === id && edge.data?.pinType !== 'execution').length !== 1) return fail('CALL_OWNER');
          calls.push(id);
        }
      };
      for (const edge of doc.edges.filter(edge => edge.target === member.id && edge.targetHandle === 'value')) visit(edge.source);
      if (new Set(calls).size !== calls.length || JSON.stringify(calls) !== JSON.stringify(preceding)) return fail('CALL_ORDER');
      preceding = [];
    }
  }
  for (const target of targets) {
    const id = target.data.kindId === 'var_define' ? defineNodeSymbolId(target) : target.data.graphBinding?.symbolId ?? target.data.properties?.symbolId;
    const variable = variables.find(variable => variable.id === id);
    const consumer = form === 'python-assignment-chain' ? owner : target;
    const edge = doc.edges.find(edge => edge.target === consumer.id && edge.targetHandle === 'value');
    const inline = consumer.data.inlineValues?.value;
    const type = edge ? doc.nodes.find(node => node.id === edge.source)?.data.outputs.find(pin => pin.id === edge.sourceHandle)?.type : ({ number: 'data_number', string: 'data_string', boolean: 'data_boolean' } as const)[typeof inline as 'number' | 'string' | 'boolean'];
    if (!type || type === 'execution' || (variable && variable.type !== type)) return fail('VALUE_TYPE');
  }
  const declarations = targets.filter(node => node.data.kindId === 'var_define').map(defineNodeSymbolId);
  if (new Set(declarations).size !== declarations.length) return fail('DUPLICATE');
  return { owner, form: form as 'javascript-declaration' | 'python-assignment-chain', targets, chain, declarationKind: p?.declarationKind as 'let' | 'const' };
}
/** Change the shared JS keyword and its visible/index mirrors atomically. */
export function editSourceDeclarationGroup<T extends GraphDocument>(document: T, variables: VariableSymbol[], groupId: string, declarationKind: 'let' | 'const') {
  if (!['let', 'const'].includes(declarationKind)) throw new SourceBindingGroupError('MODE');
  const group = sourceBindingGroup(document, groupId, 'javascript', variables);
  const ids = new Set(group.targets.map(node => node.id)), symbols = new Set(group.targets.map(defineNodeSymbolId));
  const next = { document: { ...document, nodes: document.nodes.map(node => node.id === groupId ? { ...node, data: { ...node.data, properties: { ...node.data.properties, declarationKind } } } : ids.has(node.id) ? { ...node, data: { ...node.data, properties: { ...node.data.properties, declarationKind, isConst: declarationKind === 'const' } } } : node) } as T, variables: variables.map(variable => symbols.has(variable.id) ? { ...variable, flags: { ...variable.flags, readonly: declarationKind === 'const' } } : variable) };
  sourceBindingGroup(next.document, groupId, 'javascript', next.variables);
  return next;
}
