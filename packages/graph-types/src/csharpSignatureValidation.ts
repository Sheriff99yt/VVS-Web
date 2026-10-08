import { inferCSharpGraphValueExpression, CSharpGraphExpressionError } from './csharpGraphExpressions';
import { inferCSharpLinearLocals } from './csharpLocalSemantics';
import { NATIVE_EXPRESSION_KINDS } from './nativeExpressions';
import type { AnalyzeProjectInput } from './analyze';
import type { Diagnostic } from './diagnostic';
import { nativeSignature, CSHARP_RETURN_PINS, CSHARP_SCALAR_PINS, type CSharpScalarType } from './nativeSignatures';
import { csharpIntegerAssignable, CSharpIntegerError, type CSharpIntegerType } from './csharpIntegerSemantics';
import { NativeScalarCallFailure } from './nativeScalarCalls';

/** Native integral static methods with graph-owned branch joins and return expressions.
 * Other body forms require their own native facts before they can use this signature.
 */
export function validateCSharpSignatureBodies(input: AnalyzeProjectInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const home of Object.values(input.documents)) for (const definition of home.nodes) {
    if (definition.data.properties?.nativeSignatureLanguage !== 'csharp') continue;
    const signature = nativeSignature(definition.data); if (!signature) continue;
    const symbol = input.functions.find(fn => fn.id === (definition.data.graphBinding?.symbolId ?? definition.data.properties?.symbolId));
    const overload = symbol?.overloads.find(o => o.id === (definition.data.graphBinding?.overloadId ?? definition.data.properties?.overloadId)) ?? symbol?.overloads[0];
    const tabId = overload?.graphTabId ?? symbol?.id; const doc = tabId && input.documents[tabId];
    const error = (code: string, message: string, nodeId = definition.id) => diagnostics.push({ level: 'error', source: 'semantic', code, message, tabId: tabId || undefined, nodeId });
    if (!doc) { error('NATIVE_CSHARP_BODY_MISSING', 'Native C# method requires its visible body graph.'); continue; }
    const result = definition.data.properties.nativeReturnType;
    if (result !== 'void' && !Object.hasOwn(CSHARP_RETURN_PINS, String(result))) continue;
    if (doc.nodes.some(node => !['function_entry', 'flow_return', 'var_define', 'variable_get', 'variable_set', 'parameter_set', 'csharp_scope', 'csharp_declaration_group', 'flow_branch', 'vvs.project.call_function', 'call_function', ...NATIVE_EXPRESSION_KINDS].includes(String(node.data.kindId)) && !['vvs_comment_node', 'vvs_reroute_node'].includes(node.type))) { error('NATIVE_CSHARP_BODY_UNSUPPORTED', 'This C# body needs its native value and evaluation contract.'); continue; }
    const entries = doc.nodes.filter(node => node.data.kindId === 'function_entry');
    const returns = doc.nodes.filter(node => node.data.kindId === 'flow_return');
    if (result === 'void' && doc.nodes.length === 0) continue;
    if (entries.length !== 1 || result !== 'void' && returns.length === 0) { error('NATIVE_CSHARP_BODY_FLOW', 'Native C# method requires one visible entry and a valid return or void completion path.'); continue; }
    const ret = returns[0];
    if (entries[0].data.properties?.nativeSignatureLanguage !== 'csharp' || (entries[0].data.graphBinding?.symbolId ?? entries[0].data.properties?.symbolId) !== symbol?.id || signature.some(parameter => !entries[0].data.outputs.some(pin => pin.id === parameter.id && pin.type === CSHARP_SCALAR_PINS[parameter.nativeType as CSharpScalarType]))) { error('NATIVE_CSHARP_ENTRY_BINDING', 'Native C# entry must match the method and its visible native scalar parameter pins.', entries[0].id); continue; }
    try {
      const callEnvironment = { documents: input.documents, functions: input.functions, classes: input.classes };
      const locals = inferCSharpLinearLocals(doc, signature, entries[0].id, result === 'void', callEnvironment);
      const visited = locals.visited;
      const executed = new Set([...locals.statements, ...locals.returns.map(value => value.id)]);
      if (doc.edges.filter(edge => edge.data?.pinType === 'execution').length !== executed.size || returns.some(node => !executed.has(node.id)) || doc.nodes.some(node => ['var_define', 'variable_set', 'parameter_set', 'csharp_scope', 'csharp_declaration_group', 'flow_branch'].includes(String(node.data.kindId)) && !executed.has(node.id))) throw new CSharpGraphExpressionError('LOCAL_FLOW');
      for (const path of locals.returns) {
        const node = doc.nodes.find(node => node.id === path.id)!;
        const pins = node.data.inputs.filter(pin => pin.type !== 'execution');
        const edges = doc.edges.filter(edge => edge.target === node.id && ['return_val', 'value'].includes(String(edge.targetHandle)));
        if (Object.keys(node.data.inlineValues ?? {}).length || (result === 'void' ? pins.length || edges.length : pins.length !== 1 || !['return_val', 'value'].includes(pins[0].id) || edges.length !== 1 || !edges[0].sourceHandle)) throw new CSharpGraphExpressionError('RETURN_PINS');
        if (result === 'void') continue;
        const fact = inferCSharpGraphValueExpression(doc, signature, entries[0].id, edges[0].source, edges[0].sourceHandle!, path.overflowContext, visited, new Set(), path.bindings, path.reachable, false, undefined, { ...callEnvironment, shadowedNames: path.shadowedNames });
        if (result === 'bool') {
          if (fact.type !== 'bool' || pins[0].type !== 'data_boolean') throw new CSharpGraphExpressionError('BOOLEAN_RETURN');
        } else {
          if (fact.type === 'bool' || pins[0].type !== 'data_number') throw new CSharpGraphExpressionError('INTEGER_RETURN');
          csharpIntegerAssignable(fact, result as CSharpIntegerType);
        }
      }
      if (doc.nodes.some(node => ([...NATIVE_EXPRESSION_KINDS, 'variable_get', 'vvs.project.call_function', 'call_function'].includes(String(node.data.kindId))) && !visited.has(node.id))) error('NATIVE_CSHARP_EXPRESSION_ORPHAN', 'Native C# expressions and calls require an actual visible expression or statement owner.');
    } catch (failure) {
      if (!(failure instanceof CSharpIntegerError) && !(failure instanceof CSharpGraphExpressionError) && !(failure instanceof NativeScalarCallFailure)) throw failure;
      error('NATIVE_CSHARP_RETURN_TYPE', failure.message, failure instanceof NativeScalarCallFailure ? failure.nodeId : ret?.id ?? entries[0].id);
    }
  }
  return diagnostics;
}
