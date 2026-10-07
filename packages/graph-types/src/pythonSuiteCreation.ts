import type { GraphDocument, TargetLanguage } from './symbols';

/** One-time visible defaults. Existing wiring, including invalid routing, is preserved. */
export function initializePythonDocumentSuites<T extends GraphDocument>(doc: T, language: TargetLanguage, protectSourceBody = false): T {
  if (language !== 'python' || doc.metadata?.pythonSuiteVersion !== undefined) return doc;
  const nodes = [...doc.nodes], edges = [...doc.edges];
  if (!protectSourceBody) for (const node of doc.nodes) {
    if (node.type !== 'vvs_standard_node') continue;
    const kind = node.data.kindId;
    const wired = (handle: string) => edges.some(edge => edge.source === node.id && edge.sourceHandle === handle);
    const handles = kind === 'function_entry' || kind === 'event_define' ? ['exec_out']
      : kind === 'flow_branch' ? ['true_exec']
      : kind === 'flow_for' || kind === 'flow_while' ? ['body_exec']
      : kind === 'flow_switch' ? node.data.outputs.filter(pin => pin.type === 'execution' && pin.id.startsWith('case_')).map(pin => pin.id)
      : kind === 'flow_try' ? ['try_exec', ...(!wired('finally_exec') ? ['catch_exec'] : [])] : [];
    for (const [index, handle] of handles.entries()) {
      if (wired(handle) || !node.data.outputs.some(pin => pin.id === handle && pin.type === 'execution')) continue;
      const stem = `${node.id}-visible-${handle}`;
      let id = stem, suffix = 0;
      while (nodes.some(node => node.id === id) || edges.some(edge => edge.id === `${id}-edge`)) id = `${stem}-${++suffix}`;
      nodes.push({ id, type: 'vvs_standard_node', position: { x: node.position.x + 260, y: node.position.y + index * 160 }, data: { kindId: 'source_pass', kindVersion: 1, label: 'Pass', category: 'Flow Control', inputs: [{ id: 'exec_in', label: '', type: 'execution' }], outputs: [{ id: 'exec_out', label: '', type: 'execution' }], inlineValues: {}, properties: { sourcePassLanguage: 'python' } } });
      edges.push({ id: `${id}-edge`, source: node.id, sourceHandle: handle, target: id, targetHandle: 'exec_in', type: 'vvs_standard_edge', data: { pinType: 'execution' } });
    }
  }
  return { ...doc, nodes, edges, metadata: { moduleName: '', extendsType: '', description: '', ...doc.metadata, pythonSuiteVersion: 1 } };
}
