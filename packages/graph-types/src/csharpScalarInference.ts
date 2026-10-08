import type { FunctionSymbol, GraphDocument, VariableSymbol } from './symbols';
import { CSHARP_SCALAR_PINS, nativeSignature, nativeSignatureProblem } from './nativeSignatures';
import { inferCSharpScalarBindingsForEdit } from './csharpLocalSemantics';
import { inferCSharpGraphValueExpression, CSharpGraphExpressionError } from './csharpGraphExpressions';
import { csharpScalarAssignable, type CSharpScalarFact } from './csharpScalarSemantics';
import { NATIVE_EXPRESSION_KINDS } from './nativeExpressions';
import { projectCSharpScalarLocals } from './csharpScalarProjection';
import { CSharpIntegerError } from './csharpIntegerSemantics';
import { NativeScalarCallFailure } from './nativeScalarCalls';

/** Recompute deduction only during an explicit edit. Failed deduction commits no dependent mirrors. */
export function reconcileCSharpScalarInferences<TDocument extends GraphDocument>(input: { functions: FunctionSymbol[]; variables: VariableSymbol[]; documents: Record<string, TDocument> }) {
  const documents = structuredClone(input.documents);
  let variables = structuredClone(input.variables);
  try {
    for (const home of Object.values(documents)) for (const definition of home.nodes) {
      if (definition.data.kindId !== 'function_implement' || definition.data.properties?.nativeSignatureLanguage !== 'csharp') continue;
      const signature = nativeSignature(definition.data);
      const fn = input.functions.find(fn => fn.id === definition.data.graphBinding?.symbolId);
      const overload = fn?.overloads.find(overload => overload.id === definition.data.graphBinding?.overloadId);
      const bodyId = overload?.graphTabId ?? fn?.id, doc = bodyId ? documents[bodyId] : undefined;
      const entry = doc?.nodes.find(node => node.data.kindId === 'function_entry');
      if (!signature || nativeSignatureProblem(definition.data, 'csharp') || !fn || !overload || !bodyId || !doc || !entry
        || entry.data.graphBinding?.symbolId !== fn.id || entry.data.graphBinding.overloadId !== overload.id
        || doc.nodes.filter(node => node.data.kindId === 'function_entry').length !== 1) throw new CSharpGraphExpressionError('LOCAL_ENTRY');
      const result = definition.data.properties.nativeReturnType;
      if (result !== 'void' && (typeof result !== 'string' || !Object.hasOwn(CSHARP_SCALAR_PINS, result))) throw new CSharpGraphExpressionError('LOCAL_TYPE');
      const facts = new Map<string, CSharpScalarFact>();
      const callEnvironment = { functions: input.functions, documents };
      const flow = inferCSharpScalarBindingsForEdit(doc, signature, entry.id, result === 'void', facts, callEnvironment);
      for (const path of flow.returns) {
        const node = doc.nodes.find(node => node.id === path.id)!;
        const values = doc.edges.filter(edge => edge.target === node.id && ['return_val', 'value'].includes(String(edge.targetHandle)));
        if (result === 'void') { if (values.length) throw new CSharpGraphExpressionError('RETURN_PINS'); continue; }
        if (values.length !== 1 || !values[0].sourceHandle) throw new CSharpGraphExpressionError('RETURN_PINS');
        csharpScalarAssignable(inferCSharpGraphValueExpression(doc, signature, entry.id, values[0].source, values[0].sourceHandle!, path.overflowContext, flow.visited, new Set(), path.bindings, path.reachable, true, facts, { ...callEnvironment, shadowedNames: path.shadowedNames }), result as import('./nativeSignatures').CSharpScalarType);
      }
      if (doc.nodes.some(node => ([...NATIVE_EXPRESSION_KINDS, 'variable_get', 'vvs.project.call_function'].includes(String(node.data.kindId))) && !flow.visited.has(node.id))
        || doc.nodes.filter(node => node.data.kindId === 'var_define').length !== flow.declarations.size) throw new CSharpGraphExpressionError('LOCAL_FLOW');
      const updates = new Map<string, { type: import('./nativeSignatures').CSharpScalarType }>();
      for (const [id, binding] of flow.declarations) {
        const declaration = doc.nodes.find(node => node.id === binding.definitionId)!;
        const indexes = variables.filter(variable => variable.id === id);
        if (indexes.length !== 1 || indexes[0].graphTabId !== bodyId || indexes[0].classId !== fn.classId
          || indexes[0].scopedNodeId !== declaration.data.properties?.scopeOwnerId || indexes[0].name !== binding.name
          || indexes[0].defaultValue !== undefined) throw new CSharpGraphExpressionError('LOCAL_BINDING');
        if (declaration.data.properties?.nativeLocalStyle === 'csharp-var') updates.set(id, { type: binding.fact.type });
      }
      const projected = projectCSharpScalarLocals(doc, variables, updates);
      const previousOutputs = new Map(projected.document.nodes.map(node => [node.id, new Map(node.data.outputs.map(pin => [pin.id, pin.type]))]));
      for (const node of projected.document.nodes) {
        const fact = facts.get(node.id);
        if (!fact || !NATIVE_EXPRESSION_KINDS.includes(node.data.kindId as typeof NATIVE_EXPRESSION_KINDS[number]) || node.data.properties?.nativeForm === 'scalar') continue;
        node.data.properties = { ...node.data.properties, nativeDomain: fact.type === 'bool' ? 'csharp-bool' : 'csharp-integer' };
        node.data.outputs = node.data.outputs.map(pin => pin.id === 'result' ? { ...pin, type: CSHARP_SCALAR_PINS[fact.type] } : pin);
        if (node.data.resolvedPorts) node.data.resolvedPorts = { ...node.data.resolvedPorts, outputs: node.data.outputs };
      }
      for (const edge of projected.document.edges) {
        const source = projected.document.nodes.find(node => node.id === edge.source)?.data.outputs.find(pin => pin.id === edge.sourceHandle);
        if (source && previousOutputs.get(edge.source)?.get(source.id) !== source.type) edge.data = { ...edge.data, pinType: source.type };
      }
      documents[bodyId] = projected.document;
      variables = projected.variables;
    }
    return { functions: input.functions, variables, documents, diagnostics: [] as string[] };
  } catch (error) {
    if (!(error instanceof CSharpIntegerError) && !(error instanceof CSharpGraphExpressionError) && !(error instanceof NativeScalarCallFailure)) throw error;
    return { functions: input.functions, variables: input.variables, documents: input.documents, diagnostics: [error.message] };
  }
}
