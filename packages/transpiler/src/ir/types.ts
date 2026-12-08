import type {
  ClassSymbol,
  FunctionSymbol,
  GraphDocument,
  ProjectEventDefinition,
  TargetLanguage,
  VariableSymbol,
  CodegenTarget,
} from '@vvs/graph-types';

/** Structured IR schema version (semver major). */
export const IR_VERSION = 27;

export type IrStmtKind =
  | 'DeclareLocal'
  | 'CallFunction'
  | 'AssignVariable'
  | 'IfBranch'
  | 'ForLoop'
  | 'ForEach'
  | 'WhileLoop'
  | 'Switch'
  | 'Sequence'
  | 'ScopeBlock'
  | 'EmptyStatement'
  | 'DeclarationGroup'
  | 'BindingGroup'
  | 'Print'
  | 'Return'
  | 'LanguageDirective'
  | 'Pass'
  | 'Break'
  | 'Continue'
  | 'EventHandler'
  | 'DispatchEvent'
  | 'BindEvent'
  | 'ModuleImport'
  | 'ImportClass'
  | 'AwaitWait'
  | 'SubscribeEvent'
  | 'EmitEvent'
  | 'CallNative'
  | 'ArrayPush'
  | 'CommentFallback'
  | 'Try'
  | 'Yield';

export interface IrBase {
  kind: IrStmtKind;
  sourceGraphNodeId: string;
}

// ── Expression IR (language-neutral) ────────────────────────────────────────

export type IrExprKind =
  | 'NativeExpression'
  | 'Literal'
  | 'InstanceRef'
  | 'LocalRef'
  | 'BinaryOp'
  | 'Comparison'
  | 'ConvertToString'
  | 'ConvertToNumber'
  | 'GetInputTemp'
  | 'EnumMember'
  | 'Lambda'
  | 'CallExpr';

export interface IrExprBase {
  kind: IrExprKind;
  sourceGraphNodeId: string;
}

export interface IrLiteral extends IrExprBase {
  kind: 'Literal';
  value: string | number | boolean;
  literalType: 'string' | 'number' | 'boolean' | 'null' | 'raw';
}

export interface IrInstanceRef extends IrExprBase {
  kind: 'InstanceRef';
  name: string;
  /** Ancestor hops for Rust composition projection (`self.base.` / `self.base.base.`). */
  inheritedDepth?: number;
}

export interface IrLocalRef extends IrExprBase {
  kind: 'LocalRef';
  name: string;
}

export interface IrBinaryOp extends IrExprBase {
  kind: 'BinaryOp';
  op: '+' | '-' | '*' | '/';
  left: IrExpr;
  right: IrExpr;
}

export interface IrComparison extends IrExprBase {
  kind: 'Comparison';
  operator: '===' | '!==' | '==' | '!=' | '<' | '<=' | '>' | '>=';
  mode: 'js-strict' | 'number' | 'string' | 'boolean';
  left: IrExpr;
  right: IrExpr;
}

export interface IrConvertToString extends IrExprBase {
  kind: 'ConvertToString';
  value: IrExpr;
}

export interface IrConvertToNumber extends IrExprBase {
  kind: 'ConvertToNumber';
  value: IrExpr;
  numberMode?: 'number' | 'parseFloat';
}

export interface IrGetInputTemp extends IrExprBase {
  kind: 'GetInputTemp';
  tempName: string;
}

/** Canvas `expr_enum_member` — pack formats `Enum.Member` / `Enum::Member`. */
export interface IrEnumMember extends IrExprBase {
  kind: 'EnumMember';
  enumName: string;
  member: string;
}

export interface IrLambda extends IrExprBase {
  kind: 'Lambda';
  params: string[];
  body: IrExpr;
  capture: boolean;
}

/** Call node used as a value (return pin). Same slots as IrCallFunction. */
export interface IrCallExpr extends IrExprBase {
  kind: 'CallExpr';
  calleeName: string;
  args?: IrExpr[];
  argumentNames?: string[];
  instanceCall: boolean;
  targetClassName?: string;
  crossClass?: boolean;
  inheritedDepth?: number;
  isSuper?: boolean;
  isSuperConstructor?: boolean;
  parentClassName?: string;
}

/** Actual unit invocation ownership; never a scalar value or IrExpr. */
export interface IrUnitInvocation extends Omit<IrCallExpr, 'kind'> {
  kind: 'UnitInvocation';
  nativeLanguage: import('@vvs/graph-types').NativeScalarLanguage;
  groupDepth?: number;
  voidConversionNodeId?: string;
}

export type IrExpr =
  | IrNativeExpression
  | IrLiteral
  | IrInstanceRef
  | IrLocalRef
  | IrBinaryOp
  | IrComparison
  | IrConvertToString
  | IrConvertToNumber
  | IrGetInputTemp
  | IrEnumMember
  | IrLambda
  | IrCallExpr;

export interface IrNativeExpression extends IrExprBase {
  kind: 'NativeExpression';
  settings: import('@vvs/graph-types').NativeExpressionSettings;
  operands: IrExpr[];
}

// ── Structured statement IR ─────────────────────────────────────────────────

export interface IrCallFunction extends IrBase {
  kind: 'CallFunction';
  /** Authored final unit call spelling in its actual Rust region. */
  nativeStyle?: 'rust-unit-tail';
  calleeName: string;
  args?: IrExpr[];
  argumentNames?: string[];
  /** When true, emit as instance method call (self/this receiver). */
  instanceCall: boolean;
  /** Owning class module name when calling across class boundaries. */
  targetClassName?: string;
  crossClass?: boolean;
  /** Ancestor hops for Rust composition projection (`self.base.method()`). */
  inheritedDepth?: number;
  /** Call the parent implementation (`super.Foo` / `Parent::Foo` / `self.base.Foo`). */
  isSuper?: boolean;
  isSuperConstructor?: boolean;
  /** Parent class name for languages that qualify Super (`Parent::Foo`, `self.Parent.Foo`). */
  parentClassName?: string;
}

export interface IrPrint extends IrBase {
  kind: 'Print';
  value: IrExpr;
}

export interface IrDeclareLocal extends IrBase {
  kind: 'DeclareLocal';
  name: string;
  variableType: string;
  defaultValue?: unknown;
  initializer?: IrExpr;
  declarationKind?: 'let' | 'const' | 'var';
  nativeLocalStyle?: 'go-short' | 'go-var' | 'go-const' | 'csharp-typed' | 'csharp-var' | 'csharp-const' | 'cpp-scalar' | 'rust-scalar' | 'gdscript-scalar';
  nativeType?: import('@vvs/graph-types').GoScalarType | import('@vvs/graph-types').CSharpIntegerType | import('@vvs/graph-types').NativeScalarSignatureType | 'untyped' | 'var';
  nativeAuthoredType?: string;
  nativeInferenceMode?: import('@vvs/graph-types').NativeScalarInferenceMode;
  nativeMutable?: boolean;
}

export type AssignKind = 'variable_set' | 'get_input';

export interface IrAssignVariable extends IrBase {
  kind: 'AssignVariable';
  assignKind: AssignKind;
  nativeLocalLanguage?: import('@vvs/graph-types').NativeScalarLanguage;
  targetName: string;
  targetBinding: 'instance' | 'local';
  /** Ancestor hops for Rust composition projection (`self.base.field =`). */
  inheritedDepth?: number;
  value?: IrExpr;
  inputKind?: 'text' | 'number';
  prompt?: IrExpr;
  operator?: '=' | '+=' | '-=' | '*=' | '/=' | '++' | '--' | '%=' | '&=' | '|=' | '^=' | '&^=' | '<<=' | '>>=' | '>>>=';
  prefix?: boolean;
}

export interface IrIfBranch extends IrBase {
  kind: 'IfBranch';
  condition: IrExpr;
  trueBody: IrStatement[];
  falseBody: IrStatement[];
  /** Actual authored false execution wire, even when lowering yields no statements. */
  falseBodyPresent?: boolean;
  nativeControl?: { language: 'cpp' | 'rust' | 'gdscript'; style: 'statement' | 'rust-tail' };
}

export interface IrForLoop extends IrBase {
  kind: 'ForLoop';
  indexVar: string;
  first: IrExpr;
  last: IrExpr;
  body: IrStatement[];
  header?: { initializer: IrDeclareLocal; condition: IrExpr; update: IrAssignVariable };
  range?: { args: IrExpr[]; indexNodeId: string };
}

export interface IrForEach extends IrBase {
  kind: 'ForEach';
  elementVar: string;
  /** Element pin / inferred collection element type — pack slot `{elementType}`. */
  elementType?: import('@vvs/graph-types').PinType | string;
  collection: IrExpr;
  body: IrStatement[];
}

export interface IrArrayPush extends IrBase {
  kind: 'ArrayPush';
  array: IrExpr;
  value: IrExpr;
}

export interface IrWhileLoop extends IrBase {
  kind: 'WhileLoop';
  condition: IrExpr;
  body: IrStatement[];
}

export interface IrSwitchCase {
  /** Display / fallback label (member name, number, or legacy `Enum::Member`). */
  label: string;
  /** When set with `member`, emit via pack `EnumMemberAccess`. */
  enumName?: string;
  member?: string;
  body: IrStatement[];
}

export interface IrSwitch extends IrBase {
  kind: 'Switch';
  selector: IrExpr;
  cases: IrSwitchCase[];
  defaultBody: IrStatement[];
  defaultBodyPresent?: boolean;
}

export interface IrSequence extends IrBase {
  kind: 'Sequence';
  steps: IrStatement[][];
}

/** One authored lexical block; overflow context never introduces hidden casts. */
export type IrScopeBlock = IrBase & {
  kind: 'ScopeBlock';
  body: IrStatement[];
} & ({ overflowContext: 'default' | 'checked' | 'unchecked'; nativeLanguage?: undefined; nativeStyle?: undefined; nativeTail?: undefined }
  | { nativeLanguage: 'cpp' | 'rust' | 'gdscript'; nativeStyle: 'block' | 'suite' | 'embedded'; nativeTail: boolean; overflowContext?: undefined });

export interface IrEmptyStatement extends IrBase { kind: 'EmptyStatement'; nativeLanguage: 'cpp' }

export type IrDeclarationGroup = IrBase & {
  kind: 'DeclarationGroup';
  isConst: boolean;
  body: IrDeclareLocal[];
} & ({ nativeLanguage: 'cpp'; nativeType: import('@vvs/graph-types').NativeScalarSignatureType; nativeAuthoredType: string; nativeInferenceMode?: 'cpp-auto' }
  | { nativeLanguage?: undefined; nativeType: import('@vvs/graph-types').CSharpScalarType; nativeAuthoredType?: undefined });

/** Authored group ownership; Python evaluates its sole RHS before ordered targets. */
export type IrBindingGroup = IrBase & { kind: 'BindingGroup' } & (
  { form: 'javascript-declaration'; declarationKind: 'let' | 'const'; body: IrDeclareLocal[] } |
  { form: 'python-assignment-chain'; value: IrExpr; body: []; targets: { sourceGraphNodeId: string; symbolId: string; name: string; role: 'declare' | 'assign' }[] }
);

export interface IrDispatchEvent extends IrBase {
  kind: 'DispatchEvent';
  handlerName: string;
  args: IrExpr[];
  /** True when dispatching an event owned by another class (not inherited). */
  crossClass?: boolean;
  /** Module/class name for cross-class receiver construction. */
  targetClassName?: string;
  /** Dispatch the parent handler (`super.on_Foo` / `Parent::on_Foo`). */
  isSuper?: boolean;
  isSuperConstructor?: boolean;
  parentClassName?: string;
}

/** One visible registration statement. No hidden listener list. */
export interface IrBindEvent extends IrBase {
  kind: 'BindEvent';
  /** Event name from binding (identifier / string). */
  eventName: string;
  /** Handler stem for on_{stem}, matching event_define / event_dispatch. */
  handlerName: string;
  /** Wired target pin; omitted → instance receiver (this/self). */
  target?: IrExpr;
  /** Wired event pin; omitted → eventName (quoted on JS/GDScript). */
  event?: IrExpr;
  /** Wired handler pin; omitted → {receiver}.on_{handlerName}. */
  handler?: IrExpr;
}

export interface IrEmitEvent extends IrBase {
  kind: 'EmitEvent';
  eventKey: string;
  args: IrExpr[];
}

export interface IrSubscribeEvent extends IrBase {
  kind: 'SubscribeEvent';
  eventKey: string;
  handlerName: string;
}

export interface IrAwaitWait extends IrBase {
  kind: 'AwaitWait';
  seconds: IrExpr;
  async: boolean;
}

export type IrModuleImportStyle = 'module' | 'from' | 'include_system';

export interface IrModuleImport extends IrBase {
  kind: 'ModuleImport';
  moduleSlug: string;
  /** Canvas node label — used for `(x)` unsupported comment lines. */
  displayLabel?: string;
  /** `from` → ModuleImportFrom; `include_system` → ModuleImportIncludeSystem; else ModuleImport. */
  importStyle?: IrModuleImportStyle;
  /** Named imports for `from` style (e.g. `Enum`). */
  importNames?: string[];
  /** When non-empty, emit only for these target languages. */
  targetLanguages?: string[];
  /** When set, emit only for this class module. */
  ownerClassId?: string;
}

export interface IrImportClass extends IrBase {
  kind: 'ImportClass';
  className: string;
  moduleName: string;
  alias?: string;
}

export interface IrCallNative extends IrBase {
  kind: 'CallNative';
  manifestMethodId: string;
  argExprs: Record<string, IrExpr>;
}

export type IrReturn = IrBase & { kind: 'Return' } & (
  | { unitInvocation: IrUnitInvocation; nativeStyle?: never; value?: never; values?: never }
  | { unitInvocation?: never; nativeStyle?: 'rust-tail'; value?: IrExpr; values?: IrExpr[] }
);

export interface IrBreak extends IrBase {
  kind: 'Break';
}

export interface IrContinue extends IrBase {
  kind: 'Continue';
}

export interface IrCommentFallback extends IrBase {
  kind: 'CommentFallback';
  /** Original intended statement kind (diagnostics / fallback labeling). */
  intendedKind: IrStmtKind;
  comment: string;
}

export interface IrTry extends IrBase {
  kind: 'Try';
  tryBody: IrStatement[];
  catchBody: IrStatement[];
  catchBodyPresent?: boolean;
  catchType?: string;
  catchName?: string;
  /** Omitted when the finally pin is unwired. */
  finallyBody?: IrStatement[];
}

export interface IrYield extends IrBase {
  kind: 'Yield';
  value?: IrExpr;
}

export interface IrLanguageDirective extends IrBase { kind: 'LanguageDirective'; value: string }
export interface IrPass extends IrBase { kind: 'Pass' }

export type IrStructuredStatement =
  | IrCallFunction
  | IrAssignVariable
  | IrIfBranch
  | IrForLoop
  | IrForEach
  | IrWhileLoop
  | IrSwitch
  | IrSequence
  | IrScopeBlock
  | IrEmptyStatement
  | IrDeclarationGroup
  | IrBindingGroup
  | IrPrint
  | IrReturn
  | IrLanguageDirective
  | IrPass
  | IrBreak
  | IrContinue
  | IrDispatchEvent
  | IrBindEvent
  | IrModuleImport
  | IrImportClass
  | IrAwaitWait
  | IrSubscribeEvent
  | IrEmitEvent
  | IrCallNative
  | IrArrayPush
  | IrCommentFallback
  | IrDeclareLocal
  | IrTry
  | IrYield;

export type IrStatement = IrStructuredStatement;

export interface IrEventHandler {
  kind: 'EventHandler';
  sourceGraphNodeId: string;
  handlerName: string;
  paramNames: string[];
  body: IrStatement[];
  isConstructor?: boolean;
  /** Handler-node properties (e.g. isOverride) from canvas. */
  properties?: Record<string, unknown>;
}

export interface IrStartEvent {
  sourceGraphNodeId: string;
  isExplicitStartEvent: boolean;
}

/** Canvas-ordered member declaration from define nodes on the class graph. */
export type IrMemberDecl =
  | IrPass
  | { kind: 'PackageDecl'; sourceGraphNodeId: string; name: string; wordBits?: import('@vvs/graph-types').GoWordBits }
  | IrLanguageDirective
  | {
      kind: 'ClassDecl';
      sourceGraphNodeId: string;
      name: string;
      extendsType?: string;
      properties?: Record<string, unknown>;
    }
  | {
      kind: 'VariableDecl';
      sourceGraphNodeId: string;
      symbol: VariableSymbol;
      properties?: Record<string, unknown>;
    }
  | {
      kind: 'FunctionDecl';
      nativeParameters?: (import('@vvs/graph-types').NativeParameter & { defaultExpression?: IrExpr })[];
      sourceGraphNodeId: string;
      /** Canvas `function_define` (Declare) — maps to prototype or U66 `(x)` only. */
      declareSourceGraphNodeId?: string;
      /** Canvas `function_implement` (Define) — method/`def` header + body (U81). */
      implementSourceGraphNodeId?: string;
      /** When false, Declare only — never invent a stub body. */
      emitBody: boolean;
      symbol: FunctionSymbol;
      overloads: { id: string; tabId: string }[];
      properties?: Record<string, unknown>;
    }
  | {
      kind: 'EventDecl';
      sourceGraphNodeId: string;
      /** Canvas `event_define` handler node — owns def + body highlight when present. */
      handlerSourceGraphNodeId?: string;
      symbol: ProjectEventDefinition;
      handlerName: string;
      paramNames: string[];
      body: IrStatement[];
      properties?: Record<string, unknown>;
    }
  | {
      kind: 'EnumDecl';
      sourceGraphNodeId: string;
      name: string;
      members: string[];
      properties?: Record<string, unknown>;
    }
  | IrModuleImport
  | IrImportClass;

export interface IrClass {
  classId: string;
  name: string;
  extendsType?: string;
  isGlobalScope?: boolean;
  members: IrMemberDecl[];
  onStartBody: IrStatement[];
  eventHandlers: IrEventHandler[];
  functionBodies: Record<string, IrStatement[]>;
}

export interface IrProject {
  classes: IrClass[];
  targetLanguage: TargetLanguage;
  codegenTarget?: CodegenTarget;
}

export interface IrModule {
  moduleName: string;
  extendsType: string;
  targetLanguage: TargetLanguage;
  codegenTarget?: CodegenTarget;
  filePath: string;
  tabId: string;
  tabLabel?: string;
  isFunctionTab: boolean;
  activeFunction?: FunctionSymbol;
  variables: VariableSymbol[];
  functions: FunctionSymbol[];
  projectEvents: ProjectEventDefinition[];
  documents?: Record<string, GraphDocument>;
  startEvent?: IrStartEvent;
  imports: IrStatement[];
  onStartBody: IrStatement[];
  eventHandlers: IrEventHandler[];
  functionBodies: Record<string, IrStatement[]>;
  execOrder: string[];
  handlerNodeLabels: string[];
  environmentManifest?: import('@vvs/environment-templates').ProjectEnvironmentManifest;
  /** Ordered canvas define nodes; empty when the class graph has no define chain. */
  members: IrMemberDecl[];
  activeClass?: ClassSymbol;
  /**
   * When true (default), gated ModuleImport mismatches emit `(x)` comment lines.
   * When false, mismatched imports are omitted (legacy silent skip).
   */
  emitUnsupportedComments?: boolean;
  /**
   * When true (default), author Comment [C] boxes emit pack-prefixed lines (U68/U69).
   * Independent of emitUnsupportedComments.
   */
  emitUserComments?: boolean;
  /**
   * Author comments from `vvs_comment_node`. Emit before `beforeNodeId` when set;
   * otherwise as orphan file-scope lines (after imports), Y-ordered.
   */
  userComments?: IrUserComment[];
}

/** Canvas Comment [C] — author text, never `(x)`. */
export interface IrUserComment {
  sourceGraphNodeId: string;
  text: string;
  absoluteY: number;
  /** Emit immediately before this graph node's codegen (first wrapped child). */
  beforeNodeId?: string;
}
