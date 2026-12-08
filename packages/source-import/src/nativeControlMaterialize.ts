import { analyzeNativeControlFunctionGraph, analyzeNativeScalarFunctionGraph, nativeScalarLocalBinding, nativeScalarSignaturePin, type GraphDocument, type NativeRuntimeGraphContext, type NativeScalarLocalBinding, type VVSNodeData, type VariableSymbol } from '@vvs/graph-types';
import { ImportFailure, IMPORT_LIMITS, type SourceSpan } from './contracts';
import type { NativeInventoryLanguage } from './nativeSyntaxInventory';
import type { NativeLocalSourceStatement } from './nativeLocalSourceBodies';
import type { NativeScalarSourceExpression } from './nativeScalarSourceExpression';
import { materializeNativeReturnOperand, materializeNativeRuntimeExpression, nativeRuntimeMaterializationContext } from './nativeRuntimeMaterialize';

type Endpoint = { id: string; handle: string };
type Region = { endpoint: Endpoint; terminal: boolean };
type Declaration = Extract<NativeLocalSourceStatement, { kind: 'declaration' }>;
type Block = Extract<NativeLocalSourceStatement, { kind: 'block' }>;
type Branch = Extract<NativeLocalSourceStatement, { kind: 'branch' }>;

/** Explicit source-tree construction only. The completed visible graph is
 * independently checked; these source facts never constitute a worker receipt. */
export function materializeNativeControlBody(statements: readonly NativeLocalSourceStatement[], language: NativeInventoryLanguage,
  entryDocument: GraphDocument, definition: VVSNodeData, context: NativeRuntimeGraphContext, sourceSha256: string, classId: string,
  options: { groupedDeclarations: boolean; inferredDeclarations: boolean }) {
  let doc = structuredClone(entryDocument);
  const fail = (at: SourceSpan, code: string): never => { throw new ImportFailure(`NATIVE_LOCAL_MATERIALIZE_${code}`, 'This body needs its visible native control, declaration and value contracts.', at); };
  const start = statements[0] ?? { start: 0, end: 0 };
  if (!/^[a-f0-9]{64}$/.test(sourceSha256) || doc.nodes.length !== 1 || doc.nodes[0].id !== context.entryId || doc.edges.length) fail(start, 'ENTRY_DOCUMENT');
  const variables: VariableSymbol[] = [], identities = new Map<string, string>(), used = new Set<object>(), groups = new Set<string>();
  let visible = new Map<string, Readonly<NativeScalarLocalBinding>>(), scopeOwnerId: string | undefined, sourceScopeId: string | undefined;
  let statementCount = 0, serial = 0;
  const origin = (at: SourceSpan) => ({ start: at.start, end: at.end, sourceSha256, mappingId: `${language}.local-scalar`, mappingVersion: 1 });
  const nextId = (role: string) => `${context.symbolId}-${role}-${serial++}`;
  const add = (id: string, at: SourceSpan, data: VVSNodeData, depth: number) => {
    if (doc.nodes.length >= IMPORT_LIMITS.nodes || doc.nodes.some(node => node.id === id)) fail(at, 'NODE_BUDGET_OR_ID');
    doc.nodes.push({ id, type: 'vvs_standard_node', position: { x: doc.nodes.length * 260, y: depth * 180 }, data: { ...data, properties: { ...data.properties, sourceOrigin: origin(at) } } });
  };
  const connect = (from: Endpoint, target: string, at: SourceSpan) => {
    doc.edges.push({ id: nextId('flow'), source: from.id, sourceHandle: from.handle, target, targetHandle: 'exec_in', data: { pinType: 'execution' }, sourceOrigin: origin(at) });
  };
  const remap = (tree: NativeScalarSourceExpression, active = new Set<object>(), depth = 0): NativeScalarSourceExpression => {
    if (depth > IMPORT_LIMITS.depth || active.has(tree)) return fail(tree, 'EXPRESSION_BUDGET_OR_CYCLE');
    if (tree.kind === 'local') {
      const bindingId = identities.get(tree.bindingId), binding = bindingId ? [...visible.values()].find(binding => binding.id === bindingId) : undefined;
      if (!binding || binding.nativeType !== tree.nativeType) return fail(tree, 'LOCAL_SOURCE_OWNER');
      return Object.freeze({ ...tree, bindingId: binding.id });
    }
    active.add(tree);
    try {
      if (tree.kind === 'binary') return Object.freeze({ ...tree, left: remap(tree.left, active, depth + 1), right: remap(tree.right, active, depth + 1) });
      if (tree.kind === 'call') return Object.freeze({ ...tree, args: Object.freeze(tree.args.map(arg => remap(arg, active, depth + 1))) });
      if (tree.kind !== 'literal' && tree.kind !== 'parameter') return Object.freeze({ ...tree, operand: remap(tree.operand, active, depth + 1) });
      return tree;
    } finally { active.delete(tree); }
  };
  const value = (tree: NativeScalarSourceExpression, nativeType: string, id: string, handle: string) => {
    const mapped = remap(tree);
    const expression = materializeNativeRuntimeExpression(mapped, language, doc, { ...context, returnType: nativeType, locals: [...visible.values()] }, sourceSha256, nextId('expression'));
    doc = expression.document;
    const pinType = doc.nodes.find(node => node.id === expression.rootId)?.data.outputs.find(pin => pin.id === expression.rootHandle)?.type;
    if (!pinType || pinType === 'execution') fail(tree, 'VALUE_PORT');
    doc.edges.push({ id: nextId('value'), source: expression.rootId, sourceHandle: expression.rootHandle, target: id, targetHandle: handle, data: { pinType: pinType! }, sourceOrigin: origin(tree) });
  };
  const exec = [{ id: 'exec_in', label: '', type: 'execution' as const }], out = [{ id: 'exec_out', label: '', type: 'execution' as const }];
  const declaration = (statement: Declaration, from: Endpoint, depth: number, groupId?: string): Region => {
    if (statement.inferenceMode && !options.inferredDeclarations) fail(statement, 'INFERRED_DECLARATION_MAPPING_REQUIRED');
    if (identities.has(statement.binding.id) || sourceScopeId !== undefined && statement.binding.scopeId !== sourceScopeId) fail(statement, 'DECLARATION_SOURCE_OWNER');
    const type = nativeScalarSignaturePin(statement.nativeType, language);
    if (!type) fail(statement, 'DECLARATION_TYPE');
    const id = nextId('statement'), symbolId = `${context.symbolId}-local-${variables.length}`, mutable = statement.binding.mutable;
    // Introduce the native declaration after materializing its initializer.
    // Strict C++ graph analysis independently rejects unsafe self-spelled reads.
    value(statement.initializer, statement.nativeType, id, 'value');
    const data: VVSNodeData = { kindId: 'var_define', label: `Declare ${statement.binding.name}`, category: 'Variables', inlineValues: {},
      inputs: [...exec, { id: 'value', label: 'Initializer', type: type!, required: true }], outputs: out,
      properties: { symbolId, name: statement.binding.name, type, hasInitializer: true, isConst: !mutable, declarationKind: mutable ? 'let' : 'const',
        nativeLocalStyle: `${language}-scalar`, nativeLocalLanguage: language, nativeOwnerId: context.symbolId,
        nativeType: statement.nativeType, nativeAuthoredType: statement.authoredType, nativeMutable: mutable,
        ...(statement.inferenceMode ? { nativeInferenceMode: statement.inferenceMode } : {}), ...(scopeOwnerId ? { scopeOwnerId } : {}), ...(groupId ? { groupOwnerId: groupId } : {}) } };
    add(id, groupId ? statement : statement.declarationGroup, data, depth);
    connect(from, id, statement);
    const node = doc.nodes.find(node => node.id === id)!;
    identities.set(statement.binding.id, symbolId);
    visible.set(statement.binding.name, nativeScalarLocalBinding(node, language, context.symbolId));
    variables.push({ kind: 'variable', id: symbolId, name: statement.binding.name, type: type!, classId, binding: 'instance', visibility: 'private', graphTabId: context.symbolId,
      ...(scopeOwnerId ? { scopedNodeId: scopeOwnerId } : {}), flags: { readonly: !mutable } });
    return { endpoint: { id, handle: 'exec_out' }, terminal: false };
  };
  const scope = (statement: Block, from: Endpoint, depth: number, arm: boolean): Region => {
    if (arm) {
      if (used.has(statement) || ++statementCount > IMPORT_LIMITS.nodes) fail(statement, 'CONTROL_SHARED_SCOPE');
      used.add(statement);
    }
    const style = language === 'gdscript' ? 'suite' : statement.syntaxKind === (language === 'cpp' ? 'compound_statement' : 'block') ? 'block' : 'embedded';
    if (style === 'suite' ? statement.syntaxKind !== 'body' || !statement.scopeId || !arm
      : style === 'block' ? !statement.scopeId
      : language !== 'cpp' || !arm || !!statement.scopeId || !['return_statement', 'expression_statement', 'empty_statement'].includes(statement.syntaxKind)) fail(statement, 'CONTROL_SCOPE_SYNTAX');
    const id = nextId('scope');
    add(id, statement, { kindId: 'native_scope', label: 'Native Scope', category: 'Flow Control', inlineValues: {}, inputs: exec,
      outputs: [{ id: 'body_exec', label: 'Body', type: 'execution' }, ...out],
      properties: { nativeControlLanguage: language, nativeOwnerId: context.symbolId, nativeScopeStyle: style, nativeScopeTail: statement.tail } }, depth);
    connect(from, id, statement);
    const outer = visible, outerScope = scopeOwnerId, outerSourceScope = sourceScopeId;
    if (style !== 'embedded') { visible = new Map(visible); scopeOwnerId = id; sourceScopeId = statement.scopeId; }
    let body: Region;
    try { body = sequence(statement.statements, { id, handle: 'body_exec' }, depth + 1); }
    finally { visible = outer; scopeOwnerId = outerScope; sourceScopeId = outerSourceScope; }
    if (body.terminal !== statement.completes) fail(statement, 'CONTROL_COMPLETION');
    return { endpoint: { id, handle: 'exec_out' }, terminal: body.terminal };
  };
  const branch = (statement: Branch, from: Endpoint, depth: number, armIndex = 0): Region => {
    const arm = statement.arms[armIndex];
    if (!arm || arm.body.kind !== 'block' || depth > IMPORT_LIMITS.depth) fail(statement, 'CONTROL_BRANCH_ARMS');
    const id = nextId('branch'), hasAlternative = armIndex + 1 < statement.arms.length || !!statement.alternative;
    add(id, arm, { kindId: 'flow_branch', label: 'Branch', category: 'Flow Control', inlineValues: {},
      inputs: [...exec, { id: 'condition', label: 'Condition', type: 'data_boolean', required: true }],
      outputs: [{ id: 'true_exec', label: 'True', type: 'execution' }, { id: 'false_exec', label: 'False', type: 'execution' }, { id: 'exec_out', label: 'After', type: 'execution' }],
      properties: { nativeControlLanguage: language, nativeOwnerId: context.symbolId, nativeControlStyle: statement.style, nativeHasAlternative: hasAlternative } }, depth);
    connect(from, id, arm);
    value(arm.condition, 'bool', id, 'condition');
    const left = scope(arm.body as Block, { id, handle: 'true_exec' }, depth + 1, true);
    let right: Region | undefined;
    if (armIndex + 1 < statement.arms.length) right = branch(statement, { id, handle: 'false_exec' }, depth + 1, armIndex + 1);
    else if (statement.alternative) {
      if (statement.alternative.kind !== 'block') fail(statement.alternative, 'CONTROL_BRANCH_ALTERNATIVE');
      right = scope(statement.alternative as Block, { id, handle: 'false_exec' }, depth + 1, true);
    }
    const terminal = !!right && left.terminal && right.terminal;
    if (armIndex === 0 && terminal !== statement.completes) fail(statement, 'CONTROL_COMPLETION');
    return { endpoint: { id, handle: 'exec_out' }, terminal };
  };
  const sequence = (items: readonly NativeLocalSourceStatement[], from: Endpoint, depth: number): Region => {
    if (depth > IMPORT_LIMITS.depth) fail(items[0] ?? start, 'STATEMENT_BUDGET');
    let region: Region = { endpoint: from, terminal: false };
    for (let index = 0; index < items.length; index++) {
      const statement = items[index];
      if (region.terminal || used.has(statement) || ++statementCount > IMPORT_LIMITS.nodes) fail(statement, 'UNREACHABLE_OR_STATEMENT_BUDGET');
      used.add(statement);
      if (statement.kind === 'block') { region = scope(statement, region.endpoint, depth, false); continue; }
      if (statement.kind === 'branch') { region = branch(statement, region.endpoint, depth); continue; }
      if (statement.kind === 'declaration') {
        const sourceGroup = `${statement.declarationGroup.start}:${statement.declarationGroup.end}`;
        if (groups.has(sourceGroup)) fail(statement, 'DECLARATION_GROUP_SOURCE_OWNER');
        groups.add(sourceGroup);
        const siblings: Declaration[] = [statement];
        while (index + siblings.length < items.length) {
          const next = items[index + siblings.length];
          if (next.kind !== 'declaration' || next.declarationGroup.start !== statement.declarationGroup.start || next.declarationGroup.end !== statement.declarationGroup.end) break;
          siblings.push(next);
        }
        if (siblings.length === 1) { region = declaration(statement, region.endpoint, depth); continue; }
        if (language !== 'cpp' || !options.groupedDeclarations) fail(statement, 'DECLARATION_GROUP_MAPPING_REQUIRED');
        const id = nextId('declaration-group');
        add(id, statement.declarationGroup, { kindId: 'native_declaration_group', label: 'Declaration Group', category: 'Variables', inlineValues: {}, inputs: exec,
          outputs: [{ id: 'declarations_exec', label: 'Declarators', type: 'execution' }, ...out],
          properties: { nativeLocalLanguage: language, nativeOwnerId: context.symbolId, nativeType: statement.nativeType, nativeAuthoredType: statement.authoredType,
            nativeMutable: statement.binding.mutable, ...(statement.inferenceMode ? { nativeInferenceMode: statement.inferenceMode } : {}) } }, depth);
        connect(region.endpoint, id, statement.declarationGroup);
        let endpoint: Endpoint = { id, handle: 'declarations_exec' };
        for (const [slot, sibling] of siblings.entries()) {
          if (slot && (used.has(sibling) || ++statementCount > IMPORT_LIMITS.nodes)) fail(sibling, 'STATEMENT_BUDGET');
          used.add(sibling); endpoint = declaration(sibling, endpoint, depth + 1, id).endpoint;
        }
        index += siblings.length - 1;
        region = { endpoint: { id, handle: 'exec_out' }, terminal: false }; continue;
      }
      const id = nextId('statement');
      if (statement.kind === 'call-statement') {
        if (statement.style !== 'statement' && (statement.style !== 'rust-unit-tail' || language !== 'rust')) fail(statement, 'CALL_STATEMENT_STYLE');
        const expression = materializeNativeRuntimeExpression(remap(statement.call), language, doc, { ...context, locals: [...visible.values()] }, sourceSha256, nextId('call-statement'), 'statement');
        doc = expression.document;
        const call = doc.nodes.find(node => node.id === expression.rootId)!;
        // Runtime construction already allocated the root's visible slot.
        // Keep it there so the next statement reserves a distinct column.
        call.position = { x: (doc.nodes.length - 1) * 260, y: depth * 180 };
        call.data.properties = { ...call.data.properties, sourceOrigin: origin(statement) };
        if (statement.style === 'rust-unit-tail') call.data.properties = { ...call.data.properties, nativeInvocationStyle: 'rust-unit-tail', nativeInvocationVersion: 1 };
        connect(region.endpoint, expression.rootId, statement);
        region = { endpoint: { id: expression.rootId, handle: 'exec_out' }, terminal: false };
        continue;
      }
      if (statement.kind === 'unit-return' || statement.kind === 'void-conversion-return') {
        if (context.returnType !== (language === 'rust' ? '()' : 'void')) fail(statement, 'UNIT_RETURN_CONTEXT');
        const conversion = statement.kind === 'void-conversion-return' ? statement.conversion : undefined;
        const expression = materializeNativeReturnOperand(remap(statement.call), language, doc, { ...context, locals: [...visible.values()] }, sourceSha256, nextId('unit-invocation'), conversion);
        doc = expression.document;
        add(id, statement, { kindId: 'flow_return', label: 'Return', category: 'Flow Control', inlineValues: {},
          inputs: [...exec, { id: 'unit_call', label: 'Invocation', type: 'unit_invocation', required: true }], outputs: [],
          properties: { nativeReturnLanguage: language, nativeReturnStyle: 'explicit', nativeInvocationVersion: 1,
            ...(statement.groupDepth ? { nativeUnitReturnGroupDepth: statement.groupDepth } : {}) } }, depth);
        doc.edges.push({ id: nextId('unit-owner'), source: expression.rootId, sourceHandle: expression.rootHandle, target: id, targetHandle: 'unit_call', data: { pinType: 'unit_invocation' }, sourceOrigin: origin(conversion ?? statement.call) });
        connect(region.endpoint, id, statement);
        region = { endpoint: { id, handle: 'exec_out' }, terminal: true };
        continue;
      }
      if (statement.kind === 'empty' || statement.kind === 'pass' || statement.kind === 'bare-return') {
        const unit = context.returnType === (language === 'rust' ? '()' : 'void');
        if (statement.kind === 'empty' ? language !== 'cpp' : statement.kind === 'pass' ? language !== 'gdscript' : !unit) fail(statement, 'UNIT_STATEMENT_CONTEXT');
        const terminal = statement.kind === 'bare-return';
        add(id, statement, { kindId: terminal ? 'flow_return' : statement.kind === 'pass' ? 'source_pass' : 'native_empty',
          label: terminal ? 'Return' : statement.kind === 'pass' ? 'Pass' : 'Empty Statement', category: 'Flow Control', inlineValues: {}, inputs: exec, outputs: terminal ? [] : out,
          properties: terminal ? { nativeReturnLanguage: language, nativeReturnStyle: statement.style }
            : statement.kind === 'pass' ? { sourcePassLanguage: language } : { nativeControlLanguage: language, nativeOwnerId: context.symbolId } }, depth);
        connect(region.endpoint, id, statement); region = { endpoint: { id, handle: 'exec_out' }, terminal }; continue;
      }
      const nativeType = statement.kind === 'return' ? context.returnType : statement.nativeType, type = nativeScalarSignaturePin(nativeType, language);
      if (!type) fail(statement, 'VALUE_TYPE');
      const bindingId = statement.kind === 'assignment' ? identities.get(statement.bindingId) : undefined;
      const binding = bindingId ? [...visible.values()].find(binding => binding.id === bindingId) : undefined;
      if (statement.kind === 'assignment' && (!binding || !binding.mutable || binding.nativeType !== nativeType)) fail(statement, 'ASSIGNMENT_SOURCE_OWNER');
      if (statement.kind === 'parameter-assignment') {
        const parameter = context.parameters[statement.slot], overloadId = definition.graphBinding?.overloadId;
        if (!parameter || !parameter.mutable || parameter.nativeType !== nativeType || !overloadId || visible.has(parameter.name)) fail(statement, 'PARAMETER_SOURCE_OWNER');
        value(statement.value, nativeType, id, 'val');
        add(id, statement, { kindId: 'parameter_set', label: `Set parameter ${parameter.name}`, category: 'Parameters', inlineValues: {},
          inputs: [...exec, { id: 'val', label: 'Value', type: type!, required: true }], outputs: out,
          graphBinding: { kind: 'parameter_ref', symbolId: context.symbolId, overloadId, parameterId: parameter.id },
          properties: { functionId: context.symbolId, overloadId, parameterId: parameter.id, parameterName: parameter.name, assignmentOperator: '=',
            nativeParameterLanguage: language, nativeType: parameter.nativeType, nativeMutable: parameter.mutable,
            sourceTargetOrigin: origin(statement.target), sourceDeclarationOrigin: origin(statement.declaration) } }, depth);
        connect(region.endpoint, id, statement); region = { endpoint: { id, handle: 'exec_out' }, terminal: false }; continue;
      }
      value(statement.value, nativeType, id, 'val');
      const terminal = statement.kind === 'return';
      add(id, statement, { kindId: terminal ? 'flow_return' : 'variable_set', label: terminal ? 'Return' : `Set ${binding!.name}`, category: terminal ? 'Flow Control' : 'Variables', inlineValues: {},
        inputs: [...exec, { id: 'val', label: 'Value', type: type!, required: true }], outputs: terminal ? [] : out,
        ...(!terminal ? { graphBinding: { kind: 'variable_ref' as const, symbolId: binding!.id } } : {}),
        properties: statement.kind === 'return' ? { nativeReturnLanguage: language, nativeReturnStyle: statement.style }
          : { symbolId: binding!.id, name: binding!.name, variableName: binding!.name, assignmentOperator: '=' } }, depth);
      connect(region.endpoint, id, statement); region = { endpoint: { id, handle: 'exec_out' }, terminal };
    }
    return region;
  };
  sequence(statements, { id: context.entryId, handle: 'exec_out' }, 0);
  try {
    const environment = nativeRuntimeMaterializationContext(context, doc).callEnvironment;
    analyzeNativeControlFunctionGraph(definition, doc, language, environment);
    analyzeNativeScalarFunctionGraph(definition, doc, language, environment);
  } catch (error) {
    throw new ImportFailure('NATIVE_LOCAL_MATERIALIZE_SAVED_GRAPH', error instanceof Error ? error.message : String(error), start);
  }
  return { document: doc, variables, graphAdmission: 'blocked' as const };
}
