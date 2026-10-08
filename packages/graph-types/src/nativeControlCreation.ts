import type { GraphNode } from './nodes';
import type { FunctionOverload, FunctionSymbol, GraphDocument, TargetLanguage } from './symbols';
import type { NativeScalarLanguage } from './nativeScalarContracts';
import { nativeScalarFunctionSignatureProblem, nativeScalarSignaturePin, type NativeScalarFunctionSignature } from './nativeScalarSignatures';
import type { NativeScalarGraphParameter } from './nativeScalarFunctionGraphs';

export interface NativeControlOwnerInput {
  doc: GraphDocument;
  currentTabId: string;
  language: TargetLanguage;
  functions: readonly FunctionSymbol[];
  documents: Readonly<Record<string, GraphDocument>>;
}

export interface NativeControlOwner {
  readonly language: NativeScalarLanguage;
  readonly ownerId: string;
  readonly entry: GraphNode;
  readonly definition: GraphNode;
  readonly fn: FunctionSymbol;
  readonly overload: FunctionOverload;
}

/** Resolve the real body/header/index relationship without admitting an unfinished body. */
export function resolveNativeControlOwner(input: NativeControlOwnerInput): Readonly<NativeControlOwner> | undefined {
  const fail = (code: string): never => { throw new Error(`NATIVE_CONTROL_OWNER_${code}`); };
  if (!['cpp', 'rust', 'gdscript'].includes(input.language)) return;
  if (!input.currentTabId || input.doc.metadata?.targetLanguage !== undefined && input.doc.metadata.targetLanguage !== input.language) fail('TARGET');
  const entries = input.doc.nodes.filter(node => node.data.kindId === 'function_entry');
  if (!entries.some(node => node.data.properties?.nativeSignatureLanguage !== undefined)) return;
  if (entries.length !== 1) fail('ENTRY');
  const entry = entries[0], language = input.language as NativeScalarLanguage;
  if (entry.data.properties?.nativeSignatureLanguage !== language || entry.data.graphBinding?.kind !== 'call_function'
    || !entry.data.graphBinding.symbolId || entry.data.inputs.length || Object.keys(entry.data.inlineValues ?? {}).length) fail('ENTRY');
  const owners = input.functions.filter(fn => fn.id === entry.data.graphBinding!.symbolId);
  if (owners.length !== 1 || owners[0].binding !== 'module') fail('FUNCTION');
  const fn = owners[0], overloads = fn.overloads.filter(overload => (overload.graphTabId ?? fn.id) === input.currentTabId);
  if (overloads.length !== 1 || entry.data.graphBinding!.overloadId !== overloads[0].id) fail('OVERLOAD');
  const overload = overloads[0];
  const documents = { ...input.documents, [input.currentTabId]: input.doc };
  const definitions = Object.entries(documents).flatMap(([tabId, doc]) => doc.nodes
    .filter(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn.id)
    .map(node => ({ tabId, doc, node })));
  if (definitions.length !== 1) fail('DEFINITION');
  const { tabId: homeId, doc: home, node: definition } = definitions[0], p = definition.data.properties ?? {};
  if (homeId === input.currentTabId || home.metadata?.targetLanguage !== undefined && home.metadata.targetLanguage !== language
    || definition.data.graphBinding?.kind !== 'call_function' || definition.data.graphBinding.overloadId !== overload.id
    || p.nativeSignatureLanguage !== language || p.functionName !== fn.name
    || definition.data.inputs.some(pin => pin.type !== 'execution') || Object.keys(definition.data.inlineValues ?? {}).length
    || fn.flags?.async || fn.flags?.virtual || fn.flags?.abstract || fn.flags?.override
    || p.isAsync || p.isVirtual || p.isAbstract || p.isOverride || p.role && p.role !== 'function') fail('DEFINITION');
  const signature: NativeScalarFunctionSignature = { language, name: p.functionName as string,
    parameters: p.nativeParameters as NativeScalarGraphParameter[], authoredReturnType: p.nativeAuthoredReturnType as string,
    nativeReturnType: p.nativeReturnType as string };
  if (nativeScalarFunctionSignatureProblem(signature)) fail('SIGNATURE');
  const parameters = signature.parameters as NativeScalarGraphParameter[];
  if (parameters.some(parameter => typeof parameter.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(parameter.id))
    || new Set(parameters.map(parameter => parameter.id)).size !== parameters.length
    || JSON.stringify(parameters.map(parameter => [parameter.id, parameter.name, nativeScalarSignaturePin(parameter.nativeType, language)]))
      !== JSON.stringify(overload.parameters.map(parameter => [parameter.id, parameter.label, parameter.type]))
    || JSON.stringify(entry.data.outputs.map(pin => [pin.id, pin.type]))
      !== JSON.stringify([['exec_out', 'execution'], ...parameters.map(parameter => [parameter.id, nativeScalarSignaturePin(parameter.nativeType, language)])])
    || overload.returnType !== (signature.nativeReturnType === (language === 'rust' ? '()' : 'void') ? 'void' : nativeScalarSignaturePin(signature.nativeReturnType, language))) fail('SIGNATURE_INDEX');
  return Object.freeze({ language, ownerId: fn.id, entry, definition, fn, overload });
}

export interface NativeControlCreationInput<TDocument extends GraphDocument> extends Omit<NativeControlOwnerInput, 'doc'> {
  doc: TDocument;
  createdNodeIds: readonly string[];
}

/** An explicit creation transaction only. Saved loads/deletions never call this to repair bodies. */
export function createNativeControlNodes<TDocument extends GraphDocument>(input: NativeControlCreationInput<TDocument>): TDocument {
  const fail = (code: string): never => { throw new Error(`NATIVE_CONTROL_CREATION_${code}`); };
  if (!['cpp', 'rust', 'gdscript'].includes(input.language) || !input.createdNodeIds.length) return input.doc;
  const created = new Set(input.createdNodeIds);
  const candidates = input.doc.nodes.filter(node => created.has(node.id) && node.type === 'vvs_standard_node'
    && ['flow_branch', 'native_scope', 'native_empty'].includes(String(node.data.kindId))
    && node.data.properties?.nativeControlCreationVersion === undefined
    && node.data.properties?.sourceOrigin === undefined && node.data.properties?.sourceImport === undefined);
  if (!candidates.length) return input.doc;
  const owner = resolveNativeControlOwner(input);
  if (!owner) {
    if (candidates.some(node => node.data.kindId !== 'flow_branch' || node.data.properties?.nativeControlLanguage !== undefined)) fail('OWNER');
    return input.doc;
  }
  if (new Set(input.doc.nodes.map(node => node.id)).size !== input.doc.nodes.length
    || new Set(input.doc.edges.map(edge => edge.id)).size !== input.doc.edges.length) fail('IDENTITY');
  const documents = { ...input.documents, [input.currentTabId]: input.doc };
  if (candidates.some(candidate => Object.entries(documents).some(([tabId, doc]) => tabId !== input.currentTabId && doc.nodes.some(node => node.id === candidate.id)))) fail('IDENTITY');
  const nodes = [...input.doc.nodes], edges = [...input.doc.edges];
  const occupied = new Set(Object.values(documents).flatMap(doc => [...doc.nodes.map(node => node.id), ...doc.edges.map(edge => edge.id)]));
  const allocate = (stem: string): string => {
    let id = stem, suffix = 0;
    while (occupied.has(id)) id = `${stem}-${++suffix}`;
    occupied.add(id); return id;
  };
  const wire = (source: string, sourceHandle: string, target: string) => {
    edges.push({ id: allocate(`${source}-${sourceHandle}-${target}-edge`), source, sourceHandle, target, targetHandle: 'exec_in',
      type: 'vvs_standard_edge', data: { pinType: 'execution' } });
  };
  const isArm = (nodeId: string) => {
    const incoming = edges.filter(edge => edge.target === nodeId && edge.data?.pinType === 'execution');
    const branch = incoming.length === 1 && nodes.find(node => node.id === incoming[0].source);
    return !!branch && branch.data.kindId === 'flow_branch' && incoming[0].targetHandle === 'exec_in' && ['true_exec', 'false_exec'].includes(incoming[0].sourceHandle ?? '')
      && branch.data.properties?.nativeControlLanguage === owner.language && branch.data.properties.nativeOwnerId === owner.ownerId;
  };
  const pass = (scope: GraphNode) => {
    if (owner.language !== 'gdscript' || edges.some(edge => edge.source === scope.id && edge.sourceHandle === 'body_exec')) return;
    const id = allocate(`${scope.id}-native-pass`);
    nodes.push({ id, type: 'vvs_standard_node', position: { x: scope.position.x + 260, y: scope.position.y },
      data: { kindId: 'source_pass', kindVersion: 1, label: 'Pass', category: 'Flow Control',
        inputs: [{ id: 'exec_in', label: '', type: 'execution' }], outputs: [{ id: 'exec_out', label: '', type: 'execution' }],
        inlineValues: {}, properties: { sourcePassLanguage: 'gdscript' } } });
    wire(scope.id, 'body_exec', id);
  };
  // Branches resolve first, so explicitly supplied new arm Scope nodes can use their actual owner.
  const ordered = [...candidates].sort((left, right) => Number(right.data.kindId === 'flow_branch') - Number(left.data.kindId === 'flow_branch'));
  for (const node of ordered) {
    const p = node.data.properties ?? {}, kind = node.data.kindId;
    if (node.data.graphBinding || p.nativeOwnerId !== undefined && p.nativeOwnerId !== owner.ownerId
      || p.nativeControlLanguage !== undefined && p.nativeControlLanguage !== owner.language) fail('OWNER');
    const properties = { ...p, nativeControlLanguage: owner.language, nativeOwnerId: owner.ownerId, nativeControlCreationVersion: 1 };
    const inlineValues = { ...node.data.inlineValues };
    if (kind === 'flow_branch') {
      const style = p.nativeControlStyle ?? 'statement', alternative = p.nativeHasAlternative ?? true;
      if (!['statement', 'rust-tail'].includes(String(style)) || style === 'rust-tail' && owner.language !== 'rust' || typeof alternative !== 'boolean') fail('BRANCH_STYLE');
      Object.assign(properties, { nativeControlStyle: style, nativeHasAlternative: alternative });
      delete inlineValues.condition; // A required visible condition is an honest unfinished draft.
      const inputs = node.data.inputs.map(pin => pin.id === 'condition' ? { ...pin, required: true } : pin);
      const seeded = { ...node, data: { ...node.data, properties, inlineValues, inputs,
        ...(node.data.resolvedPorts ? { resolvedPorts: { ...node.data.resolvedPorts, inputs } } : {}) } };
      nodes[nodes.findIndex(candidate => candidate.id === node.id)] = seeded;
      for (const [index, handle] of ['true_exec', ...(alternative ? ['false_exec'] : [])].entries()) {
        if (edges.some(edge => edge.source === node.id && edge.sourceHandle === handle)) continue;
        const scope: GraphNode = { id: allocate(`${node.id}-native-${handle}`), type: 'vvs_standard_node',
          position: { x: node.position.x + 260, y: node.position.y + index * 220 },
          data: { kindId: 'native_scope', kindVersion: 1, label: owner.language === 'gdscript' ? 'Suite' : 'Block', category: 'Flow Control',
            inputs: [{ id: 'exec_in', label: '', type: 'execution' }],
            outputs: [{ id: 'body_exec', label: 'Body', type: 'execution' }, { id: 'exec_out', label: 'After', type: 'execution' }], inlineValues: {},
            properties: { nativeControlLanguage: owner.language, nativeOwnerId: owner.ownerId,
              nativeScopeStyle: owner.language === 'gdscript' ? 'suite' : 'block', nativeScopeTail: style === 'rust-tail', nativeControlCreationVersion: 1 } } };
        nodes.push(scope); wire(node.id, handle, scope.id); pass(scope);
      }
    } else if (kind === 'native_scope') {
      const style = p.nativeScopeStyle ?? (owner.language === 'gdscript' ? 'suite' : 'block');
      if (!(owner.language === 'gdscript' ? style === 'suite' : style === 'block' || owner.language === 'cpp' && style === 'embedded')
        || (owner.language === 'gdscript' || style === 'embedded') && !isArm(node.id)
        || p.nativeScopeTail !== undefined && typeof p.nativeScopeTail !== 'boolean'
        || p.nativeScopeTail === true && owner.language !== 'rust') fail('SCOPE_CONTEXT');
      Object.assign(properties, { nativeScopeStyle: style, nativeScopeTail: p.nativeScopeTail ?? false });
      const seeded = { ...node, data: { ...node.data, properties } };
      nodes[nodes.findIndex(candidate => candidate.id === node.id)] = seeded;
      pass(seeded);
    } else {
      if (owner.language !== 'cpp') fail('EMPTY_CONTEXT');
      nodes[nodes.findIndex(candidate => candidate.id === node.id)] = { ...node, data: { ...node.data, properties } };
    }
  }
  return { ...input.doc, nodes, edges };
}
