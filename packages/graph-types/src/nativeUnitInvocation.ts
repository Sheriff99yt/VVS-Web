import type { AnalyzeProjectInput } from './analyze';
import type { Diagnostic } from './diagnostic';
import type { GraphDocument, FunctionSymbol, TargetLanguage, VariableSymbol } from './symbols';
import type { VVSNodeData } from './nodes';
import type { NativeScalarLanguage } from './nativeScalarContracts';
import { nativeScalarSignaturePin } from './nativeScalarSignatures';
import { readDirectScalarCall, NativeScalarCallFailure, type DirectScalarCall, type NativeCallEnvironment, type NativeCallPlacement } from './nativeScalarCalls';
import { resolveNativeControlOwner } from './nativeControlCreation';

export const NATIVE_INVOCATION_VERSION = 1 as const;
export const UNIT_INVOCATION_OUTPUT = Object.freeze({ id: 'unit_out', label: 'Invocation', type: 'unit_invocation' as const });
export const UNIT_INVOCATION_INPUT = Object.freeze({ id: 'unit_call', label: 'Invocation', type: 'unit_invocation' as const, required: true });
export type NativeInvocationStyle = 'statement' | 'rust-unit-tail';

export function supportsNativeUnitReturn(language: unknown): language is NativeScalarLanguage {
  return language === 'cpp' || language === 'rust' || language === 'gdscript';
}

export const MAX_UNIT_RETURN_GROUP_DEPTH = 16;

export function isUnitReturnGroupDepth(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_UNIT_RETURN_GROUP_DEPTH;
}

export function isNativeVoidConversion(data: VVSNodeData, language: unknown): boolean {
  return language === 'cpp' && data.kindId === 'native_void_conversion' && data.properties?.nativeCallLanguage === language
    && data.properties?.nativeInvocationVersion === NATIVE_INVOCATION_VERSION && data.properties.nativeUnitReturnGroupDepth === undefined
    && !data.graphBinding && !Object.keys(data.inlineValues ?? {}).length
    && data.inputs.length === 1 && data.inputs[0].id === 'value' && ['data_boolean', 'data_number'].includes(data.inputs[0].type) && data.inputs[0].required === true && !data.inputs[0].typeRef
    && data.outputs.length === 1 && data.outputs[0].id === UNIT_INVOCATION_OUTPUT.id && data.outputs[0].type === UNIT_INVOCATION_OUTPUT.type && !data.outputs[0].typeRef;
}

/** Exact saved ownership, separate from ordinary scalar-expression inference.
 * Arguments are checked by the caller's lexical native body reader. */
export function readNativeUnitReturnInvocation(doc: GraphDocument, returnId: string, language: NativeScalarLanguage,
  environment: NativeCallEnvironment | undefined, nativeReturnType: string, editing = false): Readonly<DirectScalarCall & { callId: string; conversionId?: string }> {
  const fail = (code: string): never => { throw new NativeScalarCallFailure(`UNIT_RETURN_${code}`, returnId); };
  const ret = doc.nodes.find(node => node.id === returnId), p = ret?.data.properties ?? {};
  if (!supportsNativeUnitReturn(language) || !editing && nativeReturnType !== (language === 'rust' ? '()' : 'void')
    || ret?.data.kindId !== 'flow_return' || p.nativeReturnLanguage !== language || p.nativeReturnStyle !== 'explicit'
    || p.nativeInvocationVersion !== NATIVE_INVOCATION_VERSION || p.nativeInvocationStyle !== undefined
    || !isUnitReturnGroupDepth(p.nativeUnitReturnGroupDepth === undefined ? 0 : p.nativeUnitReturnGroupDepth)
    || ret.data.graphBinding || ret.data.outputs.length || Object.keys(ret.data.inlineValues ?? {}).length
    || JSON.stringify(ret.data.inputs.map(pin => [pin.id, pin.type])) !== JSON.stringify([['exec_in', 'execution'], ['unit_call', 'unit_invocation']])
    || ret.data.inputs.some(pin => pin.typeRef) || ret.data.inputs[1].required !== true) return fail('CONTRACT');
  const operands = doc.edges.filter(edge => edge.target === returnId && edge.data?.pinType !== 'execution'), edge = operands[0];
  if (operands.length !== 1 || edge.targetHandle !== 'unit_call' || edge.sourceHandle !== 'unit_out' || edge.data?.pinType !== 'unit_invocation'
    || doc.edges.some(other => other.source === returnId)
    || doc.edges.filter(other => other.source === edge.source).length !== 1) return fail('OWNERSHIP');
  const operand = doc.nodes.find(node => node.id === edge.source);
  if (operand?.data.kindId === 'native_void_conversion') {
    if (!isNativeVoidConversion(operand.data, language)) return fail('CONVERSION_CONTRACT');
    const incoming = doc.edges.filter(wire => wire.target === operand.id);
    const value = incoming[0];
    if (incoming.length !== 1 || value.targetHandle !== 'value' || value.sourceHandle !== 'return_val'
      || doc.edges.filter(wire => wire.source === value.source).length !== 1) return fail('CONVERSION_OWNERSHIP');
    const call = readDirectScalarCall(doc, value.source, language, environment, 'expression', editing);
    const pin = nativeScalarSignaturePin(call.nativeReturnType, language);
    if (!pin || value.data?.pinType !== pin || operand.data.inputs[0].type !== pin) return fail('CONVERSION_VALUE');
    return Object.freeze({ ...call, callId: value.source, conversionId: operand.id });
  }
  const call = readDirectScalarCall(doc, edge.source, language, environment, 'unit-operand', editing);
  return Object.freeze({ ...call, callId: edge.source });
}

/** Domain/version checks also cover forged pins on nodes outside native bodies.
 * No reconstruction or loading default repairs missing invocation contracts. */
export function validateNativeUnitInvocationContracts(input: AnalyzeProjectInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const [tabId, doc] of Object.entries(input.documents)) {
    const language = doc.metadata?.targetLanguage ?? input.targetLanguage;
    for (const node of doc.nodes) {
      const p = node.data.properties ?? {}, inputs = node.data.inputs.filter(pin => pin.type === 'unit_invocation'), outputs = node.data.outputs.filter(pin => pin.type === 'unit_invocation');
      const special = node.data.kindId === 'native_void_conversion' || inputs.length || outputs.length || p.callPlacement === 'unit-operand' || p.nativeInvocationStyle !== undefined || p.nativeInvocationVersion !== undefined || p.nativeUnitReturnGroupDepth !== undefined;
      if (!special) continue;
      const error = (message: string) => diagnostics.push({ level: 'error', source: 'semantic', code: 'NATIVE_UNIT_INVOCATION', message, tabId, nodeId: node.id });
      if (!supportsNativeUnitReturn(language) || p.nativeInvocationVersion !== NATIVE_INVOCATION_VERSION) {
        error('Native invocation ownership requires the exact supported version and native C++/Rust/GDScript target.'); continue;
      }
      if (node.data.kindId === 'vvs.project.call_function') {
        const shape = p.callPlacement === 'unit-operand' ? outputs.length === 1 && outputs[0]?.id === 'unit_out' && p.nativeInvocationStyle === undefined
          : p.callPlacement === 'statement' && language === 'rust' && p.nativeInvocationStyle === 'rust-unit-tail' && !outputs.length;
        if (p.nativeCallLanguage !== language || inputs.length || Object.keys(node.data.inlineValues ?? {}).length || p.nativeUnitReturnGroupDepth !== undefined || !shape) error('An invocation Call requires its explicit operand or Rust statement-tail contract.');
        try {
          const call = readDirectScalarCall(doc, node.id, language as NativeScalarLanguage, input, p.callPlacement === 'unit-operand' ? 'unit-operand' : 'statement');
          if (p.callPlacement === 'unit-operand') {
            const consumers = doc.edges.filter(edge => edge.source === node.id);
            if (consumers.length !== 1) throw new NativeScalarCallFailure('UNIT_RETURN_OWNERSHIP', node.id);
            const entry = doc.nodes.find(candidate => candidate.data.kindId === 'function_entry');
            const definitions = Object.values(input.documents).flatMap(document => document.nodes).filter(definition => definition.data.kindId === 'function_implement'
              && definition.data.graphBinding?.symbolId === entry?.data.graphBinding?.symbolId && definition.data.graphBinding?.overloadId === entry?.data.graphBinding?.overloadId);
            if (definitions.length !== 1) throw new NativeScalarCallFailure('UNIT_RETURN_DEFINE', node.id);
            readNativeUnitReturnInvocation(doc, consumers[0].target, language as NativeScalarLanguage, input, String(definitions[0].data.properties?.nativeReturnType));
          } else {
            const reachable = new Set(doc.nodes.filter(candidate => candidate.data.kindId === 'function_entry').map(candidate => candidate.id)), pending = [...reachable];
            while (pending.length && reachable.size <= 4096) {
              const source = pending.shift()!;
              for (const edge of doc.edges.filter(edge => edge.source === source && edge.data?.pinType === 'execution')) {
                if (!reachable.has(edge.target)) { reachable.add(edge.target); pending.push(edge.target); }
              }
            }
            if (call.nativeReturnType !== '()' || !reachable.has(node.id) || doc.edges.some(edge => edge.source === node.id && edge.data?.pinType === 'execution')) throw new NativeScalarCallFailure('UNIT_TAIL_CONTEXT', node.id);
          }
        } catch (failure) { if (!(failure instanceof NativeScalarCallFailure)) throw failure; error(failure.message); }
      } else if (node.data.kindId === 'native_void_conversion') {
        const consumers = doc.edges.filter(edge => edge.source === node.id);
        if (!isNativeVoidConversion(node.data, language) || consumers.length !== 1 || doc.nodes.find(candidate => candidate.id === consumers[0].target)?.data.kindId !== 'flow_return')
          error('A C++ void conversion requires one visible Return owner.');
      } else if (node.data.kindId === 'flow_return') {
        const entry = doc.nodes.find(candidate => candidate.data.kindId === 'function_entry');
        const fn = input.functions.find(fn => fn.id === entry?.data.graphBinding?.symbolId);
        const definitions = Object.values(input.documents).flatMap(document => document.nodes).filter(definition => definition.data.kindId === 'function_implement'
          && definition.data.graphBinding?.symbolId === fn?.id && definition.data.graphBinding?.overloadId === entry?.data.graphBinding?.overloadId);
        try {
          if (definitions.length !== 1) throw new NativeScalarCallFailure('UNIT_RETURN_DEFINE', node.id);
          readNativeUnitReturnInvocation(doc, node.id, language as NativeScalarLanguage, input, String(definitions[0].data.properties?.nativeReturnType));
        } catch (failure) { if (!(failure instanceof NativeScalarCallFailure)) throw failure; error(failure.message); }
      } else error('Invocation ownership belongs only to a native Call and its visible Return.');
    }
    for (const edge of doc.edges.filter(edge => edge.data?.pinType === 'unit_invocation')) {
      const source = doc.nodes.find(node => node.id === edge.source), target = doc.nodes.find(node => node.id === edge.target);
      if (!source || !(source.data.kindId === 'vvs.project.call_function' && source.data.properties?.callPlacement === 'unit-operand' || isNativeVoidConversion(source.data, language))
        || target?.data.kindId !== 'flow_return' || edge.sourceHandle !== 'unit_out' || edge.targetHandle !== 'unit_call'
        || source.data.outputs.find(pin => pin.id === edge.sourceHandle)?.type !== 'unit_invocation'
        || target.data.inputs.find(pin => pin.id === edge.targetHandle)?.type !== 'unit_invocation') diagnostics.push({ level: 'error', source: 'semantic',
        code: 'NATIVE_UNIT_INVOCATION', message: 'Invocation edges must directly join the authored Call occurrence to its Return operand.', tabId, nodeId: edge.target });
    }
  }
  return diagnostics;
}

export interface NativeUnitInvocationEditInput<TDocument extends GraphDocument = GraphDocument> {
  functions: FunctionSymbol[]; variables: VariableSymbol[]; documents: Record<string, TDocument>; targetLanguage?: TargetLanguage;
}
export interface NativeUnitInvocationEditorProfile {
  readonly language: NativeScalarLanguage; readonly kind: 'call' | 'return';
  readonly placements?: readonly NativeCallPlacement[];
  readonly unitStyles?: readonly NativeInvocationStyle[];
  readonly returnOperands?: readonly ('bare' | 'unit-call')[];
}
function invocationEditOwner<TDocument extends GraphDocument>(input: NativeUnitInvocationEditInput<TDocument>, nodeId: string) {
  const matches = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.id === nodeId).map(node => ({ tabId, doc, node })));
  if (matches.length !== 1) throw new Error('NATIVE_INVOCATION_EDIT_NODE');
  const { tabId, doc, node } = matches[0], language = doc.metadata?.targetLanguage ?? input.targetLanguage;
  if (!supportsNativeUnitReturn(language) || !['flow_return', 'vvs.project.call_function'].includes(String(node.data.kindId))) throw new Error('NATIVE_INVOCATION_EDIT_OWNER');
  const owner = resolveNativeControlOwner({ ...input, doc, currentTabId: tabId, language });
  if (!owner) throw new Error('NATIVE_INVOCATION_EDIT_OWNER');
  return { tabId, doc, node, language, fn: owner.fn, overload: owner.overload, definition: owner.definition };
}

/** Actual owner identity stays inspectable through invalid saved operand/result
 * edits; this profile never certifies current body or invocation semantics. */
export function nativeUnitInvocationEditorProfile<TDocument extends GraphDocument>(input: NativeUnitInvocationEditInput<TDocument>, nodeId: string): Readonly<NativeUnitInvocationEditorProfile> | undefined {
  try {
    const { node, language } = invocationEditOwner(input, nodeId);
    return Object.freeze(node.data.kindId === 'flow_return' ? { language, kind: 'return', returnOperands: ['bare', 'unit-call'] as const }
      : { language, kind: 'call', placements: ['statement', 'expression', 'unit-operand'] as const, ...(language === 'rust' ? { unitStyles: ['statement', 'rust-unit-tail'] as const } : {}) });
  } catch { return; }
}
export interface NativeUnitReturnEdit { operand: 'bare' | 'unit-call'; groupDepth?: number }
export function editNativeUnitReturnData(data: VVSNodeData, language: NativeScalarLanguage, edit: NativeUnitReturnEdit, nativeReturnType: string): VVSNodeData {
  if (!['bare', 'unit-call'].includes(edit.operand)) throw new Error('NATIVE_INVOCATION_EDIT_OPERAND');
  if (edit.groupDepth !== undefined && (edit.operand !== 'unit-call' || !isUnitReturnGroupDepth(edit.groupDepth))) throw new Error('NATIVE_INVOCATION_EDIT_GROUPING');
  const properties: Record<string, unknown> = { ...data.properties, nativeReturnLanguage: language, nativeReturnStyle: 'explicit' };
  delete properties.nativeInvocationVersion;
  delete properties.nativeInvocationStyle;
  delete properties.nativeUnitReturnGroupDepth;
  if (edit.operand === 'unit-call') properties.nativeInvocationVersion = NATIVE_INVOCATION_VERSION;
  if (edit.groupDepth) properties.nativeUnitReturnGroupDepth = edit.groupDepth;
  return { ...data, graphBinding: undefined, properties, inputs: [{ id: 'exec_in', label: '', type: 'execution' }, ...(edit.operand === 'unit-call' ? [{ ...UNIT_INVOCATION_INPUT }]
    : nativeReturnType === (language === 'rust' ? '()' : 'void') ? [] : [{ id: 'val', label: 'Value', type: nativeScalarSignaturePin(nativeReturnType, language)! }])], outputs: [] };
}

/** Explicit edits replace requested spelling/ports, preserving every authored
 * incompatible edge and inline payload for diagnostics, history and recovery. */
export function transactNativeUnitReturn<TDocument extends GraphDocument>(input: NativeUnitInvocationEditInput<TDocument>, nodeId: string, edit: NativeUnitReturnEdit) {
  const { tabId, node, language, definition } = invocationEditOwner(input, nodeId);
  if (node.data.kindId !== 'flow_return' || Object.keys(edit).some(key => key !== 'operand' && key !== 'groupDepth')) throw new Error('NATIVE_INVOCATION_EDIT_RETURN');
  const documents = structuredClone(input.documents), authored = documents[tabId].nodes.find(candidate => candidate.id === nodeId)!;
  authored.data = editNativeUnitReturnData(authored.data, language, edit, String(definition.data.properties?.nativeReturnType));
  return { functions: input.functions, variables: input.variables, documents, diagnostics: [] as string[] };
}
