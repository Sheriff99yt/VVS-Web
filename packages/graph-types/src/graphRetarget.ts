import type { FunctionSymbol, GraphDocument, GraphTabMetadata } from './symbols';
import type { ProjectCodegenDefaults } from './graphCodegen';
import { resolveGraphCodegenSettings } from './graphCodegen';
import { defineNodeSymbolId } from './defineNodes';

/** Explicit settings edit: move an actual host and its existing owned bodies together.
 * Native nodes/guards and absent documents are never translated or reconstructed.
 */
export function patchGraphCodegenContext<T extends GraphDocument>(
  documents: Record<string, T>,
  selectedTabId: string,
  functions: readonly FunctionSymbol[],
  defaults: ProjectCodegenDefaults,
  patch: Partial<GraphTabMetadata>,
): { documents: Record<string, T>; affectedTabIds: string[]; hostTabId: string } {
  const claims = new Map<string, Set<string>>();
  const bodiesByHost = new Map<string, Set<string>>();
  for (const [hostId, doc] of Object.entries(documents)) for (const node of doc.nodes) {
    if (node.data.kindId !== 'function_implement') continue;
    const fn = functions.find(fn => fn.id === defineNodeSymbolId(node));
    if (!fn) continue;
    for (const overload of fn.overloads) {
      const bodyId = overload.graphTabId ?? fn.id;
      if (bodyId === hostId) continue;
      const owners = claims.get(bodyId) ?? new Set<string>();
      owners.add(hostId);
      claims.set(bodyId, owners);
      const bodies = bodiesByHost.get(hostId) ?? new Set<string>();
      bodies.add(bodyId);
      bodiesByHost.set(hostId, bodies);
    }
  }
  const changesLanguage = Object.hasOwn(patch, 'targetLanguage');
  const owners = claims.get(selectedTabId);
  // An ambiguous saved body remains invalid; never choose an arbitrary owner.
  const hostTabId = changesLanguage && owners?.size === 1 ? [...owners][0] : selectedTabId;
  const host = documents[hostTabId];
  if (!host) return { documents, affectedTabIds: [], hostTabId };
  const base = { moduleName: '', extendsType: '', description: '', ...host.metadata };
  const nextMetadata = { ...base, ...patch };
  const targetLanguage = resolveGraphCodegenSettings(nextMetadata, defaults).targetLanguage;
  const next = { ...documents, [hostTabId]: { ...host, metadata: nextMetadata } };
  const affectedTabIds = [hostTabId];
  if (changesLanguage) for (const bodyId of bodiesByHost.get(hostTabId) ?? []) {
    const body = documents[bodyId];
    if (!body || claims.get(bodyId)?.size !== 1) continue;
    const metadata = { moduleName: '', extendsType: '', description: '', ...body.metadata };
    const inherits = patch.targetLanguage === undefined;
    const oldLanguage = resolveGraphCodegenSettings(body.metadata, defaults).targetLanguage;
    next[bodyId] = {
      ...body,
      metadata: {
        ...metadata,
        targetLanguage: inherits ? undefined : targetLanguage,
        targetFileExtension: inherits ? undefined : oldLanguage === targetLanguage
          ? metadata.targetFileExtension
          : resolveGraphCodegenSettings(undefined, { ...defaults, targetLanguage }).targetFileExtension,
      },
    };
    affectedTabIds.push(bodyId);
  }
  return { documents: next, affectedTabIds, hostTabId };
}
