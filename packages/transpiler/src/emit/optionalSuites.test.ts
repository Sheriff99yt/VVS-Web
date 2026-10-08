import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import type { IrStatement } from '../ir/types';
import { CodeSink } from '../codeSink';
import { appendIrStatements } from './sinkStatements';
import { createPrintContext, printStatement } from '../print';
const pass = { kind: 'Pass', sourceGraphNodeId: 'pass' } as IrStatement;
const ret = { kind: 'Return', sourceGraphNodeId: 'return' } as IrStatement;
const value = { kind: 'Literal', value: true, sourceGraphNodeId: 'condition' } as const;
const gated = { kind: 'ModuleImport', sourceGraphNodeId: 'gated', moduleSlug: 'unused', targetLanguages: ['javascript'] } as IrStatement;
const comment = { kind: 'CommentFallback', sourceGraphNodeId: 'comment', intendedKind: 'Print', comment: 'note' } as IrStatement;
const makeBranch = (body: IrStatement[], present = false): IrStatement => ({ kind: 'IfBranch', sourceGraphNodeId: 'branch', condition: value, trueBody: [ret], falseBody: body, ...(present ? { falseBodyPresent: true } : {}) });
for (const language of ['python', 'gdscript'] as const) test(`effective required and optional native suites ${language}`, () => {
  const ctx = createPrintContext(language, [], '    ');
  for (const body of [[], [gated], [comment]]) {
    const branch = makeBranch(body, true);
    expect(() => appendIrStatements(new CodeSink('test'), [branch], ctx)).toThrow('SOURCE_SUITE_REQUIRED');
    expect(() => printStatement(branch, ctx)).toThrow('SOURCE_SUITE_REQUIRED');
  }
  expect(() => printStatement(makeBranch([]), ctx)).not.toThrow();
  expect(printStatement(gated, ctx).text).toBe('');
  const recovered = makeBranch([comment, gated, pass], true), sink = new CodeSink('test');
  appendIrStatements(sink, [recovered], ctx);
  expect(sink.content).toContain('else:'); expect(sink.content).toContain('pass'); expect(sink.content).not.toContain('unused');
  expect(sink.sourceMap['pass']).toBeDefined(); expect(printStatement(recovered, ctx).text).toContain('else:');
  for (const statement of [
    { kind: 'Switch', sourceGraphNodeId: 'switch', selector: value, cases: [{ label: 'True', body: [ret] }], defaultBody: [], defaultBodyPresent: true },
    ...(language === 'python' ? [{ kind: 'Try', sourceGraphNodeId: 'try', tryBody: [pass], catchBody: [], catchBodyPresent: true, finallyBody: [pass] }, { kind: 'Try', sourceGraphNodeId: 'try', tryBody: [pass], catchBody: [pass], finallyBody: [] }] : []),
  ] as IrStatement[]) {
    expect(() => appendIrStatements(new CodeSink('test'), [statement], ctx)).toThrow('SOURCE_SUITE_REQUIRED');
    expect(() => printStatement(statement, ctx)).toThrow('SOURCE_SUITE_REQUIRED');
  }
});
test('actual unsupported comments cannot satisfy a Python body', () => {
  const unsupported = { kind: 'BindEvent', sourceGraphNodeId: 'bind', eventName: 'tick', handlerName: 'tick' } as IrStatement;
  const ctx = createPrintContext('python', [], '    '), branch = makeBranch([unsupported], true);
  expect(() => appendIrStatements(new CodeSink('test'), [branch], ctx)).toThrow('SOURCE_SUITE_REQUIRED');
  expect(() => printStatement(branch, ctx)).toThrow('SOURCE_SUITE_REQUIRED');
});
for (const language of ['javascript', 'csharp', 'cpp', 'rust', 'go', 'verse'] as const) test(`authored optional empty clauses survive native print paths ${language}`, () => {
  const ctx = createPrintContext(language, [], '    '), branch = makeBranch([], true), sink = new CodeSink('test');
  appendIrStatements(sink, [branch], ctx);
  expect(sink.content).toContain('else'); expect(printStatement(branch, ctx).text).toContain('else');
  expect(sink.content).not.toMatch(/pass|empty/);
  const sw = { kind: 'Switch', sourceGraphNodeId: 'switch', selector: { kind: 'Literal', value: 0 }, cases: [{ label: '0', body: [ret] }], defaultBody: [], defaultBodyPresent: true } as IrStatement;
  const swSink = new CodeSink('test'); appendIrStatements(swSink, [sw], ctx);
  expect(swSink.content).toMatch(/default|_ =>|else/); expect(printStatement(sw, ctx).text).toMatch(/default|_ =>|else/);
});
test('native catch and finally clauses are retained or explicitly unsupported', () => {
  for (const language of ['javascript', 'csharp', 'cpp', 'rust', 'go', 'gdscript', 'verse'] as const) {
    const statement = { kind: 'Try', sourceGraphNodeId: 'try', tryBody: [ret], catchBody: [], catchBodyPresent: true, finallyBody: [] } as IrStatement;
    const ctx = createPrintContext(language, [], '    ');
    if (language === 'javascript' || language === 'csharp') {
      const sink = new CodeSink('test'); appendIrStatements(sink, [statement], ctx);
      expect(sink.content).toContain('catch'); expect(sink.content).toContain('finally'); expect(printStatement(statement, ctx).text).toContain('finally');
    } else {
      expect(() => appendIrStatements(new CodeSink('test'), [statement], ctx)).toThrow(language === 'cpp' ? 'NATIVE_FINALLY_UNSUPPORTED' : 'NATIVE_TRY_UNSUPPORTED');
      expect(() => printStatement(statement, ctx)).toThrow(language === 'cpp' ? 'NATIVE_FINALLY_UNSUPPORTED' : 'NATIVE_TRY_UNSUPPORTED');
    }
  }
});
test('CPython3.11 compiles actual visible optional suites and rejects empty contrasts without execution', () => {
  const ctx = createPrintContext('python', [], '    ');
  const suites = [makeBranch([pass], true), { kind: 'Switch', sourceGraphNodeId: 'switch', selector: value, cases: [{ label: 'True', body: [pass] }], defaultBody: [pass], defaultBodyPresent: true }, { kind: 'Try', sourceGraphNodeId: 'try', tryBody: [pass], catchBody: [pass], catchBodyPresent: true, finallyBody: [pass] }] as IrStatement[];
  const sources = suites.map(statement => { const sink = new CodeSink('test'); appendIrStatements(sink, [statement], ctx); return 'def probe():\n' + sink.content + '\n'; });
  const native = spawnSync('python', ['-X', 'utf8', '-c', 'import sys,json; assert sys.version_info[:2]==(3,11)\nfor code in json.load(sys.stdin):\n compile(code,"visible.py","exec")\n for header in ["else:","case _:","except:","finally:"]:\n  lines=code.splitlines()\n  for i,line in enumerate(lines):\n   if line.strip()==header:\n    lines[i+1]=lines[i+1].replace("pass","# comment only")\n    try: compile("\\n".join(lines),"empty.py","exec")\n    except (SyntaxError,IndentationError): pass\n    else: raise AssertionError(header)'], { input: JSON.stringify(sources), encoding: 'utf8' });
  expect(native.status, native.stderr).toBe(0);
});
