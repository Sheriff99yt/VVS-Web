import type { ClassSymbol, GraphDocument, TargetLanguage } from './symbols';
import { classHomeGraphId } from './symbols';
import { classDefineNodeClassId } from './defineNodes';

export type SourcePassPlacementEdit = { placement: 'body' } | { placement: 'class'; ownerClassId: string };

/** Placement changes authoring state, never execution wiring or a replacement statement. */
export function editSourcePassPlacement<TDocument extends GraphDocument>(document: TDocument, nodeId: string, language: TargetLanguage, tabId: string, edit: SourcePassPlacementEdit, classes: readonly ClassSymbol[] = []): TDocument {
  const node = document.nodes.find(node => node.id === nodeId);
  if (!node || node.data.kindId !== 'source_pass' || !['python', 'gdscript'].includes(language) || node.data.properties?.sourcePassLanguage !== undefined && node.data.properties.sourcePassLanguage !== language) throw new Error('Pass placement requires a native Python/GDScript Pass.');
  if (node.data.graphBinding || Object.keys(node.data.inlineValues ?? {}).length
    || JSON.stringify(node.data.inputs.map(pin => [pin.id, pin.type])) !== JSON.stringify([['exec_in', 'execution']])
    || JSON.stringify(node.data.outputs.map(pin => [pin.id, pin.type])) !== JSON.stringify([['exec_out', 'execution']])
    || document.edges.some(edge => edge.source === node.id && (edge.sourceHandle !== 'exec_out' || edge.data?.pinType !== 'execution') || edge.target === node.id && (edge.targetHandle !== 'exec_in' || edge.data?.pinType !== 'execution'))) throw new Error('Repair Pass ports, values and wires before changing its placement.');
  if (edit.placement === 'class') {
    const owner = classes.find(cls => cls.id === edit.ownerClassId);
    if (language !== 'python' || !owner || owner.isGlobalScope || classHomeGraphId(owner) !== tabId || !document.nodes.some(node => node.data.kindId === 'class_define' && classDefineNodeClassId(node) === owner.id)) throw new Error('Class-body Pass requires a Python class in this graph.');
  } else if (edit.placement !== 'body') throw new Error('Unknown Pass placement.');
  const properties: Record<string, unknown> = { ...node.data.properties, sourcePassLanguage: language };
  delete properties.sourcePassPlacement; delete properties.ownerClassId;
  if (edit.placement === 'class') { properties.sourcePassPlacement = 'class'; properties.ownerClassId = edit.ownerClassId; }
  return { ...document, nodes: document.nodes.map(previous => previous.id === nodeId ? { ...previous, data: { ...previous.data, properties } } : previous), edges: document.edges } as TDocument;
}
