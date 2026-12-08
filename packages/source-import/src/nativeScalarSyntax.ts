import type { Node as SyntaxNode } from 'web-tree-sitter';
import { parseNativeTree } from './nativeParser';
import { cppVoidReturnCallOperand, nativeScalarSourceCallSyntax } from './nativeScalarSourceCalls';
import type { NativeInventoryLanguage } from './nativeSyntaxInventory';

/** Structural comparison for the independently checked ordinary scalar domain.
 * Comments are excluded here only after source admission has rejected unmapped
 * authored comments. The printer may add its existing empty-body comment.
 */
export function normalizedNativeScalarSyntax(source: string, language: NativeInventoryLanguage): string {
  const tree = parseNativeTree(source, language);
  const punctuation = new Set(['(', ')', '{', '}', ';', ':', ',', '->']);
  const comments = new Set(['comment', 'line_comment', 'block_comment']);
  const visit = (node: SyntaxNode, retainReturnCallGrouping = false): unknown => {
    const named = node.namedChildren.filter(child => !comments.has(child.type));
    if (node.type === 'parenthesized_expression' && named.length === 1) {
      const operand = visit(named[0], retainReturnCallGrouping);
      return retainReturnCallGrouping ? [node.type, operand] : operand;
    }
    if (language === 'cpp' && node.type === 'number_literal' && /^[+-]/.test(node.text)) return ['unary_expression', [node.text[0], node.text[0]], ['number_literal', node.text.slice(1)]];
    let groupedCallId: number | undefined;
    if (node.type === 'return_statement' && named[0]?.type === 'parenthesized_expression') {
      let operand = named[0];
      while (operand.type === 'parenthesized_expression') {
        const children = operand.namedChildren.filter(child => !comments.has(child.type));
        if (children.length !== 1) break;
        operand = children[0];
      }
      if (nativeScalarSourceCallSyntax(operand, language) || cppVoidReturnCallOperand(operand, language)) groupedCallId = named[0].id;
    }
    const parts = node.children.filter(child => !comments.has(child.type) && (child.isNamed || !punctuation.has(child.type)))
      .map(child => visit(child, child.id === groupedCallId));
    // Preserve the actual empty container kind while discarding formatting
    // between its brace tokens. Never erase a block or a nonempty child.
    if (!parts.length && (language === 'cpp' && node.type === 'compound_statement' || language === 'rust' && node.type === 'block')) return [node.type];
    if (language === 'gdscript' && ['unary_operator', 'unary_expression'].includes(node.type) && node.text.trimStart().startsWith('-')) parts.push(['direct-negative-literal', named[0]?.type === 'integer']);
    return parts.length ? [node.type, ...parts] : [node.type, node.text];
  };
  try { return JSON.stringify(visit(tree.rootNode)); } finally { tree.delete(); }
}
