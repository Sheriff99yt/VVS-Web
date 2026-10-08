import { expect, test } from 'bun:test';
import type { IrModule, IrStatement } from '../ir/types';
import { CodeSink } from '../codeSink';
import { appendFunctionBody } from './helpers';
import { appendIrStatements } from './sinkStatements';
import { createPrintContext, printStatement } from '../print';
const families = ['javascript', 'python', 'cpp', 'csharp', 'go', 'rust', 'gdscript', 'verse'] as const;
const branch = { kind: 'IfBranch', sourceGraphNodeId: 'branch', condition: { kind: 'Literal', value: true, sourceGraphNodeId: 'condition' }, trueBody: [], falseBody: [] } as IrStatement;
test('unmarked empty function and structured suites never borrow hidden statements', () => {
  for (const language of families) {
    const sink = new CodeSink('test');
    const ir = { targetLanguage: language, codegenTarget: { family: language }, functionBodies: { body: [] } } as unknown as IrModule;
    const ctx = createPrintContext(language, [], '    ');
    if (language === 'python' || language === 'gdscript') {
      expect(() => appendFunctionBody(sink, ir, 'body', 'invented', undefined, 'define')).toThrow('SOURCE_SUITE_REQUIRED');
      expect(() => appendIrStatements(new CodeSink('test'), [branch], ctx)).toThrow('SOURCE_SUITE_REQUIRED');
      expect(() => printStatement(branch, ctx)).toThrow('SOURCE_SUITE_REQUIRED');
      const valid = { ...branch, trueBody: [{ kind: 'Pass', sourceGraphNodeId: 'visible-pass' }] } as IrStatement;
      const validSink = new CodeSink('test');
      appendIrStatements(validSink, [valid], ctx);
      expect(validSink.content).toContain('pass');
      expect(validSink.sourceMap['visible-pass']).toBeDefined();
      expect(() => printStatement(valid, ctx)).not.toThrow();
    } else {
      appendFunctionBody(sink, ir, 'body', 'invented', undefined, 'define');
      expect(sink.content).toBe('');
      const blockSink = new CodeSink('test');
      appendIrStatements(blockSink, [branch], ctx);
      expect(blockSink.content).not.toMatch(/pass|empty|invented/);
      expect(printStatement(branch, ctx).text).not.toMatch(/pass|empty|invented/);
    }
  }
});
