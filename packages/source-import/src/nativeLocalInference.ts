import { fixedNativeRustInitializer, type NativeInferredExpression } from '@vvs/graph-types';
import { ImportFailure } from './contracts';
import type { NativeInventoryLanguage } from './nativeSyntaxInventory';
import { inferNativeScalarSourceExpression, type NativeScalarSourceExpression } from './nativeScalarSourceExpression';

/** Source-only deduction; it does not grant graph/IR/worker admission. */
export function inferNativeLocalInitializer(tree: NativeScalarSourceExpression, language: NativeInventoryLanguage) {
  const inferenceTree = (node: NativeScalarSourceExpression): NativeInferredExpression => {
    if (node.kind === 'call') return { kind: 'call', nativeType: node.callee.nativeReturnType, args: node.args.map(inferenceTree), parameterTypes: node.callee.parameters.map(parameter => parameter.nativeType) };
    if (node.kind === 'binary') return { ...node, left: inferenceTree(node.left), right: inferenceTree(node.right) };
    if (node.kind === 'group' || node.kind === 'convert' || node.kind === 'unary') return { ...node, operand: inferenceTree(node.operand) };
    return node;
  };
  if (language === 'rust' && !fixedNativeRustInitializer(inferenceTree(tree))) throw new ImportFailure('NATIVE_LOCAL_SOURCE_INFERENCE_CONSTRAINTS_REQUIRED', 'This inferred local needs whole-body native type constraints.', tree);
  return inferNativeScalarSourceExpression(tree, language);
}
