import { describe, expect, test } from 'bun:test';
import { pinInlineWidgetKind, defaultInlineValueForPinType, coerceInlineValue } from './pinInlineWidget';

describe('pinInlineWidgetKind', () => {
  test('unit invocation ownership pins never acquire inline values or scalar defaults', () => {
    const pin = { id: 'unit_call', label: 'Invocation', type: 'unit_invocation' as const };
    expect(pinInlineWidgetKind(pin)).toBe('none');
    expect(defaultInlineValueForPinType(pin.type)).toBeUndefined();
    expect(() => coerceInlineValue(pin, '')).toThrow();
    expect(() => coerceInlineValue(pin, 0)).toThrow();
  });
  test('boolean condition pin uses checkbox widget', () => {
    expect(
      pinInlineWidgetKind({
        id: 'condition',
        label: 'Condition',
        type: 'data_boolean',
      })
    ).toBe('checkbox');
  });

  test('number pin uses number widget', () => {
    expect(
      pinInlineWidgetKind({ id: 'b', label: 'B', type: 'data_number' })
    ).toBe('number');
  });

  test('string pin uses text widget', () => {
    expect(
      pinInlineWidgetKind({ id: 'in_str', label: 'String', type: 'data_string' })
    ).toBe('text');
  });
});
