import type { FunctionSymbol, GraphDocument, TargetLanguage, VariableSymbol } from './symbols';
import { applyFunctionCallBinding } from './functionBindings';
import { reconcileCSharpScalarInferences } from './csharpScalarInference';
import { reconcileNativeScalarCallInferences } from './nativeInferenceReconciliation';
import type { NativeCallPlacement } from './nativeScalarCalls';
import { NATIVE_INVOCATION_VERSION, supportsNativeUnitReturn, type NativeInvocationStyle } from './nativeUnitInvocation';

export interface FunctionCallEdit {
  functionId?: string;
  overloadId?: string;
  placement?: NativeCallPlacement;
  invocationStyle?: NativeInvocationStyle;
}

/** An explicit call edit changes the selected signature and its positional
 * slots atomically. Missing/excess arguments and incompatible results retain
 * authored wires and values so analysis can diagnose and the author can recover.
 * Loading/history never invokes this transaction. */
export function transactFunctionCall<TDocument extends GraphDocument>(input: {
  functions: FunctionSymbol[]; variables: VariableSymbol[]; documents: Record<string, TDocument>; targetLanguage?: TargetLanguage;
}, nodeId: string, edit: FunctionCallEdit) {
  const matches = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.id === nodeId).map(node => ({ tabId, node })));
  if (matches.length !== 1 || matches[0].node.data.kindId !== 'vvs.project.call_function') throw new Error('CALL_EDIT_OWNER');
  if (Object.keys(edit).some(key => !['functionId', 'overloadId', 'placement', 'invocationStyle'].includes(key))
    || edit.placement !== undefined && !['expression', 'statement', 'unit-operand'].includes(edit.placement)
    || edit.invocationStyle !== undefined && !['statement', 'rust-unit-tail'].includes(edit.invocationStyle)) throw new Error('CALL_EDIT_PLACEMENT');
  const { tabId, node } = matches[0];
  const previous = input.functions.find(fn => fn.id === node.data.graphBinding?.symbolId);
  const previousOverload = previous?.overloads.find(overload => overload.id === node.data.graphBinding?.overloadId);
  const target = input.functions.find(fn => fn.id === (edit.functionId ?? previous?.id));
  const overloadId = edit.overloadId ?? (target?.id === previous?.id ? previousOverload?.id : target?.overloads[0]?.id);
  const overload = target?.overloads.find(overload => overload.id === overloadId);
  if (!target || !overload || Object.values(input.documents).flatMap(doc => doc.nodes).filter(definition => definition.data.kindId === 'function_implement'
    && definition.data.graphBinding?.symbolId === target.id && definition.data.graphBinding.overloadId === overload.id).length !== 1) throw new Error('CALL_EDIT_TARGET_DEFINE');
  let documents = structuredClone(input.documents);
  const authored = documents[tabId].nodes.find(candidate => candidate.id === nodeId)!;
  const language = input.documents[tabId].metadata?.targetLanguage ?? input.targetLanguage ?? node.data.properties?.nativeCallLanguage;
  if (edit.placement === 'unit-operand' && !supportsNativeUnitReturn(language)
    || edit.invocationStyle !== undefined && (language !== 'rust' || (edit.placement ?? authored.data.properties?.callPlacement) !== 'statement')) throw new Error('CALL_EDIT_NATIVE_INVOCATION');
  authored.data.properties = { ...authored.data.properties,
    ...(edit.placement !== undefined ? { callPlacement: edit.placement } : {}),
    ...(edit.placement === 'unit-operand' || edit.invocationStyle === 'rust-unit-tail' ? { nativeCallLanguage: language, nativeInvocationVersion: NATIVE_INVOCATION_VERSION } : {}) };
  if (edit.placement !== undefined || edit.invocationStyle === 'statement') {
    delete authored.data.properties.nativeInvocationStyle;
    if (edit.placement !== 'unit-operand') delete authored.data.properties.nativeInvocationVersion;
  }
  if (edit.invocationStyle === 'rust-unit-tail') {
    authored.data.properties.nativeInvocationStyle = 'rust-unit-tail';
    authored.data.properties.nativeInvocationVersion = NATIVE_INVOCATION_VERSION;
  }
  const slots = new Map<string, string>();
  if (authored.data.properties?.nativeArgumentCount === undefined) previousOverload?.parameters.forEach((parameter, index) => {
    const replacement = overload.parameters[index];
    if (replacement) slots.set(parameter.id, replacement.id);
  });
  // Positional rebinding is simultaneous, including permutations of IDs.
  authored.data.inlineValues = Object.fromEntries(Object.entries(authored.data.inlineValues ?? {}).map(([key, value]) => [slots.get(key) ?? key, value]));
  for (const edge of documents[tabId].edges) if (edge.target === nodeId && edge.targetHandle) edge.targetHandle = slots.get(edge.targetHandle) ?? edge.targetHandle;
  const previousOutputs = new Map(authored.data.outputs.map(port => [port.id, port.type]));
  authored.data = applyFunctionCallBinding(authored.data, target, overload.id);
  for (const edge of documents[tabId].edges) if (edge.source === nodeId && edge.sourceHandle) {
    const port = authored.data.outputs.find(port => port.id === edge.sourceHandle);
    const previousType = previousOutputs.get(edge.sourceHandle);
    const destination = documents[tabId].nodes.find(node => node.id === edge.target)?.data.inputs.find(pin => pin.id === edge.targetHandle);
    // An explicit recovery may restore a result port removed by a unit target.
    // Its preserved metadata must match the actual still-visible destination;
    // forged/malformed metadata is retained for diagnostics, never repaired.
    const witnessedMissingResult = previousType === undefined && !!destination && destination.type !== 'execution' && destination.type === edge.data?.pinType;
    if (port && previousType !== port.type && (edge.data?.pinType === previousType && previousType !== undefined || witnessedMissingResult)) edge.data = { ...edge.data, pinType: port.type };
  }
  const authoredDocuments = documents;
  let variables = input.variables;
  const csharp = reconcileCSharpScalarInferences({ ...input, documents });
  if (csharp.diagnostics.length) return { functions: input.functions, variables: input.variables, documents: authoredDocuments, diagnostics: csharp.diagnostics };
  documents = csharp.documents;
  variables = csharp.variables;
  const native = reconcileNativeScalarCallInferences({ ...input, variables, documents });
  if (native.diagnostics.length) return { functions: input.functions, variables: input.variables, documents: authoredDocuments, diagnostics: native.diagnostics };
  return { functions: input.functions, variables: native.variables, documents: native.documents, diagnostics: [] as string[] };
}
