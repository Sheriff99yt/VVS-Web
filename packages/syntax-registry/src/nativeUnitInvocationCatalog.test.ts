import { expect, test } from 'bun:test';
import type { FunctionSymbol } from '@vvs/graph-types';
import { list, resolve } from './registry';

const functions: FunctionSymbol[] = ['touch', 'update', 'step'].map(id => ({ kind: 'function', id, name: id, classId: 'module', binding: 'module', visibility: 'public',
  overloads: [{ id: 'o1', graphTabId: id, parameters: [{ id: `${id}-input`, label: 'input', type: 'data_number' }], returnType: id === 'step' ? 'data_number' : 'void' }] }));
for (const targetLanguage of ['cpp', 'rust', 'gdscript'] as const) test(`unit invocation catalog requires exact native owner and ownership pin ${targetLanguage}`, () => {
  const options = { currentGraphId: 'update', functions, targetLanguage, nativeControlLanguage: targetLanguage, filterPin: { id: 'unit', label: '', type: 'unit_invocation' as const } };
  const items = list(options).flatMap(category => category.items), calls = items.filter(item => item.kindId === 'vvs.project.call_function');
  expect(calls.map(item => item.graphBinding?.symbolId)).toEqual(['touch', 'update']);
  for (const item of calls) {
    expect(item.properties).toMatchObject({ nativeInvocationVersion: 1, nativeCallLanguage: targetLanguage, callPlacement: 'unit-operand' });
    expect(item.inputs.every(pin => pin.type !== 'execution')).toBe(true);
    expect(item.outputs).toEqual([{ id: 'unit_out', label: 'Invocation', type: 'unit_invocation' }]);
  }
  const ret = items.find(item => item.kindId === 'flow_return')!;
  expect(ret.inputs).toEqual([{ id: 'exec_in', label: '', type: 'execution' }, { id: 'unit_call', label: 'Invocation', type: 'unit_invocation', required: true }]);
  expect(ret.properties).toMatchObject({ nativeInvocationVersion: 1, nativeReturnLanguage: targetLanguage, nativeReturnStyle: 'explicit' });
  expect(items.some(item => [...item.inputs, ...item.outputs].some(pin => pin.type === 'data_any'))).toBe(false);
  expect(list({ ...options, nativeControlLanguage: undefined }).flatMap(category => category.items)).toEqual([]);
});
test('unit invocation catalog does not grant other target admission or fabricate version defaults', () => {
  for (const targetLanguage of ['javascript', 'python', 'go', 'csharp', 'verse'] as const) expect(list({ currentGraphId: 'update', functions, targetLanguage,
    nativeControlLanguage: targetLanguage, filterPin: { id: 'unit', label: '', type: 'unit_invocation' } }).flatMap(category => category.items)).toEqual([]);
  const schema = resolve('vvs.project.call_function')!.propertySchema!;
  expect(schema.find(field => field.key === 'callPlacement')!.enumValues).toContain('unit-operand');
  // Rust spelling is supplied by the actual owned inspector profile. Generic
  // enum defaults would otherwise invent a marker on every newly created Call.
  expect(schema.some(field => field.key === 'nativeInvocationStyle')).toBe(false);
  expect(schema.some(field => field.key === 'nativeInvocationVersion')).toBe(false);
});
test('GDScript unit invocation catalog keeps void operands distinct from scalar rows across isolated reads', () => {
  const options = { currentGraphId: 'update', functions, targetLanguage: 'gdscript' as const, nativeControlLanguage: 'gdscript' as const,
    filterPin: { id: 'unit', label: '', type: 'unit_invocation' as const } };
  const rows = list(options).flatMap(category => category.items), call = rows.find(row => row.graphBinding?.symbolId === 'touch')!;
  expect(rows.some(row => row.graphBinding?.symbolId === 'step')).toBe(false);
  call.outputs[0].type = 'data_any';
  const ret = rows.find(row => row.kindId === 'flow_return')!; ret.inputs[1].required = false;
  const fresh = list(options).flatMap(category => category.items);
  expect(fresh.find(row => row.graphBinding?.symbolId === 'touch')!.outputs[0]).toEqual({ id: 'unit_out', label: 'Invocation', type: 'unit_invocation' });
  expect(fresh.find(row => row.kindId === 'flow_return')!.inputs[1]).toEqual({ id: 'unit_call', label: 'Invocation', type: 'unit_invocation', required: true });
});
test('unit invocation catalog templates own independent mutable ports across rows and catalog reads', () => {
  const options = { currentGraphId: 'update', functions, targetLanguage: 'cpp' as const, nativeControlLanguage: 'cpp' as const,
    filterPin: { id: 'unit', label: '', type: 'unit_invocation' as const } };
  const rows = list(options).flatMap(category => category.items), calls = rows.filter(item => item.kindId === 'vvs.project.call_function');
  expect(calls[0].outputs[0]).not.toBe(calls[1].outputs[0]);
  calls[0].outputs[0].type = 'data_any';
  calls[0].outputs[0].typeRef = { kind: 'builtin', id: 'data_number' };
  const ret = rows.find(item => item.kindId === 'flow_return')!;
  ret.inputs[1].type = 'data_any'; delete ret.inputs[1].required;
  expect(calls[1].outputs[0]).toEqual({ id: 'unit_out', label: 'Invocation', type: 'unit_invocation' });
  const fresh = list(options).flatMap(category => category.items);
  for (const call of fresh.filter(item => item.kindId === 'vvs.project.call_function')) expect(call.outputs[0]).toEqual({ id: 'unit_out', label: 'Invocation', type: 'unit_invocation' });
  expect(fresh.find(item => item.kindId === 'flow_return')!.inputs[1]).toEqual({ id: 'unit_call', label: 'Invocation', type: 'unit_invocation', required: true });
});
