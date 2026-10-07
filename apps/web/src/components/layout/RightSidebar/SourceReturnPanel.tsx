'use client';
import type { SourceReturnEdit, SourceReturnForm, TargetLanguage, VVSNodeData } from '@vvs/graph-types';

export function SourceReturnPanel({ data, language, onChange }: { data: VVSNodeData; language: TargetLanguage; onChange: (edit: SourceReturnEdit) => void }) {
  if (data.kindId !== 'flow_return' || !['javascript', 'python'].includes(language)) return null;
  const form = String(data.properties?.sourceReturnForm ?? (data.inputs.some(pin => pin.type !== 'execution') ? 'value' : 'bare'));
  return <details className="mb-2 border-b border-zinc-800 pb-2"><summary className="cursor-pointer text-sm">Return</summary>
    <label className="mt-2 block text-xs">Return form<select className="ml-2 bg-zinc-900 border border-zinc-700 p-1" value={form} onChange={event => onChange({ form: event.target.value as SourceReturnForm })}><option value="bare">Bare return</option><option value="value">Return value</option></select></label>
    {form === 'value' ? <><p className="mt-2 text-xs text-zinc-400">Supply a value on the input pin. Clear its value before choosing a bare return.</p><button className="mt-2 border border-zinc-700 px-2 py-1 text-xs" onClick={() => onChange({ clearValue: true })}>Clear return value</button></> : null}
  </details>;
}
