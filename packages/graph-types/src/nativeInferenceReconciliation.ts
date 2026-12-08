import type { GraphDocument, FunctionSymbol, VariableSymbol } from './symbols';
import type { NativeScalarLanguage } from './nativeScalarContracts';
import { inspectNativeScalarFunctionFlow } from './nativeScalarFunctionGraphs';
import { nativeScalarLocalBinding, type NativeScalarLocalBinding } from './nativeScalarLocalBindings';
import { transactNativeScalarLocal } from './nativeScalarLocalTransactions';
import { deriveNativeRuntimeGraphForEdit, type NativeRuntimeGraphContext } from './nativeRuntimeGraphs';
import { deriveNativeConstantGraphForEdit } from './nativeConstantGraphs';
import { fixedNativeRustInitializer } from './nativeInferredExpressions';
import { nativeScalarSignaturePin } from './nativeScalarSignatures';
import { syncTypeFieldsFromRef } from './typeRef';
import { nativeSignature } from './nativeSignatures';
import { readDirectScalarCall } from './nativeScalarCalls';

/** Reconcile only the requested function's actual flow. Invalid native operands
 * or group deductions retain the entire authored edit and old mirrors, with a
 * diagnostic; there is no partial repair, guessed type or dropped edge. */
export function reconcileNativeScalarInferences<TDocument extends GraphDocument>(input: {
  variables: VariableSymbol[]; functions: FunctionSymbol[]; documents: Record<string, TDocument>;
}, definitionId: string) {
  const unchanged = (diagnostics: string[] = []) => ({ variables: input.variables, documents: input.documents, diagnostics });
  try {
    const definitions = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.id === definitionId && node.data.kindId === 'function_implement').map(node => ({ tabId, node })));
    if (definitions.length !== 1) throw new Error('NATIVE_INFERENCE_RECONCILIATION_OWNER');
    const definition = definitions[0].node, ownerId = definition.data.graphBinding?.symbolId;
    const fn = input.functions.find(fn => fn.id === ownerId);
    const bodyId = fn?.overloads[0]?.graphTabId ?? fn?.id;
    const original = bodyId && input.documents[bodyId];
    const language = definition.data.properties?.nativeSignatureLanguage as NativeScalarLanguage;
    if (!original || !['cpp', 'rust', 'gdscript'].includes(language)) throw new Error('NATIVE_INFERENCE_RECONCILIATION_OWNER');
    if (!original.nodes.some(node => node.data.properties?.nativeInferenceMode)) return unchanged();
    const flow = inspectNativeScalarFunctionFlow(definition.data, original, language, input);
    // The inspector transaction's ownership check also rejects foreign indexes
    // and cross-document references. Its cloned result is deliberately unused.
    for (const binding of flow.locals ?? []) if (binding.inferenceMode) transactNativeScalarLocal(input, binding.declarationId, {});
    const documents = structuredClone(input.documents), doc = documents[bodyId!];
    let variables = input.variables;
    const visible = new Map<string, NativeScalarLocalBinding>();
    const groupTypes = new Map<string, string>();
    const updateEdges = () => {
      for (const edge of doc.edges) {
        const source = doc.nodes.find(node => node.id === edge.source)?.data.outputs.find(port => port.id === edge.sourceHandle);
        if (source && edge.data?.pinType !== source.type) edge.data = { ...edge.data, pinType: source.type };
      }
    };
    const derive = (statementId: string, handle: string, expectedType: string, inferred: boolean): string => {
      const edges = doc.edges.filter(edge => edge.target === statementId && edge.targetHandle === handle && edge.data?.pinType !== 'execution');
      if (edges.length !== 1) throw new Error('NATIVE_INFERENCE_RECONCILIATION_VALUE');
      const edge = edges[0];
      const context: NativeRuntimeGraphContext = { entryId: flow.entryId, symbolId: ownerId!, parameters: flow.signature.parameters as NativeRuntimeGraphContext['parameters'],
        returnType: expectedType, inferInitializer: inferred, locals: [...visible.values()], callEnvironment: { ...input, documents } };
      if (edge.source === flow.entryId) {
        const parameter = context.parameters.find(parameter => parameter.id === edge.sourceHandle);
        if (!parameter || visible.has(parameter.name)) throw new Error('NATIVE_INFERENCE_RECONCILIATION_PARAMETER');
        return parameter.nativeType;
      }
      const nodes = new Map(doc.nodes.map(node => [node.id, node]));
      let visits = 0;
      const dynamic = (id: string, active = new Set<string>()): boolean => {
        if (++visits > 4096 || active.size > 128 || active.has(id)) throw new Error('NATIVE_INFERENCE_RECONCILIATION_CYCLE');
        if (id === flow.entryId || ['variable_get', 'vvs.project.call_function'].includes(String(nodes.get(id)?.data.kindId))) return true;
        active.add(id);
        try { return doc.edges.filter(edge => edge.target === id && edge.data?.pinType !== 'execution').some(edge => dynamic(edge.source, active)); }
        finally { active.delete(id); }
      };
      const analysis = dynamic(edge.source) ? deriveNativeRuntimeGraphForEdit(doc, edge.source, language, context)
        : deriveNativeConstantGraphForEdit(doc, edge.source, language, inferred ? undefined : expectedType);
      if (inferred && language === 'rust' && 'tree' in analysis && !fixedNativeRustInitializer(analysis.tree)) throw new Error('NATIVE_INFERENCE_RECONCILIATION_CONSTRAINTS_REQUIRED');
      for (const [id, domain] of Object.entries(analysis.derivedDomains ?? {})) {
        const node = nodes.get(id)!;
        node.data = { ...node.data, properties: { ...node.data.properties, nativeDomain: domain }, outputs: node.data.outputs.map(port => port.id === 'result' ? { ...port, type: domain === 'native-bool' ? 'data_boolean' : 'data_number' } : port) };
      }
      updateEdges();
      return 'fact' in analysis ? analysis.fact.nativeType : analysis.nativeType;
    };
    for (const id of flow.statementIds ?? []) {
      const node = doc.nodes.find(node => node.id === id)!;
      if (flow.statementContexts) {
        visible.clear();
        for (const preceding of flow.statementContexts[id] ?? []) {
          const declaration = doc.nodes.find(candidate => candidate.id === preceding.declarationId)!;
          const binding = nativeScalarLocalBinding(declaration, language, ownerId!);
          visible.set(binding.name, binding);
        }
      }
      if (node.data.kindId === 'var_define') {
        let binding = nativeScalarLocalBinding(node, language, ownerId!);
        const type = derive(id, 'value', binding.nativeType, !!binding.inferenceMode);
        if (binding.inferenceMode) {
          const groupId = node.data.properties?.groupOwnerId;
          if (typeof groupId === 'string') {
            const previous = groupTypes.get(groupId);
            if (previous && previous !== type) throw new Error('NATIVE_INFERENCE_RECONCILIATION_GROUP_DEDUCTION');
            groupTypes.set(groupId, type);
          }
          const pin = nativeScalarSignaturePin(type, language);
          if (!pin) throw new Error('NATIVE_INFERENCE_RECONCILIATION_TYPE');
          node.data = { ...node.data, properties: { ...node.data.properties, nativeType: type, type: pin }, inputs: node.data.inputs.map(port => port.id === 'value' ? { ...port, type: pin } : port) };
          for (const reference of doc.nodes) if (['variable_get', 'variable_set'].includes(String(reference.data.kindId)) && reference.data.graphBinding?.symbolId === binding.id) {
            reference.data = { ...reference.data, inputs: reference.data.inputs.map(port => port.id === 'val' ? { ...port, type: pin } : port), outputs: reference.data.outputs.map(port => port.id === 'val' ? { ...port, type: pin } : port) };
          }
          variables = variables.map(variable => variable.id === binding.id ? { ...variable, ...syncTypeFieldsFromRef({ kind: 'builtin', id: pin }) } : variable);
          updateEdges();
          binding = nativeScalarLocalBinding(node, language, ownerId!);
        }
        visible.set(binding.name, binding);
      } else if (node.data.kindId === 'variable_set') {
        const binding = [...visible.values()].find(binding => binding.id === node.data.graphBinding?.symbolId)!;
        if (derive(id, 'val', binding.nativeType, false) !== binding.nativeType) throw new Error('NATIVE_INFERENCE_RECONCILIATION_ASSIGNMENT_TYPE');
      } else if (node.data.kindId === 'parameter_set') {
        const parameter = flow.signature.parameters[(nativeSignature(definition.data) ?? []).findIndex(parameter => parameter.id === node.data.graphBinding?.parameterId)];
        if (!parameter || visible.has(parameter.name)) throw new Error('NATIVE_INFERENCE_RECONCILIATION_PARAMETER_ASSIGNMENT');
        if (derive(id, 'val', parameter.nativeType, false) !== parameter.nativeType) throw new Error('NATIVE_INFERENCE_RECONCILIATION_ASSIGNMENT_TYPE');
      } else if (node.data.kindId === 'flow_branch' && node.data.properties?.nativeControlLanguage === language) {
        if (derive(id, 'condition', 'bool', false) !== 'bool') throw new Error('NATIVE_INFERENCE_RECONCILIATION_CONDITION');
      } else if (node.data.kindId === 'vvs.project.call_function') {
        const call = readDirectScalarCall(doc, id, language, { ...input, documents, shadowedNames: [...flow.signature.parameters.map(parameter => parameter.name), ...visible.keys()] }, 'statement');
        for (const parameter of call.parameters) if (derive(id, parameter.id, parameter.nativeType!, false) !== parameter.nativeType) throw new Error('NATIVE_INFERENCE_RECONCILIATION_CALL_ARGUMENT');
      } else if (node.data.kindId === 'flow_return' && node.data.inputs.some(port => port.id === 'val')) {
        // Deduce the authored value without rolling back valid local mirrors
        // solely because its declared Return type still needs an author edit.
        // Strict generation separately checks actual return assignability.
        derive(id, 'val', flow.signature.nativeReturnType, false);
      }
    }
    for (const [id, type] of groupTypes) {
      const group = doc.nodes.find(node => node.id === id)!;
      group.data.properties = { ...group.data.properties, nativeType: type };
    }
    inspectNativeScalarFunctionFlow(definition.data, doc, language, { ...input, documents });
    return { variables, documents, diagnostics: [] as string[] };
  } catch (error) { return unchanged([error instanceof Error ? error.message : String(error)]); }
}

/** Recompute every native caller from its actual current Define and operands.
 * The complete dependent mirror update is atomic; an invalid deduction keeps
 * the authored documents and prior indexes for diagnosis/recovery. */
export function reconcileNativeScalarCallInferences<TDocument extends GraphDocument>(input: {
  variables: VariableSymbol[]; functions: FunctionSymbol[]; documents: Record<string, TDocument>;
}) {
  let variables = input.variables, documents = input.documents;
  const definitions = Object.values(documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'function_implement'
    && ['cpp', 'rust', 'gdscript'].includes(String(node.data.properties?.nativeSignatureLanguage)));
  for (const definition of definitions) {
    const next = reconcileNativeScalarInferences({ ...input, variables, documents }, definition.id);
    if (next.diagnostics.length) return { variables: input.variables, documents: input.documents, diagnostics: next.diagnostics };
    variables = next.variables; documents = next.documents;
  }
  return { variables, documents, diagnostics: [] as string[] };
}


/** Authored inspector edit plus its dependent inference transaction. Failed
 * deduction preserves the authored edit, making diagnosis/recovery possible. */
export function transactNativeScalarExpressionProperty<TDocument extends GraphDocument>(input: {
  variables: VariableSymbol[]; functions: FunctionSymbol[]; documents: Record<string, TDocument>;
}, nodeId: string, key: string, value: unknown) {
  const matches = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.id === nodeId).map(node => ({ tabId, node })));
  if (matches.length !== 1 || typeof value !== 'string') throw new Error('NATIVE_EXPRESSION_EDIT_OWNER');
  const { tabId, node } = matches[0];
  const p = node.data.properties ?? {};
  if (!['cpp', 'rust', 'gdscript'].includes(String(p.nativeLanguage))
    || !(node.data.kindId === 'expr_native_literal' && key === 'payload'
      || node.data.kindId === 'expr_native_operator' && (key === 'operator' || key === 'nativeTargetType'
        || key === 'nativeConversionStyle' && p.nativeLanguage === 'cpp' && p.nativeForm === 'conversion' && ['c-style', 'static-cast', 'functional'].includes(value)))) throw new Error('NATIVE_EXPRESSION_EDIT_PROPERTY');
  const entry = input.documents[tabId].nodes.find(node => node.data.kindId === 'function_entry');
  const definition = Object.values(input.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === entry?.data.graphBinding?.symbolId);
  if (!definition || definition.data.properties?.nativeSignatureLanguage !== p.nativeLanguage) throw new Error('NATIVE_EXPRESSION_EDIT_OWNER');
  const documents = structuredClone(input.documents);
  const edited = documents[tabId].nodes.find(node => node.id === nodeId)!;
  edited.data.properties = { ...edited.data.properties, [key]: value };
  if (key === 'nativeTargetType' && value !== p.nativeTargetType) delete edited.data.properties.nativeAuthoredConversionType;
  return reconcileNativeScalarInferences({ ...input, documents }, definition.id);
}


/** User-authored semantic edits only. Layout, selection, hydration and history
 * restoration must not repair persisted documents or create symbol history. */
export function nativeInferenceEditRequiresProject(before: GraphDocument, after: GraphDocument): boolean {
  if (![...before.nodes, ...after.nodes].some(node => ['cpp-auto', 'rust-let', 'gdscript-inferred'].includes(String(node.data.properties?.nativeInferenceMode)))) return false;
  const shape = (doc: GraphDocument) => JSON.stringify({
    nodes: doc.nodes.map(node => ({ id: node.id, data: node.data })).sort((a, b) => a.id.localeCompare(b.id)),
    edges: doc.edges.map(edge => ({ id: edge.id, source: edge.source, target: edge.target, sourceHandle: edge.sourceHandle, targetHandle: edge.targetHandle, data: edge.data })).sort((a, b) => a.id.localeCompare(b.id)),
  });
  return shape(before) !== shape(after);
}

/** Resolve only the edited body through its actual entry and function tab. */
export function reconcileNativeInferenceDocumentEdit<TDocument extends GraphDocument>(input: {
  variables: VariableSymbol[]; functions: FunctionSymbol[]; documents: Record<string, TDocument>;
}, tabId: string) {
  const unchanged = (diagnostics: string[] = []) => ({ variables: input.variables, documents: input.documents, diagnostics });
  const doc = input.documents[tabId];
  if (!doc?.nodes.some(node => ['cpp-auto', 'rust-let', 'gdscript-inferred'].includes(String(node.data.properties?.nativeInferenceMode)))) return unchanged();
  const entries = doc.nodes.filter(node => node.data.kindId === 'function_entry');
  const ownerId = entries[0]?.data.graphBinding?.symbolId;
  const owners = input.functions.filter(fn => fn.id === ownerId && fn.overloads.length === 1 && (fn.overloads[0].graphTabId ?? fn.id) === tabId);
  const definitions = Object.values(input.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === ownerId);
  if (entries.length !== 1 || owners.length !== 1 || definitions.length !== 1) return unchanged(['NATIVE_INFERENCE_DOCUMENT_OWNER']);
  return reconcileNativeScalarInferences(input, definitions[0].id);
}
