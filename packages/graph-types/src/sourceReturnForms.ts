import { returnNodeInputs } from './functionBindings';
import type { FunctionSymbol, GraphDocument, TargetLanguage } from './symbols';

export type SourceReturnForm = 'bare' | 'value';
export type SourceReturnEdit = { form: SourceReturnForm } | { clearValue: true };

/** Deliberate editor transaction: never invent a default or discard an authored value on form selection. */
export function editSourceReturn<TDocument extends GraphDocument>(document: TDocument, nodeId: string, language: TargetLanguage, edit: SourceReturnEdit, functions: readonly FunctionSymbol[] = []): TDocument {
  const node = document.nodes.find(node => node.id === nodeId);
  if (!node || node.data.kindId !== 'flow_return' || !['javascript', 'python'].includes(language) || (node.data.properties?.sourceReturnLanguage !== undefined && node.data.properties.sourceReturnLanguage !== language)) throw new Error('Return form editing requires an ordinary JS/Python Return.');
  const inputs = node.data.inputs, exec = inputs.filter(pin => pin.type === 'execution'), value = inputs.filter(pin => pin.type !== 'execution');
  if (exec.length !== 1 || node.data.outputs.length) throw new Error('Repair the Return execution ports before changing its form.');
  const clear = 'clearValue' in edit;
  const form = clear ? 'value' : edit.form;
  if (!['bare', 'value'].includes(form)) throw new Error('Unknown Return form.');
  if (!clear && form === 'bare' && (Object.keys(node.data.inlineValues ?? {}).length || document.edges.some(edge => edge.target === nodeId && edge.targetHandle !== exec[0].id))) throw new Error('Clear the return value or disconnect its wire before selecting bare return.');
  const func = functions.find(fn => fn.id === node.data.graphBinding?.symbolId);
  const valueInputs = value.length ? value : func ? returnNodeInputs(func, node.data.graphBinding?.overloadId).filter(pin => pin.type !== 'execution') : [{ id: 'val', label: 'Value', type: 'data_any' as const }];
  if (form === 'value' && valueInputs.length !== 1) throw new Error('A value return requires one declared result pin.');
  const data = { ...node.data, properties: { ...node.data.properties, sourceReturnForm: form, sourceReturnLanguage: language }, inputs: form === 'bare' ? exec : [...exec, ...valueInputs], inlineValues: clear ? {} : { ...node.data.inlineValues } };
  return { ...document, nodes: document.nodes.map(previous => previous.id === nodeId ? { ...previous, data } : previous), edges: clear ? document.edges.filter(edge => edge.target !== nodeId || edge.targetHandle === exec[0].id) : document.edges } as TDocument;
}
