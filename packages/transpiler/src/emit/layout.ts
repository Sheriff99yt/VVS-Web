import type { TargetLanguage } from '@vvs/graph-types';

/** Native empty braces need no statement; indentation suites need a visible node. */
function emptyBodyLine(lang: TargetLanguage): string {
  if (lang === 'python' || lang === 'gdscript') throw new Error('SOURCE_SUITE_REQUIRED: Empty native suite requires a visible statement.');
  return '';
}
export const emptyHandlerBodyLine = emptyBodyLine;
export const emptyFunctionBodyLine = emptyBodyLine;
