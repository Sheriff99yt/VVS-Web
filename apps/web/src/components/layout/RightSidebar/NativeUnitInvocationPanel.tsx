'use client';

import React from 'react';
import { isUnitReturnGroupDepth, MAX_UNIT_RETURN_GROUP_DEPTH } from '@vvs/graph-types';
import type { FunctionCallEdit, NativeUnitReturnEdit, VVSNodeData, nativeUnitInvocationEditorProfile } from '@vvs/graph-types';
import { SearchableSelect } from '@/components/ui/SearchableSelect';

type Profile = NonNullable<ReturnType<typeof nativeUnitInvocationEditorProfile>>;

/** Authored invocation position/spelling, disclosed only for an owned native node. */
export function NativeUnitInvocationPanel({ data, profile, onCallEdit, onReturnEdit }: {
  data: VVSNodeData;
  profile: Profile;
  onCallEdit: (edit: FunctionCallEdit) => void;
  onReturnEdit: (edit: NativeUnitReturnEdit) => void;
}) {
  const properties = data.properties ?? {};
  return <div className="space-y-2 mb-2 pb-2 border-b border-zinc-800/80">
    {profile.kind === 'call' ? <>
      <label htmlFor="native-call-placement" className="text-[11px] font-medium text-zinc-400">Call placement</label>
      <SearchableSelect id="native-call-placement" value={String(properties.callPlacement ?? 'statement')}
        options={(profile.placements ?? []).map(value => ({ value, label: value, description: value === 'unit-operand' ? 'Own this resultless Call from one Return invocation pin.' : value === 'statement' ? 'Place this Call in the execution chain.' : 'Use this Call as one scalar expression.' }))}
        onChange={placement => onCallEdit({ placement: placement as FunctionCallEdit['placement'] })} />
      {profile.unitStyles && properties.callPlacement === 'statement' ? <>
        <label htmlFor="native-unit-tail" className="text-[11px] font-medium text-zinc-400">Unit call spelling</label>
        <SearchableSelect id="native-unit-tail" value={String(properties.nativeInvocationStyle ?? 'statement')}
          options={profile.unitStyles.map(value => ({ value, label: value === 'rust-unit-tail' ? 'Unit tail (no semicolon)' : 'Statement (semicolon)' }))}
          onChange={invocationStyle => onCallEdit({ invocationStyle: invocationStyle as FunctionCallEdit['invocationStyle'] })} />
      </> : null}
    </> : <>
      <label htmlFor="native-return-operand" className="text-[11px] font-medium text-zinc-400">Return operand</label>
      <SearchableSelect id="native-return-operand" value={data.inputs.some(pin => pin.id === 'unit_call') ? 'unit-call' : 'bare'}
        options={(profile.returnOperands ?? []).map(value => ({ value, label: value === 'unit-call' ? 'Resultless Call' : 'Bare Return' }))}
        onChange={operand => onReturnEdit({ operand: operand as NativeUnitReturnEdit['operand'] })} />
      {data.inputs.some(pin => pin.id === 'unit_call') ? <>
        <label htmlFor="native-return-grouping" className="text-[11px] font-medium text-zinc-400">Parenthesis pairs</label>
        <select id="native-return-grouping" className="w-full rounded border border-zinc-800 bg-zinc-900 px-2 py-1 text-[11px] text-zinc-100"
          value={properties.nativeUnitReturnGroupDepth === undefined ? 0 : isUnitReturnGroupDepth(properties.nativeUnitReturnGroupDepth) ? properties.nativeUnitReturnGroupDepth : ''}
          onChange={event => onReturnEdit({ operand: 'unit-call', groupDepth: Number(event.target.value) })}>
          <option value="" disabled>Invalid grouping</option>
          {Array.from({ length: MAX_UNIT_RETURN_GROUP_DEPTH + 1 }, (_, depth) => <option key={depth} value={depth}>{depth}</option>)}
        </select>
      </> : null}
    </>}
    {properties.callPlacement === 'unit-operand' || data.inputs.some(pin => pin.type === 'unit_invocation') ?
      <p className="text-[10px] text-zinc-500">Wire the Call invocation to this Return. Arguments stay ordinary expression pins.</p> : null}
  </div>;
}
