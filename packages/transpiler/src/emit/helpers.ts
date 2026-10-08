import type { FunctionSymbol, TargetLanguage } from '@vvs/graph-types';
import { defaultCodegenTarget } from '@vvs/graph-types';
import { isNodeEffectiveForLanguage } from '@vvs/language-profiles';
import { CodeSink } from '../codeSink';
import type { IrEventHandler, IrModule, IrModuleImport, IrStatement } from '../ir/types';
import { createPrintContext, type PrintContext } from '../print';
import { bodyIndent } from '../lower/graphToIr';
import type { ProjectEnvironmentManifest } from '@vvs/environment-templates';
import {
  overloadParamNames,
  renderFunctionDeclPrototype,
  renderFunctionDefHeader,
  renderFunctionDefOutOfLineHeader,
} from './shell';
import { appendIrStatements } from './sinkStatements';
import { assertVisibleSuite } from '../lower/visibleSuites';
import { applyGdscriptClassContext } from './gdscriptClassContext';

export { overloadParamNames } from './shell';

export function functionNeedsAsync(
  ir: IrModule,
  funcId: string,
  properties?: Record<string, unknown>
): boolean {
  // Async keyword only from define-node `isAsync` (or dual-written symbol flags) — never infer from body.
  if (properties?.isAsync != null) return Boolean(properties.isAsync);
  const member = ir.members.find(
    (m): m is Extract<import('../ir/types').IrMemberDecl, { kind: 'FunctionDecl' }> =>
      m.kind === 'FunctionDecl' && m.symbol.id === funcId
  );
  if (member?.properties?.isAsync != null) return Boolean(member.properties.isAsync);
  const func = ir.functions.find((f) => f.id === funcId);
  return Boolean(func?.flags?.async);
}

export function formatFunctionDefHeader(
  func: FunctionSymbol,
  targetLanguage: TargetLanguage,
  isAsync = false,
  properties?: Record<string, unknown>,
  className?: string,
  nativeParamList?: string,
  memberIndent?: string
): string {
  return renderFunctionDefHeader(func, targetLanguage, isAsync, properties, className, nativeParamList, memberIndent);
}

/** C++ out-of-line `void Class::Name(...) {` — requires FunctionDefOutOfLineOpen pack slot. */
export function formatFunctionDefOutOfLineHeader(
  func: FunctionSymbol,
  className: string,
  targetLanguage: TargetLanguage,
  isAsync = false,
  properties?: Record<string, unknown>
): string {
  return renderFunctionDefOutOfLineHeader(
    func,
    className,
    targetLanguage,
    isAsync,
    properties
  );
}

/** C++-style declaration prototype (`void foo();`) — null when the target has no separate declare form. */
export function formatFunctionDeclPrototype(
  func: FunctionSymbol,
  targetLanguage: TargetLanguage,
  properties?: Record<string, unknown>,
  className?: string
): string | null {
  return renderFunctionDeclPrototype(func, targetLanguage, properties, className);
}

export function printContextForIr(
  ir: IrModule,
  indent: string,
  environmentManifest?: ProjectEnvironmentManifest
): PrintContext {
  const target = ir.codegenTarget ?? defaultCodegenTarget(ir.targetLanguage);
  const family = target?.family ?? 'python';
  return applyGdscriptClassContext(ir, createPrintContext(
    family,
    target?.capabilities ?? [],
    indent,
    target?.packLock,
    environmentManifest
  ));
}

export { appendIrStatements } from './sinkStatements';

const IMPORT_MODULE_KIND = 'vvs.project.import_module';

function moduleImportProps(stmt: IrModuleImport): Record<string, unknown> {
  return {
    targetLanguages: stmt.targetLanguages,
  };
}

/**
 * Emit one import statement at the current sink position (canvas chain order).
 * Language-gated imports that do not match the target:
 * - emitUnsupportedComments true (default) → pack `(x)` comment + sourceMap tag
 * - false → omit
 */
export function appendImportStatement(
  sink: CodeSink,
  ir: IrModule,
  stmt: IrStatement,
  environmentManifest?: ProjectEnvironmentManifest
): boolean {
  const ctx = printContextForIr(ir, '', environmentManifest ?? ir.environmentManifest);

  if (stmt.kind !== 'ModuleImport') {
    appendIrStatements(sink, [stmt], ctx);
    return true;
  }

  const effective = isNodeEffectiveForLanguage(
    IMPORT_MODULE_KIND,
    moduleImportProps(stmt),
    ir.targetLanguage
  );
  if (effective) {
    appendIrStatements(sink, [stmt], ctx);
    return true;
  }
  // Language-gated Import Module: omit. Do not pile other-language (x) Import lines.
  return false;
}

/**
 * @deprecated Prefer emitting Import Module members in canvas chain order via
 * `appendIrMembersInOrder`. Kept for any leftover `ir.imports` not on the chain.
 */
export function appendHoistedImports(
  sink: CodeSink,
  ir: IrModule,
  environmentManifest?: ProjectEnvironmentManifest
): void {
  if (ir.imports.length === 0) return;
  let wroteAny = false;
  for (const stmt of ir.imports) {
    if (appendImportStatement(sink, ir, stmt, environmentManifest)) wroteAny = true;
  }
  if (wroteAny) sink.appendRaw('');
}

export function appendFunctionBody(
  sink: CodeSink,
  ir: IrModule,
  funcId: string,
  _emptyLine: string,
  environmentManifest?: ProjectEnvironmentManifest,
  sourceGraphNodeId?: string,
  /** Override pack bodyIndent (e.g. C++ out-of-line uses 4 spaces). */
  indentOverride?: string,
  options?: { onBeforeNode?: (sourceGraphNodeId: string, indent: string) => void }
): void {
  const body = ir.functionBodies[funcId];
  const bodyStartLine = sink.lineCount + 1;
  if (ir.targetLanguage === 'python' || ir.targetLanguage === 'gdscript') assertVisibleSuite(body, sourceGraphNodeId ?? funcId, ir.codegenTarget?.family ?? ir.targetLanguage);
  if (!body || body.length === 0) return;
  const family = ir.codegenTarget?.family ?? 'python';
  const indent = indentOverride ?? bodyIndent(family);
  const ctx = printContextForIr(ir, indent, environmentManifest);
  appendIrStatements(sink, body, ctx, {
    emitUnsupportedComments: ir.emitUnsupportedComments,
    onBeforeNode: options?.onBeforeNode,
  });
  if (sourceGraphNodeId) {
    sink.tagRange(sourceGraphNodeId, bodyStartLine, sink.lineCount);
  }
}

export type StartHandlerAppender = (
  sink: CodeSink,
  sourceGraphNodeId: string,
  body: IrStatement[]
) => void;

export type EventHandlerAppender = (
  sink: CodeSink,
  handler: IrEventHandler
) => void;
