import type { GraphEdge, GraphNode } from './nodes';
import type { FunctionOverload, FunctionSymbol, GraphDocument } from './symbols';
import { overloadReturnParameters } from './symbols';
import type { NativeScalarLanguage } from './nativeScalarContracts';
import { nativeScalarSignaturePin } from './nativeScalarSignatures';
import { CSHARP_SCALAR_PINS, nativeCallBindingProblem, nativeSignature, nativeSignatureProblem, resolveNativeCallArgumentSlots, type NativeParameter } from './nativeSignatures';
import { pinsAreCompatible } from './pinCompatibility';

/** Actual visible declarations and body documents, never cached call type hints. */
export interface NativeCallEnvironment {
  readonly documents: Readonly<Record<string, GraphDocument>>;
  readonly functions: readonly FunctionSymbol[];
  /** Actual caller declaration space, supplied by the lexical flow reader. */
  readonly shadowedNames?: readonly string[];
}
export class NativeScalarCallFailure extends Error {
  constructor(public readonly code: string, public readonly nodeId: string) { super(`NATIVE_SCALAR_CALL_${code}: ${nodeId}`); }
}
export interface VisibleCallTarget {
  readonly definition: GraphNode;
  readonly definitionTabId: string;
  readonly function: FunctionSymbol;
  readonly overload: FunctionOverload;
  readonly parameters?: readonly NativeParameter[];
  readonly args: readonly GraphEdge[];
}
export interface DirectScalarCall extends VisibleCallTarget {
  readonly argumentParameters: readonly NativeParameter[];
  readonly parameters: readonly NativeParameter[];
  readonly nativeReturnType: string;
}
export type NativeCallPlacement = 'expression' | 'statement' | 'unit-operand';

/** Bind supplied operands to the actual selected visible Define. Generic
 * JS/Python results remain unknown; this function does not infer their truth. */
export function readVisibleCallTarget(doc: GraphDocument, nodeId: string, language: string, environment: NativeCallEnvironment | undefined, placement: NativeCallPlacement = 'expression', editing = false): Readonly<VisibleCallTarget> {
  const fail = (code: string): never => { throw new NativeScalarCallFailure(code, nodeId); };
  const node = doc.nodes.find(node => node.id === nodeId), data = node?.data, p = data?.properties ?? {}, binding = data?.graphBinding;
  if (!environment || !node || data?.kindId !== 'vvs.project.call_function' || p.callPlacement !== placement
    || binding?.kind !== 'call_function' || !binding.overloadId || data.linkedGraphId !== binding.symbolId || data.linkKind !== 'call_function'
    || p.functionId !== binding.symbolId || p.overloadId !== binding.overloadId) return fail('BINDING');
  if (placement === 'unit-operand' && (!['cpp', 'rust', 'gdscript'].includes(language) || p.nativeInvocationVersion !== 1 || p.nativeCallLanguage !== language || p.nativeInvocationStyle !== undefined)) return fail('UNIT_CONTRACT');
  if (placement !== 'unit-operand' && (p.nativeInvocationVersion !== undefined || p.nativeInvocationStyle !== undefined)
    && (placement !== 'statement' || language !== 'rust' || p.nativeCallLanguage !== language || p.nativeInvocationVersion !== 1 || p.nativeInvocationStyle !== 'rust-unit-tail')) return fail('UNIT_CONTRACT');
  if (placement !== 'unit-operand' && [...data.inputs, ...data.outputs].some(pin => pin.type === 'unit_invocation')) return fail('UNIT_PORT_ROLE');
  const functions = environment.functions.filter(fn => fn.id === binding.symbolId), fn = functions[0];
  if (functions.length !== 1 || p.functionName !== fn.name) return fail('FUNCTION');
  const overloads = fn.overloads.filter(overload => overload.id === binding.overloadId), overload = overloads[0];
  if (overloads.length !== 1) return fail('OVERLOAD');
  const definitions = Object.entries(environment.documents).flatMap(([tabId, document]) => document.nodes
    .filter(candidate => candidate.data.kindId === 'function_implement' && candidate.data.graphBinding?.symbolId === fn.id && candidate.data.graphBinding.overloadId === overload.id)
    .map(definition => ({ tabId, definition })));
  if (definitions.length !== 1) return fail('DEFINE');
  const { tabId: definitionTabId, definition } = definitions[0], definitionData = definition.data;
  if (definitionData.graphBinding?.kind !== 'call_function' || (definitionData.properties?.functionName ?? definitionData.properties?.name) !== fn.name
    || definitionData.properties?.symbolId !== undefined && definitionData.properties.symbolId !== fn.id
    || definitionData.properties?.functionId !== undefined && definitionData.properties.functionId !== fn.id
    || definitionData.properties?.overloadId !== undefined && definitionData.properties.overloadId !== overload.id
    || definitionData.properties?.nativeSignatureLanguage !== undefined && definitionData.properties.nativeSignatureLanguage !== language
    || environment.documents[definitionTabId].metadata?.targetLanguage && environment.documents[definitionTabId].metadata?.targetLanguage !== language) return fail('DEFINE_CONTEXT');
  const bodyId = overload.graphTabId ?? fn.id, body = environment.documents[bodyId];
  const entries = body?.nodes.filter(candidate => candidate.data.kindId === 'function_entry') ?? [];
  if (!body || entries.length !== 1 || entries[0].data.graphBinding?.kind !== 'call_function'
    || entries[0].data.graphBinding.symbolId !== fn.id || entries[0].data.graphBinding.overloadId !== overload.id
    || entries[0].data.inputs.length || Object.keys(entries[0].data.inlineValues ?? {}).length
    || JSON.stringify(entries[0].data.outputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_out', 'execution'], ...overload.parameters.map(parameter => [parameter.id, parameter.type])])
    || body.metadata?.targetLanguage && body.metadata.targetLanguage !== language) return fail('BODY');
  const parameters = nativeSignature(definitionData);
  if (parameters && (nativeSignatureProblem(definitionData, language)
    || JSON.stringify(parameters.map(parameter => [parameter.id, parameter.name])) !== JSON.stringify(overload.parameters.map(parameter => [parameter.id, parameter.label])))) return fail('SIGNATURE');
  const supplied = p.nativeArgumentCount !== undefined;
  if (supplied && (!parameters || typeof p.nativeArgumentCount !== 'number' || p.nativeCallLanguage !== language || nativeCallBindingProblem([...parameters], p.nativeArgumentCount, p.nativeArgumentNames, language))) return fail('ARGUMENT_BINDING');
  if (!supplied && p.nativeArgumentNames !== undefined) return fail('ARGUMENT_NAMES');
  const expectedInputs = supplied ? Array.from({ length: Number(p.nativeArgumentCount) }, (_, index) => `arg-${index}`) : overload.parameters.map(parameter => parameter.id);
  const valueInputs = data.inputs.filter(pin => pin.type !== 'execution');
  if (valueInputs.some(pin => pin.type === 'unit_invocation')) return fail('ARGUMENT_PORTS');
  if (JSON.stringify(valueInputs.map(pin => pin.id)) !== JSON.stringify(expectedInputs)
    || !supplied && valueInputs.some((pin, index) => pin.type !== overload.parameters[index].type)) return fail('ARGUMENT_PORTS');
  const returns = overloadReturnParameters(overload), valueOutputs = data.outputs.filter(pin => pin.type !== 'execution');
  const expectedOutputs = placement === 'unit-operand' ? [['unit_out', 'unit_invocation']] : returns.map(parameter => [parameter.id, parameter.type]);
  if (JSON.stringify(valueOutputs.map(pin => [pin.id, pin.type])) !== JSON.stringify(expectedOutputs)
    || placement === 'unit-operand' && (!editing && returns.length || valueOutputs.some(pin => pin.typeRef))) return fail('RESULT_PORTS');
  const execInputs = data.inputs.filter(pin => pin.type === 'execution'), execOutputs = data.outputs.filter(pin => pin.type === 'execution');
  if (placement !== 'statement' ? execInputs.length || execOutputs.length || valueOutputs.length !== 1
    : JSON.stringify(execInputs.map(pin => pin.id)) !== JSON.stringify(['exec_in']) || JSON.stringify(execOutputs.map(pin => pin.id)) !== JSON.stringify(['exec_out'])) return fail('PLACEMENT_PORTS');
  if (JSON.stringify(data.inputs.map(pin => pin.id)) !== JSON.stringify([...(placement === 'statement' ? ['exec_in'] : []), ...expectedInputs])
    || JSON.stringify(data.outputs.map(pin => pin.id)) !== JSON.stringify([...(placement === 'statement' ? ['exec_out'] : []), ...(placement === 'unit-operand' ? ['unit_out'] : returns.map(parameter => parameter.id))])) return fail('PLACEMENT_PORTS');
  const incoming = doc.edges.filter(edge => edge.target === nodeId && edge.data?.pinType !== 'execution');
  const inline = data.inlineValues ?? {};
  if (Object.keys(inline).some(key => !valueInputs.some(pin => pin.id === key))) return fail('HIDDEN_ARGUMENT');
  const args = valueInputs.flatMap(pin => {
    const matches = incoming.filter(edge => edge.targetHandle === pin.id), edge = matches[0];
    if (Object.hasOwn(inline, pin.id)) {
      const value = inline[pin.id];
      if (!['javascript', 'python', 'go'].includes(language) || matches.length || !['boolean', 'string', 'number'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value)) return fail('INLINE_ARGUMENT');
      return [];
    }
    const source = edge && doc.nodes.find(candidate => candidate.id === edge.source)?.data.outputs.find(output => output.id === edge.sourceHandle);
    const generic = ['javascript', 'python', 'go'].includes(language);
    if (matches.length !== 1 || !source || source.type === 'execution' || source.type === 'unit_invocation'
      || edge.data?.pinType !== source.type && !(generic && edge.data?.pinType === 'data_any')
      || generic && !pinsAreCompatible(source.type, pin.type, source.typeRef, pin.typeRef)) return fail('ARGUMENT_WIRING');
    return [edge];
  });
  if (incoming.length !== args.length) return fail('ARGUMENT_WIRING');
  if (placement !== 'statement' && doc.edges.filter(edge => edge.source === nodeId && edge.data?.pinType !== 'execution').some(edge => {
    const port = valueOutputs.find(port => port.id === edge.sourceHandle);
    return !port || edge.data?.pinType !== port.type && !(['javascript', 'python', 'go'].includes(language) && edge.data?.pinType === 'data_any');
  })) return fail('RESULT_WIRING');
  if (placement !== 'statement' && doc.edges.some(edge => (edge.target === nodeId || edge.source === nodeId) && edge.data?.pinType === 'execution')
    || placement === 'statement' && doc.edges.some(edge => edge.source === nodeId && edge.data?.pinType !== 'execution')) return fail('PLACEMENT_WIRING');
  return Object.freeze({ definition, definitionTabId, function: fn, overload, ...(parameters ? { parameters: Object.freeze([...parameters]) } : {}), args: Object.freeze(args) });
}

/** Reviewed unique scalar functions in their actual native module/class. Every
 * argument still needs the caller's native expression/assignment analysis. */
export function readDirectScalarCall(doc: GraphDocument, nodeId: string, language: NativeScalarLanguage | 'csharp', environment: NativeCallEnvironment | undefined, placement: NativeCallPlacement = 'expression', editing = false): Readonly<DirectScalarCall> {
  const target = readVisibleCallTarget(doc, nodeId, language, environment, placement, editing);
  const fail = (code: string): never => { throw new NativeScalarCallFailure(code, nodeId); };
  const node = doc.nodes.find(node => node.id === nodeId)!, p = target.definition.data.properties ?? {}, parameters = target.parameters;
  if (!parameters || p.nativeSignatureLanguage !== language || target.function.overloads.length !== 1
    || target.function.binding !== (language === 'csharp' ? 'static' : 'module') || target.function.flags?.async || target.function.flags?.generator
    || target.function.flags?.abstract || target.function.flags?.virtual || target.function.flags?.override
    || p.isAsync || p.isGenerator || p.isAbstract || p.isVirtual || p.isOverride || p.role && p.role !== 'function'
    || language !== 'csharp' && node.data.properties?.nativeArgumentCount !== undefined || Object.keys(node.data.inlineValues ?? {}).length) return fail('SCALAR_CONTEXT');
  if (environment?.shadowedNames?.some(name => (language === 'csharp' ? name.replace(/^@/, '') : name) === (language === 'csharp' ? target.function.name.replace(/^@/, '') : target.function.name))) return fail('CALLEE_SHADOWED');
  if (language === 'csharp') {
    const classes = environment!.documents[target.definitionTabId].nodes.filter(node => node.data.kindId === 'class_define'
      && (node.data.properties?.classId ?? node.data.properties?.symbolId) === target.function.classId);
    if (p.isStatic !== true || !target.function.classId || classes.length !== 1) return fail('CSHARP_CLASS_OWNER');
  }
  const nativeReturnType = String(p.nativeReturnType), unit = language === 'rust' ? '()' : 'void';
  const pin = (type: string) => language === 'csharp' ? CSHARP_SCALAR_PINS[type as keyof typeof CSHARP_SCALAR_PINS] : nativeScalarSignaturePin(type, language);
  if (parameters.some((parameter, index) => !parameter.nativeType || pin(parameter.nativeType) !== target.overload.parameters[index].type)
    || nativeReturnType !== unit && !pin(nativeReturnType) || target.overload.returnType !== (nativeReturnType === unit ? 'void' : pin(nativeReturnType))
    || placement === 'expression' && nativeReturnType === unit
    || placement === 'unit-operand' && !editing && nativeReturnType !== unit
    || JSON.stringify(node.data.outputs.filter(port => port.type !== 'execution').map(port => [port.id, port.type])) !== JSON.stringify(placement === 'unit-operand' ? [['unit_out', 'unit_invocation']] : nativeReturnType === unit ? [] : [['return_val', pin(nativeReturnType)]])) return fail('SCALAR_TYPES');
  const targetEntry = environment!.documents[target.overload.graphTabId ?? target.function.id].nodes.find(candidate => candidate.data.kindId === 'function_entry');
  if (targetEntry?.data.properties?.nativeSignatureLanguage !== language) return fail('BODY');
  const entry = doc.nodes.find(candidate => candidate.data.kindId === 'function_entry'), callerId = entry?.data.graphBinding?.symbolId;
  const caller = environment!.functions.find(fn => fn.id === callerId), callerOverload = caller?.overloads.find(overload => overload.id === entry?.data.graphBinding?.overloadId);
  const callerBodyId = callerOverload?.graphTabId ?? caller?.id;
  const actualCallerBody = callerBodyId ? environment!.documents[callerBodyId] : undefined;
  // The native reader may remove proven decorative comments from a read-only
  // view. Its executable nodes and complete edge array must still be the actual
  // caller document; no replaced or omitted executable content is accepted.
  const executableNodes = actualCallerBody?.nodes.filter(candidate => candidate.type !== 'vvs_comment_node');
  const sameCaller = actualCallerBody === doc || !!actualCallerBody && !!executableNodes && actualCallerBody.edges === doc.edges
    && executableNodes.length === doc.nodes.length && executableNodes.every((candidate, index) => candidate === doc.nodes[index])
    && actualCallerBody.nodes.filter(candidate => candidate.type === 'vvs_comment_node').every(comment => comment.data.kindId === undefined
      && !comment.data.graphBinding && !comment.data.inputs.length && !comment.data.outputs.length && !Object.keys(comment.data.inlineValues ?? {}).length
      && !actualCallerBody.edges.some(edge => edge.source === comment.id || edge.target === comment.id));
  const callerDefinitions = Object.entries(environment!.documents).flatMap(([homeId, home]) => home.nodes
    .filter(candidate => candidate.data.kindId === 'function_implement' && candidate.data.graphBinding?.symbolId === callerId && candidate.data.graphBinding?.overloadId === callerOverload?.id)
    .map(definition => ({ homeId, definition })));
  if (!entry || entry.data.properties?.nativeSignatureLanguage !== language || !caller || !callerBodyId || !sameCaller
    || callerDefinitions.length !== 1 || callerDefinitions[0].homeId !== target.definitionTabId || caller.classId !== target.function.classId
    || callerDefinitions[0].definition.data.properties?.nativeSignatureLanguage !== language) return fail('CALLER_OWNER');
  if (language === 'cpp' && caller.id !== target.function.id) {
    const home = environment!.documents[target.definitionTabId], reachable = new Set<string>([target.definition.id]), pending = [target.definition.id];
    while (pending.length && reachable.size <= 4096) {
      const id = pending.shift()!;
      for (const edge of home.edges.filter(edge => edge.source === id && edge.data?.pinType === 'execution')) if (!reachable.has(edge.target)) { reachable.add(edge.target); pending.push(edge.target); }
    }
    if (!reachable.has(callerDefinitions[0].definition.id)) return fail('CPP_DECLARATION_ORDER');
  }
  const supplied = node.data.properties?.nativeArgumentCount;
  const slots = supplied === undefined ? { slots: parameters.map((_, index) => index) }
    : resolveNativeCallArgumentSlots(parameters, Number(supplied), node.data.properties?.nativeArgumentNames, language);
  if ('problem' in slots) return fail('ARGUMENT_BINDING');
  return Object.freeze({ ...target, parameters, nativeReturnType, argumentParameters: Object.freeze(slots.slots.map(slot => parameters[slot])) });
}
