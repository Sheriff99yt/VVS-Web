import type { AnalyzeProjectInput } from './analyze';
import type { Diagnostic } from './diagnostic';
import type { GraphNode } from './nodes';
import { classDefineNodeClassId, collectMemberDefineNodeIds, defineNodeSymbolId, isMemberChainNode } from './defineNodes';
import { classHomeGraphId } from './symbols';

/** Class Pass belongs to an actual ordered class chain, independently of import provenance. */
export function validateSourceClassPassOwnership(input: AnalyzeProjectInput): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const [tabId, doc] of Object.entries(input.documents)) {
    const language = doc.metadata?.targetLanguage ?? input.targetLanguage ?? 'javascript';
    const error = (node: GraphNode, code: string, message: string) => diagnostics.push({ level: 'error', source: 'semantic', code, message, tabId, nodeId: node.id } as Diagnostic);
    const nodes = new Map(doc.nodes.map(node => [node.id, node]));
    const versionedClasses = new Set(doc.nodes.filter(node => node.data.kindId === 'class_define' && node.data.properties?.sourceClassOwnershipVersion !== undefined).map(classDefineNodeClassId));
    const memberOwner = (node: GraphNode): string | undefined => {
      if (node.data.kindId === 'class_define') return classDefineNodeClassId(node);
      if (node.data.kindId === 'source_pass') return node.data.properties?.sourcePassPlacement === 'class' ? node.data.properties.ownerClassId as string : undefined;
      const id = defineNodeSymbolId(node);
      return [...input.functions, ...input.events, ...(input.variables ?? [])].find(symbol => symbol.id === id)?.classId;
    };
    for (const node of doc.nodes) {
      const p = node.data.properties ?? {};
      if (p.sourceClassOwnershipVersion !== undefined && (p.sourceClassOwnershipVersion !== 1 || node.data.kindId !== 'class_define' || p.sourceClassLanguage !== 'python')) error(node, 'SOURCE_CLASS_BODY_VERSION', 'Versioned Python class ownership requires version 1 on its actual guarded Class Declare.');
      if (node.data.kindId === 'function_implement') {
        const fn = input.functions.find(fn => fn.id === defineNodeSymbolId(node));
        if (fn?.classId && versionedClasses.has(fn.classId) && p.sourceBodyLanguage !== 'python') error(node, 'SOURCE_BODY_OWNER', 'A versioned Python class method requires its visible body ownership guard.');
      }
      if (p.sourceClassLanguage !== undefined) {
        const cls = input.classes?.find(cls => cls.id === classDefineNodeClassId(node));
        if (node.data.kindId !== 'class_define' || p.sourceClassLanguage !== 'python' || language !== 'python' || !cls || cls.isGlobalScope || classHomeGraphId(cls) !== tabId) error(node, 'SOURCE_CLASS_OWNER', 'An authored Python class requires its actual class definition and home graph.');
        else {
          const ids = collectMemberDefineNodeIds(doc, cls, input.variables ?? [], input.functions, input.events);
          if (!ids.some(id => { const member = nodes.get(id); if (!member || id === node.id || member.data.properties?.declarationOnly === true) return false; if (['source_pass', 'function_implement', 'var_define'].includes(String(member.data.kindId))) return true; return member.data.kindId === 'event_member_define' && doc.nodes.some(handler => handler.data.kindId === 'event_define' && handler.data.properties?.eventId === defineNodeSymbolId(member)); })) error(node, 'PYTHON_CLASS_BODY_REQUIRED', 'A Python class requires a visible class-body statement; place Pass for an empty class.');
        }
      }
      if (p.sourceBodyLanguage !== undefined && (p.sourceBodyLanguage !== 'python' || language !== 'python' || node.data.kindId !== 'function_implement')) error(node, 'SOURCE_BODY_OWNER', 'An authored Python method body requires its actual Function Define.');
      if (p.sourcePassPlacement === undefined) {
        if (node.data.kindId === 'source_pass') {
          let current = node;
          const seen = new Set<string>();
          while (!seen.has(current.id)) {
            seen.add(current.id);
            const incoming = doc.edges.filter(edge => edge.target === current.id && edge.data?.pinType === 'execution');
            if (incoming.length !== 1) break;
            const previous = nodes.get(incoming[0].source);
            if (!previous || !isMemberChainNode(previous)) break;
            if (previous.data.kindId === 'class_define') { error(node, 'SOURCE_PASS_PLACEMENT', 'Pass in the class member chain requires explicit class-body placement.'); break; }
            current = previous;
          }
        }
        continue;
      }
      if (node.data.kindId !== 'source_pass' || p.sourcePassPlacement !== 'class' || language !== 'python' || typeof p.ownerClassId !== 'string') { error(node, 'SOURCE_PASS_PLACEMENT', 'Class-body Pass requires an explicit Python class owner.'); continue; }
      const owner = input.classes?.find(cls => cls.id === p.ownerClassId);
      let valid = !!owner && !owner.isGlobalScope && classHomeGraphId(owner) === tabId;
      const outgoing = doc.edges.filter(edge => edge.source === node.id);
      if (outgoing.length > 1 || outgoing.some(edge => !nodes.has(edge.target) || !isMemberChainNode(nodes.get(edge.target)!) || (nodes.get(edge.target)!.data.kindId !== 'class_define' && memberOwner(nodes.get(edge.target)!) !== p.ownerClassId))) valid = false;
      let current = node, foundClass = false;
      const seen = new Set<string>();
      while (valid && !seen.has(current.id)) {
        seen.add(current.id);
        const incoming = doc.edges.filter(edge => edge.target === current.id);
        if (incoming.length !== 1 || incoming[0].data?.pinType !== 'execution' || incoming[0].targetHandle !== 'exec_in' || incoming[0].sourceHandle !== 'exec_out') break;
        const previous = nodes.get(incoming[0].source);
        if (!previous || !isMemberChainNode(previous) || memberOwner(previous) !== p.ownerClassId) break;
        if (previous.data.kindId === 'class_define') { foundClass = true; break; }
        current = previous;
      }
      if (!valid || !foundClass) error(node, 'SOURCE_PASS_CLASS_CHAIN', 'Class-body Pass must belong to one ordered execution chain after its actual Class Declare.');
    }
  }
  return diagnostics;
}
