import type { TargetLanguage } from '@vvs/graph-types';
import { optionalSuitePresent, assertEmittedSuite, assertNativeTry } from '../ir/suites';
import type {
  IrForLoop,
  IrIfBranch,
  IrSequence,
  IrStatement,
  IrTry,
  IrWhileLoop,
} from '../ir/types';
import { formatEnumCaseLabel } from '../emit/enumAccess';
import { offsetSpans } from '../codeExpr';
import type { ExprSpan } from '../codeExpr';
import { createDefaultExprPrinter } from './expr';
import {
  appendBraceFamilyClose,
  blockCloseLine,
  condSpanOffset,
  forSpanOffset,
  ifElseLine,
  type BlockCloseKey,
} from './blockHelpers';
import {
  innerIndentUnit,
  isPackDrivenFamily,
  nestedIndent,
  printFromTemplate,
} from './template';
import type { PrintContext } from './types';

export interface BlockLineMeta {
  text: string;
  exprSpans?: ExprSpan[];
  exprSpanOffset?: number;
}

export interface BuiltBlock {
  lines: BlockLineMeta[];
}

function caseLabelLiteral(label: string): string {
  if (/^-?\d+(\.\d+)?$/.test(label)) return label;
  // Bare identifiers (member names, enum paths already formatted by formatSwitchCaseLabel)
  if (/^[A-Za-z_][\w.:]*$/.test(label)) return label;
  return JSON.stringify(label);
}

/** Prefer structured enum refs / legacy `Enum::Member` → pack `EnumMemberAccess`. */
export function formatSwitchCaseLabel(
  c: { label: string; enumName?: string; member?: string },
  family: string
): string {
  return formatEnumCaseLabel(c.label, family as TargetLanguage, {
    enumName: c.enumName,
    member: c.member,
  });
}

function bodyLines(
  stmts: IrStatement[],
  ctx: PrintContext,
  printBody: (stmts: IrStatement[], innerCtx: PrintContext) => string[],
  options?: { placeholder?: boolean }
): string[] {
  const printed = printBody(stmts, ctx);
  if (options?.placeholder !== false || stmts.length) assertEmittedSuite(printed.join('\n'), ctx.family, stmts[0]?.sourceGraphNodeId ?? 'structured body');
  if (printed.length > 0) return printed;
  if (options?.placeholder === false) return [];
  return [];
}

function appendBraceClose(ctx: PrintContext, lines: BlockLineMeta[], key: BlockCloseKey): void {
  appendBraceFamilyClose(ctx, lines, key);
}

export function buildIfBranch(
  stmt: IrIfBranch,
  ctx: PrintContext,
  printBody: (stmts: IrStatement[], innerCtx: PrintContext) => string[]
): BuiltBlock {
  const printExpr = createDefaultExprPrinter();
  const condPrinted = printExpr(stmt.condition, ctx);
  const inner = { ...ctx, indent: nestedIndent(ctx) };
  const trueStmts = bodyLines(stmt.trueBody, inner, printBody);
  const falseStmts =
    optionalSuitePresent(stmt.falseBody, stmt.falseBodyPresent) ? bodyLines(stmt.falseBody, inner, printBody) : [];

  if (!isPackDrivenFamily(ctx.family)) {
    return {
      lines: [{ text: `${ctx.indent}// if (${condPrinted.text})` }],
    };
  }

  const lines: BlockLineMeta[] = [];
  const header = printFromTemplate(ctx, 'IfBranchHeader', {
    cond: { text: condPrinted.text, spans: condPrinted.spans },
  });
  lines.push({
    text: header.text,
    exprSpans: condPrinted.spans,
    exprSpanOffset: condSpanOffset(ctx.family, ctx.indent, 'if'),
  });
  lines.push(...trueStmts.map((t) => ({ text: t })));
  if (optionalSuitePresent(stmt.falseBody, stmt.falseBodyPresent)) {
    lines.push({ text: ifElseLine(ctx) });
    lines.push(...falseStmts.map((t) => ({ text: t })));
  }
  if (ctx.family === 'javascript' || ctx.family === 'cpp' || ctx.family === 'rust' || ctx.family === 'csharp' || ctx.family === 'go') {
    lines.push({ text: blockCloseLine(ctx, 'IfBranchClose') });
  }
  return { lines };
}

export function buildForLoop(
  stmt: IrForLoop,
  ctx: PrintContext,
  printBody: (stmts: IrStatement[], innerCtx: PrintContext) => string[]
): BuiltBlock {
  const printExpr = createDefaultExprPrinter();
  const firstPrinted = printExpr(stmt.first, ctx);
  const lastPrinted = printExpr(stmt.last, ctx);
  const inner = { ...ctx, indent: nestedIndent(ctx) };
  const bodyStmts = bodyLines(stmt.body, inner, printBody);

  if (!isPackDrivenFamily(ctx.family)) {
    return {
      lines: [{ text: `${ctx.indent}// for ${stmt.indexVar}` }],
    };
  }

  const lines: BlockLineMeta[] = [];
  const header = printFromTemplate(ctx, 'ForLoopHeader', {
    index: stmt.indexVar,
    first: firstPrinted.text,
    last: lastPrinted.text,
  });
  lines.push({
    text: header.text,
    exprSpans: [...firstPrinted.spans, ...offsetSpans(lastPrinted.spans, firstPrinted.text.length + ', '.length)],
    exprSpanOffset: forSpanOffset(ctx.family, ctx.indent, stmt.indexVar),
  });
  lines.push(...bodyStmts.map((t) => ({ text: t })));
  appendBraceClose(ctx, lines, 'ForLoopClose');
  return { lines };
}

export function buildWhileLoop(
  stmt: IrWhileLoop,
  ctx: PrintContext,
  printBody: (stmts: IrStatement[], innerCtx: PrintContext) => string[]
): BuiltBlock {
  const printExpr = createDefaultExprPrinter();
  const condPrinted = printExpr(stmt.condition, ctx);
  const inner = { ...ctx, indent: nestedIndent(ctx) };
  const bodyStmts = bodyLines(stmt.body, inner, printBody);

  if (!isPackDrivenFamily(ctx.family)) {
    return {
      lines: [{ text: `${ctx.indent}// while (${condPrinted.text})` }],
    };
  }

  const lines: BlockLineMeta[] = [];
  const header = printFromTemplate(ctx, 'WhileLoopHeader', {
    cond: { text: condPrinted.text, spans: condPrinted.spans },
  });
  lines.push({
    text: header.text,
    exprSpans: condPrinted.spans,
    exprSpanOffset: condSpanOffset(ctx.family, ctx.indent, 'while'),
  });
  lines.push(...bodyStmts.map((t) => ({ text: t })));
  appendBraceClose(ctx, lines, 'WhileLoopClose');
  return { lines };
}

export function buildSequence(
  stmt: IrSequence,
  ctx: PrintContext,
  printBody: (stmts: IrStatement[], innerCtx: PrintContext) => string[]
): BuiltBlock {
  const inner = { ...ctx, indent: nestedIndent(ctx) };
  const stepLines = stmt.steps.flatMap((step) =>
    bodyLines(step, inner, printBody, { placeholder: false })
  );

  if (!isPackDrivenFamily(ctx.family)) {
    return { lines: [{ text: `${ctx.indent}// sequence` }] };
  }

  const lines: BlockLineMeta[] = [];
  if (ctx.family === 'python' || ctx.family === 'verse' || ctx.family === 'gdscript') {
    lines.push({ text: printFromTemplate(ctx, 'SequenceHeader', {}).text });
    lines.push(...stepLines.map((t) => ({ text: t })));
    return { lines };
  }

  lines.push({ text: printFromTemplate(ctx, 'SequenceHeader', {}).text });
  lines.push({ text: printFromTemplate(ctx, 'SequenceComment', {}).text });
  lines.push(...stepLines.map((t) => ({ text: t })));
  lines.push({ text: printFromTemplate(ctx, 'SequenceClose', {}).text });
  return { lines };
}

/** Switch uses registered TS printers — re-export case label helper for printers. */
export { caseLabelLiteral };

export function tryCatchClause(
  family: string,
  catchType?: string,
  catchName?: string
): string {
  const typ = catchType?.trim() ?? '';
  const name = catchName?.trim() ?? '';
  if (family === 'python' || family === 'gdscript') {
    if (typ && name) return `except ${typ} as ${name}:`;
    if (typ) return `except ${typ}:`;
    if (name) return `except Exception as ${name}:`;
    return 'except:';
  }
  if (family === 'javascript') {
    return name ? `} catch (${name}) {` : '} catch {';
  }
  if (family === 'csharp') {
    if (typ && name) return `} catch (${typ} ${name}) {`;
    if (typ) return `} catch (${typ}) {`;
    if (name) return `} catch (Exception ${name}) {`;
    return '} catch {';
  }
  if (family === 'cpp') {
    if (typ && name) return `} catch (${typ}& ${name}) {`;
    if (typ) return `} catch (${typ}&) {`;
    return '} catch (...) {';
  }
  return name ? `} catch (${name}) {` : '} catch {';
}

export function buildTry(
  stmt: IrTry,
  ctx: PrintContext,
  printBody: (stmts: IrStatement[], innerCtx: PrintContext) => string[]
): BuiltBlock {
  const inner = { ...ctx, indent: nestedIndent(ctx) };
  const tryStmts = bodyLines(stmt.tryBody, inner, printBody);
  assertNativeTry(ctx.family, stmt.finallyBody !== undefined);
  const printCatch = optionalSuitePresent(stmt.catchBody, stmt.catchBodyPresent) || stmt.finallyBody === undefined;
  const catchStmts = printCatch ? bodyLines(stmt.catchBody, inner, printBody) : [];
  const finallyStmts =
    stmt.finallyBody !== undefined
      ? bodyLines(stmt.finallyBody, inner, printBody)
      : [];

  if (!isPackDrivenFamily(ctx.family)) {
    return { lines: [{ text: `${ctx.indent}// try` }] };
  }

  const lines: BlockLineMeta[] = [];
  lines.push({ text: printFromTemplate(ctx, 'TryHeader', {}).text });
  lines.push(...tryStmts.map((text) => ({ text })));
  if (printCatch) {
    lines.push({
      text: printFromTemplate(ctx, 'TryCatchHeader', {
        catchClause: tryCatchClause(ctx.family, stmt.catchType, stmt.catchName),
      }).text,
    });
    lines.push(...catchStmts.map((text) => ({ text })));
  }
  if (stmt.finallyBody !== undefined && ctx.profile?.templates.TryFinallyHeader) {
    lines.push({ text: printFromTemplate(ctx, 'TryFinallyHeader', {}).text });
    lines.push(...finallyStmts.map((text) => ({ text })));
  }
  if (ctx.family === 'javascript' || ctx.family === 'cpp' || ctx.family === 'csharp' || ctx.family === 'go') {
    lines.push({ text: blockCloseLine(ctx, 'TryClose') });
  }
  return { lines };
}

export function builtBlockToText(block: BuiltBlock): string {
  return block.lines.map((l) => l.text).join('\n');
}

export function innerIndentCtx(ctx: PrintContext): PrintContext {
  return { ...ctx, indent: nestedIndent(ctx) };
}

export { innerIndentUnit, condSpanOffset, forSpanOffset, blockCloseLine, ifElseLine };
