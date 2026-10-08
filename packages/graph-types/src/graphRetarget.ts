import type { FunctionSymbol, GraphDocument, GraphTabMetadata } from './symbols';
import type { ProjectCodegenDefaults } from './graphCodegen';
import { resolveGraphCodegenSettings } from './graphCodegen';
import { defineNodeSymbolId } from './defineNodes';

/** Resolve only actual canvas Definitions, never index-only or missing owners. */
function functionBodyClaims(documents: Record<string, GraphDocument>, functions: readonly FunctionSymbol[]) {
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
  return { claims, bodiesByHost };
}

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
  const { claims, bodiesByHost } = functionBodyClaims(documents, functions);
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

/** An explicit defaults edit preserves host overrides and makes actual owned
 * bodies follow that host, without replaying creation or translating guards. */
export function patchProjectCodegenDefaults<T extends GraphDocument>(
  documents: Record<string, T>,
  functions: readonly FunctionSymbol[],
  previous: ProjectCodegenDefaults,
  nextDefaults: ProjectCodegenDefaults,
): { documents: Record<string, T>; affectedTabIds: string[] } {
  if (previous.targetLanguage === nextDefaults.targetLanguage && JSON.stringify(previous.targetFileExtensions ?? {}) === JSON.stringify(nextDefaults.targetFileExtensions ?? {})) return { documents, affectedTabIds: [] };
  const { claims, bodiesByHost } = functionBodyClaims(documents, functions);
  const next = { ...documents }, affected = new Set<string>();
  for (const [tabId, doc] of Object.entries(documents)) {
    const oldSettings = resolveGraphCodegenSettings(doc.metadata, previous);
    const newSettings = resolveGraphCodegenSettings(doc.metadata, nextDefaults);
    if (oldSettings.targetLanguage !== newSettings.targetLanguage || oldSettings.targetFileExtension !== newSettings.targetFileExtension) affected.add(tabId);
  }
  for (const [hostId, bodyIds] of bodiesByHost) {
    const host = documents[hostId];
    const hostLanguage = resolveGraphCodegenSettings(host.metadata, nextDefaults).targetLanguage;
    for (const bodyId of bodyIds) {
      const body = documents[bodyId];
      if (!body || claims.get(bodyId)?.size !== 1) continue;
      const languageOverride = host.metadata?.targetLanguage;
      const oldLanguage = resolveGraphCodegenSettings(body.metadata, previous).targetLanguage;
      const extension = oldLanguage === hostLanguage ? body.metadata?.targetFileExtension : undefined;
      if (body.metadata?.targetLanguage === languageOverride && body.metadata?.targetFileExtension === extension) continue;
      next[bodyId] = { ...body, metadata: {
        moduleName: '', extendsType: '', description: '', ...body.metadata,
        targetLanguage: languageOverride, targetFileExtension: extension,
      } };
      affected.add(bodyId);
    }
  }
  return { documents: affected.size ? next : documents, affectedTabIds: [...affected] };
}
