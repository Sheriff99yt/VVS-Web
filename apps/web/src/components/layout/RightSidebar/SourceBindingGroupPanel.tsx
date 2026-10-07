'use client';
import type { VVSNodeData, VariableSymbol } from '@vvs/graph-types';

export function SourceBindingGroupPanel({ data, onModeChange }: { data: VVSNodeData; onModeChange: (mode: 'let' | 'const') => void }) {
  if (data.kindId !== 'source_binding_group') return null;
  const python = data.properties?.bindingForm === 'python-assignment-chain';
  return <details className="mb-2 border-b border-zinc-800 pb-2"><summary className="cursor-pointer text-sm">Binding group</summary>
    {python ? <p className="mt-2 text-xs text-zinc-400">One shared value is assigned to the bindings in their canvas order.</p>
      : <label className="mt-2 block text-xs">Group declaration kind<select className="ml-2 bg-zinc-900 border border-zinc-700 p-1" value={String(data.properties?.declarationKind)} onChange={event => onModeChange(event.target.value as 'let' | 'const')}><option value="let">let</option><option value="const">const</option></select></label>}
  </details>;
}
export function SourceBindingChildPanel({ variable, onNameChange }: { variable: VariableSymbol; onNameChange: (name: string) => void }) {
  return <div className="mb-2 border-b border-zinc-800 pb-2"><label className="block text-xs">Binding name<input className="mt-1 w-full bg-zinc-900 border border-zinc-700 p-1" key={variable.name} defaultValue={variable.name} onBlur={event => { const name = event.currentTarget.value; if (name !== variable.name) onNameChange(name); }} /></label><p className="mt-2 text-xs text-zinc-400">The group controls this binding’s declaration and value type.</p></div>;
}
