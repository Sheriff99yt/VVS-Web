import { applyFunctionEntryBinding, applyFunctionImplementBinding, analyzeNativeScalarFunctionGraph, type ProjectSnapshot, type NativeScalarLanguage, type NativeScalarGraphParameter } from '@vvs/graph-types';
import { resolve } from '@vvs/syntax-registry';
import { composed, allReturns, fixture } from '../../graph-types/test/nativeControlGraphScenarios';
import { nativeScalarProjectFixture } from './nativeScalarFixtures';

export type NativeControlScenario = 'composed' | 'all-return' | 'else-if' | 'unit-empty' | 'typed-tail' | 'empty-statement';
export function nativeControlProjectFixture(language: NativeScalarLanguage, scenario: NativeControlScenario): ProjectSnapshot {
  const graph = scenario === 'composed' ? composed(language) : scenario === 'unit-empty' || scenario === 'empty-statement' ? fixture(language, true) : allReturns(language, scenario === 'typed-tail');
  if (scenario === 'else-if') {
    const remove = new Set(['right', 'right-return']);
    graph.doc.nodes = graph.doc.nodes.filter(node => !remove.has(node.id));
    graph.doc.edges = graph.doc.edges.filter(edge => !remove.has(edge.source) && !remove.has(edge.target));
    graph.branch('else-if'); graph.exec('branch', 'else-if', 'false_exec');
    for (const side of ['second', 'final']) {
      graph.scope(side); graph.exec('else-if', side, side === 'second' ? 'true_exec' : 'false_exec');
      graph.ret(`${side}-return`); graph.exec(side, `${side}-return`, 'body_exec');
    }
  }
  if (scenario === 'unit-empty' || scenario === 'empty-statement') {
    graph.branch('branch'); graph.exec('entry', 'branch');
    graph.scope('left', false, scenario === 'empty-statement'); graph.scope('right'); graph.exec('branch', 'left', 'true_exec'); graph.exec('branch', 'right', 'false_exec');
    if (language === 'gdscript' || scenario === 'empty-statement') { graph.pass('empty'); graph.exec('left', 'empty', 'body_exec'); }
    graph.ret('right-return'); graph.exec('right', 'right-return', 'body_exec');
  }
  const project = nativeScalarProjectFixture(language);
  const parameters = graph.definition.properties!.nativeParameters as NativeScalarGraphParameter[];
  const result = graph.definition.properties!.nativeReturnType as string;
  const fn = { kind: 'function' as const, id: 'sample', name: 'sample', classId: 'global-main-graph', binding: 'module' as const, overloads: [{ id: 'o1', parameters: parameters.map(parameter => ({ id: parameter.id, label: parameter.name, type: graph.doc.nodes[0].data.outputs.find(pin => pin.id === parameter.id)!.type })), returnType: ['void', '()'].includes(result) ? 'void' as const : 'data_number' as const, graphTabId: 'sample' }] };
  project.projectDetails.moduleName = 'NativeControls'; project.graphContainers![0].name = 'NativeControls';
  project.functions = [fn]; project.openTabs = [{ id: 'main-graph', type: 'container', name: 'NativeControls' }, { id: 'sample', type: 'function', name: 'sample' }];
  graph.definition = applyFunctionImplementBinding(graph.definition, fn);
  graph.doc.nodes[0].data = applyFunctionEntryBinding(graph.doc.nodes[0].data, fn);
  const home = project.documents['main-graph']; home.nodes = [{ id: 'sample-define', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: graph.definition }]; home.edges = [];
  graph.doc.metadata = { targetLanguage: language };
  project.documents = { 'main-graph': home, sample: graph.doc };
  const analysis = analyzeNativeScalarFunctionGraph(graph.definition, graph.doc, language);
  project.variables = (analysis.locals ?? []).map(local => ({ kind: 'variable', id: local.id, name: local.name, type: 'data_number', classId: fn.classId, binding: 'instance', visibility: 'private', graphTabId: 'sample', ...(local.scopeOwnerId ? { scopedNodeId: local.scopeOwnerId } : {}), flags: { readonly: !local.mutable } }));
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) {
    const kind = resolve(String(node.data.kindId));
    if (!kind) throw new Error(`Missing native fixture registry kind: ${node.data.kindId}`);
    node.data.kindVersion = kind.kindVersion;
  }
  return JSON.parse(JSON.stringify(project));
}

export const NATIVE_CONTROL_SCENARIOS = [
  ...(['cpp', 'rust', 'gdscript'] as const).flatMap(language => (['composed', 'all-return', 'else-if', 'unit-empty'] as const).map(scenario => ({ language, scenario }))),
  { language: 'rust' as const, scenario: 'typed-tail' as const },
  { language: 'cpp' as const, scenario: 'empty-statement' as const },
];
