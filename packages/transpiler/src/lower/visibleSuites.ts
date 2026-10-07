import type { IrStatement } from '../ir/types';

/** Source-owned indentation suites require statements, never placeholder text. */
export function assertVisibleSuite(body: IrStatement[] | undefined, ownerId: string): void {
  if (!body?.some(statement => statement.kind !== 'CommentFallback')) throw new Error(`SOURCE_SUITE_REQUIRED: ${ownerId} requires a visible statement.`);
  for (const statement of body) {
    const id = statement.sourceGraphNodeId;
    if (statement.kind === 'IfBranch') {
      assertVisibleSuite(statement.trueBody, id);
      if (statement.falseBody.length) assertVisibleSuite(statement.falseBody, id);
    } else if (statement.kind === 'BindingGroup' && statement.form === 'python-assignment-chain') {
      if (!statement.targets.length) throw new Error(`SOURCE_SUITE_REQUIRED: ${id} requires a visible assignment target.`);
    } else if (['ForLoop', 'ForEach', 'WhileLoop', 'ScopeBlock', 'DeclarationGroup', 'BindingGroup'].includes(statement.kind) && 'body' in statement) {
      assertVisibleSuite(statement.body, id);
    } else if (statement.kind === 'Switch') {
      if (!statement.cases.length && !statement.defaultBody.length) throw new Error(`SOURCE_SUITE_REQUIRED: ${id} requires a visible switch case.`);
      for (const item of statement.cases) assertVisibleSuite(item.body, id);
      if (statement.defaultBody.length) assertVisibleSuite(statement.defaultBody, id);
    } else if (statement.kind === 'Try') {
      assertVisibleSuite(statement.tryBody, id);
      if (statement.catchBody.length || !statement.finallyBody?.length) assertVisibleSuite(statement.catchBody, id);
      if (statement.finallyBody !== undefined) assertVisibleSuite(statement.finallyBody, id);
    } else if (statement.kind === 'Sequence') {
      const steps = statement.steps.filter(step => step.length);
      if (!steps.length) throw new Error(`SOURCE_SUITE_REQUIRED: ${id} requires a visible sequence body.`);
      for (const step of steps) assertVisibleSuite(step, id);
    }
  }
}
