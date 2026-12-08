import type { GraphDocument } from './symbols';
import type { NativeScalarLanguage } from './nativeScalarContracts';
import { nativeScalarSignaturePin, type NativeScalarFunctionSignature } from './nativeScalarSignatures';
import { nativeScalarLocalBinding, NativeScalarLocalFailure, type NativeScalarLocalBinding } from './nativeScalarLocalBindings';
import { analyzeNativeRuntimeGraph, type NativeRuntimeGraphContext } from './nativeRuntimeGraphs';
import { analyzeNativeConstantGraph } from './nativeConstantGraphs';
import { nativeScalarDeclarationGroup } from './nativeScalarDeclarationGroups';
import { fixedNativeRustInitializer } from './nativeInferredExpressions';
import { readDirectScalarCall } from './nativeScalarCalls';
import { readNativeUnitReturnInvocation } from './nativeUnitInvocation';

export interface NativeLocalBodyAnalysis {
  readonly statementIds: readonly string[];
  readonly locals: readonly Readonly<NativeScalarLocalBinding>[];
  readonly valueType?: string;
  readonly statementContexts?: Readonly<Record<string, readonly Readonly<NativeScalarLocalBinding>[]>>;
  readonly controlTree?: readonly NativeLocalControlStatement[];
}

/** Visible graph structure only; no source inventory or stored code substitutes
 * for execution edges, lexical scope nodes or expression operands. */
export type NativeLocalControlStatement = Readonly<
  { kind: 'statement'; nodeId: string }
  | { kind: 'scope'; nodeId: string; style: 'block' | 'suite' | 'embedded'; tail: boolean; body: readonly NativeLocalControlStatement[] }
  | { kind: 'branch'; nodeId: string; style: 'statement' | 'rust-tail'; thenBody: readonly NativeLocalControlStatement[]; elseBody?: readonly NativeLocalControlStatement[] }
>;

/** Editing inspects ownership without certifying body semantics. Strict generation
 * always uses analyzeNativeLocalFunctionBody below. */
export function inspectNativeLocalFunctionFlow(doc: GraphDocument, language: NativeScalarLanguage, context: NativeRuntimeGraphContext, signature: NativeScalarFunctionSignature): Readonly<NativeLocalBodyAnalysis> {
  return readNativeLocalFunctionBody(doc, language, context, signature, true);
}

/** Called after definition/header/entry ownership checks; every local expression sees its actual flow position. */
export function analyzeNativeLocalFunctionBody(doc: GraphDocument, language: NativeScalarLanguage, context: NativeRuntimeGraphContext, signature: NativeScalarFunctionSignature): Readonly<NativeLocalBodyAnalysis> {
  return readNativeLocalFunctionBody(doc, language, context, signature, false);
}

/** Reconstruct actual nested native control ownership for strict generation;
 * editing may retain invalid value semantics without granting admission. */
export function readNativeControlFunctionBody(doc: GraphDocument, language: NativeScalarLanguage, context: NativeRuntimeGraphContext, signature: NativeScalarFunctionSignature, editing = false): Readonly<NativeLocalBodyAnalysis> {
  return readNativeLocalFunctionBody(doc, language, context, signature, editing, true);
}

function readNativeLocalFunctionBody(doc: GraphDocument, language: NativeScalarLanguage, context: NativeRuntimeGraphContext, signature: NativeScalarFunctionSignature, editing: boolean, controls = false): Readonly<NativeLocalBodyAnalysis> {
  const fail = (code: string, id: string): never => { throw new NativeScalarLocalFailure(code, id); };
  const nodes = new Map(doc.nodes.map(node => [node.id, node]));
  const execution = doc.edges.filter(edge => edge.data?.pinType === 'execution');
  const used = new Set([context.entryId]), statements: string[] = [], allLocals: Readonly<NativeScalarLocalBinding>[] = [];
  let visible = new Map<string, Readonly<NativeScalarLocalBinding>>();
  let scopeNames = new Set(context.parameters.map(parameter => parameter.name));
  let scopeOwnerId: string | undefined;
  const statementContexts: Record<string, readonly Readonly<NativeScalarLocalBinding>[]> = Object.create(null);
  const validateCallOccurrences = () => {
    for (const call of doc.nodes.filter(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement === 'expression')) {
      const consumers = doc.edges.filter(edge => edge.source === call.id && edge.data?.pinType !== 'execution');
      if (consumers.length !== 1 || consumers[0].sourceHandle !== 'return_val') fail('CALL_OCCURRENCE_OWNER', call.id);
    }
  };
  const declaredIds = new Set<string>(), parameterNames = new Set(context.parameters.map(parameter => parameter.name));
  const dynamic = (id: string, active = new Set<string>()): boolean => {
    if (active.size > 128 || active.has(id)) return fail('EXPRESSION_CYCLE', id);
    if (id === context.entryId || ['variable_get', 'vvs.project.call_function'].includes(String(nodes.get(id)?.data.kindId))) return true;
    active.add(id);
    try { return doc.edges.filter(edge => edge.target === id && edge.data?.pinType !== 'execution').some(edge => dynamic(edge.source, active)); }
    finally { active.delete(id); }
  };
  // Only an editor may retain invalid expression semantics. It still proves
  // every operand's actual role, source port, scope and ownership; no index or
  // stored expression body substitutes for the saved graph.
  let visits = 0;
  const inspectValue = (id: string, handle: string, active = new Set<string>()) => {
    if (++visits > 8192 || active.size > 128 || active.has(id)) return fail('EXPRESSION_CYCLE', id);
    const node = nodes.get(id);
    if (!node) return fail('VALUE_OWNER', id);
    const data = node.data, p = data.properties ?? {};
    if (id === context.entryId) {
      const parameter = context.parameters.find(parameter => parameter.id === handle);
      if (!parameter || visible.has(parameter.name)) return fail('PARAMETER_VALUE', id);
      return;
    }
    if (Object.keys(data.inlineValues ?? {}).length) return fail('INLINE_VALUE', id);
    if (data.kindId === 'variable_get') {
      const binding = [...visible.values()].find(binding => binding.id === data.graphBinding?.symbolId);
      if (!binding || data.graphBinding?.kind !== 'variable_ref' || p.symbolId !== binding.id || p.variableName !== binding.name
        || handle !== 'val' || data.inputs.length || data.outputs.length !== 1
        || data.outputs[0].id !== 'val' || data.outputs[0].type !== nativeScalarSignaturePin(binding.nativeType, language)) return fail('REFERENCE_OWNER', id);
      used.add(id); return;
    }
    if (data.kindId === 'vvs.project.call_function') {
      if (handle !== 'return_val') return fail('CALL_VALUE_HANDLE', id);
      const call = readDirectScalarCall(doc, id, language, context.callEnvironment && { ...context.callEnvironment, shadowedNames: [...parameterNames, ...visible.keys()] });
      active.add(id);
      try { for (const edge of call.args) inspectValue(edge.source, edge.sourceHandle ?? '', active); }
      finally { active.delete(id); }
      used.add(id); return;
    }
    if (!['expr_native_literal', 'expr_native_operator'].includes(String(data.kindId)) || handle !== 'result'
      || data.graphBinding || p.nativeLanguage !== language || data.outputs.length !== 1 || data.outputs[0].id !== 'result'
      || data.inputs.some(port => port.type === 'execution')
      || new Set(data.inputs.map(port => port.id)).size !== data.inputs.length) return fail('EXPRESSION_OWNER', id);
    const incoming = doc.edges.filter(edge => edge.target === id);
    if (incoming.length !== data.inputs.length) return fail('VALUE_WIRING', id);
    active.add(id);
    try {
      for (const port of data.inputs) {
        const edges = incoming.filter(edge => edge.targetHandle === port.id);
        if (edges.length !== 1 || edges[0].data?.pinType === 'execution') return fail('VALUE_WIRING', id);
        inspectValue(edges[0].source, edges[0].sourceHandle ?? '', active);
      }
    } finally { active.delete(id); }
    used.add(id);
  };
  const expression = (statementId: string, handle: string, type: string, inferred = false): string => {
    const values = doc.edges.filter(edge => edge.target === statementId && edge.targetHandle === handle);
    if (values.length !== 1) return fail('VALUE_WIRING', statementId);
    const edge = values[0], source = nodes.get(edge.source);
    const pin = source?.data.outputs.find(port => port.id === edge.sourceHandle);
    if (!pin || edge.data?.pinType !== pin.type || !editing && pin.type !== nativeScalarSignaturePin(type, language)) return fail('VALUE_PORT', statementId);
    if (editing) { inspectValue(edge.source, edge.sourceHandle ?? ''); return type; }
    if (edge.source === context.entryId) {
      const parameter = context.parameters.find(parameter => parameter.id === edge.sourceHandle);
      if (!parameter || parameter.nativeType !== type || visible.has(parameter.name)) return fail('PARAMETER_VALUE', statementId);
      return parameter.nativeType;
    }
    if (edge.sourceHandle !== (source!.data.kindId === 'variable_get' ? 'val' : source!.data.kindId === 'vvs.project.call_function' ? 'return_val' : 'result')) return fail('VALUE_HANDLE', statementId);
    const runtime = dynamic(edge.source);
    const analysis = runtime
      ? analyzeNativeRuntimeGraph(doc, edge.source, language, { ...context, returnType: type, inferInitializer: inferred, locals: [...visible.values()] })
      : analyzeNativeConstantGraph(doc, edge.source, language, inferred ? undefined : type);
    if (inferred && language === 'rust' && 'tree' in analysis && !fixedNativeRustInitializer(analysis.tree)) return fail('INFERENCE_CONSTRAINTS_REQUIRED', statementId);
    for (const id of analysis.nodeIds) used.add(id);
    const actualType = 'fact' in analysis ? analysis.fact.nativeType : analysis.nativeType;
    if (actualType !== type) return fail('ASSIGNED_TYPE_CONTEXT', statementId);
    const statement = nodes.get(statementId)!;
    if (language === 'gdscript' && statement.data.kindId === 'var_define' && statement.data.properties?.nativeMutable === false && runtime) return fail('CONSTANT_BINDING_CONTEXT', statementId);
    return actualType;
  };
  const unit = signature.nativeReturnType === (language === 'rust' ? '()' : 'void');
  let previous = context.entryId, returned = false, valueType: string | undefined;
  const statementCall = (node: GraphDocument['nodes'][number]) => {
    const call = readDirectScalarCall(doc, node.id, language, context.callEnvironment && { ...context.callEnvironment, shadowedNames: [...parameterNames, ...visible.keys()] }, 'statement');
    const p = node.data.properties ?? {};
    if (p.nativeInvocationStyle !== undefined || p.nativeInvocationVersion !== undefined) {
      if (language !== 'rust' || p.nativeCallLanguage !== language || p.nativeInvocationStyle !== 'rust-unit-tail'
        || p.nativeInvocationVersion !== 1 || call.nativeReturnType !== '()'
        || execution.some(edge => edge.source === node.id)) return fail('UNIT_TAIL_CONTEXT', node.id);
    }
    for (const parameter of call.parameters) expression(node.id, parameter.id, parameter.nativeType!);
  };
  const unitReturn = (node: GraphDocument['nodes'][number]) => {
    const call = readNativeUnitReturnInvocation(doc, node.id, language,
      context.callEnvironment && { ...context.callEnvironment, shadowedNames: [...parameterNames, ...visible.keys()] }, signature.nativeReturnType, editing);
    for (const parameter of call.parameters) expression(call.callId, parameter.id, parameter.nativeType!);
    used.add(call.callId);
    if (call.conversionId) used.add(call.conversionId);
  };
  const parameterAssignment = (node: GraphDocument['nodes'][number]) => {
    const data = node.data, p = data.properties ?? {}, ref = data.graphBinding;
    const parameter = context.parameters.find(parameter => parameter.id === ref?.parameterId);
    const overloadId = nodes.get(context.entryId)?.data.graphBinding?.overloadId;
    if (!parameter || !overloadId || ref?.kind !== 'parameter_ref' || ref.symbolId !== context.symbolId || ref.overloadId !== overloadId
      || p.functionId !== context.symbolId || p.overloadId !== overloadId || p.parameterId !== parameter.id || p.parameterName !== parameter.name
      || p.nativeParameterLanguage !== language || p.nativeType !== parameter.nativeType || p.nativeMutable !== parameter.mutable
      || p.assignmentOperator !== '=' || p.prefix !== undefined && p.prefix !== false || visible.has(parameter.name) || !editing && !parameter.mutable) return fail('PARAMETER_ASSIGNMENT_OWNER', node.id);
    const values = doc.edges.filter(edge => edge.target === node.id && edge.data?.pinType !== 'execution');
    if (JSON.stringify(data.inputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_in', 'execution'], ['val', nativeScalarSignaturePin(parameter.nativeType, language)]])
      || JSON.stringify(data.outputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_out', 'execution']])
      || values.length !== 1 && !(editing && values.length === 0) || values.some(edge => edge.targetHandle !== 'val')) return fail('PARAMETER_ASSIGNMENT_PORTS', node.id);
    // An owned draft may have no RHS yet. Header edits project the actual slot
    // while retaining its missing wire; strict generation still requires one.
    if (values.length) expression(node.id, 'val', parameter.nativeType);
  };
  const registerDeclaration = (node: GraphDocument['nodes'][number], groupId?: string) => {
    const binding = nativeScalarLocalBinding(node, language, context.symbolId);
    if (binding.scopeOwnerId !== scopeOwnerId) return fail('DECLARATION_SCOPE_OWNER', node.id);
    const duplicate = controls ? language === 'cpp' ? scopeNames.has(binding.name) : language === 'gdscript' && (visible.has(binding.name) || parameterNames.has(binding.name))
      : language !== 'rust' && (visible.has(binding.name) || parameterNames.has(binding.name));
    if (node.data.properties?.groupOwnerId !== groupId || declaredIds.has(binding.id) || duplicate) return fail('DECLARATION_IDENTITY', node.id);
    const values = doc.edges.filter(edge => edge.target === node.id && edge.data?.pinType !== 'execution');
    if (values.length !== 1 || values[0].targetHandle !== 'value') return fail('DECLARATION_VALUE', node.id);
    if (binding.inferenceMode === 'gdscript-inferred' && !binding.mutable) return fail('INFERRED_CONSTANT_CONTEXT', node.id);
    if (language === 'cpp') {
      // A C++ declarator introduces its name before its initializer. An edge
      // to an outer same-spelled binding would print as a self-read instead.
      const active = new Set<string>();
      let visits = 0;
      const checkInitializer = (id: string, handle: string): void => {
        if (++visits > 8192 || active.size > 128 || active.has(id)) return fail('EXPRESSION_CYCLE', id);
        if (id === context.entryId) {
          if (context.parameters.find(parameter => parameter.id === handle)?.name === binding.name) fail('SELF_INITIALIZER_CONTEXT', node.id);
          return;
        }
        const current = nodes.get(id);
        if (current?.data.kindId === 'variable_get' && current.data.properties?.variableName === binding.name) fail('SELF_INITIALIZER_CONTEXT', node.id);
        if (current?.data.kindId === 'vvs.project.call_function' && current.data.properties?.functionName === binding.name) fail('SELF_INITIALIZER_CONTEXT', node.id);
        active.add(id);
        try { for (const edge of doc.edges.filter(edge => edge.target === id && edge.data?.pinType !== 'execution')) checkInitializer(edge.source, edge.sourceHandle ?? ''); }
        finally { active.delete(id); }
      };
      checkInitializer(values[0].source, values[0].sourceHandle ?? '');
    }
    expression(node.id, 'value', binding.nativeType, !!binding.inferenceMode);
    visible.set(binding.name, binding); scopeNames.add(binding.name); declaredIds.add(binding.id); allLocals.push(binding);
  };
  if (controls) {
    const consumed = new Set<string>();
    const ports = (node: GraphDocument['nodes'][number], inputs: unknown[][], outputs: unknown[][], code: string) => {
      if (JSON.stringify(node.data.inputs.map(port => [port.id, port.type])) !== JSON.stringify(inputs)
        || JSON.stringify(node.data.outputs.map(port => [port.id, port.type])) !== JSON.stringify(outputs)
        || node.data.graphBinding || Object.keys(node.data.inlineValues ?? {}).length) fail(code, node.id);
    };
    const nextNode = (source: string, handle: string): GraphDocument['nodes'][number] | undefined => {
      const edges = execution.filter(edge => edge.source === source && edge.sourceHandle === handle);
      if (!edges.length) return;
      if (edges.length !== 1 || edges[0].targetHandle !== 'exec_in') return fail('CONTROL_FLOW', source);
      const edge = edges[0], node = nodes.get(edge.target);
      if (!node || used.has(node.id) || execution.filter(other => other.target === node.id).length !== 1) return fail('CONTROL_FLOW_TARGET', edge.target);
      consumed.add(edge.id);
      return node;
    };
    const remember = (node: GraphDocument['nodes'][number]) => {
      if (used.has(node.id)) fail('CONTROL_REUSED_STATEMENT', node.id);
      used.add(node.id); statements.push(node.id);
      statementContexts[node.id] = Object.freeze([...visible.values()]);
      if (Object.keys(node.data.inlineValues ?? {}).length) fail('INLINE_VALUE', node.id);
    };
    const hasContinuation = (id: string) => execution.some(edge => edge.source === id && edge.sourceHandle === 'exec_out');
    type Region = { tree: readonly NativeLocalControlStatement[]; terminal: boolean };
    const walk = (source: string, handle: string, tailContext: boolean, depth = 0, scopeRole?: 'arm'): Region => {
      if (depth > 128) return fail('CONTROL_BUDGET', source);
      const tree: NativeLocalControlStatement[] = [];
      let terminal = false, previous = source, output = handle;
      for (let count = 0; count <= doc.nodes.length; count++) {
        const node = nextNode(previous, output);
        if (!node) break;
        remember(node);
        const data = node.data, p = data.properties ?? {};
        const valueEdges = doc.edges.filter(edge => edge.target === node.id && edge.data?.pinType !== 'execution');
        if (data.kindId === 'native_scope') {
          const style = p.nativeScopeStyle, tail = p.nativeScopeTail === true;
          if (p.nativeControlLanguage !== language || p.nativeOwnerId !== context.symbolId
            || p.nativeScopeTail !== undefined && typeof p.nativeScopeTail !== 'boolean'
            || !(language === 'gdscript' ? style === 'suite' : style === 'block' || language === 'cpp' && style === 'embedded')
            || (language === 'gdscript' || style === 'embedded') && scopeRole !== 'arm'
            || tail && (language !== 'rust' || !tailContext || hasContinuation(node.id)) || valueEdges.length) return fail('CONTROL_SCOPE_CONTEXT', node.id);
          ports(node, [['exec_in', 'execution']], [['body_exec', 'execution'], ['exec_out', 'execution']], 'CONTROL_SCOPE_PORTS');
          const outer = visible, outerNames = scopeNames, outerScope = scopeOwnerId;
          if (style !== 'embedded') { visible = new Map(visible); scopeNames = new Set(); scopeOwnerId = node.id; }
          let body: Region;
          try { body = walk(node.id, 'body_exec', tail, depth + 1); }
          finally { visible = outer; scopeNames = outerNames; scopeOwnerId = outerScope; }
          if (language === 'gdscript' && !body.tree.length || style === 'embedded' && (body.tree.length !== 1 || body.tree[0].kind !== 'statement'
            || !['flow_return', 'variable_set', 'parameter_set', 'native_empty'].includes(String(nodes.get(body.tree[0].nodeId)?.data.kindId)))) return fail('CONTROL_SCOPE_BODY', node.id);
          terminal = body.terminal;
          if (tail && !unit && !terminal) return fail('CONTROL_TAIL_VALUE', node.id);
          tree.push(Object.freeze({ kind: 'scope', nodeId: node.id, style: style as 'block' | 'suite' | 'embedded', tail, body: body.tree }));
        } else if (data.kindId === 'flow_branch') {
          if (p.nativeControlLanguage !== language || p.nativeOwnerId !== context.symbolId
            || !['statement', 'rust-tail'].includes(String(p.nativeControlStyle)) || typeof p.nativeHasAlternative !== 'boolean'
            || p.nativeControlStyle === 'rust-tail' && (language !== 'rust' || !tailContext || hasContinuation(node.id))) return fail('CONTROL_BRANCH_CONTEXT', node.id);
          ports(node, [['exec_in', 'execution'], ['condition', 'data_boolean']], [['true_exec', 'execution'], ['false_exec', 'execution'], ['exec_out', 'execution']], 'CONTROL_BRANCH_PORTS');
          if (valueEdges.length !== 1 || valueEdges[0].targetHandle !== 'condition') return fail('CONTROL_CONDITION_VALUE', node.id);
          expression(node.id, 'condition', 'bool');
          const left = execution.filter(edge => edge.source === node.id && edge.sourceHandle === 'true_exec');
          const right = execution.filter(edge => edge.source === node.id && edge.sourceHandle === 'false_exec');
          if (left.length !== 1 || nodes.get(left[0].target)?.data.kindId !== 'native_scope' || right.length !== (p.nativeHasAlternative ? 1 : 0)
            || right.length && !['native_scope', 'flow_branch'].includes(String(nodes.get(right[0].target)?.data.kindId))) return fail('CONTROL_BRANCH_ARMS', node.id);
          const nativeTail = p.nativeControlStyle === 'rust-tail';
          for (const edge of [...left, ...right]) {
            const arm = nodes.get(edge.target)!;
            if (arm.data.kindId === 'native_scope' && language === 'rust' && (arm.data.properties?.nativeScopeTail === true) !== nativeTail) return fail('CONTROL_ARM_TAIL', arm.id);
          }
          const thenBody = walk(node.id, 'true_exec', nativeTail, depth + 1, 'arm');
          const elseBody = p.nativeHasAlternative ? walk(node.id, 'false_exec', nativeTail, depth + 1, 'arm') : undefined;
          if (thenBody.tree.length !== 1 || elseBody && elseBody.tree.length !== 1) return fail('CONTROL_ARM_OWNERSHIP', node.id);
          terminal = !!elseBody && thenBody.terminal && elseBody.terminal;
          if (nativeTail && !unit && !terminal) return fail('CONTROL_TAIL_VALUE', node.id);
          tree.push(Object.freeze({ kind: 'branch', nodeId: node.id, style: p.nativeControlStyle as 'statement' | 'rust-tail', thenBody: thenBody.tree, ...(elseBody ? { elseBody: elseBody.tree } : {}) }));
        } else {
          if (data.kindId === 'native_declaration_group') {
            const group = nativeScalarDeclarationGroup(doc, node.id, language, context.symbolId);
            for (const child of group.declarations) {
              remember(child); registerDeclaration(child, node.id);
              const edge = execution.find(edge => edge.target === child.id)!;
              consumed.add(edge.id);
            }
          } else if (data.kindId === 'var_define') registerDeclaration(node);
          else if (data.kindId === 'variable_set') {
            const binding = [...visible.values()].find(binding => binding.id === data.graphBinding?.symbolId);
            if (!binding || !editing && !binding.mutable || data.graphBinding?.kind !== 'variable_ref' || p.symbolId !== binding.id || p.variableName !== binding.name || p.assignmentOperator !== '=') return fail('ASSIGNMENT_OWNER', node.id);
            if (JSON.stringify(data.inputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_in', 'execution'], ['val', nativeScalarSignaturePin(binding.nativeType, language)]])
              || JSON.stringify(data.outputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_out', 'execution']]) || valueEdges.length !== 1 || valueEdges[0].targetHandle !== 'val') return fail('ASSIGNMENT_PORTS', node.id);
            expression(node.id, 'val', binding.nativeType);
          } else if (data.kindId === 'parameter_set') parameterAssignment(node);
          else if (data.kindId === 'vvs.project.call_function') statementCall(node);
          else if (data.kindId === 'flow_return') {
            const style = p.nativeReturnStyle;
            if (p.nativeReturnLanguage !== language || !['explicit', 'rust-tail'].includes(String(style))
              || style === 'rust-tail' && (language !== 'rust' || unit || !tailContext)) return fail('CONTROL_RETURN_CONTEXT', node.id);
            if (p.nativeInvocationVersion !== undefined || data.inputs.some(pin => pin.type === 'unit_invocation')) unitReturn(node);
            else {
              ports(node, [['exec_in', 'execution'], ...(!unit ? [['val', nativeScalarSignaturePin(signature.nativeReturnType, language)]] : [])], [], 'RETURN_PORTS');
              if (valueEdges.length !== (unit ? 0 : 1) || !unit && valueEdges[0].targetHandle !== 'val') return fail('RETURN_PORTS', node.id);
              if (!unit) { const actual = expression(node.id, 'val', signature.nativeReturnType); if (!editing) valueType = actual; }
            }
            terminal = true;
          } else if (data.kindId === 'source_pass' || data.kindId === 'native_empty') {
            if (data.kindId === 'source_pass' ? language !== 'gdscript' || p.sourcePassLanguage !== language
              : language !== 'cpp' || p.nativeControlLanguage !== language || p.nativeOwnerId !== context.symbolId) return fail('CONTROL_EMPTY_CONTEXT', node.id);
            ports(node, [['exec_in', 'execution']], [['exec_out', 'execution']], 'CONTROL_EMPTY_PORTS');
            if (valueEdges.length) return fail('CONTROL_EMPTY_VALUE', node.id);
          } else return fail('STATEMENT_KIND', node.id);
          tree.push(Object.freeze({ kind: 'statement', nodeId: node.id }));
        }
        if (terminal) {
          if (execution.some(edge => edge.source === node.id && edge.sourceHandle === 'exec_out')) return fail('CONTROL_UNREACHABLE', node.id);
          break;
        }
        previous = node.id; output = 'exec_out';
      }
      return { tree: Object.freeze(tree), terminal };
    };
    const body = walk(context.entryId, 'exec_out', language === 'rust');
    if (!body.terminal && !unit || language === 'gdscript' && !body.tree.length || execution.some(edge => !consumed.has(edge.id)) || doc.nodes.some(node => !used.has(node.id))) return fail('CONTROL_BODY_OWNERSHIP', context.entryId);
    for (const edge of doc.edges) {
      const source = nodes.get(edge.source), target = nodes.get(edge.target);
      if (!source || !target || edge.target === context.entryId || !used.has(edge.source) || !used.has(edge.target)
        || !source.data.outputs.some(pin => pin.id === edge.sourceHandle && pin.type === edge.data?.pinType)
        || !target.data.inputs.some(pin => pin.id === edge.targetHandle)) return fail('EDGE_PORT', edge.target);
    }
    validateCallOccurrences();
    return Object.freeze({ statementIds: Object.freeze(statements), locals: Object.freeze(allLocals), statementContexts: Object.freeze(statementContexts), controlTree: body.tree, ...(valueType ? { valueType } : {}) });
  }
  for (let count = 0; count <= doc.nodes.length; count++) {
    const next = execution.filter(edge => edge.source === previous && edge.sourceHandle === 'exec_out');
    if (!next.length && unit && statements.length) break;
    if (next.length !== 1 || next[0].sourceHandle !== 'exec_out' || next[0].targetHandle !== 'exec_in') return fail('FLOW', previous);
    const node = nodes.get(next[0].target);
    if (!node || used.has(node.id) || execution.filter(edge => edge.target === node.id).length !== 1) return fail('FLOW_TARGET', next[0].target);
    const data = node.data, p = data.properties ?? {};
    if (Object.keys(data.inlineValues ?? {}).length) return fail('INLINE_VALUE', node.id);
    const valueEdges = doc.edges.filter(edge => edge.target === node.id && edge.data?.pinType !== 'execution');
    if (data.kindId === 'source_pass') {
      if (language !== 'gdscript' || p.sourcePassLanguage !== undefined && p.sourcePassLanguage !== language || data.graphBinding || valueEdges.length
        || JSON.stringify(data.inputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_in', 'execution']])
        || JSON.stringify(data.outputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_out', 'execution']])) return fail('PASS_PORTS', node.id);
    } else if (data.kindId === 'native_declaration_group') {
      const group = nativeScalarDeclarationGroup(doc, node.id, language, context.symbolId);
      used.add(node.id); statements.push(node.id);
      for (const child of group.declarations) {
        if (used.has(child.id)) return fail('GROUP_FLOW', child.id);
        registerDeclaration(child, node.id); used.add(child.id); statements.push(child.id);
      }
    } else if (data.kindId === 'var_define') {
      registerDeclaration(node);
    } else if (data.kindId === 'variable_set') {
      const binding = [...visible.values()].find(binding => binding.id === data.graphBinding?.symbolId);
      if (!binding || !editing && !binding.mutable || data.graphBinding?.kind !== 'variable_ref' || p.symbolId !== binding.id || p.variableName !== binding.name || p.assignmentOperator !== '=') return fail('ASSIGNMENT_OWNER', node.id);
      if (JSON.stringify(data.inputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_in', 'execution'], ['val', nativeScalarSignaturePin(binding.nativeType, language)]])
        || JSON.stringify(data.outputs.map(port => [port.id, port.type])) !== JSON.stringify([['exec_out', 'execution']]) || valueEdges.length !== 1 || valueEdges[0].targetHandle !== 'val') return fail('ASSIGNMENT_PORTS', node.id);
      expression(node.id, 'val', binding.nativeType);
    } else if (data.kindId === 'parameter_set') parameterAssignment(node);
    else if (data.kindId === 'vvs.project.call_function') statementCall(node);
    else if (data.kindId === 'flow_return') {
      if (p.nativeInvocationVersion !== undefined || data.inputs.some(pin => pin.type === 'unit_invocation')) unitReturn(node);
      else {
        const expected = [['exec_in', 'execution'], ...(!unit ? [['val', nativeScalarSignaturePin(signature.nativeReturnType, language)]] : [])];
        if (JSON.stringify(data.inputs.map(port => [port.id, port.type])) !== JSON.stringify(expected) || data.outputs.length || data.graphBinding
          || valueEdges.length !== (unit ? 0 : 1) || execution.some(edge => edge.source === node.id)) return fail('RETURN_PORTS', node.id);
        if (!unit) { const actual = expression(node.id, 'val', signature.nativeReturnType); if (!editing) valueType = actual; }
      }
      returned = true;
    } else return fail('STATEMENT_KIND', node.id);
    if (!used.has(node.id)) { used.add(node.id); statements.push(node.id); }
    previous = node.id;
    if (returned) break;
  }
  if (!returned && !(unit && statements.length) || !allLocals.length && !statements.some(id => ['source_pass', 'parameter_set', 'vvs.project.call_function', 'flow_return'].includes(String(nodes.get(id)?.data.kindId))) || execution.length !== statements.length || doc.nodes.some(node => !used.has(node.id))) return fail('BODY_OWNERSHIP', previous);
  for (const edge of doc.edges) {
    if (!used.has(edge.source) || !used.has(edge.target) || edge.target === context.entryId || edge.source === previous) return fail('EDGE_OWNERSHIP', edge.target);
    const source = nodes.get(edge.source)!, target = nodes.get(edge.target)!;
    if (!source.data.outputs.some(pin => pin.id === edge.sourceHandle && pin.type === edge.data?.pinType)
      || !target.data.inputs.some(pin => pin.id === edge.targetHandle)) return fail('EDGE_PORT', edge.target);
  }
  validateCallOccurrences();
  return Object.freeze({ statementIds: Object.freeze(statements), locals: Object.freeze(allLocals), ...(valueType ? { valueType } : {}) });
}
