import { expect, test } from 'bun:test';
import { CodeSink } from './codeSink';
import { appendIrStatements } from './emit/sinkStatements';
import { createPrintContext, printStatement } from './print';
import { createDefaultExprPrinter } from './print/expr';
import type { IrCallFunction, IrExpr, IrReturn, IrUnitInvocation } from './ir/types';

const invocation = (language: 'cpp' | 'rust'): IrUnitInvocation => ({
  kind: 'UnitInvocation', nativeLanguage: language, sourceGraphNodeId: 'unit-call',
  calleeName: 'touch', instanceCall: false,
  args: [{ kind: 'CallExpr', sourceGraphNodeId: 'nested-call', calleeName: 'step', instanceCall: false,
    args: [{ kind: 'LocalRef', sourceGraphNodeId: 'argument', name: 'input' }] }],
});

for (const language of ['cpp', 'rust'] as const) test(`native unit Return print/sink preserve separate ownership ${language}`, () => {
  const ctx = createPrintContext(language, [], '    ');
  const stmt: IrReturn = { kind: 'Return', sourceGraphNodeId: 'return', unitInvocation: invocation(language) };
  const printed = printStatement(stmt, ctx);
  expect(printed.text).toBe('    return touch(step(input));');
  const sink = new CodeSink(`Calls.${language === 'cpp' ? 'cpp' : 'rs'}`);
  appendIrStatements(sink, [stmt], ctx);
  expect(sink.content).toBe(printed.text);
  for (const [id, text] of [['return', 'return touch(step(input));'], ['unit-call', 'touch(step(input))'], ['nested-call', 'step(input)'], ['argument', 'input']]) {
    const range = sink.sourceMap[id][0];
    expect(sink.content.slice(range.startCol - 1, range.endCol - 1).trim()).toBe(text);
  }
  expect(() => createDefaultExprPrinter()(invocation(language) as unknown as IrExpr, ctx)).toThrow();
});

test('native Rust unit Call tail emits its authored call without Return or semicolon', () => {
  const { kind: _, nativeLanguage: __, ...fields } = invocation('rust');
  const stmt: IrCallFunction = { kind: 'CallFunction', ...fields, nativeStyle: 'rust-unit-tail' };
  const ctx = createPrintContext('rust', [], '    ');
  expect(printStatement(stmt, ctx).text).toBe('    touch(step(input))');
  const sink = new CodeSink('Calls.rs');
  appendIrStatements(sink, [stmt], ctx);
  expect(sink.content).toBe('    touch(step(input))');
  expect(sink.fragments['unit-call']).toBe('touch(step(input))');
  expect(sink.fragments['nested-call']).toBe('step(input)');
});

test('native unit Return rejects fabricated scalar operands and unsupported targets', () => {
  const stmt: IrReturn = { kind: 'Return', sourceGraphNodeId: 'return', unitInvocation: invocation('cpp') };
  const scalar: IrExpr = { kind: 'Literal', sourceGraphNodeId: 'fake', value: 1, literalType: 'number' };
  for (const edit of [{ value: scalar }, { values: [scalar] }, { nativeStyle: 'rust-tail' }, { unitInvocation: { ...invocation('cpp'), kind: 'CallExpr' } }])
    expect(() => printStatement({ ...stmt, ...edit } as unknown as IrReturn, createPrintContext('cpp', [], ''))).toThrow('NATIVE_UNIT_RETURN_CONTEXT');
  for (const language of ['javascript', 'python', 'go', 'csharp', 'gdscript', 'verse', 'rust'] as const)
    expect(() => printStatement(stmt, createPrintContext(language, [], ''))).toThrow();
});
