import { canonicalNativeScalarSignatureType, MAX_UNIT_RETURN_GROUP_DEPTH, NativeRuntimeTypeFailure, type NativeRuntimeTypeFact } from '@vvs/graph-types';
import type { Node as SyntaxNode } from 'web-tree-sitter';
import { ImportFailure, IMPORT_LIMITS, type SourceSpan } from './contracts';
import { analyzeNativeSourceSignatures } from './nativeSourceSignatures';
import { analyzeNativeLocalBindings, type NativeLocalBinding } from './nativeLocalBindings';
import { analyzeNativeInitialization } from './nativeInitialization';
import { parseNativeTree } from './nativeParser';
import type { NativeInventoryLanguage } from './nativeSyntaxInventory';
import { createNativeScalarSourceExpressionReader, inferNativeScalarSourceExpression, inferNativeScalarSourceCallArguments, type NativeScalarSourceExpression, type NativeSourceReference } from './nativeScalarSourceExpression';
import { cppVoidReturnCallOperand, nativeScalarSourceCallSyntax } from './nativeScalarSourceCalls';
import { nativeConditionalSyntax } from './nativeControlSyntax';
import { inferNativeLocalInitializer } from './nativeLocalInference';

export type NativeLocalSourceStatement = Readonly<SourceSpan & (
  { kind: 'declaration'; binding: Readonly<NativeLocalBinding>; nativeType: string; authoredType: string; inferenceMode?: 'cpp-auto' | 'rust-let' | 'gdscript-inferred'; declarationGroup: Readonly<SourceSpan>; initializer: NativeScalarSourceExpression; fact: Readonly<NativeRuntimeTypeFact> }
  | { kind: 'assignment'; bindingId: string; target: Readonly<SourceSpan>; nativeType: string; value: NativeScalarSourceExpression; fact: Readonly<NativeRuntimeTypeFact> }
  | { kind: 'parameter-assignment'; slot: number; declaration: Readonly<SourceSpan>; target: Readonly<SourceSpan>; nativeType: string; value: NativeScalarSourceExpression; fact: Readonly<NativeRuntimeTypeFact> }
  | { kind: 'block'; syntaxKind: string; scopeId: string; tail: boolean; statements: readonly NativeLocalSourceStatement[]; completes: boolean }
  | { kind: 'branch'; style: 'statement' | 'rust-tail'; arms: readonly Readonly<SourceSpan & { condition: NativeScalarSourceExpression; fact: Readonly<NativeRuntimeTypeFact>; body: NativeLocalSourceStatement }>[]; alternative?: NativeLocalSourceStatement; completes: boolean }
  | { kind: 'empty' }
  | { kind: 'pass' }
  | { kind: 'bare-return'; style: 'explicit' }
  | { kind: 'call-statement'; call: Extract<NativeScalarSourceExpression, { kind: 'call' }>; style: 'statement' | 'rust-unit-tail' }
  | { kind: 'unit-return'; style: 'explicit'; groupDepth?: number; call: Extract<NativeScalarSourceExpression, { kind: 'call' }> }
  | { kind: 'void-conversion-return'; conversion: Readonly<SourceSpan>; groupDepth: number; call: Extract<NativeScalarSourceExpression, { kind: 'call' }> }
  | { kind: 'return'; style: 'explicit' | 'rust-tail'; value: NativeScalarSourceExpression; fact: Readonly<NativeRuntimeTypeFact> }
)>;
const comments = new Set(['comment', 'line_comment', 'block_comment']);
const children = (node: SyntaxNode) => node.namedChildren.filter(child => !comments.has(child.type));
const span = (node: SyntaxNode): SourceSpan => ({ start: node.startIndex, end: node.endIndex });

/** Authored occurrence order for native comparison, not an execution trace.
 * Arguments stay in their call and conditional operands stay in their tree. */
export function nativeScalarSourceCallSites(statements: readonly NativeLocalSourceStatement[]) {
  type Call = Extract<NativeScalarSourceExpression, { kind: 'call' }>;
  const sites: Readonly<{ call: Call; placement: 'expression' | 'statement' | 'unit-operand'; groupDepth?: number }>[] = [];
  let count = 0;
  const active = new Set<object>();
  const guard = (node: SourceSpan, object: object, depth: number) => {
    if (depth > IMPORT_LIMITS.depth || ++count > IMPORT_LIMITS.nodes || active.has(object)) throw new ImportFailure('NATIVE_SOURCE_CALL_TRAVERSAL_BUDGET', 'Source call traversal exceeded its occurrence budget.', node);
    active.add(object);
  };
  const expression = (node: NativeScalarSourceExpression, depth: number, placement: 'expression' | 'statement' | 'unit-operand' = 'expression', groupDepth?: number): void => {
    guard(node, node, depth);
    try {
      if (node.kind === 'call') { sites.push(Object.freeze({ call: node, placement, ...(groupDepth ? { groupDepth } : {}) })); for (const arg of node.args) expression(arg, depth + 1); }
      else if (node.kind === 'binary') { expression(node.left, depth + 1); expression(node.right, depth + 1); }
      else if (node.kind === 'group' || node.kind === 'convert' || node.kind === 'unary') expression(node.operand, depth + 1);
    } finally { active.delete(node); }
  };
  const statement = (node: NativeLocalSourceStatement, depth: number): void => {
    guard(node, node, depth);
    try {
      if (node.kind === 'block') for (const child of node.statements) statement(child, depth + 1);
      else if (node.kind === 'branch') {
        for (const arm of node.arms) { expression(arm.condition, depth + 1); statement(arm.body, depth + 1); }
        if (node.alternative) statement(node.alternative, depth + 1);
      } else if (node.kind === 'declaration') expression(node.initializer, depth + 1);
      else if (node.kind === 'call-statement') expression(node.call, depth + 1, 'statement');
      else if (node.kind === 'unit-return') expression(node.call, depth + 1, 'unit-operand', node.groupDepth);
      else if (node.kind === 'void-conversion-return') expression(node.call, depth + 1);
      else if (node.kind === 'assignment' || node.kind === 'parameter-assignment' || node.kind === 'return') expression(node.value, depth + 1);
    } finally { active.delete(node); }
  };
  for (const node of statements) statement(node, 0);
  return Object.freeze(sites);
}

/** Source-owned typed scalar statement sequences. Visible graph admission remains a separate gate. */
export async function analyzeNativeLocalSourceBodies(source: string, language: NativeInventoryLanguage, options: { inferredLocals?: boolean; controlBodies?: boolean } = {}) {
  const headers = await analyzeNativeSourceSignatures(source, language);
  const bindings = await analyzeNativeLocalBindings(source, language);
  const initialization = await analyzeNativeInitialization(source, language);
  const tree = parseNativeTree(source, language);
  const expressionBudget = { count: 0, started: performance.now() };
  const records: { owner: Readonly<SourceSpan & { name: string; nativeReturnType: string }>; statements?: readonly NativeLocalSourceStatement[]; diagnostic?: Readonly<SourceSpan & { code: string; message: string }> }[] = [];
  const fail = (at: SourceSpan, code: string): never => { throw new ImportFailure(`NATIVE_LOCAL_SOURCE_${code}`, 'This statement requires its native source/binding/type contract.', at); };
  try {
    for (const signature of headers.signatures) {
      const record: typeof records[number] = { owner: Object.freeze({ start: signature.start, end: signature.end, name: signature.name, nativeReturnType: signature.nativeReturnType }) };
      try {
        const fn = children(tree.rootNode).find(node => node.startIndex === signature.start && node.endIndex === signature.end), body = fn?.childForFieldName('body');
        if (!body) fail(signature.bodySpan, 'BODY_OWNER');
        const initialDiagnostic = initialization.diagnostics.find(item => item.start >= signature.start && item.end <= signature.end);
        if (initialDiagnostic) throw new ImportFailure(initialDiagnostic.code, initialDiagnostic.message, initialDiagnostic);
        const localTypes = new Map<string, string>(), declared = new Set<string>();
        const unit = signature.nativeReturnType === (language === 'rust' ? '()' : 'void');
        let statementCount = 0;
        const complete = (statement: NativeLocalSourceStatement | undefined): boolean => statement?.kind === 'return' || statement?.kind === 'unit-return' || statement?.kind === 'void-conversion-return' || statement?.kind === 'bare-return' || (statement?.kind === 'block' || statement?.kind === 'branch') && statement.completes;
        const read = createNativeScalarSourceExpressionReader<NativeSourceReference>(source, language, node => {
          const reference = bindings.references.find(ref => ref.start === node.startIndex && ref.end === node.endIndex && ref.access === 'read');
          const binding = reference && bindings.bindings.find(binding => binding.id === reference.bindingId);
          if (!binding) return fail(span(node), 'REFERENCE_OWNER');
          const declaration = Object.freeze({ start: binding.start, end: binding.end });
          if (binding.kind === 'parameter') {
            const slot = signature.parameters.findIndex(parameter => parameter.start === binding.start && parameter.end === binding.end);
            if (slot < 0) return fail(span(node), 'PARAMETER_OWNER');
            return { kind: 'parameter', slot, nativeType: signature.parameters[slot].nativeType, declaration };
          }
          const nativeType = localTypes.get(binding.id);
          if (!nativeType || !declared.has(binding.id) || !initialization.reads.some(item => item.bindingId === binding.id && item.start === node.startIndex && item.end === node.endIndex && item.initialized)) return fail(span(node), 'LOCAL_READ_STATE');
          return { kind: 'local', bindingId: binding.id, nativeType, declaration };
        }, 'NATIVE_LOCAL_SOURCE', expressionBudget, { signatures: headers.signatures, shadowed: () => false });
        const typed = (value: SyntaxNode, type: string) => {
          const expression = read(value), inferred = inferNativeScalarSourceExpression(expression, language, type);
          if (inferred.fact.nativeType !== type) fail(span(value), 'ASSIGNED_TYPE_CONTEXT_REQUIRED');
          return { expression, ...inferred };
        };
        const sequence = (owner: SyntaxNode, tailContext: boolean, depth = 0): readonly NativeLocalSourceStatement[] => {
          if (depth > IMPORT_LIMITS.depth) fail(span(owner), 'STATEMENT_BUDGET');
          const statements: NativeLocalSourceStatement[] = [];
          const sourceStatements = ['compound_statement', 'block', 'body'].includes(owner.type) ? children(owner) : [owner];
          if (sourceStatements.length > IMPORT_LIMITS.nodes) fail(signature.bodySpan, 'STATEMENT_BUDGET');
          for (const [index, original] of sourceStatements.entries()) {
            let node = original;
            const cppEmpty = language === 'cpp' && node.type === 'expression_statement' && !children(node).length && node.text.trim() === ';';
            if (node.type === 'expression_statement' && !cppEmpty) {
              if (children(node).length !== 1) fail(span(node), 'STATEMENT_OWNER');
              node = children(node)[0];
            }
            if (++statementCount > IMPORT_LIMITS.nodes) fail(span(original), 'STATEMENT_BUDGET');
            if (options.controlBodies && complete(statements.at(-1))) fail(span(original), 'UNREACHABLE_MAPPING_REQUIRED');
            // A naked invocation finishes its actual region, even when that
            // region is a nonterminal Scope/Branch in a scalar function. Its
            // spelling does not inherit the enclosing function's result type.
            const regionTail = language === 'rust' && index === sourceStatements.length - 1 && !original.text.trimEnd().endsWith(';');
            const tail = regionTail && tailContext;
            const blockStatement = (owner: SyntaxNode, nativeTail: boolean): NativeLocalSourceStatement => {
              const block = sequence(owner, nativeTail, depth + 1);
              const scope = bindings.scopes.find(item => item.start === owner.startIndex && item.end === owner.endIndex);
              if (['compound_statement', 'block', 'body'].includes(owner.type) && !scope) fail(span(owner), 'BLOCK_SCOPE_OWNER');
              return Object.freeze({ ...span(owner), kind: 'block', syntaxKind: owner.type, scopeId: scope?.id ?? '', tail: nativeTail, statements: block, completes: complete(block.at(-1)) });
            };
            if (options.controlBodies && ['if_statement', 'if_expression'].includes(node.type)) {
              const shape = nativeConditionalSyntax(node, language);
              const arms = shape.arms.map(arm => {
                const condition = typed(arm.condition, 'bool');
                return Object.freeze({ ...span(arm.owner), condition: condition.expression, fact: condition.fact, body: blockStatement(arm.body, tail) });
              });
              const alternative = shape.alternative && blockStatement(shape.alternative, tail);
              const completes = !!alternative && arms.every(arm => complete(arm.body)) && complete(alternative);
              if (tail && !unit && !completes) fail(span(original), 'RUST_TAIL_BRANCH_VALUE_REQUIRED');
              statements.push(Object.freeze({ ...span(original), kind: 'branch', style: tail ? 'rust-tail' : 'statement', arms: Object.freeze(arms), ...(alternative ? { alternative } : {}), completes }));
              continue;
            }
            if (options.controlBodies && ['compound_statement', 'block', 'body'].includes(node.type)) {
              statements.push(blockStatement(node, tail)); continue;
            }
            if (options.controlBodies && language === 'cpp' && (node.type === 'empty_statement' || cppEmpty)) {
              statements.push(Object.freeze({ ...span(original), kind: 'empty' })); continue;
            }
            if (language === 'gdscript' && node.type === 'pass_statement') {
              statements.push(Object.freeze({ ...span(original), kind: 'pass' }));
              continue;
            }
            if (['declaration', 'let_declaration', 'variable_statement', 'const_statement'].includes(node.type)) {
              if (language === 'cpp' && children(node).some(child => child.type === 'type_qualifier' && child.text !== 'const')) fail(span(node), 'QUALIFIER_CONTEXT');
              const declarators = language === 'cpp' ? node.childrenForFieldName('declarator') : [node];
              if (!declarators.length) fail(span(node), 'DECLARATION_OWNER');
              let inferredGroupType: string | undefined;
              for (const declarator of declarators) {
                const identifier = language === 'cpp' ? declarator.childForFieldName('declarator') : node.childForFieldName(language === 'rust' ? 'pattern' : 'name');
                const binding = identifier && bindings.bindings.find(binding => binding.kind === 'local' && binding.start === identifier.startIndex && binding.end === identifier.endIndex);
                const initializer = declarator.childForFieldName('value');
                let nativeType = binding?.declaredType && canonicalNativeScalarSignatureType(binding.declaredType, language);
                const inferenceMode = language === 'cpp' && binding?.declaredType === 'auto' ? 'cpp-auto' : language === 'rust' && binding && !binding.declaredType ? 'rust-let' : language === 'gdscript' && binding?.declaredType === ':=' ? 'gdscript-inferred' : undefined;
                if (!binding || !initializer || declared.has(binding.id) || !nativeType && !(inferenceMode && options.inferredLocals)) fail(span(declarator), 'TYPED_INITIALIZER_REQUIRED');
                const inferred = inferenceMode ? (() => { const expression = read(initializer!); return { expression, ...inferNativeLocalInitializer(expression, language) }; })() : typed(initializer!, nativeType!);
                nativeType = inferred.fact.nativeType;
                if (inferenceMode === 'cpp-auto' && inferredGroupType && inferredGroupType !== nativeType) fail(span(declarator), 'AUTO_GROUP_TYPE_MISMATCH');
                if (inferenceMode === 'cpp-auto') inferredGroupType = nativeType;
                if (language === 'gdscript' && !binding!.mutable && inferred.referenceCount) fail(span(initializer!), 'CONSTANT_BINDING_CONTEXT_REQUIRED');
                localTypes.set(binding!.id, nativeType!); declared.add(binding!.id);
                statements.push(Object.freeze({ ...span(declarator), kind: 'declaration', binding: Object.freeze({ ...binding! }), nativeType: nativeType!, authoredType: binding!.declaredType ?? '', ...(inferenceMode ? { inferenceMode } : {}), declarationGroup: Object.freeze(span(node)), initializer: inferred.expression, fact: inferred.fact }));
              }
              continue;
            }
            if (['assignment_expression', 'assignment'].includes(node.type)) {
              const left = node.childForFieldName('left'), right = node.childForFieldName('right');
              if (!left || !right || left.type !== 'identifier' || source.slice(left.endIndex, right.startIndex).trim() !== '=') fail(span(node), 'ASSIGNMENT_CONTEXT');
              const reference = bindings.references.find(item => item.start === left!.startIndex && item.end === left!.endIndex && item.access === 'write');
              const binding = reference && bindings.bindings.find(item => item.id === reference.bindingId);
              const slot = binding?.kind === 'parameter' ? signature.parameters.findIndex(parameter => parameter.start === binding.start && parameter.end === binding.end) : -1;
              const nativeType = binding?.kind === 'parameter' && slot >= 0 ? signature.parameters[slot].nativeType : binding && localTypes.get(binding.id);
              if (!binding || !nativeType || !binding.mutable || binding.kind === 'parameter' && (slot < 0 || !signature.parameters[slot].mutable)) fail(span(left!), 'ASSIGNMENT_OWNER');
              const inferred = typed(right!, nativeType!);
              const value = { ...span(node), target: Object.freeze(span(left!)), nativeType: nativeType!, value: inferred.expression, fact: inferred.fact };
              statements.push(binding!.kind === 'parameter'
                ? Object.freeze({ ...value, kind: 'parameter-assignment', slot, declaration: Object.freeze({ start: binding!.start, end: binding!.end }) })
                : Object.freeze({ ...value, kind: 'assignment', bindingId: binding!.id }));
              continue;
            }
            const explicit = ['return_statement', 'return_expression'].includes(node.type);
            if (!explicit && nativeScalarSourceCallSyntax(node, language)) {
              const call = read(node);
              if (call.kind !== 'call') fail(span(node), 'CALL_STATEMENT_CONTEXT');
              const direct = call as Extract<NativeScalarSourceExpression, { kind: 'call' }>;
              const unitCall = direct.callee.nativeReturnType === (language === 'rust' ? '()' : 'void');
              if (regionTail && (unit || !tailContext)) {
                if (!unitCall) fail(span(node), 'UNIT_RETURN_CALLEE');
                inferNativeScalarSourceCallArguments(direct, language);
                statements.push(Object.freeze({ ...span(original), kind: 'call-statement', call: direct, style: 'rust-unit-tail' }));
                continue;
              }
              if (!tail) {
                inferNativeScalarSourceCallArguments(direct, language);
                statements.push(Object.freeze({ ...span(original), kind: 'call-statement', call: direct, style: 'statement' }));
                continue;
              }
            }
            if (!options.controlBodies && index !== sourceStatements.length - 1 || !explicit && (!tailContext || language !== 'rust') || !explicit && original.type === 'expression_statement' && original.text.trimEnd().endsWith(';')) fail(span(original), 'RETURN_CONTEXT');
            const value = explicit ? children(node)[0] : node;
            if (!value && unit && explicit) {
              statements.push(Object.freeze({ ...span(original), kind: 'bare-return', style: 'explicit' }));
              continue;
            }
            if (!value) fail(span(node), 'RETURN_VALUE_REQUIRED');
            if (unit) {
              let operand = value!, groupDepth = 0;
              while (operand.type === 'parenthesized_expression') {
                const items = children(operand);
                if (items.length !== 1 || ++groupDepth > MAX_UNIT_RETURN_GROUP_DEPTH) fail(span(operand), 'UNIT_RETURN_OPERAND_SHAPE');
                operand = items[0];
              }
              const discardedCall = cppVoidReturnCallOperand(operand, language);
              if (discardedCall && explicit) {
                const call = read(discardedCall);
                if (call.kind !== 'call' || !canonicalNativeScalarSignatureType(call.callee.nativeReturnType, language)) fail(span(discardedCall), 'VOID_CONVERSION_SCALAR_CALL');
                const typedCall = call as Extract<NativeScalarSourceExpression, { kind: 'call' }>;
                inferNativeScalarSourceCallArguments(typedCall, language);
                statements.push(Object.freeze({ ...span(original), kind: 'void-conversion-return', conversion: Object.freeze(span(operand)), groupDepth, call: typedCall }));
                continue;
              }
              if (!nativeScalarSourceCallSyntax(operand, language)) fail(span(value!), 'UNIT_RETURN_OPERAND_SHAPE');
              const call = read(operand);
              if (call.kind !== 'call' || call.callee.nativeReturnType !== (language === 'rust' ? '()' : 'void')) fail(span(value!), 'UNIT_RETURN_CALLEE');
              inferNativeScalarSourceCallArguments(call as Extract<NativeScalarSourceExpression, { kind: 'call' }>, language);
              if (!explicit) fail(span(original), 'UNIT_RETURN_OPERAND_SHAPE');
              statements.push(Object.freeze({ ...span(original), kind: 'unit-return', style: 'explicit', ...(groupDepth ? { groupDepth } : {}), call: call as Extract<NativeScalarSourceExpression, { kind: 'call' }> }));
              continue;
            }
            const inferred = typed(value!, signature.nativeReturnType);
            statements.push(Object.freeze({ ...span(original), kind: 'return', style: explicit ? 'explicit' : 'rust-tail', value: inferred.expression, fact: inferred.fact }));
          }
          return Object.freeze(statements);
        };
        const statements = sequence(body!, language === 'rust');
        if (!complete(statements.at(-1)) && !(unit && statements.length) && !(options.controlBodies && unit)) fail(signature.bodySpan, 'RETURN_REQUIRED');
        const checkTrivia = (node: SyntaxNode): void => { if (comments.has(node.type)) fail(span(node), 'COMMENT_MAPPING_REQUIRED'); for (const child of node.namedChildren) checkTrivia(child); };
        checkTrivia(body!);
        record.statements = Object.freeze(statements);
      } catch (error) {
        if (!(error instanceof ImportFailure) && !(error instanceof NativeRuntimeTypeFailure)) throw error;
        record.diagnostic = Object.freeze({ ...(error instanceof ImportFailure ? error.span : signature.bodySpan), code: error.code, message: error.message });
      }
      records.push(Object.freeze(record));
    }
    return Object.freeze({ source, sourceSha256: headers.sourceSha256, language, inventory: headers.inventory, headerDiagnostics: headers.diagnostics, records: Object.freeze(records), graphAdmission: 'blocked' as const });
  } finally { tree.delete(); }
}
