import type { GraphDocument, VariableSymbol } from './symbols';
import { CSHARP_SCALAR_PINS, type CSharpScalarType } from './nativeSignatures';
import { syncTypeFieldsFromRef } from './typeRef';

/** Edit-time mirrors of actual declaration types. Operand nodes and wire identities stay authored. */
export function projectCSharpScalarLocals<TDocument extends GraphDocument>(doc: TDocument, variables: VariableSymbol[], updates: ReadonlyMap<string, { type: CSharpScalarType; properties?: Record<string, unknown> }>) {
  const previousOutputs = new Map(doc.nodes.map(node => [node.id, new Map(node.data.outputs.map(pin => [pin.id, pin.type]))]));
  const document = { ...doc, nodes: doc.nodes.map(node => {
    const declarationId = node.data.kindId === 'var_define' ? node.data.properties?.symbolId : undefined;
    const referenceId = ['variable_get', 'variable_set'].includes(String(node.data.kindId)) && node.data.graphBinding?.kind === 'variable_ref' ? node.data.graphBinding.symbolId : undefined;
    const update = updates.get(String(declarationId ?? referenceId));
    if (!update) return node;
    const pin = CSHARP_SCALAR_PINS[update.type];
    const inputs = node.data.inputs.map(input => ['value', 'val'].includes(input.id) ? { ...input, type: pin } : input);
    const outputs = node.data.outputs.map(output => output.id === 'val' ? { ...output, type: pin } : output);
    return { ...node, data: { ...node.data, inputs, outputs,
      ...(node.data.resolvedPorts ? { resolvedPorts: { ...node.data.resolvedPorts, inputs, outputs } } : {}),
      properties: { ...node.data.properties, ...(declarationId ? { ...update.properties, type: pin } : {}) } } };
  }), edges: doc.edges.map(edge => {
    const node = doc.nodes.find(node => node.id === edge.source);
    const id = node?.data.kindId === 'variable_get' && node.data.graphBinding?.kind === 'variable_ref' ? node.data.graphBinding.symbolId : undefined;
    const update = id && updates.get(id);
    return update && edge.sourceHandle === 'val' && previousOutputs.get(edge.source)?.get('val') !== CSHARP_SCALAR_PINS[update.type]
      ? { ...edge, data: { ...edge.data, pinType: CSHARP_SCALAR_PINS[update.type] } } : edge;
  }) } as TDocument;
  return { document, variables: variables.map(variable => {
    const update = updates.get(variable.id);
    if (!update) return variable;
    const declaration = document.nodes.find(node => node.data.kindId === 'var_define' && node.data.properties?.symbolId === variable.id)!;
    return { ...variable, ...syncTypeFieldsFromRef({ kind: 'builtin', id: CSHARP_SCALAR_PINS[update.type] }),
      flags: { ...variable.flags, readonly: declaration.data.properties?.nativeLocalStyle === 'csharp-const' } };
  }) };
}
