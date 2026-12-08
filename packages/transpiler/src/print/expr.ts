import { PackTemplateMissingError, renderTemplate, requireTemplate } from '@vvs/syntax-packs';
import { offsetSpans } from '../codeExpr';
import { printNativeExpression } from './nativeExpr';
import type { IrCallExpr, IrExpr } from '../ir/types';
import type { ExprPrinter, PrintContext, PrintedExpr } from './types';
import { isPackDrivenFamily, printFromTemplate } from './template';
import { validCSharpBindingName } from '@vvs/graph-types';

function mergeArgs(args: PrintedExpr[]): { text: string; spans: import('../codeExpr').ExprSpan[] } {
  const spans: import('../codeExpr').ExprSpan[] = [];
  const parts: string[] = [];
  let cursor = 0;
  for (let i = 0; i < args.length; i++) {
    const part = args[i]!;
    parts.push(part.text);
    spans.push(...offsetSpans(part.spans, cursor));
    cursor += part.text.length;
    if (i < args.length - 1) {
      cursor += 2;
    }
  }
  return { text: parts.join(', '), spans };
}

export function renderExprTemplate(
  ctx: PrintContext,
  key: string,
  slots: Record<string, { text: string; spans: PrintedExpr['spans'] }>,
  nodeId: string
): PrintedExpr {
  const row = requireTemplate(ctx.profile, key, ctx.family);
  const rendered = renderTemplate(row, slots, ctx.profile?.layout);
  return {
    text: rendered.text,
    spans: [
      { nodeId, start: 0, end: rendered.text.length },
      ...rendered.expressionSpans,
    ],
  };
}


/** Rust composition projection: depth 1 -> `base.`, depth 2 -> `base.base.`. */
export function rustInheritedBasePath(depth?: number): string {
  if (!depth || depth < 1) return '';
  return `${Array.from({ length: depth }, () => 'base').join('.')}.`;
}

export function printLiteralExpr(expr: IrExpr, ctx: PrintContext): PrintedExpr {
  if (expr.kind !== 'Literal') throw new Error('expected Literal');
  if (expr.literalType === 'boolean') {
    const key = (expr.value as boolean) ? 'BoolLiteralTrue' : 'BoolLiteralFalse';
    return renderExprTemplate(ctx, key, {}, expr.sourceGraphNodeId);
  }
  if (expr.literalType === 'null') {
    return renderExprTemplate(ctx, 'NullLiteral', {}, expr.sourceGraphNodeId);
  }
  let text: string;
  if (expr.literalType === 'raw') text = String(expr.value);
  else if (expr.literalType === 'string') text = `"${expr.value}"`;
  else text = String(expr.value);
  return {
    text,
    spans: [{ nodeId: expr.sourceGraphNodeId, start: 0, end: text.length }],
  };
}

export function printInstanceRefExpr(expr: IrExpr, ctx: PrintContext): PrintedExpr {
  if (expr.kind !== 'InstanceRef') throw new Error('expected InstanceRef');
  const basePath = ctx.family === 'rust' ? rustInheritedBasePath(expr.inheritedDepth) : '';
  return renderExprTemplate(
    ctx,
    'InstanceRef',
    { name: { text: expr.name, spans: [] }, basePath: { text: basePath, spans: [] } },
    expr.sourceGraphNodeId
  );
}

export function printLocalRefExpr(expr: IrExpr, ctx: PrintContext): PrintedExpr {
  if (expr.kind !== 'LocalRef') throw new Error('expected LocalRef');
  return {
    text: expr.name,
    spans: [{ nodeId: expr.sourceGraphNodeId, start: 0, end: expr.name.length }],
  };
}

export function printBinaryOpExpr(expr: IrExpr, ctx: PrintContext, printExpr: ExprPrinter): PrintedExpr {
  if (expr.kind !== 'BinaryOp') throw new Error('expected BinaryOp');
  const left = printExpr(expr.left, ctx);
  const right = printExpr(expr.right, ctx);
  const inner = `${left.text} ${expr.op} ${right.text}`;
  const open = '(';
  const text = `${open}${inner})`;
  return {
    text,
    spans: [
      { nodeId: expr.sourceGraphNodeId, start: 0, end: text.length },
      ...offsetSpans(left.spans, open.length),
      ...offsetSpans(right.spans, open.length + left.text.length + expr.op.length + 2),
    ],
  };
}

export function printConvertToStringExpr(expr: IrExpr, ctx: PrintContext, printExpr: ExprPrinter): PrintedExpr {
  if (expr.kind !== 'ConvertToString') throw new Error('expected ConvertToString');
  const inner = printExpr(expr.value, ctx);
  return renderExprTemplate(ctx, 'ConvertToString', { value: inner }, expr.sourceGraphNodeId);
}

export function printConvertToNumberExpr(expr: IrExpr, ctx: PrintContext, printExpr: ExprPrinter): PrintedExpr {
  if (expr.kind !== 'ConvertToNumber') throw new Error('expected ConvertToNumber');
  const inner = printExpr(expr.value, ctx);
  return renderExprTemplate(ctx, ctx.family === 'javascript' && expr.numberMode === 'number' ? 'ConvertToNumberStrict' : 'ConvertToNumber', { value: inner }, expr.sourceGraphNodeId);
}

export function printGetInputTempExpr(expr: IrExpr): PrintedExpr {
  if (expr.kind !== 'GetInputTemp') throw new Error('expected GetInputTemp');
  return {
    text: expr.tempName,
    spans: [{ nodeId: expr.sourceGraphNodeId, start: 0, end: expr.tempName.length }],
  };
}

export function printEnumMemberExpr(expr: IrExpr, ctx: PrintContext): PrintedExpr {
  if (expr.kind !== 'EnumMember') throw new Error('expected EnumMember');
  return renderExprTemplate(
    ctx,
    'EnumMemberAccess',
    {
      enum: { text: expr.enumName, spans: [] },
      member: { text: expr.member, spans: [] },
    },
    expr.sourceGraphNodeId
  );
}

export function printLambdaExpr(expr: IrExpr, ctx: PrintContext, printExpr: ExprPrinter): PrintedExpr {
  if (expr.kind !== 'Lambda') throw new Error('expected Lambda');
  const body = printExpr(expr.body, ctx);
  const params = expr.params.join(', ');
  const key = ctx.family === 'rust' && expr.capture ? 'LambdaMove' : 'Lambda';
  return renderExprTemplate(
    ctx,
    key,
    {
      params: { text: params, spans: [] },
      body: { text: body.text, spans: body.spans },
    },
    expr.sourceGraphNodeId
  );
}

export type CallInvocation = {
  sourceGraphNodeId: string;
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
};

/** Call text without a trailing statement semicolon — safe inside Print({value}). */
function stripStmtSemi(text: string): string {
  return text.endsWith(';') ? text.slice(0, -1) : text;
}

/** Shared CallFunction / CallExpr printer (pack CallInstance / CallSuper / cross-class). */
export function printCallInvocation(
  s: CallInvocation,
  ctx: PrintContext,
  printExpr: ExprPrinter
): PrintedExpr {
  const argsArray = (s.args ?? []).map((expr, index) => {
    const value = printExpr(expr, ctx);
    const name = s.argumentNames?.[index];
    if (!name) return value;
    if (!(ctx.family === 'python' && /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || ctx.family === 'csharp' && validCSharpBindingName(name))) throw new Error('NATIVE_CALL_ARGUMENT_NAME');
    const printed = printFromTemplate(ctx, 'NativeNamedArgument', { name, value }, { noIndent: true });
    return { text: printed.text, spans: printed.expressionSpans ?? [] };
  });
  const mergedArgs = mergeArgs(argsArray);
  const { family } = ctx;

  const fromTemplate = (
    key: string,
    slots: Record<string, string | { text: string; spans: PrintedExpr['spans'] }>
  ): PrintedExpr => {
    const printed = printFromTemplate(ctx, key, slots, { noIndent: true });
    const text = stripStmtSemi(printed.text);
    return {
      text,
      spans: [
        { nodeId: s.sourceGraphNodeId, start: 0, end: text.length },
        ...(printed.expressionSpans ?? []),
      ],
    };
  };

  if (s.isSuperConstructor) {
    if (family !== 'javascript' || !s.isSuper) throw new Error('SUPER_CONSTRUCTOR_TARGET');
    return fromTemplate('CallSuperConstructor', { args: mergedArgs });
  }
  if (s.isSuper) {
    return fromTemplate('CallSuper', {
      callee: s.calleeName,
      args: mergedArgs,
      parent: s.parentClassName ?? '',
    });
  }

  if (s.crossClass && s.targetClassName) {
    const classRef = s.targetClassName;
    if (family === 'python') {
      const receiver = s.instanceCall ? `${classRef}()` : classRef;
      return fromTemplate('CallCrossClass', {
        receiver,
        callee: s.calleeName,
        args: mergedArgs,
      });
    }
    if (family === 'cpp') {
      if (s.instanceCall) {
        return fromTemplate('CallCrossClass', {
          receiver: `${classRef}()`,
          callee: s.calleeName,
          args: mergedArgs,
        });
      }
      return fromTemplate('CallCrossClassStatic', {
        class: classRef,
        callee: s.calleeName,
        args: mergedArgs,
      });
    }
    if (family === 'javascript' || family === 'csharp') {
      if (s.instanceCall) {
        return fromTemplate('CallCrossClass', {
          receiver: `new ${classRef}()`,
          callee: s.calleeName,
          args: mergedArgs,
        });
      }
      return fromTemplate('CallCrossClassStatic', {
        class: classRef,
        callee: s.calleeName,
        args: mergedArgs,
      });
    }
    if (family === 'verse') {
      return fromTemplate('CallCrossClass', {
        receiver: classRef,
        callee: s.calleeName,
        args: mergedArgs,
      });
    }
    if (family === 'gdscript') {
      const receiver = s.instanceCall ? `${classRef}.new()` : classRef;
      return fromTemplate('CallCrossClass', {
        receiver,
        callee: s.calleeName,
        args: mergedArgs,
      });
    }
    if (family === 'rust') {
      if (s.instanceCall) {
        return fromTemplate('CallCrossClass', {
          receiver: `${classRef}::new()`,
          callee: s.calleeName,
          args: mergedArgs,
        });
      }
      return fromTemplate('CallCrossClassStatic', {
        class: classRef,
        callee: s.calleeName,
        args: mergedArgs,
      });
    }
  }

  const key = s.instanceCall ? 'CallInstance' : 'CallFunction';
  const basePath = family === 'rust' ? rustInheritedBasePath(s.inheritedDepth) : '';
  return fromTemplate(key, { callee: s.calleeName, args: mergedArgs, basePath });
}

export function printCallExpr(expr: IrExpr, ctx: PrintContext, printExpr: ExprPrinter): PrintedExpr {
  if (expr.kind !== 'CallExpr') throw new Error('expected CallExpr');
  return printCallInvocation(expr as IrCallExpr, ctx, printExpr);
}

export function createDefaultExprPrinter(): ExprPrinter {
  const printExpr: ExprPrinter = (expr, ctx) => {
    switch (expr.kind) {
      case 'Literal':
        return printLiteralExpr(expr, ctx);
      case 'NativeExpression':
        return printNativeExpression(expr, ctx, printExpr, renderExprTemplate);
      case 'InstanceRef':
        return printInstanceRefExpr(expr, ctx);
      case 'LocalRef':
        return printLocalRefExpr(expr, ctx);
      case 'BinaryOp':
        return printBinaryOpExpr(expr, ctx, printExpr);
      case 'Comparison': {
        if (!['javascript', 'python', 'go'].includes(ctx.family) || (expr.mode === 'js-strict' && ctx.family !== 'javascript')) throw new Error('COMPARISON_TARGET_UNSUPPORTED: This comparison mode has no reviewed target semantics.');
        return renderExprTemplate(ctx, 'Comparison', { left: printExpr(expr.left, ctx), right: printExpr(expr.right, ctx), operator: { text: expr.operator, spans: [] } }, expr.sourceGraphNodeId);
      }
      case 'ConvertToString':
        return printConvertToStringExpr(expr, ctx, printExpr);
      case 'ConvertToNumber':
        return printConvertToNumberExpr(expr, ctx, printExpr);
      case 'GetInputTemp':
        return printGetInputTempExpr(expr);
      case 'EnumMember':
        return printEnumMemberExpr(expr, ctx);
      case 'Lambda':
        return printLambdaExpr(expr, ctx, printExpr);
      case 'CallExpr':
        return printCallExpr(expr, ctx, printExpr);
      default:
        if (isPackDrivenFamily(ctx.family)) {
          throw new PackTemplateMissingError((expr as any).kind, ctx.family);
        }
        return { text: '/* unknown expr */', spans: [] };
    }
  };
  return printExpr;
}

export { mergeArgs };
