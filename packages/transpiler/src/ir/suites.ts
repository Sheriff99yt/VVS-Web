import type { LanguageFamily, TargetLanguage } from '@vvs/graph-types';
import { isNodeEffectiveForLanguage } from '@vvs/language-profiles';
import type { IrStatement } from './types';

/** Wire presence survives an empty lowered body. Populated bodies always remain present. */
export function optionalSuitePresent(body: readonly IrStatement[], present?: boolean): boolean {
  return present === true || body.length > 0;
}
export function suiteStatementEffective(statement: IrStatement, language?: LanguageFamily): boolean {
  return statement.kind !== 'ModuleImport' || !language || isNodeEffectiveForLanguage('vvs.project.import_module', { targetLanguages: statement.targetLanguages }, language as TargetLanguage);
}
export function assertEmittedSuite(text: string, language: LanguageFamily, ownerId: string): void {
  if ((language === 'python' || language === 'gdscript') && !text.split('\n').some(line => line.trim() && !line.trimStart().startsWith('#'))) throw new Error(`SOURCE_SUITE_REQUIRED: ${ownerId} requires actual emitted statements.`);
}
/** Native clauses cannot silently disappear or borrow another language's syntax. */
export function assertNativeTry(language: LanguageFamily, hasFinally: boolean): void {
  if (!['python', 'javascript', 'csharp', 'cpp'].includes(language)) throw new Error(`NATIVE_TRY_UNSUPPORTED: ${language} requires an independent native exception mapping.`);
  if (language === 'cpp' && hasFinally) throw new Error('NATIVE_FINALLY_UNSUPPORTED: C++ has no native finally clause.');
}
