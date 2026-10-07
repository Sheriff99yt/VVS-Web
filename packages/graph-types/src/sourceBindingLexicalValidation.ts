import type { AnalyzeProjectInput } from './analyze';
import type { Diagnostic } from './diagnostic';
import { defineNodeSymbolId } from './defineNodes';
import { PYTHON_IDENTIFIER_START, PYTHON_IDENTIFIER_CONTINUE } from './pythonIdentifierRanges';

const jsReserved = new Set('await break case catch class const continue debugger default delete do else enum export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield eval arguments'.split(' '));
const pythonReserved = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield __debug__'.split(' '));
const identifier = /^[$_\p{ID_Start}][$_\u200c\u200d\p{ID_Continue}]*(?![\s\S])/u;
function inRanges(code: number, ranges: readonly number[]): boolean {
  let left = 0, right = ranges.length / 2 - 1;
  while (left <= right) {
    const middle = Math.floor((left + right) / 2), start = ranges[middle * 2], end = ranges[middle * 2 + 1];
    if (code < start) right = middle - 1;
    else if (code > end) left = middle + 1;
    else return true;
  }
  return false;
}

export function validSourceBindingName(name: string, language: 'javascript' | 'python'): boolean {
  if (language === 'javascript') return identifier.test(name) && !jsReserved.has(name);
  const characters = [...name];
  return characters.length > 0 && characters.every((character, index) => inRanges(character.codePointAt(0)!, index === 0 ? PYTHON_IDENTIFIER_START : PYTHON_IDENTIFIER_CONTINUE))
    && !pythonReserved.has(name) && name.normalize('NFKC') !== '__debug__';
}

interface Scope { parent?: Scope; bindings: Map<string, string> }
/** Verify authored binding identities against actual lexical structure, without source caches. */
export function validateSourceBindingLexicalSemantics(input: Pick<AnalyzeProjectInput, 'documents' | 'functions' | 'targetLanguage'>): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const [tabId, doc] of Object.entries(input.documents)) {
    const language = doc.metadata?.targetLanguage ?? input.targetLanguage;
    if (!['javascript', 'python'].includes(language) || !doc.nodes.some(node => node.data.kindId === 'source_binding_group')) continue;
    const target = language as 'javascript' | 'python';
    const nameKey = (name: string) => target === 'python' ? name.normalize('NFKC') : name;
    const nodes = new Map(doc.nodes.map(node => [node.id, node]));
    const scopes = new Map<string, Scope>();
    const errors = new Set<string>();
    const error = (nodeId: string, code: string, message: string) => {
      if (errors.has(`${nodeId}/${code}`)) return;
      errors.add(`${nodeId}/${code}`);
      diagnostics.push({ level: 'error', source: 'semantic', code: `SOURCE_BINDING_${code}`, message, tabId, nodeId });
    };
    const exec = (id: string, handle: string) => doc.edges.filter(edge => edge.source === id && edge.sourceHandle === handle && edge.data?.pinType === 'execution').map(edge => edge.target);
    const child = (scope: Scope): Scope => target === 'python' ? scope : { parent: scope, bindings: new Map() };
    const walk = (id: string, scope: Scope) => {
      if (scopes.has(id)) {
        if (scopes.get(id) !== scope) error(id, 'LEXICAL_FLOW', 'A statement cannot belong to two lexical bodies.');
        return;
      }
      const node = nodes.get(id); if (!node) return;
      scopes.set(id, scope);
      const kind = node.data.kindId;
      if (kind === 'flow_branch') for (const handle of ['true_exec', 'false_exec']) {
        const arm = child(scope);
        for (const next of exec(id, handle)) walk(next, arm);
      }
      if (kind === 'flow_for' || kind === 'flow_while') {
        const header = kind === 'flow_for' ? child(scope) : scope;
        scopes.set(id, header);
        for (const handle of ['init_exec', 'condition_exec', 'update_exec']) for (const next of exec(id, handle)) walk(next, header);
        const body = child(header);
        for (const next of exec(id, 'body_exec')) walk(next, body);
      }
      if (kind === 'source_binding_group') for (const next of exec(id, 'bindings_exec')) walk(next, scope);
      for (const next of exec(id, 'exec_out')) walk(next, scope);
    };
    const bind = (scope: Scope, name: string, id: string, nodeId: string) => {
      if (!validSourceBindingName(name, target)) error(nodeId, 'NAME', 'Use a valid binding identifier for this language.');
      const key = nameKey(name), previous = scope.bindings.get(key);
      if (previous !== undefined && previous !== id) error(nodeId, 'DUPLICATE_NAME', `Binding ${name} duplicates another binding in the same lexical scope.`);
      else scope.bindings.set(key, id);
    };
    for (const entry of doc.nodes.filter(node => ['function_entry', 'event_define'].includes(String(node.data.kindId)))) {
      const root: Scope = { bindings: new Map() };
      for (const pin of entry.data.outputs.filter(pin => pin.type !== 'execution')) bind(root, pin.label, `${entry.id}/${pin.id}`, entry.id);
      walk(entry.id, root);
    }
    for (const [id, scope] of scopes) {
      const node = nodes.get(id)!;
      if (node.data.kindId === 'var_define') {
        const symbolId = defineNodeSymbolId(node), name = node.data.properties?.name;
        if (symbolId && typeof name === 'string') bind(scope, name, symbolId, id);
        else error(id, 'NAME', 'A local declaration requires its visible name and binding identity.');
      }
    }
    const localIds = new Set([...scopes.keys()].filter(id => nodes.get(id)?.data.kindId === 'var_define').map(id => defineNodeSymbolId(nodes.get(id)!)));
    const lookup = (scope: Scope, name: string): string | undefined => scope.bindings.get(nameKey(name)) ?? (scope.parent && lookup(scope.parent, name));
    const checkReference = (id: string, scope: Scope, path = new Set<string>()) => {
      if (path.has(id)) return;
      const node = nodes.get(id); if (!node) return;
      const kind = node.data.kindId, p = node.data.properties;
      if (kind === 'variable_get' || kind === 'variable_set') {
        const symbolId = node.data.graphBinding?.symbolId ?? p?.symbolId;
        const name = p?.variableName ?? p?.name;
        // Instance fields use receiver-qualified syntax and have no local declaration here.
        const local = localIds.has(typeof symbolId === 'string' ? symbolId : undefined);
        if (local && (typeof name !== 'string' || lookup(scope, name) !== symbolId)) error(id, 'REFERENCE_CAPTURE', 'This reference no longer resolves to its authored local binding.');
      }
      let callable: string | undefined;
      if (kind === 'vvs.project.call_function') {
        const fn = input.functions.find(fn => fn.id === node.data.graphBinding?.symbolId);
        if (fn?.binding === 'module') callable = typeof p?.importedName === 'string' ? p.importedName : fn.name;
      }
      if (kind === 'convert_to_string') callable = target === 'python' ? 'str' : 'String';
      if (kind === 'convert_to_number') callable = target === 'python' ? 'float' : p?.numberMode === 'parseFloat' ? 'parseFloat' : 'Number';
      if (callable && lookup(scope, callable) !== undefined) error(id, 'CALLABLE_CAPTURE', `Binding ${callable} captures this visible callable or conversion.`);
      const nextPath = new Set([...path, id]);
      for (const edge of doc.edges.filter(edge => edge.target === id && edge.data?.pinType !== 'execution')) {
        const source = nodes.get(edge.source);
        if (source && ['function_entry', 'event_define'].includes(String(source.data.kindId))) {
          const parameter = source.data.outputs.find(pin => pin.id === edge.sourceHandle);
          if (parameter && lookup(scope, parameter.label) !== `${source.id}/${parameter.id}`) error(id, 'PARAMETER_CAPTURE', 'This parameter wire no longer resolves to its authored binding.');
        } else checkReference(edge.source, scope, nextPath);
      }
    };
    for (const [id, scope] of scopes) checkReference(id, scope);
  }
  return diagnostics;
}
