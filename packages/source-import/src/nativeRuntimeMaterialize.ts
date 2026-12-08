import { analyzeNativeRuntimeGraph, analyzeNativeConstantGraph, nativeScalarSignaturePin, canonicalNativeScalarSignatureType, applyFunctionCallBinding, nativeSignature, readDirectScalarCall, NATIVE_INVOCATION_VERSION, UNIT_INVOCATION_OUTPUT, type GraphDocument, type NativeRuntimeGraphContext } from '@vvs/graph-types';
import type { NativeInventoryLanguage } from './nativeSyntaxInventory';
import type { NativeScalarSourceExpression as NativeRuntimeSourceTree } from './nativeScalarSourceExpression';
import { ImportFailure, type SourceSpan } from './contracts';

/** Immutable source construction works on a copied body. Project the active
 * copy into the construction environment; saved graph readers never do this. */
export function nativeRuntimeMaterializationContext(context: NativeRuntimeGraphContext, document: GraphDocument): NativeRuntimeGraphContext {
  const environment = context.callEnvironment;
  if (!environment) return context;
  const caller = environment.functions.find(fn => fn.id === context.symbolId);
  const entry = document.nodes.find(node => node.id === context.entryId);
  const overload = caller?.overloads.find(overload => overload.id === entry?.data.graphBinding?.overloadId);
  const bodyId = overload && (overload.graphTabId ?? caller!.id);
  if (!bodyId || !environment.documents[bodyId]) return context;
  return { ...context, callEnvironment: { ...environment, documents: { ...environment.documents, [bodyId]: document } } };
}

/** Build visible constructs from a source-owned tree; context and graph are rechecked. */
export function materializeNativeRuntimeExpression(tree: NativeRuntimeSourceTree, language: NativeInventoryLanguage, entryDocument: GraphDocument, context: NativeRuntimeGraphContext, sourceSha256: string, prefix = 'native-runtime', rootPlacement: 'expression' | 'statement' | 'unit-operand' = 'expression') {
  const doc = structuredClone(entryDocument);
  const active = new Set<object>();
  const fail = (node: NativeRuntimeSourceTree, code: string): never => { throw new ImportFailure(`NATIVE_RUNTIME_MATERIALIZE_${code}`, 'This expression needs its visible native source/graph contract.', node); };
  if (!/^[a-f0-9]{64}$/.test(sourceSha256) || !/^[A-Za-z0-9_-]{1,100}$/.test(prefix)) fail(tree, 'IDENTITY');
  const entry = doc.nodes.find(node => node.id === context.entryId);
  const expected = [['exec_out', 'execution'], ...context.parameters.map(p => [p.id, nativeScalarSignaturePin(p.nativeType, language)])];
  if (!entry || entry.data.kindId !== 'function_entry' || !context.symbolId || entry.data.graphBinding?.symbolId !== context.symbolId || entry.data.graphBinding?.kind !== 'call_function'
    || entry.data.properties?.nativeSignatureLanguage !== language || entry.data.inputs.length || Object.keys(entry.data.inlineValues ?? {}).length
    || new Set(context.parameters.map(p => p.id)).size !== context.parameters.length
    || context.parameters.some(p => canonicalNativeScalarSignatureType(p.authoredType, language) !== p.nativeType)
    || JSON.stringify(entry.data.outputs.map(p => [p.id, p.type])) !== JSON.stringify(expected)) fail(tree, 'ENTRY_CONTEXT');
  const domain = (node: NativeRuntimeSourceTree): 'native-integer' | 'native-bool' => {
    if (node.kind === 'call') return node.callee.nativeReturnType === 'bool' ? 'native-bool' : 'native-integer';
    if (node.kind === 'parameter' || node.kind === 'local' || node.kind === 'convert') return node.nativeType === 'bool' ? 'native-bool' : 'native-integer';
    if (node.kind === 'literal') return ['true', 'false'].includes(node.token) ? 'native-bool' : 'native-integer';
    if (node.kind === 'group') return domain(node.operand);
    if (node.kind === 'unary') return node.operator === '!' && (language !== 'rust' || domain(node.operand) === 'native-bool') ? 'native-bool' : 'native-integer';
    return ['==', '!=', '<', '<=', '>', '>=', '&&', '||', 'and', 'or'].includes(node.operator) || language === 'rust' && ['&', '|', '^'].includes(node.operator) && domain(node.left) === 'native-bool' && domain(node.right) === 'native-bool' ? 'native-bool' : 'native-integer';
  };
  const origin = (node: SourceSpan) => ({ start: node.start, end: node.end, sourceSha256, mappingId: `${language}.runtime-scalar`, mappingVersion: 1 });
  const add = (node: NativeRuntimeSourceTree, depth: number, placement: 'expression' | 'statement' | 'unit-operand' = 'expression'): { id: string; handle: string } => {
    if (depth > 128 || doc.nodes.length >= 4096 || active.has(node)) return fail(node, 'BUDGET_OR_CYCLE');
    if (node.kind === 'parameter') {
      const parameter = context.parameters[node.slot];
      if (!parameter || parameter.nativeType !== node.nativeType) return fail(node, 'PARAMETER_SLOT');
      return { id: context.entryId, handle: parameter.id };
    }
    if (node.kind === 'local') {
      const binding = context.locals?.find(binding => binding.id === node.bindingId);
      if (!binding || binding.nativeType !== node.nativeType) return fail(node, 'LOCAL_BINDING');
      const id = `${prefix}-${doc.nodes.length}`;
      if (doc.nodes.some(item => item.id === id)) return fail(node, 'ID_COLLISION');
      doc.nodes.push({ id, type: 'vvs_standard_node', position: { x: doc.nodes.length * 260, y: 180 }, data: {
        label: `Get ${binding.name}`, category: 'Variables', kindId: 'variable_get', inputs: [], outputs: [{ id: 'val', label: 'Value', type: nativeScalarSignaturePin(binding.nativeType, language)! }], inlineValues: {},
        graphBinding: { kind: 'variable_ref', symbolId: binding.id }, properties: { symbolId: binding.id, name: binding.name, variableName: binding.name, sourceOrigin: origin(node) },
      } });
      return { id, handle: 'val' };
    }
    if (node.kind === 'call') {
      const environment = nativeRuntimeMaterializationContext(context, doc).callEnvironment;
      if (!environment) return fail(node, 'CALL_ENVIRONMENT');
      const definitions = Object.values(environment.documents).flatMap(document => document.nodes).filter(candidate => {
        const at = candidate.data.properties?.sourceOrigin as { start?: unknown; end?: unknown; sourceSha256?: unknown } | undefined;
        return candidate.data.kindId === 'function_implement' && at?.start === node.callee.start && at.end === node.callee.end && at.sourceSha256 === sourceSha256;
      });
      const definition = definitions[0], targets = environment.functions.filter(fn => fn.id === definition?.data.graphBinding?.symbolId);
      const target = targets[0], signature = definition && nativeSignature(definition.data);
      if (definitions.length !== 1 || targets.length !== 1 || target.name !== node.callee.name
        || definition.data.properties?.nativeReturnType !== node.callee.nativeReturnType || definition.data.properties?.nativeAuthoredReturnType !== node.callee.authoredReturnType
        || !signature || JSON.stringify(signature.map(slot => [slot.name, slot.authoredType, slot.nativeType, slot.mutable])) !== JSON.stringify(node.callee.parameters.map(slot => [slot.name, slot.authoredType, slot.nativeType, slot.mutable]))
        || node.args.length !== signature.length || active.has(node)) return fail(node, 'CALL_SOURCE_OWNER');
      const overload = target.overloads.find(overload => overload.id === definition.data.graphBinding?.overloadId);
      if (!overload) return fail(node, 'CALL_OVERLOAD');
      active.add(node);
      try {
        const args = node.args.map(arg => add(arg, depth + 1));
        const id = `${prefix}-${doc.nodes.length}`;
        if (doc.nodes.some(item => item.id === id)) return fail(node, 'ID_COLLISION');
        const data = applyFunctionCallBinding({ label: '', category: 'Functions', inputs: [], outputs: [], inlineValues: {},
          properties: { callPlacement: placement, nativeCallLanguage: language, ...(placement === 'unit-operand' ? { nativeInvocationVersion: 1 } : {}), sourceOrigin: origin(node), sourceCalleeOrigin: origin(node.calleeSpan), sourceCalleeDeclarationOrigin: origin(node.callee), sourceArgumentOrigins: node.args.map(origin) } }, target, overload.id);
        doc.nodes.push({ id, type: 'vvs_standard_node', position: { x: doc.nodes.length * 260, y: 180 }, data });
        for (const [index, arg] of args.entries()) {
          const pinType = doc.nodes.find(candidate => candidate.id === arg.id)?.data.outputs.find(pin => pin.id === arg.handle)?.type;
          if (!pinType || pinType === 'execution') return fail(node.args[index], 'CALL_ARGUMENT_PORT');
          doc.edges.push({ id: `${prefix}-edge-${doc.edges.length}`, source: arg.id, sourceHandle: arg.handle, target: id, targetHandle: overload.parameters[index].id, data: { pinType }, sourceOrigin: origin(node.args[index]) });
        }
        readDirectScalarCall(doc, id, language, environment, placement);
        return { id, handle: placement === 'unit-operand' ? 'unit_out' : data.outputs.some(pin => pin.id === 'return_val') ? 'return_val' : 'exec_out' };
      } finally { active.delete(node); }
    }
    if (language === 'gdscript' && node.kind === 'unary' && node.operator === '!' && node.spelling !== 'not') return fail(node, 'OPERATOR_SPELLING');
    if (node.kind === 'convert' && (typeof node.spelling !== 'string' || !/^[a-z0-9]+(?: +[a-z0-9]+)*$/.test(node.spelling)
      || canonicalNativeScalarSignatureType(node.spelling, language) !== node.nativeType)) return fail(node, 'CONVERSION_SPELLING');
    active.add(node);
    try {
      const operands = node.kind === 'binary' ? [node.left, node.right] : node.kind === 'literal' ? [] : [node.operand];
      const inputs = operands.map(child => add(child, depth + 1));
      const id = `${prefix}-${doc.nodes.length}`;
      if (doc.nodes.some(item => item.id === id)) return fail(node, 'ID_COLLISION');
      const nativeDomain = domain(node);
      const nativeForm = node.kind === 'literal' ? 'scalar' : node.kind === 'group' ? 'parentheses' : node.kind === 'convert' ? 'conversion' : node.kind;
      doc.nodes.push({ id, type: 'vvs_standard_node', position: { x: doc.nodes.length * 260, y: 180 }, data: {
        label: nativeForm, category: 'Native Values', kindId: node.kind === 'literal' ? 'expr_native_literal' : 'expr_native_operator',
        inputs: inputs.map((_, i) => ({ id: `operand-${i}`, label: `Operand ${i + 1}`, type: 'data_any', required: true })),
        outputs: [{ id: 'result', label: 'Result', type: nativeDomain === 'native-bool' ? 'data_boolean' : 'data_number' }], inlineValues: {},
        properties: { nativeLanguage: language, nativeForm, nativeDomain, operandCount: inputs.length, sourceOrigin: origin(node),
          ...(node.kind === 'literal' ? { payload: node.token } : {}),
          ...(node.kind === 'convert' ? { nativeTargetType: node.nativeType,
            ...(node.spelling !== node.nativeType ? { nativeAuthoredConversionType: node.spelling } : {}),
            ...(node.conversionStyle ? { nativeConversionStyle: node.conversionStyle } : {}) } : {}),
          ...('operator' in node ? { operator: node.operator } : {}) },
      } });
      inputs.forEach((input, index) => {
        const pinType = doc.nodes.find(item => item.id === input.id)?.data.outputs.find(pin => pin.id === input.handle)?.type;
        if (!pinType || pinType === 'execution') return fail(operands[index], 'OPERAND_PORT');
        const edgeId = `${prefix}-edge-${doc.edges.length}`;
        if (doc.edges.some(edge => edge.id === edgeId)) return fail(node, 'ID_COLLISION');
        doc.edges.push({ id: edgeId, source: input.id, sourceHandle: input.handle, target: id, targetHandle: `operand-${index}`, data: { pinType }, sourceOrigin: origin(operands[index]) });
      });
      return { id, handle: 'result' };
    } finally { active.delete(node); }
  };
  if (rootPlacement !== 'expression' && tree.kind !== 'call') return fail(tree, 'CALL_STATEMENT_CONTEXT');
  if (rootPlacement === 'unit-operand' && (tree.kind !== 'call' || tree.callee.nativeReturnType !== (language === 'rust' ? '()' : 'void'))) return fail(tree, 'UNIT_OPERAND_CONTEXT');
  const root = add(tree, 0, rootPlacement);
  if (rootPlacement !== 'expression') return { document: doc, rootId: root.id, rootHandle: root.handle, graphAdmission: 'blocked' as const };
  if (root.id === context.entryId) {
    const parameter = context.parameters.find(parameter => parameter.id === root.handle)!;
    if (!nativeScalarSignaturePin(parameter.nativeType, language)) fail(tree, 'PARAMETER_TYPE');
    return { document: doc, rootId: root.id, rootHandle: root.handle, graphAdmission: 'blocked' as const };
  }
  const dynamic = (node: NativeRuntimeSourceTree): boolean => node.kind === 'call' || node.kind === 'parameter' || node.kind === 'local' || (node.kind === 'binary' ? dynamic(node.left) || dynamic(node.right) : node.kind === 'literal' ? false : dynamic(node.operand));
  if (dynamic(tree)) analyzeNativeRuntimeGraph(doc, root.id, language, nativeRuntimeMaterializationContext(context, doc));
  else analyzeNativeConstantGraph(doc, root.id, language, context.returnType);
  return { document: doc, rootId: root.id, rootHandle: root.handle, graphAdmission: 'blocked' as const };
}

export function materializeNativeReturnOperand(call: NativeRuntimeSourceTree, language: NativeInventoryLanguage, document: GraphDocument,
  context: NativeRuntimeGraphContext, sourceSha256: string, prefix: string, conversion?: SourceSpan) {
  if (!conversion) return materializeNativeRuntimeExpression(call, language, document, context, sourceSha256, prefix, 'unit-operand');
  const nativeType = call.kind === 'call' ? call.callee.nativeReturnType : '';
  const type = nativeScalarSignaturePin(nativeType, language);
  const id = `${prefix}-void-conversion`;
  if (language !== 'cpp' || context.returnType !== 'void' || !type || document.nodes.some(node => node.id === id))
    throw new ImportFailure('NATIVE_VOID_CONVERSION_OWNER', 'A C++ void conversion needs a visible scalar operand.', conversion);
  const result = materializeNativeRuntimeExpression(call, language, document, { ...context, returnType: nativeType }, sourceSha256, prefix);
  result.document.nodes.push({ id, type: 'vvs_standard_node', position: { x: result.document.nodes.length * 260, y: 0 }, data: {
    kindId: 'native_void_conversion', label: 'Convert to void', category: 'Expression',
    inputs: [{ id: 'value', label: 'Value', type, required: true }], outputs: [{ ...UNIT_INVOCATION_OUTPUT }], inlineValues: {},
    properties: { nativeCallLanguage: language, nativeInvocationVersion: NATIVE_INVOCATION_VERSION,
      sourceOrigin: { ...conversion, sourceSha256, mappingId: 'cpp.runtime-scalar', mappingVersion: 1 } },
  } });
  result.document.edges.push({ id: `${id}-value`, source: result.rootId, sourceHandle: result.rootHandle, target: id, targetHandle: 'value', data: { pinType: type } });
  return { ...result, rootId: id, rootHandle: UNIT_INVOCATION_OUTPUT.id };
}
