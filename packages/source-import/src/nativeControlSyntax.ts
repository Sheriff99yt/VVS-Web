import type { Node as SyntaxNode } from 'web-tree-sitter';
import type { NativeInventoryLanguage } from './nativeSyntaxInventory';
import { ImportFailure } from './contracts';
const children = (node: SyntaxNode) => node.namedChildren.filter(child => !['comment', 'line_comment', 'block_comment'].includes(child.type));
export interface NativeConditionalSyntaxArm { readonly owner: SyntaxNode; readonly condition: SyntaxNode; readonly body: SyntaxNode }
/** AST ownership only. Native condition typing, exits and assignment joins are separate facts. */
export function nativeConditionalSyntax(node: SyntaxNode, language: NativeInventoryLanguage) {
  const fail = (owner: SyntaxNode): never => { throw new ImportFailure('NATIVE_CONTROL_SYNTAX_CONTEXT', 'This conditional needs its own native syntax/ownership contract.', { start: owner.startIndex, end: owner.endIndex }); };
  const arms: NativeConditionalSyntaxArm[] = [];
  let alternative: SyntaxNode | undefined;
  const visit = (owner: SyntaxNode): void => {
    if (owner.type !== (language === 'rust' ? 'if_expression' : 'if_statement')) fail(owner);
    let condition = owner.childForFieldName('condition');
    const body = owner.childForFieldName(language === 'gdscript' ? 'body' : 'consequence');
    if (!condition || !body) fail(owner);
    if (language === 'cpp') {
      if (condition!.type !== 'condition_clause' || children(condition!).length !== 1 || !condition!.childForFieldName('value') || owner.children.some(child => child.type === 'constexpr')) fail(owner);
      condition = condition!.childForFieldName('value');
    }
    arms.push({ owner, condition: condition!, body: body! });
    if (language === 'gdscript') {
      const alternatives = owner.childrenForFieldName('alternative');
      for (const item of alternatives) {
        if (alternative) fail(item);
        if (item.type === 'elif_clause') {
          const test = item.childForFieldName('condition'), clause = item.childForFieldName('body');
          if (!test || !clause) fail(item);
          arms.push({ owner: item, condition: test!, body: clause! });
        } else if (item.type === 'else_clause' && item.childForFieldName('body')) alternative = item.childForFieldName('body')!;
        else fail(item);
      }
      if (children(owner).some(child => child.id !== condition!.id && child.id !== body!.id && !alternatives.some(item => item.id === child.id))) fail(owner);
    } else {
      const clause = owner.childForFieldName('alternative');
      if (clause) {
        const parts = children(clause);
        if (clause.type !== 'else_clause' || parts.length !== 1) fail(clause);
        if (parts[0].type === (language === 'rust' ? 'if_expression' : 'if_statement')) visit(parts[0]);
        else alternative = parts[0];
      }
    }
  };
  visit(node);
  return { arms, alternative };
}
