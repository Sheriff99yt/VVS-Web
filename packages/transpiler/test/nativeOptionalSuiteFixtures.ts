import { CodeSink } from '../src/codeSink';
import { appendIrStatements } from '../src/emit/sinkStatements';
import { createPrintContext } from '../src/print';
import type { IrStatement } from '../src/ir/types';
export function nativeOptionalSuiteFixtures(): Record<string, { id: string; source: string; valid: boolean }[]> {
  const fixtures: ReturnType<typeof nativeOptionalSuiteFixtures> = {};
  for (const language of ['cpp', 'rust'] as const) {
    const ctx = createPrintContext(language, [], '    '), ret = { kind: 'Return', sourceGraphNodeId: 'return' } as IrStatement;
    const statements = [
      { kind: 'IfBranch', sourceGraphNodeId: 'branch', condition: { kind: 'Literal', value: true }, trueBody: [ret], falseBody: [], falseBodyPresent: true },
      { kind: 'Switch', sourceGraphNodeId: 'switch', selector: { kind: 'Literal', value: 0 }, cases: [{ label: '0', body: [ret] }], defaultBody: [], defaultBodyPresent: true },
    ] as IrStatement[];
    const sink = new CodeSink('probe'); appendIrStatements(sink, statements, ctx);
    fixtures[language] = [{ id: 'optional-native-empty-clauses', source: (language === 'cpp' ? 'void probe() {\n' : 'fn probe() {\n') + sink.content + '\n}\n', valid: true }];
  }
  fixtures.cpp.push({ id: 'invalid-native-finally-clause', source: 'void probe() { try {} catch (...) {} finally {} }\n', valid: false });
  fixtures.gdscript = [
    { id: 'optional-visible-else', source: 'extends RefCounted\nfunc probe() -> void:\n    if true:\n        pass\n    else:\n        pass\n', valid: true },
    { id: 'optional-empty-else', source: 'extends RefCounted\nfunc probe() -> void:\n    if true:\n        pass\n    else:\n        # comment only\n', valid: false },
    { id: 'invalid-borrowed-exception-suite', source: 'extends RefCounted\nfunc probe() -> void:\n    try:\n        pass\n    except:\n        pass\n', valid: false },
  ];
  return fixtures;
}
