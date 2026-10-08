import { CodeSink } from '../codeSink';
import { optionalSuitePresent, assertEmittedSuite, assertNativeTry } from '../ir/suites';
import { assertVisibleSuite } from '../lower/visibleSuites';
import { offsetSpans } from '../codeExpr';
import type {
  IrArrayPush,
  IrForEach,
  IrForLoop,
  IrIfBranch,
  IrSequence,
  IrScopeBlock,
  IrStatement,
  IrSwitch,
  IrTry,
  IrWhileLoop,
} from '../ir/types';
import {
  blockCloseLine,
  condSpanOffset,
  forSpanOffset,
  formatSwitchCaseLabel,
  ifElseLine,
  innerIndentCtx,
  tryCatchClause,
} from '../print/blocks';
import { createDefaultExprPrinter } from '../print/expr';
import { printStatement } from '../print';
import {
  blockPlaceholder,
  innerIndentUnit,
  isPackDrivenFamily,
  printFromTemplate,
  tryPrintFromTemplate,
  commentPrefixFromPack,
} from '../print/template';
import { printSwitchSelectBind, SWITCH_SEL_TEMP } from '../print/printers/switchSelectBind';
import type { PrintContext } from '../print/types';
import { nativeScopeLayout, assertNativeBranchLayout } from '../print/nativeControl';
import { typeNameForPin } from './emitTypes';
import type { TargetLanguage } from '@vvs/graph-types';
import { isNodeEffectiveForLanguage } from '@vvs/language-profiles';
import type { IrModuleImport } from '../ir/types';

const NESTED_BODY_KINDS = new Set(['IfBranch', 'ForLoop', 'ForEach', 'WhileLoop', 'Switch', 'Sequence', 'ScopeBlock', 'Try']);
const IMPORT_MODULE_KIND = 'vvs.project.import_module';

export type AppendIrStatementsOptions = {
  emitUnsupportedComments?: boolean;
  /** Author Comment [C] attach — called with each statement's sourceGraphNodeId + indent. */
  onBeforeNode?: (sourceGraphNodeId: string, indent: string) => void;
};

function appendModuleImportStatement(
  sink: CodeSink,
  stmt: IrModuleImport,
  ctx: PrintContext,
  _emitUnsupportedComments = true
): void {
  const effective = isNodeEffectiveForLanguage(
    IMPORT_MODULE_KIND,
    { targetLanguages: stmt.targetLanguages },
    ctx.family as TargetLanguage
  );
  if (effective) {
    appendLeafStatement(sink, stmt, ctx);
    return;
  }
  // Language-gated Import Module: omit. Do not leave leftover (x) Import in branch bodies.
  return;
}

function appendRawWithExprSpans(
  sink: CodeSink,
  line: string,
  spans: { nodeId: string; start: number; end: number }[],
  spanOffset: number
): void {
  const startLine = sink.lineCount + 1;
  sink.appendRaw(line);
  if (spans.length > 0) {
    sink.registerExpressionSpans(startLine, [line], offsetSpans(spans, spanOffset));
  }
}

function appendBodyOrPlaceholder(
  sink: CodeSink,
  statements: IrStatement[],
  ctx: PrintContext,
  _placeholder: string,
  options?: AppendIrStatementsOptions
): void {
  if (ctx.family === 'python' || ctx.family === 'gdscript') assertVisibleSuite(statements, 'structured body', ctx.family);
  if (statements.length > 0) appendIrStatements(sink, statements, ctx, options);
}

function appendLeafStatement(sink: CodeSink, stmt: IrStatement, ctx: PrintContext): void {
  const printed = printStatement(stmt, ctx);
  sink.appendTagged({
    nodeId: stmt.sourceGraphNodeId,
    text: printed.text,
    expressionSpans: printed.expressionSpans,
  });
}

function appendIfBranch(
  sink: CodeSink,
  stmt: IrIfBranch,
  ctx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  if (stmt.nativeControl) { appendNativeIfBranch(sink, stmt, ctx, options); return; }
  const printExpr = createDefaultExprPrinter();
  const condPrinted = printExpr(stmt.condition, ctx);
  const inner = innerIndentCtx(ctx);
  const startLine = sink.lineCount + 1;
  const placeholder = `${inner.indent}${blockPlaceholder(ctx)}`;

  if (isPackDrivenFamily(ctx.family)) {
    const header = printFromTemplate(ctx, 'IfBranchHeader', {
      cond: { text: condPrinted.text, spans: condPrinted.spans },
    });
    appendRawWithExprSpans(
      sink,
      header.text,
      condPrinted.spans,
      condSpanOffset(ctx.family, ctx.indent, 'if')
    );
    appendBodyOrPlaceholder(sink, stmt.trueBody, inner, placeholder, options);
    if (optionalSuitePresent(stmt.falseBody, stmt.falseBodyPresent)) {
      sink.appendRaw(ifElseLine(ctx));
      appendBodyOrPlaceholder(sink, stmt.falseBody, inner, placeholder, options);
    }
    if (['javascript', 'cpp', 'csharp', 'rust', 'go'].includes(ctx.family)) {
      sink.appendRaw(blockCloseLine(ctx, 'IfBranchClose'));
    }
  } else {
    sink.appendRaw(`${ctx.indent}// if (${condPrinted.text})`);
  }
  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, 'if');
}

function appendNativeIfBranch(sink: CodeSink, stmt: IrIfBranch, ctx: PrintContext, options?: AppendIrStatementsOptions, elif = false): void {
  assertNativeBranchLayout(stmt, ctx);
  const startLine = sink.lineCount + 1;
  const condition = createDefaultExprPrinter()(stmt.condition, ctx);
  const header = printFromTemplate(ctx, elif ? 'NativeElifHeader' : 'NativeIfHeader', { condition });
  sink.appendTagged({ nodeId: stmt.sourceGraphNodeId, text: header.text, expressionSpans: header.expressionSpans });
  appendIrStatements(sink, stmt.trueBody, ctx, options);
  if (stmt.falseBody.length) {
    const alternative = stmt.falseBody[0];
    if (ctx.family === 'gdscript' && alternative.kind === 'IfBranch') {
      options?.onBeforeNode?.(alternative.sourceGraphNodeId, ctx.indent);
      appendNativeIfBranch(sink, alternative, ctx, options, true);
    } else {
      sink.appendRaw(printFromTemplate(ctx, 'NativeElse', {}).text);
      appendIrStatements(sink, stmt.falseBody, ctx, options);
    }
  }
  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, elif ? 'elif' : 'if');
}

function appendForLoop(
  sink: CodeSink,
  stmt: IrForLoop,
  ctx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  const printExpr = createDefaultExprPrinter();
  const firstPrinted = printExpr(stmt.first, ctx);
  const lastPrinted = printExpr(stmt.last, ctx);
  const inner = innerIndentCtx(ctx);
  const startLine = sink.lineCount + 1;
  const placeholder = `${inner.indent}${blockPlaceholder(ctx)}`;

  if (stmt.range) {
    if (ctx.family !== 'python') throw new Error('RANGE_TARGET_UNSUPPORTED');
    const args = stmt.range.args.map(argument => printExpr(argument, ctx));
    let offset = 0;
    const spans = args.flatMap(argument => { const result = offsetSpans(argument.spans, offset); offset += argument.text.length + 2; return result; });
    const header = printFromTemplate(ctx, 'ForNativeRangeHeader', { index: { text: stmt.indexVar, spans: [{ nodeId: stmt.range.indexNodeId, start: 0, end: stmt.indexVar.length }] }, args: { text: args.map(argument => argument.text).join(', '), spans } });
    appendRawWithExprSpans(sink, header.text, header.expressionSpans ?? [], 0);
    appendBodyOrPlaceholder(sink, stmt.body, inner, placeholder, options);
    sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, `for ${stmt.indexVar}`); return;
  }
  if (stmt.header) {
    if (!['javascript', 'go'].includes(ctx.family)) throw new Error('FOR_HEADER_TARGET_UNSUPPORTED: Structured counted headers are JavaScript-only.');
    const headerCtx = { ...ctx, indent: '' };
    const slot = (item: import('../ir/types').IrDeclareLocal | import('../ir/types').IrAssignVariable) => {
      const printed = printStatement(item, headerCtx);
      const text = printed.text.replace(/;$/, '');
      return { text, spans: [{ nodeId: item.sourceGraphNodeId, start: 0, end: text.length }, ...(printed.expressionSpans ?? [])] };
    };
    const header = printFromTemplate(ctx, 'ForStructuredHeader', { initializer: slot(stmt.header.initializer), condition: printExpr(stmt.header.condition, ctx), update: slot(stmt.header.update) });
    appendRawWithExprSpans(sink, header.text, header.expressionSpans ?? [], 0);
    appendBodyOrPlaceholder(sink, stmt.body, inner, placeholder, options);
    sink.appendRaw(blockCloseLine(ctx, 'ForLoopClose'));
    sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, `for ${stmt.indexVar}`);
    return;
  }

  if (isPackDrivenFamily(ctx.family)) {
    const header = printFromTemplate(ctx, 'ForLoopHeader', {
      index: stmt.indexVar,
      first: firstPrinted.text,
      last: lastPrinted.text,
    });
    appendRawWithExprSpans(
      sink,
      header.text,
      [...firstPrinted.spans, ...offsetSpans(lastPrinted.spans, firstPrinted.text.length + 2)],
      forSpanOffset(ctx.family, ctx.indent, stmt.indexVar)
    );
    appendBodyOrPlaceholder(sink, stmt.body, inner, placeholder, options);
    if (['javascript', 'cpp', 'csharp', 'rust', 'go'].includes(ctx.family)) {
      sink.appendRaw(blockCloseLine(ctx, 'ForLoopClose'));
    }
  } else {
    sink.appendRaw(`${ctx.indent}// for ${stmt.indexVar}`);
  }
  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, `for ${stmt.indexVar}`);
}

function appendForEach(
  sink: CodeSink,
  stmt: IrForEach,
  ctx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  const printExpr = createDefaultExprPrinter();
  const collPrinted = printExpr(stmt.collection, ctx);
  const inner = innerIndentCtx(ctx);
  const startLine = sink.lineCount + 1;
  const placeholder = `${inner.indent}${blockPlaceholder(ctx)}`;
  const elementTypeName = typeNameForPin(
    stmt.elementType ?? 'data_number',
    ctx.family as TargetLanguage
  );

  let headerText: string;
  try {
    headerText = printFromTemplate(ctx, 'ForEachHeader', {
      element: stmt.elementVar,
      collection: collPrinted.text,
      elementType: elementTypeName,
    }).text;
  } catch {
    if (ctx.family === 'python' || ctx.family === 'gdscript') {
      headerText = `${ctx.indent}for ${stmt.elementVar} in ${collPrinted.text}:`;
    } else if (ctx.family === 'javascript') {
      headerText = `${ctx.indent}for (const ${stmt.elementVar} of ${collPrinted.text}) {`;
    } else if (ctx.family === 'csharp') {
      headerText = `${ctx.indent}foreach (var ${stmt.elementVar} in ${collPrinted.text}) {`;
    } else if (ctx.family === 'rust') {
      headerText = `${ctx.indent}for ${stmt.elementVar} in ${collPrinted.text}.iter() {`;
    } else if (ctx.family === 'verse') {
      headerText = `${ctx.indent}for (${stmt.elementVar} : ${collPrinted.text}):`;
    } else if (ctx.family === 'go') {
      headerText = `${ctx.indent}for _, ${stmt.elementVar} := range ${collPrinted.text} {`;
    } else {
      headerText = `${ctx.indent}for (${elementTypeName} ${stmt.elementVar} : ${collPrinted.text}) {`;
    }
  }

  if (isPackDrivenFamily(ctx.family)) {
    appendRawWithExprSpans(sink, headerText, collPrinted.spans, ctx.indent.length);
    appendBodyOrPlaceholder(sink, stmt.body, inner, placeholder, options);
    if (['javascript', 'cpp', 'csharp', 'rust', 'go'].includes(ctx.family)) {
      sink.appendRaw(blockCloseLine(ctx, 'ForLoopClose'));
    }
  } else {
    sink.appendRaw(`${ctx.indent}// foreach ${stmt.elementVar}`);
  }
  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, `foreach ${stmt.elementVar}`);
}

function appendArrayPush(sink: CodeSink, stmt: IrArrayPush, ctx: PrintContext): void {
  const printExpr = createDefaultExprPrinter();
  const arr = printExpr(stmt.array, ctx);
  const val = printExpr(stmt.value, ctx);
  const startLine = sink.lineCount + 1;
  if (isPackDrivenFamily(ctx.family)) {
    const packed = tryPrintFromTemplate(
      ctx,
      'ArrayPush',
      {
        array: { text: arr.text, spans: arr.spans },
        value: { text: val.text, spans: val.spans },
      },
      { noIndent: true }
    );
    if (packed) {
      const packedLine = `${ctx.indent}${packed.text}`;
      sink.appendRaw(packedLine);
      sink.tagRange(stmt.sourceGraphNodeId, startLine, startLine, 'push');
      if (packed.expressionSpans?.length) {
        sink.registerExpressionSpans(
          startLine,
          [packedLine],
          offsetSpans(packed.expressionSpans, ctx.indent.length)
        );
      }
      return;
    }
  }
  let line: string;
  let valOffset: number;
  if (ctx.family === 'cpp') {
    line = `${ctx.indent}${arr.text}.push_back(${val.text});`;
    valOffset = ctx.indent.length + arr.text.length + '.push_back('.length;
  } else if (ctx.family === 'python') {
    line = `${ctx.indent}${arr.text}.append(${val.text})`;
    valOffset = ctx.indent.length + arr.text.length + '.append('.length;
  } else if (ctx.family === 'javascript') {
    line = `${ctx.indent}${arr.text}.push(${val.text});`;
    valOffset = ctx.indent.length + arr.text.length + '.push('.length;
  } else if (ctx.family === 'csharp') {
    line = `${ctx.indent}${arr.text}.Add(${val.text});`;
    valOffset = ctx.indent.length + arr.text.length + '.Add('.length;
  } else if (ctx.family === 'rust') {
    line = `${ctx.indent}${arr.text}.push(${val.text});`;
    valOffset = ctx.indent.length + arr.text.length + '.push('.length;
  } else if (ctx.family === 'gdscript') {
    line = `${ctx.indent}${arr.text}.append(${val.text})`;
    valOffset = ctx.indent.length + arr.text.length + '.append('.length;
  } else if (ctx.family === 'go') {
    line = `${ctx.indent}${arr.text} = append(${arr.text}, ${val.text})`;
    valOffset = ctx.indent.length + arr.text.length + ' = append('.length + arr.text.length + ', '.length;
  } else {
    line = `${ctx.indent}// push ${val.text}`;
    valOffset = ctx.indent.length + '// push '.length;
  }
  sink.appendRaw(line);
  sink.tagRange(stmt.sourceGraphNodeId, startLine, startLine, 'push');
  sink.registerExpressionSpans(startLine, [line], [
    ...offsetSpans(arr.spans, ctx.indent.length),
    ...offsetSpans(val.spans, valOffset),
  ]);
}

function appendWhileLoop(
  sink: CodeSink,
  stmt: IrWhileLoop,
  ctx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  const printExpr = createDefaultExprPrinter();
  const condPrinted = printExpr(stmt.condition, ctx);
  const inner = innerIndentCtx(ctx);
  const startLine = sink.lineCount + 1;
  const placeholder = `${inner.indent}${blockPlaceholder(ctx)}`;

  if (isPackDrivenFamily(ctx.family)) {
    const header = printFromTemplate(ctx, 'WhileLoopHeader', {
      cond: { text: condPrinted.text, spans: condPrinted.spans },
    });
    appendRawWithExprSpans(
      sink,
      header.text,
      condPrinted.spans,
      condSpanOffset(ctx.family, ctx.indent, 'while')
    );
    appendBodyOrPlaceholder(sink, stmt.body, inner, placeholder, options);
    if (['javascript', 'cpp', 'csharp', 'rust', 'go'].includes(ctx.family)) {
      sink.appendRaw(blockCloseLine(ctx, 'WhileLoopClose'));
    }
  } else {
    sink.appendRaw(`${ctx.indent}// while`);
  }
  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, 'while');
}

function appendSwitchBody(
  sink: CodeSink,
  statements: IrStatement[],
  ctx: PrintContext,
  placeholder: string,
  options?: AppendIrStatementsOptions
): void {
  appendBodyOrPlaceholder(sink, statements, ctx, placeholder, options);
}

/**
 * Structured Switch emit (U71): case/default bodies go through appendIrStatements
 * so each nested statement gets its own sourceMap entry — never string-join bodies
 * into a single Switch-tagged leaf.
 */
function appendSwitch(
  sink: CodeSink,
  stmt: IrSwitch,
  ctx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  const startLine = sink.lineCount + 1;
  const family = ctx.family;
  const inner = innerIndentCtx(ctx);
  const printExpr = createDefaultExprPrinter();

  if (family === 'python') {
    const selector = printExpr(stmt.selector, ctx);
    const matchPrefix = `${ctx.indent}match `;
    appendRawWithExprSpans(
      sink,
      `${matchPrefix}${selector.text}:`,
      selector.spans,
      matchPrefix.length
    );
    const caseCtx = inner;
    const bodyCtx = innerIndentCtx(caseCtx);
    const placeholder = `${bodyCtx.indent}${blockPlaceholder(ctx)}`;
    for (const c of stmt.cases) {
      sink.appendRaw(`${caseCtx.indent}case ${formatSwitchCaseLabel(c, family)}:`);
      appendSwitchBody(sink, c.body, bodyCtx, placeholder, options);
    }
    if (optionalSuitePresent(stmt.defaultBody, stmt.defaultBodyPresent)) {
      sink.appendRaw(`${caseCtx.indent}case _:`);
      appendSwitchBody(sink, stmt.defaultBody, bodyCtx, placeholder, options);
    }
  } else if (family === 'gdscript') {
    const bind = printSwitchSelectBind(stmt, ctx);
    const bindLine = sink.lineCount + 1;
    sink.appendRaw(bind.text);
    if (bind.expressionSpans?.length) {
      sink.registerExpressionSpans(bindLine, [bind.text], bind.expressionSpans);
    }
    const placeholder = `${inner.indent}${blockPlaceholder(ctx)}`;
    stmt.cases.forEach((c, i) => {
      const kw = i === 0 ? 'if' : 'elif';
      sink.appendRaw(
        `${ctx.indent}${kw} ${SWITCH_SEL_TEMP} == ${formatSwitchCaseLabel(c, family)}:`
      );
      appendSwitchBody(sink, c.body, inner, placeholder, options);
    });
    if (optionalSuitePresent(stmt.defaultBody, stmt.defaultBodyPresent)) {
      sink.appendRaw(`${ctx.indent}else:`);
      appendSwitchBody(sink, stmt.defaultBody, inner, placeholder, options);
    }
  } else if (family === 'rust') {
    const selector = printExpr(stmt.selector, ctx);
    const matchPrefix = `${ctx.indent}match `;
    appendRawWithExprSpans(
      sink,
      `${matchPrefix}${selector.text} {`,
      selector.spans,
      matchPrefix.length
    );
    const caseCtx = inner;
    const bodyCtx = innerIndentCtx(caseCtx);
    const placeholder = `${bodyCtx.indent}${blockPlaceholder(ctx)}`;
    for (const c of stmt.cases) {
      sink.appendRaw(`${caseCtx.indent}${formatSwitchCaseLabel(c, family)} => {`);
      appendSwitchBody(sink, c.body, bodyCtx, placeholder, options);
      sink.appendRaw(`${caseCtx.indent}}`);
    }
    if (optionalSuitePresent(stmt.defaultBody, stmt.defaultBodyPresent)) {
      sink.appendRaw(`${caseCtx.indent}_ => {`);
      appendSwitchBody(sink, stmt.defaultBody, bodyCtx, placeholder, options);
      sink.appendRaw(`${caseCtx.indent}}`);
    }
    sink.appendRaw(`${ctx.indent}}`);
  } else if (family === 'verse') {
    const selector = printExpr(stmt.selector, ctx);
    const headerPrefix = `${ctx.indent}# switch (`;
    appendRawWithExprSpans(
      sink,
      `${headerPrefix}${selector.text})`,
      selector.spans,
      headerPrefix.length
    );
    const placeholder = `${inner.indent}${blockPlaceholder(ctx)}`;
    for (const c of stmt.cases) {
      sink.appendRaw(
        `${ctx.indent}if (${selector.text} = ${formatSwitchCaseLabel(c, family)}):`
      );
      appendSwitchBody(sink, c.body, inner, placeholder, options);
    }
    if (optionalSuitePresent(stmt.defaultBody, stmt.defaultBodyPresent)) {
      sink.appendRaw(`${ctx.indent}else:`);
      appendSwitchBody(sink, stmt.defaultBody, inner, placeholder, options);
    }
  } else if (family === 'cpp' || family === 'javascript' || family === 'csharp') {
    const selector = printExpr(stmt.selector, ctx);
    const open = `${ctx.indent}switch (`;
    appendRawWithExprSpans(
      sink,
      `${open}${selector.text}) {`,
      selector.spans,
      open.length
    );
    for (const c of stmt.cases) {
      if (family === 'csharp') {
        sink.appendRaw(`${ctx.indent}    case ${formatSwitchCaseLabel(c, family)}:`);
      } else {
        sink.appendRaw(`${ctx.indent}  case ${formatSwitchCaseLabel(c, family)}:`);
      }
      const emptyPlaceholder = '';
      appendSwitchBody(sink, c.body, inner, emptyPlaceholder, options);
      if (family === 'csharp') {
        sink.appendRaw(`${inner.indent}        break;`);
      } else {
        sink.appendRaw(`${inner.indent}    break;`);
      }
    }
    if (optionalSuitePresent(stmt.defaultBody, stmt.defaultBodyPresent)) {
      if (family === 'csharp') {
        sink.appendRaw(`${ctx.indent}    default:`);
      } else {
        sink.appendRaw(`${ctx.indent}  default:`);
      }
      appendSwitchBody(
        sink,
        stmt.defaultBody,
        inner,
        family === 'csharp' ? `${inner.indent}// empty` : `${inner.indent}    // empty`,
        options
      );
      if (family === 'csharp') {
        sink.appendRaw(`${inner.indent}        break;`);
      } else {
        sink.appendRaw(`${inner.indent}    break;`);
      }
    }
    if (family === 'javascript') {
      sink.appendRaw(`${ctx.indent}};`);
    } else {
      sink.appendRaw(`${ctx.indent}}`);
    }
  } else if (family === 'go') {
    const selector = printExpr(stmt.selector, ctx);
    const open = `${ctx.indent}switch `;
    appendRawWithExprSpans(
      sink,
      `${open}${selector.text} {`,
      selector.spans,
      open.length
    );
    const placeholder = `${inner.indent}${blockPlaceholder(ctx)}`;
    for (const c of stmt.cases) {
      sink.appendRaw(`${ctx.indent}case ${formatSwitchCaseLabel(c, family)}:`);
      appendSwitchBody(sink, c.body, inner, placeholder, options);
    }
    if (optionalSuitePresent(stmt.defaultBody, stmt.defaultBodyPresent)) {
      sink.appendRaw(`${ctx.indent}default:`);
      appendSwitchBody(sink, stmt.defaultBody, inner, placeholder, options);
    }
    sink.appendRaw(`${ctx.indent}}`);
  } else {
    sink.appendRaw(`${ctx.indent}// switch`);
  }

  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, 'switch');
}

function appendSequence(
  sink: CodeSink,
  stmt: IrSequence,
  ctx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  const inner = innerIndentCtx(ctx);
  const startLine = sink.lineCount + 1;
  const steps = stmt.steps.filter((step) => step.length > 0);

  if (isPackDrivenFamily(ctx.family)) {
    if (ctx.family === 'python' || ctx.family === 'verse' || ctx.family === 'gdscript') {
      sink.appendRaw(printFromTemplate(ctx, 'SequenceHeader', {}).text);
      for (const step of steps) {
        appendIrStatements(sink, step, inner, options);
      }
    } else {
      sink.appendRaw(printFromTemplate(ctx, 'SequenceHeader', {}).text);
      sink.appendRaw(printFromTemplate(ctx, 'SequenceComment', {}).text);
      for (const step of steps) {
        appendIrStatements(sink, step, inner, options);
      }
      sink.appendRaw(printFromTemplate(ctx, 'SequenceClose', {}).text);
    }
  } else {
    sink.appendRaw(`${ctx.indent}// sequence`);
  }
  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, 'sequence');
}

function appendTry(
  sink: CodeSink,
  stmt: IrTry,
  ctx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  const inner = innerIndentCtx(ctx);
  const startLine = sink.lineCount + 1;
  const placeholder = `${inner.indent}${blockPlaceholder(ctx)}`;
  const finallyBody = stmt.finallyBody ?? [];
  assertNativeTry(ctx.family, stmt.finallyBody !== undefined);

  if (isPackDrivenFamily(ctx.family) && ctx.profile?.templates.TryHeader) {
    sink.appendRaw(printFromTemplate(ctx, 'TryHeader', {}).text);
    appendBodyOrPlaceholder(sink, stmt.tryBody, inner, placeholder, options);
    const printCatch = optionalSuitePresent(stmt.catchBody, stmt.catchBodyPresent) || stmt.finallyBody === undefined;
    if (printCatch) {
      sink.appendRaw(
        printFromTemplate(ctx, 'TryCatchHeader', {
          catchClause: tryCatchClause(ctx.family, stmt.catchType, stmt.catchName),
        }).text
      );
      appendBodyOrPlaceholder(sink, stmt.catchBody, inner, placeholder, options);
    }
    if (stmt.finallyBody !== undefined && ctx.profile?.templates.TryFinallyHeader) {
      sink.appendRaw(printFromTemplate(ctx, 'TryFinallyHeader', {}).text);
      appendBodyOrPlaceholder(sink, finallyBody, inner, placeholder, options);
    }
    if (ctx.family === 'javascript' || ctx.family === 'cpp' || ctx.family === 'csharp') {
      sink.appendRaw(blockCloseLine(ctx, 'TryClose'));
    }
  } else {
    sink.appendRaw(`${ctx.indent}// try`);
  }
  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, 'try');
}

function appendScopeBlock(sink: CodeSink, stmt: IrScopeBlock, ctx: PrintContext, options?: AppendIrStatementsOptions): void {
  if (stmt.nativeLanguage) {
    const layout = nativeScopeLayout(stmt, ctx), startLine = sink.lineCount + 1;
    if (layout === 'block') sink.appendRaw(printFromTemplate(ctx, 'NativeScopeOpen', {}).text);
    appendIrStatements(sink, stmt.body, innerIndentCtx(ctx), options);
    if (layout === 'block') sink.appendRaw(printFromTemplate(ctx, 'NativeScopeClose', {}).text);
    sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, 'scope');
    return;
  }
  if (ctx.family !== 'csharp') throw new Error('NATIVE_CSHARP_SCOPE_LANGUAGE');
  const startLine = sink.lineCount + 1;
  sink.appendRaw(printFromTemplate(ctx, 'ScopeOpen', { context: stmt.overflowContext === 'default' ? '' : `${stmt.overflowContext} ` }).text);
  appendIrStatements(sink, stmt.body, innerIndentCtx(ctx), options);
  sink.appendRaw(printFromTemplate(ctx, 'ScopeClose', {}).text);
  sink.tagRange(stmt.sourceGraphNodeId, startLine, sink.lineCount, 'scope');
}

function appendIrStatement(
  sink: CodeSink,
  stmt: IrStatement,
  ctx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  if (stmt.kind === 'ScopeBlock') {
    appendScopeBlock(sink, stmt, ctx, options);
    return;
  }
  if (stmt.kind === 'IfBranch') {
    appendIfBranch(sink, stmt as IrIfBranch, ctx, options);
    return;
  }
  if (stmt.kind === 'ForLoop') {
    appendForLoop(sink, stmt as IrForLoop, ctx, options);
    return;
  }
  if (stmt.kind === 'ForEach') {
    appendForEach(sink, stmt as IrForEach, ctx, options);
    return;
  }
  if (stmt.kind === 'ArrayPush') {
    appendArrayPush(sink, stmt as IrArrayPush, ctx);
    return;
  }
  if (stmt.kind === 'WhileLoop') {
    appendWhileLoop(sink, stmt as IrWhileLoop, ctx, options);
    return;
  }
  if (stmt.kind === 'Switch') {
    appendSwitch(sink, stmt as IrSwitch, ctx, options);
    return;
  }
  if (stmt.kind === 'Sequence') {
    appendSequence(sink, stmt as IrSequence, ctx, options);
    return;
  }
  if (stmt.kind === 'Try') {
    appendTry(sink, stmt as IrTry, ctx, options);
    return;
  }
  appendLeafStatement(sink, stmt, ctx);
}

/** Emit IR statements with per-node sourceMap entries, including nested control-flow bodies. */
export function appendIrStatements(
  sink: CodeSink,
  statements: IrStatement[],
  printCtx: PrintContext,
  options?: AppendIrStatementsOptions
): void {
  if ((printCtx.family === 'python' || printCtx.family === 'gdscript') && statements.length) assertVisibleSuite(statements, 'statement body', printCtx.family);
  const firstLine = sink.lineCount;
  const emitComments = options?.emitUnsupportedComments !== false;
  for (const stmt of statements) {
    options?.onBeforeNode?.(stmt.sourceGraphNodeId, printCtx.indent);
    // Declarators/targets and loop headers share one authored statement. Their
    // comments belong before that statement, never at file scope or inside syntax.
    if (stmt.kind === 'DeclarationGroup' || (stmt.kind === 'BindingGroup' && stmt.form === 'javascript-declaration')) {
      for (const child of stmt.body) options?.onBeforeNode?.(child.sourceGraphNodeId, printCtx.indent);
    } else if (stmt.kind === 'BindingGroup' && stmt.form === 'python-assignment-chain') {
      for (const target of stmt.targets) options?.onBeforeNode?.(target.sourceGraphNodeId, printCtx.indent);
    } else if (stmt.kind === 'ForLoop') {
      if (stmt.header) for (const child of [stmt.header.initializer, stmt.header.update]) options?.onBeforeNode?.(child.sourceGraphNodeId, printCtx.indent);
      if (stmt.range) options?.onBeforeNode?.(stmt.range.indexNodeId, printCtx.indent);
    }
    if (stmt.kind === 'ModuleImport') {
      appendModuleImportStatement(sink, stmt, printCtx, emitComments);
    } else if (stmt.kind === 'ArrayPush' || NESTED_BODY_KINDS.has(stmt.kind)) {
      appendIrStatement(sink, stmt, printCtx, options);
    } else {
      appendLeafStatement(sink, stmt, printCtx);
    }
  }
  if (statements.length) assertEmittedSuite(sink.content.split('\n').slice(firstLine).join('\n'), printCtx.family, statements[0].sourceGraphNodeId);
}

export { innerIndentCtx, blockPlaceholder, innerIndentUnit };
