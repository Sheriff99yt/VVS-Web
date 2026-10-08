import type { ClassSymbol, GraphDocument, TargetLanguage } from './symbols';
import { classDefineNodeClassId } from './defineNodes';

/** Creation-only class contract. Existing ownership guards never cause statement recreation. */
export function createPythonClassSuite<T extends GraphDocument>(doc: T, nodeId: string, cls: ClassSymbol, language: TargetLanguage): T {
  if (!['python', 'gdscript'].includes(language) || cls.isGlobalScope) return doc;
  const owner = doc.nodes.find(node => node.id === nodeId && node.data.kindId === 'class_define' && classDefineNodeClassId(node) === cls.id);
  if (!owner || owner.data.properties?.sourceClassOwnershipVersion !== undefined) return doc;
  const nodes = doc.nodes.map(node => node === owner ? { ...node, data: { ...node.data, properties: { ...node.data.properties, ...(language === 'gdscript' ? { gdscriptClassContext: node.data.properties?.gdscriptClassContext ?? 'inner' } : {}), sourceClassOwnershipVersion: 1, sourceClassLanguage: language } } } : node);
  if (language === 'gdscript' && owner.data.properties?.gdscriptClassContext === 'script') return { ...doc, nodes };
  const handlerIds = new Set(doc.nodes.filter(node => node.data.kindId === 'event_define').map(node => node.data.properties?.eventId));
  // Fresh bootstrap already has a real On definition. Its required body is initialized separately.
  const actualHandler = doc.nodes.some(node => node.data.kindId === 'event_member_define' && handlerIds.has(node.data.properties?.symbolId ?? node.data.properties?.eventId) && doc.edges.some(edge => edge.source === owner.id && edge.target === node.id && edge.data?.pinType === 'execution'));
  if (actualHandler || doc.edges.some(edge => edge.source === owner.id)) return { ...doc, nodes };
  const stem = `${owner.id}-visible-class-pass`;
  let id = stem, suffix = 0;
  while (nodes.some(node => node.id === id) || doc.edges.some(edge => edge.id === `${id}-edge`)) id = `${stem}-${++suffix}`;
  nodes.push({ id, type: 'vvs_standard_node', position: { x: owner.position.x + 260, y: owner.position.y }, data: { kindId: 'source_pass', kindVersion: 1, label: 'Pass', category: 'Flow Control', inputs: [{ id: 'exec_in', label: '', type: 'execution' }], outputs: [{ id: 'exec_out', label: '', type: 'execution' }], inlineValues: {}, properties: { sourcePassLanguage: language, sourcePassPlacement: 'class', ownerClassId: cls.id } } });
  return { ...doc, nodes, edges: [...doc.edges, { id: `${id}-edge`, source: owner.id, sourceHandle: 'exec_out', target: id, targetHandle: 'exec_in', type: 'vvs_standard_edge', data: { pinType: 'execution' } }] };
}
