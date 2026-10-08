import type { AnalyzeProjectInput } from './analyze';
import type { Diagnostic } from './diagnostic';
import { defineNodeSymbolId } from './defineNodes';
import type { GraphDocument, TargetLanguage } from './symbols';

/** Routing has no statement semantics. An execution wire alone cannot fill a suite. */
function firstStatements(doc: GraphDocument, fromId: string, handle: string): string[] {
  const nodes = new Map(doc.nodes.map(node => [node.id, node]));
  const pending = doc.edges.filter(edge => edge.source === fromId && edge.sourceHandle === handle && edge.data?.pinType === 'execution').map(edge => edge.target);
  const seen = new Set<string>(), result: string[] = [];
  while (pending.length) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = nodes.get(id);
    if (!node) continue;
    if (node.type === 'vvs_reroute_node') {
      pending.push(...doc.edges.filter(edge => edge.source === id && edge.data?.pinType === 'execution').map(edge => edge.target));
    } else if (node.type === 'vvs_standard_node' && node.data.kindId && node.data.inputs.some(pin => pin.type === 'execution')) result.push(id);
  }
  return result;
}

export function validateSourceVisibleSuites(input: AnalyzeProjectInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const [homeId, home] of Object.entries(input.documents)) {
    const language = home.metadata?.targetLanguage ?? input.targetLanguage;
    if (home.metadata?.pythonSuiteVersion !== undefined && (home.metadata.pythonSuiteVersion !== 1 || language !== 'python')) diagnostics.push({ level: 'error', source: 'semantic', code: 'PYTHON_SUITE_VERSION', message: 'Python document suites require version 1 and their Python target.', tabId: homeId });
    if (home.metadata?.gdscriptSuiteVersion !== undefined && (home.metadata.gdscriptSuiteVersion !== 1 || language !== 'gdscript')) diagnostics.push({ level: 'error', source: 'semantic', code: 'GDSCRIPT_SUITE_VERSION', message: 'GDScript document suites require version 1 and their native target.', tabId: homeId });
    for (const node of home.nodes) if (node.data.properties?.sourceSuiteLanguage !== undefined && (!['python', 'gdscript'].includes(String(node.data.properties.sourceSuiteLanguage)) || language !== node.data.properties.sourceSuiteLanguage)) diagnostics.push({ level: 'error', source: 'semantic', code: 'SOURCE_SUITE_LANGUAGE', message: 'Created native suites require their authored target.', tabId: homeId, nodeId: node.id });
    if (language !== 'python' && language !== 'gdscript') continue;
    const classIds = new Set(home.nodes.filter(node => node.data.kindId === 'class_define' && node.data.properties?.sourceClassOwnershipVersion === 1).map(node => node.data.properties?.symbolId ?? node.data.properties?.classId));
    const classHandlers = home.nodes.filter(node => node.data.kindId === 'event_define' && classIds.has(input.events.find(event => event.id === node.data.properties?.eventId)?.classId)).map(node => node.id);
    for (const node of home.nodes) {
      if (home.metadata?.pythonSuiteVersion !== 1 && home.metadata?.gdscriptSuiteVersion !== 1 && node.data.properties?.sourceSuiteLanguage !== language && !classHandlers.includes(node.id)) continue;
      if ((node.data.kindId === 'function_entry' || node.data.kindId === 'event_define') && !firstStatements(home, node.id, 'exec_out').length) diagnostics.push({ level: 'error', source: 'semantic', code: requiredBodyCode(language), message: 'A versioned native body requires a visible statement; place Pass for an empty body.', tabId: homeId, nodeId: node.id });
    }
    validateRequiredControls(home, homeId, home.nodes.filter(node => home.metadata?.pythonSuiteVersion === 1 || home.metadata?.gdscriptSuiteVersion === 1 || node.data.properties?.sourceSuiteLanguage === language || classHandlers.includes(node.id)).map(node => node.id), diagnostics);
    for (const owner of home.nodes) {
      const p = owner.data.properties;
      if (owner.data.kindId !== 'function_implement') continue;
      const fn = input.functions.find(fn => fn.id === defineNodeSymbolId(owner));
      const overload = fn?.overloads.find(overload => overload.id === (owner.data.graphBinding?.overloadId ?? p?.overloadId)) ?? fn?.overloads[0];
      const tabId = overload?.graphTabId ?? fn?.id;
      const body = tabId ? input.documents[tabId] : undefined;
      if (p?.sourceBodyLanguage !== language && p?.nativeSignatureLanguage !== language && !(language === 'python' && body?.metadata?.pythonSuiteVersion === 1) && !(language === 'gdscript' && body?.metadata?.gdscriptSuiteVersion === 1)) continue;
      const entry = body?.nodes.find(node => node.data.kindId === 'function_entry');
      const error = (nodeId: string, code: string, message: string, location = tabId ?? homeId) => diagnostics.push({ level: 'error', source: 'semantic', code, message, nodeId, tabId: location });
      if (!body || !entry || !firstStatements(body, entry.id, 'exec_out').length) {
        error(owner.id, requiredBodyCode(language), 'A source-owned function requires a visible body statement; routing alone cannot replace Pass.', homeId);
        continue;
      }
      validateRequiredControls(body, tabId!, [entry.id], diagnostics);
    }
  }
  return diagnostics.filter((item, index) => diagnostics.findIndex(other => other.code === item.code && other.tabId === item.tabId && other.nodeId === item.nodeId && other.message === item.message) === index);
}

export function requiredBodyCode(language: TargetLanguage): string { return language === 'python' ? 'PYTHON_BODY_REQUIRED' : 'SOURCE_BODY_REQUIRED'; }

function validateRequiredControls(body: GraphDocument, tabId: string, roots: string[], diagnostics: Diagnostic[]): void {
  const pending = [...roots], seen = new Set<string>();
  while (pending.length) {
    const id = pending.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = body.nodes.find(node => node.id === id);
    if (!node) continue;
    const kind = node.data.kindId;
    const wired = (handle: string) => body.edges.some(edge => edge.source === id && edge.sourceHandle === handle && edge.data?.pinType === 'execution');
    const required = kind === 'flow_branch' ? ['true_exec', ...(wired('false_exec') ? ['false_exec'] : [])]
      : ['flow_for', 'flow_while', 'flow_foreach', 'csharp_scope'].includes(String(kind)) ? ['body_exec']
      : kind === 'flow_switch' ? [...node.data.outputs.filter(pin => pin.type === 'execution' && pin.id.startsWith('case_')).map(pin => pin.id), ...(wired('default_exec') ? ['default_exec'] : [])]
      : kind === 'flow_try' ? ['try_exec', ...(wired('catch_exec') || !wired('finally_exec') ? ['catch_exec'] : []), ...(wired('finally_exec') ? ['finally_exec'] : [])] : [];
    for (const handle of required) if (!firstStatements(body, id, handle).length) diagnostics.push({ level: 'error', source: 'semantic', code: 'SOURCE_SUITE_REQUIRED', message: `The ${handle} suite requires a visible statement; place Pass for an empty native body.`, nodeId: id, tabId });
    pending.push(...body.edges.filter(edge => edge.source === id && edge.data?.pinType === 'execution').map(edge => edge.target));
  }
}
