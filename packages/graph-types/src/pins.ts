import type { TypeRef } from './typeRef';

export type PinType =
  | 'execution'
  /** Owns an authored native unit invocation; never a scalar value or exec flow. */
  | 'unit_invocation'
  | 'data_string'
  | 'data_number'
  | 'data_boolean'
  | 'data_object'
  | 'data_array'
  | 'data_any';

export type LogicalPinType = PinType;

export interface PinDefinition {
  id: string;
  label: string;
  type: PinType;
  /** Optional TypeRef for enum/class/container identity (wire compatibility). */
  typeRef?: TypeRef;
  required?: boolean;
}
