import { createEmptyProjectSnapshot, createPythonClassSuite, createClassSymbol, createVariableSymbol, normalizeProjectSnapshot, MAIN_GRAPH_CONTAINER_ID, type ProjectSnapshot, type FunctionSymbol } from '@vvs/graph-types';
import { insertClassDefineNode, insertDefineNodeForVariable, insertDefineNodeForFunction, insertImplementNodeForFunction } from './defineNodeSync';
import type { GraphDocument } from './graphDefaults';

export const GDSCRIPT_CONTEXT_CASES = ['inner-handler', 'script-handler', 'inner-empty', 'script-empty', 'script-pass', 'script-method', 'inner-method', 'script-composed-method'] as const;
export type GdscriptContextCase = typeof GDSCRIPT_CONTEXT_CASES[number];

/** Current authoring paths, followed by the same serialized normalization used on reload. */
export function gdscriptClassContextFixture(kind: GdscriptContextCase): ProjectSnapshot {
  const project = createEmptyProjectSnapshot('gdscript');
  const authoringDocuments = () => project.documents as Record<string, GraphDocument>;
  const cls = project.classes[0]; cls.name = 'Probe'; project.projectDetails.moduleName = cls.name;
  const home = project.documents[MAIN_GRAPH_CONTAINER_ID];
  const owner = home.nodes.find(node => node.data.kindId === 'class_define')!;
  owner.data.properties!.name = cls.name;
  owner.data.properties!.gdscriptClassContext = kind.startsWith('script') ? 'script' : 'inner';
  if (kind.endsWith('empty') || kind === 'script-pass') {
    home.nodes = [owner]; home.edges = []; project.events = [];
    delete owner.data.properties!.sourceClassOwnershipVersion;
    delete owner.data.properties!.sourceClassLanguage;
    // Exercise empty-class creation, then the explicit context option edit.
    if (kind === 'script-pass') owner.data.properties!.gdscriptClassContext = 'inner';
    project.documents[MAIN_GRAPH_CONTAINER_ID] = createPythonClassSuite(home, owner.id, cls, 'gdscript');
    if (kind === 'script-pass') project.documents[MAIN_GRAPH_CONTAINER_ID].nodes.find(node => node.id === owner.id)!.data.properties!.gdscriptClassContext = 'script';
  }
  if (kind.endsWith('method')) {
    const fn: FunctionSymbol = { kind: 'function', id: 'created-method', name: 'probe', classId: cls.id, visibility: 'public', binding: 'instance', overloads: [{ id: 'method-overload', parameters: [], returnType: 'void', returnParameters: [], graphTabId: 'method-body' }] };
    project.functions.push(fn);
    project.documents = insertDefineNodeForFunction(authoringDocuments(), cls, fn);
    project.documents = insertImplementNodeForFunction(authoringDocuments(), cls, fn, undefined, { targetLanguage: 'gdscript' });
  }
  if (kind === 'script-composed-method') {
    const value = createVariableSymbol('value', { id: 'root-value', type: 'data_number', classId: cls.id }); value.defaultValue = 1;
    project.variables.push(value);
    project.documents = insertDefineNodeForVariable(authoringDocuments(), cls, value);
    const base = createClassSymbol('ContextBase', { id: 'base-class', containerId: MAIN_GRAPH_CONTAINER_ID });
    project.classes.push(base);
    project.documents = insertClassDefineNode(authoringDocuments(), base, MAIN_GRAPH_CONTAINER_ID, 'gdscript');
    const child = createClassSymbol('Child', { id: 'child-class', containerId: MAIN_GRAPH_CONTAINER_ID }); child.extendsType = base.name;
    project.classes.push(child);
    project.documents = insertClassDefineNode(authoringDocuments(), child, MAIN_GRAPH_CONTAINER_ID, 'gdscript');
  }
  return normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
}
