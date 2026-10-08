import type { FunctionSymbol, GraphDocument, VariableSymbol } from './symbols';
import { CSHARP_SCALAR_PINS, nativeSignature, type CSharpScalarType } from './nativeSignatures';
import { csharpLocalStylePatch, inferCSharpLocalForEdit, type CSharpLocalStyle } from './csharpLocalSemantics';
import { projectCSharpScalarLocals } from './csharpScalarProjection';
import { reconcileCSharpScalarInferences } from './csharpScalarInference';

export interface CSharpScalarLocalEdit { nativeType?: CSharpScalarType; style?: CSharpLocalStyle }

/** An authored declaration/index/reference transaction, never a saved-load repair. */
export function transactCSharpScalarLocal<TDocument extends GraphDocument>(input: { functions: FunctionSymbol[]; variables: VariableSymbol[]; documents: Record<string, TDocument> }, declarationId: string, edit: CSharpScalarLocalEdit) {
  function fail(code: string): never { throw new Error(`NATIVE_CSHARP_LOCAL_TRANSACTION_${code}`); }
  const matches = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.id === declarationId).map(node => ({ tabId, doc, node })));
  if (matches.length !== 1 || !edit || Object.keys(edit).some(key => !['nativeType', 'style'].includes(key))) fail('EDIT');
  const { tabId, doc, node } = matches[0], p = node.data.properties ?? {};
  if (node.data.kindId !== 'var_define' || !['csharp-typed', 'csharp-var', 'csharp-const'].includes(String(p.nativeLocalStyle)) || p.groupOwnerId) fail('DECLARATION');
  const entries = doc.nodes.filter(node => node.data.kindId === 'function_entry'), entry = entries[0];
  const owners = input.functions.filter(fn => fn.id === entry?.data.graphBinding?.symbolId), fn = owners[0];
  const overload = fn?.overloads.find(overload => overload.id === entry?.data.graphBinding?.overloadId && (overload.graphTabId ?? fn.id) === tabId);
  const definitions = Object.entries(input.documents).flatMap(([homeId, home]) => home.nodes.filter(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn?.id).map(node => ({ homeId, home, node })));
  const definition = definitions[0]?.node;
  const signature = definition && nativeSignature(definition.data);
  if (entries.length !== 1 || owners.length !== 1 || !overload || fn.binding !== 'static' || definitions.length !== 1
    || definition?.data.graphBinding?.overloadId !== overload.id || definition.data.properties?.nativeSignatureLanguage !== 'csharp'
    || !signature || entry.data.properties?.nativeSignatureLanguage !== 'csharp' || entry.data.graphBinding?.kind !== 'call_function'
    || doc.metadata?.targetLanguage !== undefined && doc.metadata.targetLanguage !== 'csharp'
    || definitions[0].homeId === tabId || !definitions[0].home.nodes.some(node => node.data.kindId === 'class_define' && (node.data.properties?.symbolId ?? node.data.properties?.classId) === fn.classId)) fail('OWNER');
  const symbolId = p.symbolId, indexes = input.variables.filter(variable => variable.id === symbolId), index = indexes[0];
  if (typeof symbolId !== 'string' || indexes.length !== 1 || index.name !== p.name || index.classId !== fn.classId || index.graphTabId !== tabId
    || index.scopedNodeId !== p.scopeOwnerId || index.type !== p.type || index.defaultValue !== undefined
    || (index.flags?.readonly ?? false) !== (p.nativeLocalStyle === 'csharp-const')
    || Object.values(input.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'var_define' && node.data.properties?.symbolId === symbolId).length !== 1) fail('INDEX_OWNER');
  let current = node.id, scopeId: string | undefined;
  const seen = new Set<string>();
  while (current !== entry.id) {
    if (seen.has(current) || seen.size >= 256) fail('FLOW_OWNER');
    seen.add(current);
    const incoming = doc.edges.filter(edge => edge.target === current && edge.data?.pinType === 'execution');
    if (incoming.length !== 1 || incoming[0].targetHandle !== 'exec_in') fail('FLOW_OWNER');
    const edge = incoming[0], source = doc.nodes.find(node => node.id === edge.source);
    if (!source) fail('FLOW_OWNER');
    if (!scopeId && (source!.data.kindId === 'csharp_scope' && edge.sourceHandle === 'body_exec'
      || source!.data.kindId === 'flow_branch' && ['true_exec', 'false_exec'].includes(String(edge.sourceHandle)))) scopeId = source!.id;
    current = source!.id;
  }
  if (scopeId !== p.scopeOwnerId) fail('FLOW_OWNER');
  for (const [documentId, document] of Object.entries(input.documents)) for (const reference of document.nodes) {
    if (!['variable_get', 'variable_set'].includes(String(reference.data.kindId)) || reference.data.graphBinding?.symbolId !== symbolId) continue;
    if (documentId !== tabId || reference.data.graphBinding.kind !== 'variable_ref' || reference.data.properties?.symbolId !== symbolId || reference.data.properties.variableName !== index.name) fail('REFERENCE_OWNER');
  }
  const style = edit.style ?? p.nativeLocalStyle as CSharpLocalStyle;
  if (!['csharp-typed', 'csharp-var', 'csharp-const'].includes(style) || edit.nativeType !== undefined && (!Object.hasOwn(CSHARP_SCALAR_PINS, edit.nativeType) || style === 'csharp-var')) fail('TYPE');
  if (style !== 'csharp-typed' && p.hasInitializer !== true) fail('INITIALIZER_REQUIRED');
  if (style === 'csharp-var' && p.nativeLocalStyle === 'csharp-var' && edit.nativeType === undefined) return { ...input, diagnostics: [] as string[] };
  const derived = p.nativeType === 'var' && edit.nativeType === undefined ? inferCSharpLocalForEdit(doc, signature!, entry.id, declarationId, true, input).type : undefined;
  const properties = csharpLocalStylePatch({ ...p, ...(edit.nativeType !== undefined ? { nativeType: edit.nativeType } : {}) }, style, derived);
  const type = properties.nativeType === 'var' ? p.nativeType as CSharpScalarType : properties.nativeType as CSharpScalarType;
  if (!Object.hasOwn(CSHARP_SCALAR_PINS, type)) fail('TYPE');
  const projected = projectCSharpScalarLocals(doc, input.variables, new Map([[symbolId, { type, properties }]]));
  return reconcileCSharpScalarInferences({ functions: input.functions, variables: projected.variables, documents: { ...input.documents, [tabId]: projected.document } });
}
