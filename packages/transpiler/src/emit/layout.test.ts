import { expect, test } from 'bun:test';
import { emptyFunctionBodyLine, emptyHandlerBodyLine } from './layout';
test('native empty bodies never invent placeholder statements', () => {
  for (const language of ['python', 'gdscript'] as const) for (const body of [emptyFunctionBodyLine, emptyHandlerBodyLine]) expect(() => body(language)).toThrow('SOURCE_SUITE_REQUIRED');
  for (const language of ['javascript', 'cpp', 'csharp', 'rust', 'go', 'verse'] as const) for (const body of [emptyFunctionBodyLine, emptyHandlerBodyLine]) expect(body(language)).toBe('');
});
