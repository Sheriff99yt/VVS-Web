import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { assertVisibleSuite } from './visibleSuites';
import type { IrStatement } from '../ir/types';

const pass: IrStatement = { kind: 'Pass', sourceGraphNodeId: 'pass' };
const comment: IrStatement = { kind: 'CommentFallback', sourceGraphNodeId: 'comment', intendedKind: 'Print', comment: 'unsupported' };

test('lowered source suites reject empty/comment-only bodies and retain authored Pass/Return', () => {
  for (const body of [undefined, [], [comment]]) expect(() => assertVisibleSuite(body, 'definition')).toThrow('SOURCE_SUITE_REQUIRED');
  for (const body of [[pass], [{ kind: 'Return', sourceGraphNodeId: 'return' } as IrStatement], [comment, pass]]) expect(() => assertVisibleSuite(body, 'definition')).not.toThrow();
});

test('Python chained assignments are visible statements with separately owned targets', () => {
  const group: IrStatement = { kind: 'BindingGroup', sourceGraphNodeId: 'group', form: 'python-assignment-chain', value: { kind: 'Literal', value: 1 }, body: [], targets: [{ sourceGraphNodeId: 'a', symbolId: 'a', name: 'a', role: 'declare' }, { sourceGraphNodeId: 'b', symbolId: 'b', name: 'b', role: 'declare' }] };
  expect(() => assertVisibleSuite([group], 'function')).not.toThrow();
  group.targets = [];
  expect(() => assertVisibleSuite([group], 'function')).toThrow('SOURCE_SUITE_REQUIRED');
});

test('native suite semantics distinguish required and optional recursive bodies', () => {
  const value = { kind: 'Literal', value: true } as const;
  const statements: IrStatement[] = [
    { kind: 'IfBranch', sourceGraphNodeId: 'if', condition: value, trueBody: [pass], falseBody: [] },
    { kind: 'WhileLoop', sourceGraphNodeId: 'while', condition: value, body: [pass] },
    { kind: 'Switch', sourceGraphNodeId: 'switch', selector: value, cases: [{ label: 'True', body: [pass] }], defaultBody: [] },
    { kind: 'Try', sourceGraphNodeId: 'try-catch', tryBody: [pass], catchBody: [pass] },
    { kind: 'Try', sourceGraphNodeId: 'try-finally', tryBody: [pass], catchBody: [], finallyBody: [pass] },
    { kind: 'Sequence', sourceGraphNodeId: 'sequence', steps: [[], [pass]] },
  ];
  expect(() => assertVisibleSuite(statements, 'function')).not.toThrow();
  for (const index of [0, 1, 2, 3, 4, 5]) {
    const changed = structuredClone(statements);
    const item = changed[index];
    if (item.kind === 'IfBranch') item.trueBody = [comment];
    if (item.kind === 'WhileLoop') item.body = [];
    if (item.kind === 'Switch') item.cases[0].body = [];
    if (item.kind === 'Try' && index === 3) item.catchBody = [];
    if (item.kind === 'Try' && index === 4) item.finallyBody = [comment];
    if (item.kind === 'Sequence') item.steps = [[]];
    expect(() => assertVisibleSuite(changed, 'function')).toThrow('SOURCE_SUITE_REQUIRED');
  }
});

test('independent CPython compiler rejects comment-only required suites without executing fixtures', () => {
  const suites = ['if True:', 'while False:', 'for i in range(0):', 'try:\n    pass\nexcept Exception:', 'try:\n    pass\nfinally:', 'match True:\n    case True:'];
  const native = spawnSync('python', ['-X', 'utf8', '-c', 'import json,sys; assert sys.version_info[:2]==(3,11); suites=json.load(sys.stdin)\nfor suite in suites:\n last=suite.splitlines()[-1]; indent=" "*(len(last)-len(last.lstrip())+4)\n compile(suite+"\\n"+indent+"pass\\n","visible.py","exec")\n try: compile(suite+"\\n"+indent+"# comment only\\n","empty.py","exec")\n except (IndentationError,SyntaxError): pass\n else: raise AssertionError(suite)'], { input: JSON.stringify(suites), encoding: 'utf8' });
  expect(native.status, native.stderr).toBe(0);
});
