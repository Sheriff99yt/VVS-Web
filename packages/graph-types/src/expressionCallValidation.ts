import type { AnalyzeProjectInput } from './analyze';
import type { Diagnostic } from './diagnostic';
import { readVisibleCallTarget, NativeScalarCallFailure } from './nativeScalarCalls';

/** A value call belongs to one expression path, never an eager execution chain. */
export function validateExpressionCallOwnership(input: AnalyzeProjectInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const [tabId, doc] of Object.entries(input.documents)) for (const call of doc.nodes.filter(node => node.data.kindId === 'vvs.project.call_function')) {
    const mode = call.data.properties?.callPlacement;
    const error = (message: string) => diagnostics.push({ level: 'error', source: 'semantic', code: 'NATIVE_CALL_OWNERSHIP', message, tabId, nodeId: call.id });
    if (mode !== undefined && mode !== 'statement' && mode !== 'expression' && mode !== 'unit-operand') { error('Unreviewed call placement.'); continue; }
    if (mode === undefined) continue;
    // Generic catalog calls already default to statement placement. Only an
    // explicitly reviewed native statement adopts this stronger contract.
    if (mode === 'statement' && call.data.properties?.nativeCallLanguage === undefined) continue;
    const language = doc.metadata?.targetLanguage ?? input.targetLanguage;
    if (!['javascript', 'python', 'go', 'csharp', 'cpp', 'rust', 'gdscript'].includes(language)) { error('This language has no reviewed direct-call ownership contract.'); continue; }
    try { readVisibleCallTarget(doc, call.id, language, input, mode); }
    catch (failure) { if (!(failure instanceof NativeScalarCallFailure)) throw failure; error(failure.message); }
    const entries = doc.nodes.filter(node => {
      if (node.data.kindId === 'function_entry') {
        const fn = input.functions.find(fn => fn.id === node.data.graphBinding?.symbolId);
        const overload = fn?.overloads.find(overload => overload.id === node.data.graphBinding?.overloadId);
        return !!overload && (overload.graphTabId ?? fn!.id) === tabId && Object.values(input.documents).flatMap(document => document.nodes).filter(definition => definition.data.kindId === 'function_implement' && definition.data.graphBinding?.symbolId === fn!.id && definition.data.graphBinding.overloadId === overload.id).length === 1;
      }
      if (node.data.kindId !== 'event_define') return false;
      const eventId = node.data.properties?.eventId, event = input.events.find(event => event.id === eventId);
      return !!event && doc.nodes.filter(definition => definition.data.kindId === 'event_member_define' && (definition.data.properties?.eventId ?? definition.data.properties?.symbolId) === event.id).length === 1;
    });
    const reachable = new Set(entries.map(node => node.id)), pending = [...reachable];
    while (pending.length && reachable.size <= 4096) {
      const id = pending.shift()!;
      for (const edge of doc.edges.filter(edge => edge.source === id && edge.data?.pinType === 'execution')) if (!reachable.has(edge.target)) { reachable.add(edge.target); pending.push(edge.target); }
    }
    if (mode === 'statement') {
      if (!reachable.has(call.id) || doc.edges.filter(edge => edge.target === call.id && edge.data?.pinType === 'execution').length !== 1) error('Statement calls require their actual reachable execution position and cannot substitute for a value occurrence.');
      continue;
    }
    if (mode === 'unit-operand') {
      const consumers = doc.edges.filter(edge => edge.source === call.id), owner = doc.nodes.find(node => node.id === consumers[0]?.target);
      if (consumers.length !== 1 || consumers[0].sourceHandle !== 'unit_out' || consumers[0].targetHandle !== 'unit_call'
        || consumers[0].data?.pinType !== 'unit_invocation' || owner?.data.kindId !== 'flow_return' || !reachable.has(owner.id)) error('Unit invocation operands require one actual reachable Return owner.');
      continue;
    }
    if ([...call.data.inputs, ...call.data.outputs].some(pin => pin.type === 'execution') || doc.edges.some(edge => (edge.source === call.id || edge.target === call.id) && (edge.data?.pinType === 'execution' || ['exec_in', 'exec_out'].includes(String(edge.source === call.id ? edge.sourceHandle : edge.targetHandle))))) error('Expression calls cannot belong to an execution chain.');
    if (call.data.outputs.length !== 1 || call.data.outputs[0].type === 'execution') error('Expression calls require exactly one return value.');
    let cursor = call.id;
    const seen = new Set<string>();
    let owned = false;
    while (!seen.has(cursor) && seen.size <= 512) {
      seen.add(cursor);
      const consumers = doc.edges.filter(edge => edge.source === cursor && edge.data?.pinType !== 'execution');
      if (consumers.length !== 1) { error('Each expression path needs one consumer; shared calls must use separate occurrences or an explicit local value.'); break; }
      const sourcePin = doc.nodes.find(node => node.id === cursor)?.data.outputs.find(pin => pin.id === consumers[0].sourceHandle);
      if (!sourcePin || sourcePin.type === 'execution') { error('Expression use requires an existing return/value output.'); break; }
      const target = doc.nodes.find(node => node.id === consumers[0].target);
      const pin = target?.data.inputs.find(pin => pin.id === consumers[0].targetHandle);
      if (!target || !pin || pin.type === 'execution') { error('Expression owner requires an existing value input.'); break; }
      if (target.data.inputs.some(pin => pin.type === 'execution')) {
        owned = reachable.has(target.id);
        break;
      }
      cursor = target.id;
    }
    if (!owned) error('Expression calls must terminate in a visible statement or loop-header evaluation.');
    const visit = (id: string, visited = new Set<string>()): void => {
      if (visited.has(id)) return; visited.add(id);
      if (visited.size > 512) { error('Expression dependency traversal exceeds the ownership budget.'); return; }
      const node = doc.nodes.find(node => node.id === id);
      if (node?.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement !== 'expression') error('An expression call cannot depend on an eager call occurrence.');
      for (const edge of doc.edges.filter(edge => edge.target === id && edge.data?.pinType !== 'execution')) visit(edge.source, visited);
    };
    for (const edge of doc.edges.filter(edge => edge.target === call.id && edge.data?.pinType !== 'execution')) visit(edge.source);
  }
  return diagnostics;
}
