import type { FunctionSymbol, GraphDocument, VariableSymbol } from './symbols';
import { nativeExpressionSettings, nativeExpressionOutputType, NATIVE_EXPRESSION_KINDS } from './nativeExpressions';
import { reconcileCSharpScalarInferences } from './csharpScalarInference';

/** Only explicit native operand spelling edits; failed deduction retains the authored draft. */
export function transactCSharpScalarExpressionProperty<TDocument extends GraphDocument>(input: { functions: FunctionSymbol[]; variables: VariableSymbol[]; documents: Record<string, TDocument> }, nodeId: string, key: string, value: unknown) {
  function fail(code: string): never { throw new Error(`NATIVE_CSHARP_EXPRESSION_TRANSACTION_${code}`); }
  const matches = Object.entries(input.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.id === nodeId).map(node => ({ tabId, doc, node })));
  if (matches.length !== 1 || !['payload', 'operator', 'nativeTargetType', 'nativeDomain'].includes(key) || typeof value !== 'string') fail('EDIT');
  const { tabId, doc, node } = matches[0];
  if (!NATIVE_EXPRESSION_KINDS.includes(node.data.kindId as typeof NATIVE_EXPRESSION_KINDS[number]) || node.data.properties?.nativeLanguage !== 'csharp') fail('NODE');
  const form = node.data.properties.nativeForm;
  if (key === 'nativeDomain' ? node.data.kindId !== 'expr_native_literal' || form !== 'scalar' || !['csharp-bool', 'csharp-integer'].includes(value as string)
    : key === 'payload' ? !['scalar', 'overflow'].includes(String(form))
    : key === 'operator' ? !['binary', 'unary'].includes(String(form))
    : key === 'nativeTargetType' ? form !== 'conversion' : true) fail('FORM');
  const entries = doc.nodes.filter(node => node.data.kindId === 'function_entry'), entry = entries[0];
  const owners = input.functions.filter(fn => fn.id === entry?.data.graphBinding?.symbolId), fn = owners[0];
  const overload = fn?.overloads.find(overload => overload.id === entry?.data.graphBinding?.overloadId && (overload.graphTabId ?? fn.id) === tabId);
  const definitions = Object.entries(input.documents).flatMap(([homeId, home]) => home.nodes.filter(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn?.id).map(node => ({ homeId, home, node })));
  if (entries.length !== 1 || owners.length !== 1 || !overload || fn.binding !== 'static' || definitions.length !== 1
    || entry.data.properties?.nativeSignatureLanguage !== 'csharp' || definitions[0].node.data.properties?.nativeSignatureLanguage !== 'csharp'
    || definitions[0].node.data.graphBinding?.overloadId !== overload.id || definitions[0].homeId === tabId
    || !definitions[0].home.nodes.some(node => node.data.kindId === 'class_define' && (node.data.properties?.symbolId ?? node.data.properties?.classId) === fn.classId)
    || doc.metadata?.targetLanguage !== undefined && doc.metadata.targetLanguage !== 'csharp') fail('OWNER');
  const documents = structuredClone(input.documents), changed = documents[tabId].nodes.find(node => node.id === nodeId)!;
  const previous = changed.data.outputs.find(pin => pin.id === 'result')?.type;
  changed.data.properties = { ...changed.data.properties, [key]: value };
  const type = nativeExpressionOutputType(nativeExpressionSettings(changed.data));
  changed.data.outputs = changed.data.outputs.map(pin => pin.id === 'result' ? { ...pin, type } : pin);
  if (changed.data.resolvedPorts) changed.data.resolvedPorts = { ...changed.data.resolvedPorts, outputs: changed.data.outputs };
  if (type !== previous) for (const edge of documents[tabId].edges) if (edge.source === nodeId && edge.sourceHandle === 'result') edge.data = { ...edge.data, pinType: type };
  return reconcileCSharpScalarInferences({ ...input, documents });
}
