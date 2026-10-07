import type { ProjectSnapshot } from './snapshot';
import { classHomeGraphId } from './symbols';
import { classDefineNodeClassId, defineNodeSymbolId } from './defineNodes';

/** Upgrade ownership only. Cached source never supplies nodes or statements. */
export function migratePythonClassBodyOwnership(snapshot: ProjectSnapshot): ProjectSnapshot {
  let documents = snapshot.documents;
  for (const [tabId, doc] of Object.entries(snapshot.documents)) {
    if ((doc.metadata?.targetLanguage ?? snapshot.targetLanguage) !== 'python') continue;
    const owners = new Set<string>();
    const classNodes = new Set<string>();
    for (const node of doc.nodes) {
      if (node.data.kindId !== 'class_define') continue;
      const properties = node.data.properties ?? {};
      if (properties.sourceClassOwnershipVersion !== undefined) continue;
      const provenance = properties.sourceImport;
      if (!provenance || typeof provenance !== 'object' || !('language' in provenance) || provenance.language !== 'python' || !('version' in provenance) || provenance.version !== 1) continue;
      const cls = snapshot.classes.find(cls => cls.id === classDefineNodeClassId(node));
      if (!cls || cls.isGlobalScope || classHomeGraphId(cls) !== tabId) continue;
      owners.add(cls.id); classNodes.add(node.id);
    }
    if (!owners.size) continue;
    const nodes = doc.nodes.map(node => {
      const isClass = classNodes.has(node.id);
      const fn = node.data.kindId === 'function_implement' ? snapshot.functions.find(fn => fn.id === defineNodeSymbolId(node)) : undefined;
      if (!isClass && (!fn?.classId || !owners.has(fn.classId))) return node;
      const properties = { ...node.data.properties };
      if (isClass) {
        properties.sourceClassOwnershipVersion = 1;
        if (properties.sourceClassLanguage === undefined) properties.sourceClassLanguage = 'python';
      } else if (properties.sourceBodyLanguage === undefined) properties.sourceBodyLanguage = 'python';
      return { ...node, data: { ...node.data, properties } };
    });
    if (documents === snapshot.documents) documents = { ...documents };
    documents[tabId] = { ...doc, nodes };
  }
  return documents === snapshot.documents ? snapshot : { ...snapshot, documents };
}
