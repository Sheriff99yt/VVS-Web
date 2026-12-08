import type { Node as SyntaxNode } from 'web-tree-sitter';
import { ImportFailure, type SourceSpan } from './contracts';
import type { NativeInventoryLanguage } from './nativeSyntaxInventory';
import type { NativeSourceSignature } from './nativeSourceSignatures';

const children = (node: SyntaxNode) => node.namedChildren.filter(child => !['comment', 'line_comment', 'block_comment'].includes(child.type));
const span = (node: SyntaxNode): SourceSpan => ({ start: node.startIndex, end: node.endIndex });

/** Plain direct calls only. Conversions, receivers and template dispatch retain
 * their independent contracts rather than borrowing this name resolver. */
export function nativeScalarSourceCallSyntax(node: SyntaxNode, language: NativeInventoryLanguage) {
  if (node.type !== (language === 'gdscript' ? 'call' : 'call_expression')) return;
  const argumentsNode = node.childForFieldName('arguments');
  const callee = language === 'gdscript' ? children(node).find(child => child.type === 'identifier') : node.childForFieldName('function');
  if (!argumentsNode || !callee || callee.type !== 'identifier' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(callee.text)
    || children(node).some(child => child.id !== callee.id && child.id !== argumentsNode.id)) return;
  return { callee, args: children(argumentsNode) };
}

/** The C-style void conversion is explicit and evaluates its direct Call once. */
export function cppVoidReturnCallOperand(node: SyntaxNode, language: NativeInventoryLanguage) {
  if (language !== 'cpp' || node.type !== 'cast_expression' || node.childForFieldName('type')?.text !== 'void') return;
  let owner = node.parent;
  while (owner?.type === 'parenthesized_expression') owner = owner.parent;
  if (owner?.type !== 'return_statement') return;
  const operand = node.childForFieldName('value');
  if (operand && nativeScalarSourceCallSyntax(operand, language)) return operand;
}

/** Source identity is not graph authority. Materialization subsequently proves
 * this declaration against an actual same-home Define and signature index. */
export function resolveNativeScalarSourceCall(node: SyntaxNode, language: NativeInventoryLanguage,
  signatures: readonly Readonly<NativeSourceSignature>[], shadowed: (callee: SyntaxNode) => boolean) {
  const fail = (at: SyntaxNode, code: string): never => { throw new ImportFailure(`NATIVE_SOURCE_CALL_${code}`, 'This direct call requires its exact native declaration and supplied argument contract.', span(at)); };
  const syntax = nativeScalarSourceCallSyntax(node, language);
  if (!syntax) return fail(node, 'CALLEE_CONTEXT');
  if (shadowed(syntax.callee)) fail(syntax.callee, 'CALLEE_SHADOW');
  const matches = signatures.filter(signature => signature.name === syntax.callee.text);
  if (matches.length !== 1) fail(syntax.callee, 'CALLEE_OWNER');
  const callee = matches[0];
  if (language === 'cpp' && callee.nameSpan.start >= syntax.callee.startIndex) fail(syntax.callee, 'CALLEE_DECLARATION_ORDER');
  if (syntax.args.length !== callee.parameters.length) fail(node, 'ARGUMENT_COUNT');
  return { ...syntax, declaration: callee };
}
