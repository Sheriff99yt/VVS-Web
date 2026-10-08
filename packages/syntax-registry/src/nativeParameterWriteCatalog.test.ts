import { expect, test } from 'bun:test';
import type { FunctionSymbol, TargetLanguage } from '@vvs/graph-types';
import { list, type ListRegistryOptions } from './registry';

const functions: FunctionSymbol[] = [
  { kind: 'function', id: 'owned', name: 'update', binding: 'module', visibility: 'public', overloads: [
    { id: 'actual', graphTabId: 'owned-body', returnType: 'data_number', parameters: [
      { id: 'input', label: 'input', type: 'data_number' },
      { id: 'flag', label: 'flag', type: 'data_boolean' },
      { id: 'text', label: 'text', type: 'data_string' },
    ] },
    { id: 'other-overload', graphTabId: 'other-overload-body', returnType: 'void', parameters: [
      { id: 'flag', label: 'flag', type: 'data_boolean' },
    ] },
  ] },
  { kind: 'function', id: 'foreign', name: 'update', binding: 'module', visibility: 'public', overloads: [
    { id: 'actual', graphTabId: 'foreign-body', returnType: 'void', parameters: [
      { id: 'input', label: 'input', type: 'data_number' },
      { id: 'flag', label: 'flag', type: 'data_boolean' },
    ] },
  ] },
];
const setters = (options: Partial<ListRegistryOptions> & { targetLanguage: TargetLanguage }) =>
  list({ currentGraphId: 'owned-body', functions, ...options }).flatMap(category => category.items)
    .filter(item => item.kindId === 'parameter_set');

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native parameter catalog requires matching owned context ${language}`, () => {
  expect(setters({ targetLanguage: language })).toEqual([]);
  expect(setters({ targetLanguage: language, nativeControlLanguage: language === 'rust' ? 'cpp' : 'rust' })).toEqual([]);
  expect(setters({ targetLanguage: language, nativeControlLanguage: language, currentGraphId: 'main-graph' })).toEqual([]);
  const rows = setters({ targetLanguage: language, nativeControlLanguage: language });
  expect(rows.map(row => row.graphBinding)).toEqual([
    { kind: 'parameter_ref', symbolId: 'owned', overloadId: 'actual', parameterId: 'input' },
    { kind: 'parameter_ref', symbolId: 'owned', overloadId: 'actual', parameterId: 'flag' },
  ]);
  expect(rows.map(row => row.inputs.find(pin => pin.id === 'val')?.type)).toEqual(['data_number', 'data_boolean']);
  expect(rows.every(row => row.inputs.find(pin => pin.id === 'val')?.required)).toBe(true);
});

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native parameter catalog preserves scalar pin filtering and overload identity ${language}`, () => {
  const base = { targetLanguage: language, nativeControlLanguage: language };
  expect(setters({ ...base, filterPin: { id: 'result', label: '', type: 'data_boolean' } }).map(row => row.graphBinding?.parameterId)).toEqual(['flag']);
  expect(setters({ ...base, filterPin: { id: 'result', label: '', type: 'data_number' } }).map(row => row.graphBinding?.parameterId)).toEqual(['input']);
  expect(setters({ ...base, filterPin: { id: 'result', label: '', type: 'data_string' } })).toEqual([]);
  expect(setters({ ...base, currentGraphId: 'other-overload-body' }).map(row => row.graphBinding)).toEqual([
    { kind: 'parameter_ref', symbolId: 'owned', overloadId: 'other-overload', parameterId: 'flag' },
  ]);
});

test('C# Boolean parameter setter stays bound to the actual current overload', () => {
  const rows = setters({ targetLanguage: 'csharp', filterPin: { id: 'result', label: '', type: 'data_boolean' } });
  expect(rows).toHaveLength(1);
  expect(rows[0].graphBinding).toEqual({ kind: 'parameter_ref', symbolId: 'owned', overloadId: 'actual', parameterId: 'flag' });
  expect(rows[0].properties?.parameterName).toBe('flag');
  expect(rows[0].inputs.find(pin => pin.id === 'val')?.type).toBe('data_boolean');
});

test('raw parameter setter rows stay withheld outside an owned signature', () => {
  for (const targetLanguage of ['cpp', 'rust', 'gdscript', 'csharp', 'go', 'javascript', 'python', 'verse'] as const) {
    expect(setters({ targetLanguage, functions: [] })).toEqual([]);
  }
});
