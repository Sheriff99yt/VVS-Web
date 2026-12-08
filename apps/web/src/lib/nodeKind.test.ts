import { describe, expect, test } from 'bun:test';
import { normalizeNodeData } from './nodeKind';

describe('normalizeNodeData', () => {
  test('infers variable get kind and property from legacy label', () => {
    const data = normalizeNodeData({
      label: 'Get Score',
      category: 'Variables',
      inputs: [],
      outputs: [{ id: 'val', label: 'Score', type: 'data_number' }],
      inlineValues: {},
    });

    expect(data.kindId).toBe('variable_get');
    expect(data.properties?.variableName).toBe('Score');
    expect(data.label).toBe('Get Score');
  });

  test('void conversion inputs require a wire without hiding an existing malformed inline value', () => {
    const data = normalizeNodeData({
      kindId: 'native_void_conversion', label: 'Convert number to void', category: 'Expression',
      inputs: [{ id: 'value', label: 'Value', type: 'data_number', required: true }],
      outputs: [{ id: 'unit_out', label: 'Invocation', type: 'unit_invocation' }], inlineValues: {},
      properties: { nativeCallLanguage: 'cpp', nativeInvocationVersion: 1 },
    });
    expect(data.inlineValues).toEqual({});
    expect(normalizeNodeData({ ...data, inlineValues: { value: 0 } }).inlineValues).toEqual({ value: 0 });
  });
});
