import type { LanguageFamily } from '@vvs/graph-types';
import { optionalSuitePresent, suiteStatementEffective, assertNativeTry } from '../ir/suites';
import type { IrStatement } from '../ir/types';

/** Source-owned indentation suites require statements, never placeholder text. */
export function assertVisibleSuite(body: IrStatement[] | undefined, ownerId: string, language?: LanguageFamily): void {
  if (!body?.some(statement => statement.kind !== 'CommentFallback' && suiteStatementEffective(statement, language))) throw new Error(`SOURCE_SUITE_REQUIRED: ${ownerId} requires a visible statement.`);
  for (const statement of body) {
    const id = statement.sourceGraphNodeId;
    if (statement.kind === 'Try' && language) assertNativeTry(language, statement.finallyBody !== undefined);
    if (statement.kind === 'IfBranch') {
      assertVisibleSuite(statement.trueBody, id, language);
      if (optionalSuitePresent(statement.falseBody, statement.falseBodyPresent)) assertVisibleSuite(statement.falseBody, id, language);
    } else if (statement.kind === 'BindingGroup' && statement.form === 'python-assignment-chain') {
      if (!statement.targets.length) throw new Error(`SOURCE_SUITE_REQUIRED: ${id} requires a visible assignment target.`);
    } else if (['ForLoop', 'ForEach', 'WhileLoop', 'ScopeBlock', 'DeclarationGroup', 'BindingGroup'].includes(statement.kind) && 'body' in statement) {
      assertVisibleSuite(statement.body, id, language);
    } else if (statement.kind === 'Switch') {
      if (!statement.cases.length && !optionalSuitePresent(statement.defaultBody, statement.defaultBodyPresent)) throw new Error(`SOURCE_SUITE_REQUIRED: ${id} requires a visible switch case.`);
      for (const item of statement.cases) assertVisibleSuite(item.body, id, language);
      if (optionalSuitePresent(statement.defaultBody, statement.defaultBodyPresent)) assertVisibleSuite(statement.defaultBody, id, language);
    } else if (statement.kind === 'Try') {
      assertVisibleSuite(statement.tryBody, id, language);
      if (optionalSuitePresent(statement.catchBody, statement.catchBodyPresent) || statement.finallyBody === undefined) assertVisibleSuite(statement.catchBody, id, language);
      if (statement.finallyBody !== undefined) assertVisibleSuite(statement.finallyBody, id, language);
    } else if (statement.kind === 'Sequence') {
      const steps = statement.steps.filter(step => step.length);
      if (!steps.length) throw new Error(`SOURCE_SUITE_REQUIRED: ${id} requires a visible sequence body.`);
      for (const step of steps) assertVisibleSuite(step, id, language);
    }
  }
}
