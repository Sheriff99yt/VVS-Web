import { optionalSuitePresent } from '../../ir/suites';
import type { IrStatement, IrSwitch } from '../../ir/types';
import { offsetSpans } from '../../codeExpr';
import { createDefaultExprPrinter } from '../expr';
import { formatSwitchCaseLabel } from '../blocks';
import { nestedIndent } from '../template';
import type { PrintContext, PrintedStmt, StmtPrinter } from '../types';

export function createVerseSwitchPrinter(
  printStatements: (stmts: IrStatement[], ctx: PrintContext) => PrintedStmt[]
): StmtPrinter {
  return (stmt, ctx) => {
    if (stmt.kind !== 'Switch') return null;
    const s = stmt as IrSwitch;
    const printExpr = createDefaultExprPrinter();
    const selector = printExpr(s.selector, ctx);
    const headerPrefix = `${ctx.indent}# switch (`;
    const inner = { ...ctx, indent: nestedIndent(ctx) };
    const lines = [`${headerPrefix}${selector.text})`];
    s.cases.forEach((c) => {
      lines.push(`${ctx.indent}if (${selector.text} = ${formatSwitchCaseLabel(c, ctx.family)}):`);
      const body = printStatements(c.body, inner);
      lines.push(...body.map((p) => p.text));
    });
    if (optionalSuitePresent(s.defaultBody, s.defaultBodyPresent)) {
      lines.push(`${ctx.indent}else:`);
      const body = printStatements(s.defaultBody, inner);
      lines.push(body.map((p) => p.text).join('\n'));
    }
    return {
      text: lines.join('\n'),
      expressionSpans: offsetSpans(selector.spans, headerPrefix.length),
    };
  };
}
