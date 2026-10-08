import type { FunctionSymbol, GraphDocument, VariableSymbol } from './symbols';
import type { VVSNodeData } from './nodes';
import { CSHARP_SCALAR_PINS, nativeSignature, nativeSignatureProblem, type CSharpScalarType } from './nativeSignatures';
import { applyFunctionImplementBinding, applyFunctionEntryBinding, applyFunctionReturnBinding, applyFunctionCallBinding, applyParameterSetBinding } from './functionBindings';
import { reconcileCSharpScalarInferences } from './csharpScalarInference';

/** Project one authored signature edit through its actual index and visible body.
 * Incompatible operands/wires remain authored diagnostics, never hydrated repairs. */
export function transactCSharpScalarSignature<TDocument extends GraphDocument>(input: { functions: FunctionSymbol[]; variables: VariableSymbol[]; documents: Record<string, TDocument> }, definitionId: string, edited: VVSNodeData) {
  function fail(code: string): never { throw new Error(`NATIVE_CSHARP_SIGNATURE_TRANSACTION_${code}`); }
  const matches = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.id === definitionId).map(node => ({ tabId, doc, node })));
  if (matches.length !== 1) fail('DEFINITION');
  const { tabId: homeId, doc: home, node } = matches[0], original = node.data;
  const owners = input.functions.filter(fn => fn.id === original.graphBinding?.symbolId), fn = owners[0];
  const overload = fn?.overloads.find(overload => overload.id === original.graphBinding?.overloadId);
  if (owners.length !== 1 || !overload || fn.binding !== 'static' || fn.overloads.length !== 1 || overload.returnParameters?.length
    || original.kindId !== 'function_implement' || original.graphBinding?.kind !== 'call_function' || original.properties?.nativeSignatureLanguage !== 'csharp'
    || edited.kindId !== original.kindId || edited.graphBinding?.kind !== 'call_function' || edited.graphBinding.symbolId !== fn.id
    || edited.graphBinding.overloadId !== overload.id || edited.properties?.nativeSignatureLanguage !== 'csharp'
    || edited.properties.isStatic !== true || edited.properties.name !== fn.name
    || fn.flags?.async || fn.flags?.virtual || fn.flags?.abstract || fn.flags?.override
    || edited.properties.isAsync || edited.properties.isVirtual || edited.properties.isAbstract || edited.properties.isOverride) fail('OWNER');
  if (Object.values(input.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn.id).length !== 1
    || home.nodes.filter(node => node.data.kindId === 'class_define' && (node.data.properties?.symbolId ?? node.data.properties?.classId) === fn.classId).length !== 1
    || home.metadata?.targetLanguage !== undefined && home.metadata.targetLanguage !== 'csharp') fail('OWNER');
  const parameters = nativeSignature(edited), originalParameters = nativeSignature(original);
  const slots = overload.parameters.map(parameter => [parameter.id, parameter.label]);
  if (!parameters || !originalParameters || nativeSignatureProblem(edited, 'csharp')
    || JSON.stringify(parameters.map(parameter => [parameter.id, parameter.name])) !== JSON.stringify(slots)
    || JSON.stringify(originalParameters.map(parameter => [parameter.id, parameter.name])) !== JSON.stringify(slots)) fail('SIGNATURE');
  const result = edited.properties!.nativeReturnType;
  if (result !== 'void' && (typeof result !== 'string' || !Object.hasOwn(CSHARP_SCALAR_PINS, result))) fail('RESULT');
  const bodyId = overload.graphTabId ?? fn.id, body = input.documents[bodyId];
  const entries = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.data.kindId === 'function_entry' && node.data.graphBinding?.symbolId === fn.id).map(node => ({ tabId, node })));
  if (homeId === bodyId || !body || entries.length !== 1 || entries[0].tabId !== bodyId || body.nodes.filter(node => node.data.kindId === 'function_entry').length !== 1
    || entries[0].node.data.graphBinding?.kind !== 'call_function' || entries[0].node.data.graphBinding.overloadId !== overload.id
    || entries[0].node.data.properties?.nativeSignatureLanguage !== 'csharp' || body.metadata?.targetLanguage !== undefined && body.metadata.targetLanguage !== 'csharp') fail('BODY');
  const nextFunction: FunctionSymbol = { ...fn, overloads: [{ ...overload,
    parameters: overload.parameters.map((parameter, index) => {
      const type = CSHARP_SCALAR_PINS[parameters[index].nativeType as CSharpScalarType];
      return { ...parameter, type, ...(parameter.typeRef ? { typeRef: { kind: 'builtin' as const, id: type } } : {}) };
    }),
    returnType: result === 'void' ? 'void' : CSHARP_SCALAR_PINS[result as CSharpScalarType] }] };
  const documents = structuredClone(input.documents);
  for (const [tabId, doc] of Object.entries(documents)) {
    const previousOutputs = new Map(doc.nodes.map(node => [node.id, new Map(node.data.outputs.map(pin => [pin.id, pin.type]))]));
    for (const node of doc.nodes) {
      if (node.id === definitionId && tabId === homeId) node.data = applyFunctionImplementBinding(structuredClone(edited), nextFunction, overload.id);
      else if (node.data.graphBinding?.symbolId === fn.id && node.data.graphBinding.overloadId === overload.id) {
        if (tabId === bodyId && node.data.kindId === 'function_entry') node.data = applyFunctionEntryBinding(node.data, nextFunction, overload.id);
        else if (tabId === bodyId && node.data.kindId === 'parameter_set') node.data = applyParameterSetBinding(node.data, nextFunction, overload.id);
        else if (tabId === bodyId && node.data.kindId === 'flow_return') node.data = applyFunctionReturnBinding(node.data, nextFunction, overload.id);
        else if (['call_function', 'vvs.project.call_function'].includes(String(node.data.kindId))) node.data = applyFunctionCallBinding(node.data, nextFunction, overload.id);
      }
      if (node.data.resolvedPorts) node.data.resolvedPorts = { ...node.data.resolvedPorts, inputs: node.data.inputs, outputs: node.data.outputs };
    }
    for (const edge of doc.edges) {
      const source = doc.nodes.find(node => node.id === edge.source)?.data.outputs.find(pin => pin.id === edge.sourceHandle);
      if (source && previousOutputs.get(edge.source)?.get(source.id) !== source.type) edge.data = { ...edge.data, pinType: source.type };
    }
  }
  return reconcileCSharpScalarInferences({ functions: input.functions.map(item => item.id === fn.id ? nextFunction : item), variables: input.variables, documents });
}
