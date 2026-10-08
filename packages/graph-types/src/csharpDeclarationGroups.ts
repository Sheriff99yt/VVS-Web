import type { GraphDocument, VariableSymbol } from './symbols';
import { CSHARP_SCALAR_PINS, type CSharpScalarType } from './nativeSignatures';
import { CSharpGraphExpressionError } from './csharpGraphExpressions';
import { projectCSharpScalarLocals } from './csharpScalarProjection';

/** Declarators stay visible; the group owns their shared keyword/type and order. */
export function csharpGroupDeclarations(doc: GraphDocument, groupId: string) {
  const group = doc.nodes.find(node => node.id === groupId);
  if (group?.data.kindId !== 'csharp_declaration_group') throw new CSharpGraphExpressionError('GROUP_OWNER');
  const declarations: GraphDocument['nodes'] = [], seen = new Set<string>([groupId]);
  let current = groupId, handle = 'declarations_exec';
  for (;;) {
    const edges = doc.edges.filter(edge => edge.source === current && edge.sourceHandle === handle && edge.data?.pinType === 'execution');
    if (!edges.length) break;
    if (edges.length !== 1 || edges[0].targetHandle !== 'exec_in' || seen.has(edges[0].target) || declarations.length >= 32) throw new CSharpGraphExpressionError('GROUP_FLOW');
    const node = doc.nodes.find(node => node.id === edges[0].target);
    if (node?.data.kindId !== 'var_define' || node.data.properties?.groupOwnerId !== groupId || doc.edges.filter(edge => edge.target === node.id && edge.data?.pinType === 'execution').length !== 1) throw new CSharpGraphExpressionError('GROUP_DECLARATOR');
    declarations.push(node); seen.add(node.id); current = node.id; handle = 'exec_out';
  }
  if (declarations.length < 2) throw new CSharpGraphExpressionError('GROUP_ARITY');
  return declarations;
}

/** Pure atomic projection for a shared type/readonly inspector edit. */
export function editCSharpDeclarationGroup<TDocument extends GraphDocument>(doc: TDocument, variables: VariableSymbol[], groupId: string, nativeType: CSharpScalarType, groupStyle: 'typed' | 'const') {
  if (!Object.hasOwn(CSHARP_SCALAR_PINS, nativeType) || !['typed', 'const'].includes(groupStyle)) throw new CSharpGraphExpressionError('GROUP_TYPE');
  const members = csharpGroupDeclarations(doc, groupId);
  const symbols = new Set(members.map(node => node.data.properties?.symbolId));
  if (symbols.size !== members.length || members.some(node => variables.filter(variable => variable.id === node.data.properties?.symbolId).length !== 1)) throw new CSharpGraphExpressionError('GROUP_BINDING');
  const indexes = members.map(node => variables.find(variable => variable.id === node.data.properties?.symbolId)!);
  if (doc.metadata?.targetLanguage !== undefined && doc.metadata.targetLanguage !== 'csharp'
    || indexes.some((variable, index) => {
      const p = members[index].data.properties ?? {};
      return variable.name !== p.name || variable.type !== p.type || variable.scopedNodeId !== p.scopeOwnerId
        || variable.defaultValue !== undefined || !variable.graphTabId || variable.graphTabId !== indexes[0].graphTabId
        || variable.classId !== indexes[0].classId || (variable.flags?.readonly ?? false) !== (p.nativeLocalStyle === 'csharp-const');
    })) throw new CSharpGraphExpressionError('GROUP_BINDING');
  const isConst = groupStyle === 'const';
  const document = { ...doc, nodes: doc.nodes.map(node => node.id === groupId
    ? { ...node, data: { ...node.data, properties: { ...node.data.properties, nativeType, groupStyle } } } : node) } as TDocument;
  return projectCSharpScalarLocals(document, variables, new Map(members.map(node => [String(node.data.properties?.symbolId), {
    type: nativeType, properties: { nativeType, nativeLocalStyle: isConst ? 'csharp-const' : 'csharp-typed', isConst, declarationKind: isConst ? 'const' : 'var' },
  }])));
}
