import type { AnalyzeProjectInput } from './analyze';
import type { Diagnostic } from './diagnostic';
import { defineNodeSymbolId } from './defineNodes';

/** Current Define owns actual body documents; saved absence never enables fallback creation. */
export function validateFunctionBodyOwnership(input: AnalyzeProjectInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const [tabId, doc] of Object.entries(input.documents)) for (const node of doc.nodes) {
    const version = node.data.properties?.sourceFunctionDefinitionVersion;
    if (version === undefined) continue;
    const error = (code: string, message: string) => diagnostics.push({ level: 'error', source: 'semantic', code, message, tabId, nodeId: node.id });
    if (version !== 1 || node.data.kindId !== 'function_implement') { error('SOURCE_FUNCTION_DEFINITION_VERSION', 'Current function ownership requires version 1 on its actual Define.'); continue; }
    const fn = input.functions.find(fn => fn.id === defineNodeSymbolId(node));
    if (!fn) { error('FUNCTION_BODY_OWNER', 'Function Define requires its actual indexed function.'); continue; }
    const bodyIds = fn.overloads.map(overload => overload.graphTabId ?? fn.id);
    if (new Set(bodyIds).size !== bodyIds.length || bodyIds.includes(tabId)) error('FUNCTION_BODY_TAB_COLLISION', 'Overload bodies require distinct tabs separate from their host.');
    for (const [index, bodyId] of bodyIds.entries()) {
      const body = input.documents[bodyId], overload = fn.overloads[index];
      const entries = body?.nodes.filter(node => node.data.kindId === 'function_entry') ?? [];
      if (!body || entries.length !== 1) { error('FUNCTION_BODY_REQUIRED', `Define requires one actual entry in body ${bodyId}.`); continue; }
      const entry = entries[0], id = entry.data.graphBinding?.symbolId ?? entry.data.properties?.functionId ?? entry.data.properties?.symbolId;
      const overloadId = entry.data.graphBinding?.overloadId ?? entry.data.properties?.overloadId;
      if (id !== fn.id || overloadId !== overload.id) error('FUNCTION_BODY_OWNER', `Body ${bodyId} must bind its actual function and overload.`);
      if ((body.metadata?.targetLanguage ?? input.targetLanguage) !== (doc.metadata?.targetLanguage ?? input.targetLanguage)) error('FUNCTION_BODY_LANGUAGE', `Body ${bodyId} must use its host's native language.`);
    }
  }
  return diagnostics;
}
