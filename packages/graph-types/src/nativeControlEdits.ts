import type { FunctionSymbol, GraphDocument, TargetLanguage, VariableSymbol } from './symbols';
import type { NativeScalarLanguage } from './nativeScalarContracts';
import { nativeScalarLocalBinding } from './nativeScalarLocalBindings';
import { nativeScalarSignaturePin } from './nativeScalarSignatures';
import { resolveNativeControlOwner, type NativeControlOwner } from './nativeControlCreation';

export interface NativeControlEditInput<TDocument extends GraphDocument = GraphDocument> {
  functions: FunctionSymbol[];
  variables: VariableSymbol[];
  documents: Record<string, TDocument>;
  targetLanguage?: TargetLanguage;
}
export interface NativeControlEdit {
  scopeStyle?: 'block' | 'suite' | 'embedded';
  scopeTail?: boolean;
  branchStyle?: 'statement' | 'rust-tail';
  hasAlternative?: boolean;
}
export interface NativeControlEditorProfile {
  readonly kind: 'scope' | 'branch' | 'empty';
  readonly language: NativeScalarLanguage;
  readonly scopeStyles: readonly ('block' | 'suite' | 'embedded')[];
  readonly branchStyles: readonly ('statement' | 'rust-tail')[];
  readonly fields: readonly ('scopeStyle' | 'scopeTail' | 'branchStyle' | 'hasAlternative')[];
}

function resolveEditOwner<TDocument extends GraphDocument>(input: NativeControlEditInput<TDocument>, nodeId: string) {
  const fail = (code: string): never => { throw new Error(`NATIVE_CONTROL_TRANSACTION_${code}`); };
  const matches = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.id === nodeId).map(node => ({ tabId, doc, node })));
  if (matches.length !== 1) fail('NODE');
  const { tabId, doc, node } = matches[0], p = node.data.properties ?? {};
  if (!['flow_branch', 'native_scope', 'native_empty'].includes(String(node.data.kindId))
    || !['cpp', 'rust', 'gdscript'].includes(String(p.nativeControlLanguage)) || node.data.graphBinding) fail('NODE');
  const language = doc.metadata?.targetLanguage ?? input.targetLanguage ?? p.nativeControlLanguage as NativeScalarLanguage;
  const owner = resolveNativeControlOwner({ doc, currentTabId: tabId, language, functions: input.functions, documents: input.documents });
  if (!owner || owner.language !== p.nativeControlLanguage || owner.ownerId !== p.nativeOwnerId) fail('OWNER');
  const incoming = doc.edges.filter(edge => edge.target === nodeId && edge.data?.pinType === 'execution');
  const parent = incoming.length === 1 && doc.nodes.find(candidate => candidate.id === incoming[0].source);
  const arm = !!parent && parent.data.kindId === 'flow_branch' && parent.data.properties?.nativeControlLanguage === owner!.language
    && parent.data.properties.nativeOwnerId === owner!.ownerId && incoming[0].targetHandle === 'exec_in'
    && ['true_exec', 'false_exec'].includes(incoming[0].sourceHandle ?? '');
  if (node.data.kindId === 'native_scope' && owner!.language === 'gdscript' && !arm
    || node.data.kindId === 'native_empty' && owner!.language !== 'cpp') fail('CONTEXT');
  return { tabId, doc, node, owner: owner!, arm };
}

/** UI-ready choices contain only native settings; internal ownership IDs are never editor fields. */
export function nativeControlEditorProfile<TDocument extends GraphDocument>(input: NativeControlEditInput<TDocument>, nodeId: string): Readonly<NativeControlEditorProfile> | undefined {
  try {
    const { node, owner, arm } = resolveEditOwner(input, nodeId);
    let profile: NativeControlEditorProfile;
    if (node.data.kindId === 'flow_branch') profile = { kind: 'branch', language: owner.language, scopeStyles: [],
      branchStyles: owner.language === 'rust' ? ['statement', 'rust-tail'] : ['statement'],
      fields: owner.language === 'rust' ? ['branchStyle', 'hasAlternative'] : ['hasAlternative'] };
    else if (node.data.kindId === 'native_empty') profile = { kind: 'empty', language: owner.language, scopeStyles: [], branchStyles: [], fields: [] };
    else profile = { kind: 'scope', language: owner.language, scopeStyles: owner.language === 'gdscript' ? ['suite'] : owner.language === 'cpp' && arm ? ['block', 'embedded'] : ['block'],
      branchStyles: [], fields: owner.language === 'cpp' && arm ? ['scopeStyle'] : owner.language === 'rust' && !arm ? ['scopeTail'] : [] };
    return Object.freeze(profile);
  } catch { return; }
}

/** The index mirrors actual visible declarations. This checks ownership separately from incomplete value/flow semantics. */
function assertLocalIndexes<TDocument extends GraphDocument>(input: NativeControlEditInput<TDocument>, tabId: string, doc: TDocument, owner: Readonly<NativeControlOwner>, changingScopeId?: string): void {
  const fail = (): never => { throw new Error('NATIVE_CONTROL_TRANSACTION_INDEX_OWNER'); };
  const lexicalScope = (nodeId: string): { known: boolean; id?: string } => {
    const visited = new Set<string>();
    let current = nodeId;
    while (!visited.has(current)) {
      visited.add(current);
      if (current === owner.entry.id) return { known: true };
      const incoming = doc.edges.filter(edge => edge.target === current && edge.data?.pinType === 'execution');
      if (incoming.length !== 1 || incoming[0].targetHandle !== 'exec_in') return { known: false };
      const edge = incoming[0], source = doc.nodes.find(node => node.id === edge.source);
      if (!source) return { known: false };
      if (source.data.kindId === 'native_scope' && edge.sourceHandle === 'body_exec' && source.data.properties?.nativeScopeStyle !== 'embedded') return { known: true, id: source.id };
      current = source.id;
    }
    return { known: false };
  };
  const declarations = doc.nodes.filter(node => node.data.kindId === 'var_define' && node.data.properties?.nativeLocalLanguage !== undefined);
  for (const declaration of declarations) {
    const binding = nativeScalarLocalBinding(declaration, owner.language, owner.ownerId);
    const indexes = input.variables.filter(variable => variable.id === binding.id), index = indexes[0];
    const duplicate = Object.values(input.documents).flatMap(document => document.nodes).filter(node => node.data.kindId === 'var_define' && node.data.properties?.symbolId === binding.id);
    if (indexes.length !== 1 || duplicate.length !== 1 || index.name !== binding.name || index.type !== nativeScalarSignaturePin(binding.nativeType, owner.language)
      || index.classId !== owner.fn.classId || index.graphTabId !== tabId || index.scopedNodeId !== binding.scopeOwnerId
      || (index.flags?.readonly ?? false) !== !binding.mutable || index.defaultValue !== undefined) fail();
    if (binding.scopeOwnerId) {
      const scope = doc.nodes.find(node => node.id === binding.scopeOwnerId);
      if (!scope || scope.data.kindId !== 'native_scope' || scope.data.properties?.nativeControlLanguage !== owner.language
        || scope.data.properties.nativeOwnerId !== owner.ownerId) fail();
    }
    const actual = lexicalScope(declaration.id);
    // A scope spelling edit may have made that very container semantically
    // invalid; its owner/index mirrors remain recoverable without repairing them.
    if (actual.known && actual.id !== binding.scopeOwnerId && !(changingScopeId && (actual.id === changingScopeId || binding.scopeOwnerId === changingScopeId))) fail();
    for (const [documentId, document] of Object.entries(input.documents)) for (const reference of document.nodes) {
      if (!['variable_get', 'variable_set'].includes(String(reference.data.kindId)) || reference.data.graphBinding?.symbolId !== binding.id) continue;
      if (documentId !== tabId || reference.data.graphBinding.kind !== 'variable_ref'
        || reference.data.properties?.symbolId !== binding.id || reference.data.properties.variableName !== binding.name) fail();
    }
  }
  if (input.variables.some(variable => variable.graphTabId === tabId && !declarations.some(node => node.data.properties?.symbolId === variable.id))) fail();
}

/** Change only requested native spelling options. Authored invalid operands/edges remain available for recovery. */
export function transactNativeControl<TDocument extends GraphDocument>(input: NativeControlEditInput<TDocument>, nodeId: string, edit: NativeControlEdit): { documents: Record<string, TDocument> } {
  const fail = (code: string): never => { throw new Error(`NATIVE_CONTROL_TRANSACTION_${code}`); };
  const { tabId, doc, node, owner, arm } = resolveEditOwner(input, nodeId);
  if (!edit || Object.keys(edit).some(key => !['scopeStyle', 'scopeTail', 'branchStyle', 'hasAlternative'].includes(key))) fail('EDIT');
  assertLocalIndexes(input, tabId, doc, owner, edit.scopeStyle !== undefined ? nodeId : undefined);
  if (node.data.kindId === 'native_empty' && Object.keys(edit).length) fail('EDIT');
  if (node.data.kindId !== 'native_scope' && (edit.scopeStyle !== undefined || edit.scopeTail !== undefined)
    || node.data.kindId !== 'flow_branch' && (edit.branchStyle !== undefined || edit.hasAlternative !== undefined)) fail('EDIT');
  if (edit.scopeStyle !== undefined && !(owner.language === 'gdscript' ? edit.scopeStyle === 'suite'
    : edit.scopeStyle === 'block' || owner.language === 'cpp' && arm && edit.scopeStyle === 'embedded')) fail('SCOPE_STYLE');
  if (edit.scopeTail !== undefined && (owner.language !== 'rust' || arm || typeof edit.scopeTail !== 'boolean')) fail('SCOPE_TAIL');
  if (edit.branchStyle !== undefined && (!['statement', 'rust-tail'].includes(edit.branchStyle)
    || edit.branchStyle === 'rust-tail' && owner.language !== 'rust')) fail('BRANCH_STYLE');
  if (edit.hasAlternative !== undefined && typeof edit.hasAlternative !== 'boolean') fail('ALTERNATIVE');
  const documents = structuredClone(input.documents), changed = documents[tabId].nodes.find(candidate => candidate.id === nodeId)!;
  changed.data.properties = { ...changed.data.properties,
    ...(edit.scopeStyle !== undefined ? { nativeScopeStyle: edit.scopeStyle } : {}),
    ...(edit.scopeTail !== undefined ? { nativeScopeTail: edit.scopeTail } : {}),
    ...(edit.branchStyle !== undefined ? { nativeControlStyle: edit.branchStyle } : {}),
    ...(edit.hasAlternative !== undefined ? { nativeHasAlternative: edit.hasAlternative } : {}) };
  if (edit.branchStyle !== undefined && owner.language === 'rust') {
    const visited = new Set<string>();
    const tail = edit.branchStyle === 'rust-tail';
    const updateBranch = (branchId: string) => {
      if (visited.has(branchId) || visited.size > 128) fail('ARM_OWNER');
      visited.add(branchId);
      const branch = documents[tabId].nodes.find(candidate => candidate.id === branchId)!;
      branch.data.properties = { ...branch.data.properties, nativeControlStyle: edit.branchStyle };
      const arms = doc.edges.filter(edge => edge.source === branchId && ['true_exec', 'false_exec'].includes(edge.sourceHandle ?? '') && edge.data?.pinType === 'execution');
      for (const edge of arms) {
        const armNode = documents[tabId].nodes.find(candidate => candidate.id === edge.target);
        const chainBranch = edge.sourceHandle === 'false_exec' && armNode?.data.kindId === 'flow_branch';
        if (armNode?.data.kindId !== 'native_scope' && !chainBranch) continue;
        if (armNode.data.properties?.nativeControlLanguage !== owner.language || armNode.data.properties.nativeOwnerId !== owner.ownerId
          || edge.targetHandle !== 'exec_in' || doc.edges.filter(candidate => candidate.target === armNode.id && candidate.data?.pinType === 'execution').length !== 1) fail('ARM_OWNER');
        if (chainBranch) updateBranch(armNode.id);
        else armNode.data.properties = { ...armNode.data.properties, nativeScopeTail: tail };
      }
    };
    updateBranch(nodeId);
  }
  return { documents };
}
