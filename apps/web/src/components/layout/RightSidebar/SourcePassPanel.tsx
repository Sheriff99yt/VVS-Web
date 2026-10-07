'use client';
import { classHomeGraphId, type ClassSymbol, type SourcePassPlacementEdit, type TargetLanguage, type VVSNodeData } from '@vvs/graph-types';

export function SourcePassPanel({ data, language, tabId, classes, activeClassId, onChange }: { data: VVSNodeData; language: TargetLanguage; tabId: string; classes: ClassSymbol[]; activeClassId: string; onChange: (edit: SourcePassPlacementEdit) => void }) {
  if (data.kindId !== 'source_pass' || !['python', 'gdscript'].includes(language)) return null;
  const placement = data.properties?.sourcePassPlacement === 'class' ? 'class' : 'body';
  const owners = classes.filter(cls => !cls.isGlobalScope && classHomeGraphId(cls) === tabId);
  const ownerId = String(data.properties?.ownerClassId ?? (owners.find(cls => cls.id === activeClassId) ?? owners[0])?.id ?? '');
  return <details className="mb-2 border-b border-zinc-800 pb-2"><summary className="cursor-pointer text-sm">Pass</summary>
    <label className="mt-2 block text-xs">Pass placement<select className="ml-2 bg-zinc-900 border border-zinc-700 p-1" value={placement} onChange={event => onChange(event.target.value === 'class' ? { placement: 'class', ownerClassId: ownerId } : { placement: 'body' })}>
      <option value="body">Function or block body</option><option value="class" disabled={language !== 'python' || !owners.length}>Class body</option>
    </select></label>
    {placement === 'class' ? <label className="mt-2 block text-xs">Pass class<select className="ml-2 bg-zinc-900 border border-zinc-700 p-1" value={ownerId} onChange={event => onChange({ placement: 'class', ownerClassId: event.target.value })}>
      {!owners.some(cls => cls.id === ownerId) ? <option value={ownerId}>Choose a class</option> : null}
      {owners.map(cls => <option key={cls.id} value={cls.id}>{cls.name}</option>)}
    </select></label> : null}
    <p className="mt-2 text-xs text-zinc-400">Wire Pass into the statement chain for its chosen position.</p>
  </details>;
}
