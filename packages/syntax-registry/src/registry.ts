import type { PinDefinition, PinType, FunctionSymbol, GraphBinding, TargetLanguage, ProjectEventDefinition, VariableSymbol } from '@vvs/graph-types';
import type { ProjectEnvironmentManifest } from '@vvs/environment-templates';
import { expandEnvironmentSymbols as expandEnvSymbols } from '@vvs/environment-templates';
import { NATIVE_INVOCATION_VERSION, UNIT_INVOCATION_INPUT, UNIT_INVOCATION_OUTPUT } from '@vvs/graph-types';
import corePack from '../core-pack.json';

export type NodeSemantics =
  | 'expr.native'
  | 'event.entry.start'
  | 'event.entry.update'
  | 'event.custom'
  | 'event.define'
  | 'event.dispatch'
  | 'event.bind'
  | 'event.emit'
  | 'event.subscribe'
  | 'flow.branch'
  | 'flow.for'
  | 'flow.while'
  | 'flow.switch'
  | 'flow.sequence'
  | 'flow.scope'
  | 'declaration.group'
  | 'flow.try'
  | 'expr.lambda'
  | 'action.print'
  | 'action.input.blocking'
  | 'action.wait.sync'
  | 'action.wait.async'
  | 'convert.to_string'
  | 'convert.to_number'
  | 'math.binary'
  | 'expr.compare'
  | 'source.directive'
  | 'source.pass'
  | 'source.empty'
  | 'source.package'
  | 'variable.get'
  | 'variable.set'
  | 'parameter.set'
  | 'variable.define'
  | 'class.define'
  | 'function.define'
  | 'function.declare'
  | 'function.implement'
  | 'event.member.define'
  | 'project.call'
  | 'project.import'
  | 'project.import_class'
  | 'env.call_native'
  | 'env.event_handler';

export type SymbolRole = 'declare' | 'implement' | 'invoke' | 'define';

export interface NodeKindDefinition {
  kindId: string;
  kindVersion: number;
  category: string;
  title: string;
  semantics: NodeSemantics;
  symbolRole?: SymbolRole;
  mathOp?: 'add' | 'subtract' | 'multiply' | 'divide';
  inputs: PinDefinition[];
  outputs: PinDefinition[];
  propertySchema?: import('./propertySchema').PropertyFieldDefinition[];
  dynamic?: boolean;
}

export interface SpawnNodeTemplate {
  type: string;
  label: string;
  category: string;
  inputs: PinDefinition[];
  outputs: PinDefinition[];
  kindId: string;
  kindVersion: number;
  linkedGraphId?: string;
  linkKind?: GraphBinding['kind'];
  graphBinding?: GraphBinding;
  /** Seeded onto the new node (e.g. Function Define role=constructor). */
  properties?: Record<string, unknown>;
}

export interface LibraryCategory {
  name: string;
  items: SpawnNodeTemplate[];
}

const EXEC_IN: PinDefinition = { id: 'exec_in', label: '', type: 'execution' };
const EXEC_OUT: PinDefinition = { id: 'exec_out', label: '', type: 'execution' };

const KIND_MAP = new Map<string, NodeKindDefinition>(
  corePack.kinds.map((k) => [k.kindId, k as NodeKindDefinition])
);

export function resolve(kindId: string, _version?: number): NodeKindDefinition | undefined {
  if (KIND_MAP.has(kindId)) return KIND_MAP.get(kindId);
  if (kindId.startsWith('call_function_')) {
    return KIND_MAP.get('vvs.project.call_function');
  }
  if (kindId.startsWith('import_module_')) {
    return KIND_MAP.get('vvs.project.import_module');
  }
  if (kindId.startsWith('use_macro_')) {
    return KIND_MAP.get('vvs.project.call_function');
  }
  return undefined;
}

/** Leftover kinds stay in the pack for old graphs but must not spawn. */
export const SPAWN_EXCLUDED_KINDS = new Set([
  'event_on_start',
  'event_on_update',
  'event_emit',
  'event_subscribe',
  'flow_sequence',
  'action_await_wait',
  'graph_ref',
]);

export function isLeftoverUnspawnableKind(kindId: string): boolean {
  return SPAWN_EXCLUDED_KINDS.has(kindId);
}

/** Dynamic kinds that still need a generic spawn row (instances use prefixed kindIds). */
const SPAWNABLE_DYNAMIC_KINDS = new Set(['vvs.project.import_module']);

export function listCoreKinds(): NodeKindDefinition[] {
  return [...KIND_MAP.values()].filter(
    (k) =>
      (!k.dynamic || SPAWNABLE_DYNAMIC_KINDS.has(k.kindId)) &&
      !SPAWN_EXCLUDED_KINDS.has(k.kindId)
  );
}

export interface ListRegistryOptions {
  currentGraphId: string;
  functions: FunctionSymbol[];
  events?: ProjectEventDefinition[];
  /** Class-scoped + inherited fields for Get / Set spawn rows. */
  variables?: VariableSymbol[];
  /** Symbols without a matching declare node on the class define chain. */
  functionsMissingDeclare?: FunctionSymbol[];
  eventsMissingDeclare?: ProjectEventDefinition[];
  filterPin?: PinDefinition;
  environmentId?: string;
  environmentManifest?: ProjectEnvironmentManifest;
  targetLanguage?: TargetLanguage;
  /** Catalog hint resolved from the actual native Entry/Define; creation rechecks ownership. */
  nativeControlLanguage?: TargetLanguage;
  /** Naming convention for spawn menu labels (e.g., 'global', 'python', 'auto'). */
  namingConvention?: 'global' | 'python' | 'javascript' | 'cpp' | 'verse' | 'gdscript' | 'rust' | 'csharp' | 'go' | 'auto';
}

function pinsMatchFilter(pin: PinDefinition, filter?: PinDefinition): boolean {
  if (!filter) return true;
  if (filter.type === 'unit_invocation' || pin.type === 'unit_invocation') return pin.type === 'unit_invocation' && filter.type === 'unit_invocation' && !pin.typeRef && !filter.typeRef;
  if (filter.type === 'execution') return pin.type === 'execution';
  if (pin.type === 'execution') return false;
  if (filter.type === 'data_any' || pin.type === 'data_any') return true;
  return pin.type === filter.type;
}

function getSpawnNamingPrefix(
  type: 'Get' | 'Set' | 'Declare' | 'Define' | 'Call' | 'Dispatch' | 'On' | 'Bind',
  namingConvention: string,
  targetLanguage?: string
): string {
  let convention = namingConvention;
  if (convention === 'auto') {
    convention = targetLanguage || 'global';
  }

  switch (convention) {
    case 'python':
      if (type === 'Define' || type === 'Declare') return 'def';
      if (type === 'On') return 'def on_';
      if (type === 'Get') return 'get';
      if (type === 'Set') return 'set';
      if (type === 'Call') return 'call';
      if (type === 'Dispatch') return 'dispatch';
      break;
    case 'javascript':
    case 'typescript':
      if (type === 'Declare') return 'let';
      if (type === 'Define') return 'function';
      if (type === 'On') return 'on';
      if (type === 'Get') return 'get';
      if (type === 'Set') return 'set';
      if (type === 'Call') return 'call';
      if (type === 'Dispatch') return 'dispatch';
      break;
    case 'cpp':
      if (type === 'Declare') return 'declare';
      if (type === 'Define') return 'void';
      if (type === 'On') return 'On';
      if (type === 'Get') return 'get';
      if (type === 'Set') return 'set';
      if (type === 'Call') return 'call';
      if (type === 'Dispatch') return 'dispatch';
      break;
    case 'verse':
      if (type === 'Declare') return 'var';
      if (type === 'Define') return 'def';
      if (type === 'On') return 'On';
      if (type === 'Get') return 'get';
      if (type === 'Set') return 'set';
      if (type === 'Call') return 'call';
      if (type === 'Dispatch') return 'dispatch';
      break;
    case 'gdscript':
      if (type === 'Declare') return 'var';
      if (type === 'Define') return 'func';
      if (type === 'On') return 'on';
      if (type === 'Get') return 'get';
      if (type === 'Set') return 'set';
      if (type === 'Call') return 'call';
      if (type === 'Dispatch') return 'dispatch';
      break;
    case 'rust':
      if (type === 'Declare') return 'let';
      if (type === 'Define') return 'fn';
      if (type === 'On') return 'on';
      if (type === 'Get') return 'get';
      if (type === 'Set') return 'set';
      if (type === 'Call') return 'call';
      if (type === 'Dispatch') return 'dispatch';
      break;
    case 'csharp':
      if (type === 'Declare') return 'var';
      if (type === 'Define') return 'void';
      if (type === 'On') return 'On';
      if (type === 'Get') return 'get';
      if (type === 'Set') return 'set';
      if (type === 'Call') return 'call';
      if (type === 'Dispatch') return 'dispatch';
      break;
    case 'go':
      if (type === 'Declare') return 'var';
      if (type === 'Define') return 'func';
      if (type === 'On') return 'on';
      if (type === 'Get') return 'get';
      if (type === 'Set') return 'set';
      if (type === 'Call') return 'call';
      if (type === 'Dispatch') return 'dispatch';
      break;
  }
  return type;
}

function kindToSpawnTemplate(
  kind: NodeKindDefinition,
  namingConvention?: string,
  targetLanguage?: string
): SpawnNodeTemplate {
  let label = kind.title;
  
  if (namingConvention) {
    if (kind.kindId === 'variable_get') {
      const prefix = getSpawnNamingPrefix('Get', namingConvention, targetLanguage);
      label = `${prefix} Variable`;
    } else if (kind.kindId === 'var_define') {
      const prefix = getSpawnNamingPrefix('Declare', namingConvention, targetLanguage);
      label = `${prefix} Variable`;
    } else if (kind.kindId === 'function_define') {
      const prefix = getSpawnNamingPrefix('Declare', namingConvention, targetLanguage);
      label = `${prefix} Function`;
    } else if (kind.kindId === 'function_implement') {
      const prefix = getSpawnNamingPrefix('Define', namingConvention, targetLanguage);
      label = `${prefix} Function`;
    } else if (kind.kindId === 'class_define') {
      const prefix = getSpawnNamingPrefix('Declare', namingConvention, targetLanguage);
      label = `${prefix} Class`;
    } else if (kind.kindId === 'event_member_define') {
      const prefix = getSpawnNamingPrefix('Declare', namingConvention, targetLanguage);
      label = `${prefix} Event`;
    } else if (kind.kindId === 'variable_set') {
      const prefix = getSpawnNamingPrefix('Set', namingConvention, targetLanguage);
      label = `${prefix} Variable`;
    } else if (kind.kindId === 'vvs.project.call_function') {
      const prefix = getSpawnNamingPrefix('Call', namingConvention, targetLanguage);
      label = `${prefix} Function`;
    } else if (kind.kindId === 'event_define' || kind.kindId === 'event_custom') {
      const prefix = getSpawnNamingPrefix('On', namingConvention, targetLanguage);
      label = `${prefix} Event`;
    } else if (kind.kindId === 'event_dispatch') {
      const prefix = getSpawnNamingPrefix('Dispatch', namingConvention, targetLanguage);
      label = `${prefix} Event`;
    } else if (kind.kindId === 'event_bind') {
      const prefix = getSpawnNamingPrefix('Bind', namingConvention, targetLanguage);
      label = `${prefix} Event`;
    }
  }

  return {
    type: kind.kindId,
    kindId: kind.kindId,
    kindVersion: kind.kindVersion,
    label,
    category: kind.category,
    inputs: kind.inputs,
    outputs: kind.outputs,
  };
}

const DECLARATION_KIND_IDS = new Set([
  'class_define',
  'var_define',
  'function_define',
  'event_member_define',
]);

const HANDLER_KIND_IDS = new Set(['event_define', 'function_implement']);

function spawnCatalogCategory(kind: NodeKindDefinition): string {
  if (kind.kindId === 'function_define') return 'Declare';
  if (kind.kindId === 'function_implement') return 'Define';
  if (kind.symbolRole === 'declare') return 'Declare';
  if (kind.symbolRole === 'implement') return 'Handlers';
  if (kind.symbolRole === 'invoke') return kind.category;
  if (DECLARATION_KIND_IDS.has(kind.kindId)) return 'Declare';
  if (HANDLER_KIND_IDS.has(kind.kindId)) return 'Handlers';
  return kind.category;
}

function catalogCategoryOrder(name: string): number {
  if (name === 'Declare') return 0;
  if (name === 'Define') return 1;
  if (name === 'Handlers') return 2;
  if (name === 'Get') return 898;
  if (name === 'Set') return 899;
  if (name === 'Call') return 900;
  if (name === 'Dispatch') return 901;
  return 100;
}

function sortCatalogCategories(categories: LibraryCategory[]): LibraryCategory[] {
  return [...categories].sort(
    (a, b) =>
      catalogCategoryOrder(a.name) - catalogCategoryOrder(b.name) ||
      a.name.localeCompare(b.name)
  );
}

function expandMissingDeclareRows(options: ListRegistryOptions): SpawnNodeTemplate[] {
  const items: SpawnNodeTemplate[] = [];
  const { namingConvention, targetLanguage } = options;

  for (const fn of options.functionsMissingDeclare ?? []) {
    if (!functionDeclareIsSpawnable(options.targetLanguage, fn)) continue;
    const prefix = namingConvention ? getSpawnNamingPrefix('Declare', namingConvention, targetLanguage) : 'Declare';
    const overload = fn.overloads[0];
    const paramInputs = overload?.parameters.map((p) => ({
      id: p.id,
      label: p.label,
      type: p.type,
    })) ?? [];
    const outputs: PinDefinition[] = [EXEC_OUT];
    if (overload?.returnType && overload.returnType !== 'void') {
      outputs.push({
        id: 'return_val',
        label: 'Return',
        type: overload.returnType as PinType,
      });
    }
    items.push({
      type: 'function_define',
      kindId: 'function_define',
      kindVersion: 1,
      label: `${prefix} ${fn.name}`,
      category: 'Project',
      inputs: [EXEC_IN, ...paramInputs],
      outputs,
      linkedGraphId: fn.id,
      linkKind: 'call_function',
      graphBinding: { kind: 'call_function', symbolId: fn.id, overloadId: overload?.id },
    });
  }

  for (const event of options.eventsMissingDeclare ?? []) {
    const prefix = namingConvention ? getSpawnNamingPrefix('Declare', namingConvention, targetLanguage) : 'Declare';
    items.push({
      type: 'event_member_define',
      kindId: 'event_member_define',
      kindVersion: 1,
      label: `${prefix} ${event.name}`,
      category: 'Events',
      inputs: [EXEC_IN],
      outputs: [EXEC_OUT],
      properties: { symbolId: event.id, name: event.name, eventId: event.id },
    });
  }

  return items;
}

export function expandProjectSymbols(options: ListRegistryOptions): LibraryCategory[] {
  const categories: LibraryCategory[] = [];
  const { namingConvention, targetLanguage } = options;

  const callPrefix = namingConvention ? getSpawnNamingPrefix('Call', namingConvention, targetLanguage) : 'Call';
  const dispatchPrefix = namingConvention ? getSpawnNamingPrefix('Dispatch', namingConvention, targetLanguage) : 'Dispatch';

  const callItems: SpawnNodeTemplate[] = options.functions
    .filter((fn) => fn.id !== options.currentGraphId)
    .map((fn) => ({
      type: 'vvs.project.call_function',
      kindId: 'vvs.project.call_function',
      kindVersion: 1,
      label: `${callPrefix} ${fn.name}`,
      category: 'Project',
      inputs: [EXEC_IN],
      outputs: [EXEC_OUT],
      linkedGraphId: fn.id,
      linkKind: 'call_function' as const,
      graphBinding: { kind: 'call_function' as const, symbolId: fn.id },
    }));

  if (callItems.length > 0) {
    categories.push({ name: 'Call', items: callItems });
  }

  const dispatchItems: SpawnNodeTemplate[] = (options.events ?? []).map((event) => ({
    type: 'event_dispatch',
    kindId: 'event_dispatch',
    kindVersion: 1,
    label: `${dispatchPrefix} ${event.name}`,
    category: 'Project',
    inputs: [EXEC_IN],
    outputs: [EXEC_OUT],
    graphBinding: { kind: 'dispatch_event' as const, symbolId: event.id },
  }));

  if (dispatchItems.length > 0) {
    categories.push({ name: 'Dispatch', items: dispatchItems });
  }

  const getPrefix = namingConvention ? getSpawnNamingPrefix('Get', namingConvention, targetLanguage) : 'Get';
  const setPrefix = namingConvention ? getSpawnNamingPrefix('Set', namingConvention, targetLanguage) : 'Set';
  const classFields = (options.variables ?? []).filter((variable) => !variable.graphTabId && !variable.scopedNodeId);

  const getItems: SpawnNodeTemplate[] = classFields.map((variable) => ({
    type: 'variable_get',
    kindId: 'variable_get',
    kindVersion: 1,
    label: `${getPrefix} ${variable.name}`,
    category: 'Variables',
    inputs: [],
    outputs: [{ id: 'val', label: variable.name, type: variable.type }],
    graphBinding: { kind: 'variable_ref', symbolId: variable.id },
  }));
  if (getItems.length > 0) {
    categories.push({ name: 'Get', items: getItems });
  }

  const setItems: SpawnNodeTemplate[] = classFields.map((variable) => ({
    type: 'variable_set',
    kindId: 'variable_set',
    kindVersion: 1,
    label: `${setPrefix} ${variable.name}`,
    category: 'Variables',
    inputs: [EXEC_IN, { id: 'val', label: 'New Value', type: variable.type }],
    outputs: [EXEC_OUT],
    graphBinding: { kind: 'variable_ref', symbolId: variable.id },
  }));
  if (setItems.length > 0) {
    categories.push({ name: 'Set', items: setItems });
  }

  return categories;
}

function constructorRoleIsSpawnable(targetLanguage?: TargetLanguage): boolean {
  return (
    targetLanguage === 'python' ||
    targetLanguage === 'javascript' ||
    targetLanguage === 'cpp' ||
    targetLanguage === 'csharp' ||
    targetLanguage === 'gdscript'
  );
}

function lambdaDefineIsSpawnable(targetLanguage?: TargetLanguage): boolean {
  return (
    targetLanguage === 'python' ||
    targetLanguage === 'javascript' ||
    targetLanguage === 'csharp' ||
    targetLanguage === 'rust' ||
    targetLanguage === 'gdscript'
  );
}

function tryFlowIsSpawnable(targetLanguage?: TargetLanguage): boolean {
  return (
    targetLanguage === 'python' ||
    targetLanguage === 'javascript' ||
    targetLanguage === 'cpp' ||
    targetLanguage === 'csharp' ||
    targetLanguage === 'gdscript'
  );
}

function yieldStmtIsSpawnable(targetLanguage?: TargetLanguage): boolean {
  return targetLanguage === 'python' || targetLanguage === 'gdscript';
}

/** Bind printers exist only for C# +=, JS .on, GDScript .connect (event.multicast native). */
function eventBindIsSpawnable(targetLanguage?: TargetLanguage): boolean {
  return (
    targetLanguage === 'csharp' ||
    targetLanguage === 'javascript' ||
    targetLanguage === 'gdscript'
  );
}

function destructorRoleIsSpawnable(targetLanguage?: TargetLanguage): boolean {
  return targetLanguage === 'cpp';
}

function extraFunctionRoleSpawnRows(
  kind: NodeKindDefinition,
  namingConvention?: string,
  targetLanguage?: TargetLanguage
): SpawnNodeTemplate[] {
  if (kind.kindId !== 'function_implement') return [];
  const base = kindToSpawnTemplate(kind, namingConvention, targetLanguage);
  const rows: SpawnNodeTemplate[] = [];
  if (constructorRoleIsSpawnable(targetLanguage)) {
    rows.push({
      ...base,
      label: 'Constructor',
      properties: { role: 'constructor' },
    });
  }
  if (destructorRoleIsSpawnable(targetLanguage)) {
    rows.push({
      ...base,
      label: 'Destructor',
      properties: { role: 'destructor' },
    });
  }
  return rows;
}

function functionDeclareIsSpawnable(
  targetLanguage?: TargetLanguage,
  fn?: FunctionSymbol
): boolean {
  if (targetLanguage === 'cpp') return true;
  if (fn?.flags?.abstract) return true;
  return false;
}

export function list(options: ListRegistryOptions): LibraryCategory[] {
  const coreByCategory = new Map<string, SpawnNodeTemplate[]>();
  const { namingConvention, targetLanguage } = options;
  const nativeInvocation = options.nativeControlLanguage === targetLanguage && ['cpp', 'rust', 'gdscript'].includes(String(targetLanguage));
  if (nativeInvocation && options.filterPin?.type === 'unit_invocation') {
    const rows: SpawnNodeTemplate[] = [];
    for (const fn of options.functions.filter(fn => fn.binding === 'module' && fn.overloads.length === 1 && fn.overloads[0].returnType === 'void')) {
      const overload = fn.overloads[0];
      rows.push({ type: 'vvs.project.call_function', kindId: 'vvs.project.call_function', kindVersion: 1, label: `Call ${fn.name} (Return operand)`, category: 'Call',
        inputs: overload.parameters.map(parameter => ({ id: parameter.id, label: parameter.label, type: parameter.type })), outputs: [{ ...UNIT_INVOCATION_OUTPUT }],
        graphBinding: { kind: 'call_function', symbolId: fn.id, overloadId: overload.id }, linkedGraphId: fn.id, linkKind: 'call_function',
        properties: { functionId: fn.id, functionName: fn.name, overloadId: overload.id, callPlacement: 'unit-operand', nativeCallLanguage: targetLanguage, nativeInvocationVersion: 1 } });
    }
    if (rows.length) coreByCategory.set('Call', rows);
    if (options.functions.some(fn => fn.binding === 'module' && fn.overloads.some(overload => (overload.graphTabId ?? fn.id) === options.currentGraphId && overload.returnType === 'void'))) {
      coreByCategory.set('Flow Control', [{ type: 'flow_return', kindId: 'flow_return', kindVersion: 1, label: 'Return invocation', category: 'Flow Control',
        inputs: [EXEC_IN, { ...UNIT_INVOCATION_INPUT }], outputs: [], properties: { nativeReturnLanguage: targetLanguage, nativeReturnStyle: 'explicit', nativeInvocationVersion: 1 } }]);
    }
  }

  for (const kind of listCoreKinds()) {
    if (kind.kindId === 'native_scope' && (options.nativeControlLanguage !== targetLanguage || !['cpp', 'rust'].includes(String(targetLanguage)))) continue;
    if (kind.kindId === 'native_empty' && (targetLanguage !== 'cpp' || options.nativeControlLanguage !== 'cpp')) continue;
    if (kind.kindId === 'native_void_conversion') {
      if (targetLanguage === 'cpp' && nativeInvocation) {
        const category = spawnCatalogCategory(kind), items = coreByCategory.get(category) ?? [];
        for (const [type, label] of [['data_number', 'Convert number to void'], ['data_boolean', 'Convert Boolean to void']] as const) {
          const template = kindToSpawnTemplate(kind, namingConvention, targetLanguage);
          const inputs = [{ id: 'value', label: 'Value', type, required: true }];
          if (options.filterPin && ![...inputs, ...template.outputs].some(pin => pinsMatchFilter(pin, options.filterPin!))) continue;
          items.push({ ...template, label, inputs, properties: { nativeCallLanguage: 'cpp', nativeInvocationVersion: NATIVE_INVOCATION_VERSION } });
        }
        if (items.length) coreByCategory.set(category, items);
      }
      continue;
    }
    if (kind.kindId === 'parameter_set') continue; // Bound rows are supplied by the owning signature.
    if (kind.kindId === 'function_define' && !functionDeclareIsSpawnable(targetLanguage)) {
      continue;
    }
    if (kind.kindId === 'lambda_define' && !lambdaDefineIsSpawnable(targetLanguage)) {
      continue;
    }
    if (kind.kindId === 'flow_try' && !tryFlowIsSpawnable(targetLanguage)) {
      continue;
    }
    if (kind.kindId === 'yield_stmt' && !yieldStmtIsSpawnable(targetLanguage)) {
      continue;
    }
    if (kind.kindId === 'event_bind' && !eventBindIsSpawnable(targetLanguage)) {
      continue;
    }
    if (options.filterPin) {
      const hasMatch =
        kind.inputs.some((p) => pinsMatchFilter(p, options.filterPin)) ||
        kind.outputs.some((p) => pinsMatchFilter(p, options.filterPin));
      if (!hasMatch) continue;
    }
    const categoryName = spawnCatalogCategory(kind);
    const items = coreByCategory.get(categoryName) ?? [];
    items.push(kindToSpawnTemplate(kind, namingConvention, targetLanguage));
    items.push(...extraFunctionRoleSpawnRows(kind, namingConvention, targetLanguage));
    coreByCategory.set(categoryName, items);
  }

  if (targetLanguage === 'csharp' || options.nativeControlLanguage === targetLanguage && typeof targetLanguage === 'string' && ['cpp', 'rust', 'gdscript'].includes(targetLanguage)) {
    const items = coreByCategory.get('Set') ?? [];
    for (const fn of options.functions) for (const overload of fn.overloads) {
      if ((overload.graphTabId ?? fn.id) !== options.currentGraphId) continue;
      for (const parameter of overload.parameters.filter(parameter => ['data_number', 'data_boolean'].includes(parameter.type))) {
        const item: SpawnNodeTemplate = { type: 'parameter_set', kindId: 'parameter_set', kindVersion: 1, label: `Set parameter ${parameter.label}`, category: 'Parameters', inputs: [EXEC_IN, { id: 'val', label: 'New Value', type: parameter.type, required: true }], outputs: [EXEC_OUT], graphBinding: { kind: 'parameter_ref', symbolId: fn.id, overloadId: overload.id, parameterId: parameter.id }, properties: { functionId: fn.id, overloadId: overload.id, parameterId: parameter.id, parameterName: parameter.label, assignmentOperator: '=', prefix: false } };
        if (!options.filterPin || item.inputs.some(pin => pinsMatchFilter(pin, options.filterPin))) items.push(item);
      }
    }
    if (items.length) coreByCategory.set('Set', items);
  }

  const missingDeclares = expandMissingDeclareRows(options);
  if (missingDeclares.length > 0) {
    const missingDefines = missingDeclares.filter((i) => i.kindId === 'function_define');
    const missingOther = missingDeclares.filter((i) => i.kindId !== 'function_define');
    if (missingDefines.length > 0) {
      const existing = coreByCategory.get('Declare') ?? [];
      coreByCategory.set('Declare', [...missingDefines, ...existing]);
    }
    if (missingOther.length > 0) {
      const existing = coreByCategory.get('Declare') ?? [];
      coreByCategory.set('Declare', [...missingOther, ...existing]);
    }
  }

  const coreCategories: LibraryCategory[] = [...coreByCategory.entries()].map(([name, items]) => ({
    name,
    items,
  }));

  const categories = sortCatalogCategories([
    ...coreCategories,
    ...expandProjectSymbols(options),
    ...expandEnvironmentCategories(options),
  ]);
  return options.filterPin?.type === 'unit_invocation' ? categories.map(category => ({ ...category,
    items: category.items.filter(item => [...item.inputs, ...item.outputs].some(pin => pinsMatchFilter(pin, options.filterPin))) })).filter(category => category.items.length) : categories;
}

function expandEnvironmentCategories(options: ListRegistryOptions): LibraryCategory[] {
  if (!options.environmentManifest || !options.environmentId || !options.targetLanguage) {
    return [];
  }
  return expandEnvSymbols({
    environmentId: options.environmentId,
    manifest: options.environmentManifest,
    targetLanguage: options.targetLanguage,
    currentGraphId: options.currentGraphId,
  });
}

export { expandEnvSymbols as expandEnvironmentSymbols };

export function inferKindIdFromLabel(label: string, category: string): string | undefined {
  if (label === 'On Start') return 'event_on_start';
  if (label === 'On Update') return 'event_on_update';
  if (label.startsWith('On ')) return 'event_define';
  if (label.startsWith('Dispatch ')) return 'event_dispatch';
  if (label === 'Bind Event' || label.startsWith('Bind ')) return 'event_bind';
  if (label.startsWith('Emit ')) return 'event_emit';
  if (label.startsWith('Subscribe ')) return 'event_subscribe';
  if (label === 'Branch') return 'flow_branch';
  if (label === 'For Loop') return 'flow_for';
  if (label === 'While Loop') return 'flow_while';
  if (label === 'Switch') return 'flow_switch';
  if (label === 'Sequence') return 'flow_sequence';
  if (label === 'Try') return 'flow_try';
  if (label === 'Yield') return 'yield_stmt';
  if (label === 'Lambda') return 'lambda_define';
  if (label === 'Print String') return 'action_print';
  if (label === 'Get User Input') return 'action_get_input';
  if (label === 'Wait') return 'action_wait';
  if (label === 'Await Wait') return 'action_await_wait';
  if (label === 'To String') return 'convert_to_string';
  if (label === 'To Number') return 'convert_to_number';
  if (label === 'Math Add') return 'math_add';
  if (label === 'Math Subtract') return 'math_subtract';
  if (label === 'Math Multiply') return 'math_multiply';
  if (label === 'Math Divide') return 'math_divide';
  if (label.startsWith('Declare Class')) return 'class_define';
  if (label.startsWith('Declare Variable')) return 'var_define';
  if (label.startsWith('Declare Function')) return 'function_define';
  if (label.startsWith('Declare Event')) return 'event_member_define';
  if (label.startsWith('Declare ') && category === 'Events') return 'event_member_define';
  if (label.startsWith('Declare ') && category === 'Variables') return 'var_define';
  if (label.startsWith('Declare ')) return 'function_define'; // legacy labels
  if (label.startsWith('Define Class')) return 'class_define';
  if (label.startsWith('Define Variable')) return 'var_define';
  if (label.startsWith('Define Function')) return 'function_implement';
  if (label.startsWith('Define Event')) return 'event_member_define';
  if (label.startsWith('Define ') && category === 'Events') return 'event_member_define';
  if (label.startsWith('Define ') && category === 'Variables') return 'var_define';
  if (label.startsWith('Define ') && category === 'Project') return 'function_implement';
  if (label.startsWith('Get ')) return 'variable_get';
  if (label.startsWith('Set ')) return 'variable_set';
  if (label.startsWith('Call ')) return 'vvs.project.call_function';
  if (label.startsWith('Import ')) return 'vvs.project.import_module';
  if (label.startsWith('Use ')) return 'vvs.project.call_function';
  if (category === 'Events' && label !== 'On Start' && label !== 'On Update') return 'event_define';
  return undefined;
}

export function resolveNodeKindId(data: {
  kindId?: string;
  label: string;
  category: string;
  linkKind?: string;
  linkedGraphId?: string;
  graphBinding?: GraphBinding;
}): string {
  if (data.kindId) {
    if (data.kindId.startsWith('call_function_')) return 'vvs.project.call_function';
    if (data.kindId.startsWith('import_module_')) return 'vvs.project.import_module';
    if (data.kindId.startsWith('use_macro_')) return 'vvs.project.call_function';
    return data.kindId;
  }
  if (data.graphBinding?.kind === 'call_function' || data.linkKind === 'call_function') {
    return 'vvs.project.call_function';
  }
  if (data.graphBinding?.kind === 'dispatch_event') {
    return 'event_dispatch';
  }
  if (data.graphBinding?.kind === 'import_module' || data.linkKind === 'import_module') {
    return 'vvs.project.import_module';
  }
  if (data.graphBinding?.kind === 'use_macro' || data.linkKind === 'use_macro') {
    return 'vvs.project.call_function';
  }
  if (data.graphBinding?.kind === 'env_native') return 'env.call_native';
  if (data.graphBinding?.kind === 'env_event') return 'env.event_handler';
  return inferKindIdFromLabel(data.label, data.category) ?? data.label;
}

export const CORE_NODE_REGISTRY: Record<string, NodeKindDefinition> = Object.fromEntries(
  corePack.kinds
    .filter((k) => !(k as NodeKindDefinition).dynamic)
    .map((k) => [k.kindId, k as NodeKindDefinition])
);
