import { csharpIntegerAssignable, CSharpIntegerError, type CSharpIntegerFact } from './csharpIntegerSemantics';
import { csharpBooleanUnary, type CSharpBooleanFact } from './csharpBooleanSemantics';
import { CSHARP_SCALAR_PINS, type CSharpScalarType } from './nativeSignatures';

/** Transient native facts reconstructed from visible source or graph operands. */
export type CSharpScalarFact = CSharpIntegerFact | CSharpBooleanFact;

/** Boolean assignment is an identity conversion, never numeric truth coercion. */
export function csharpScalarAssignable(value: CSharpScalarFact, target: CSharpScalarType): CSharpScalarFact {
  if (!Object.hasOwn(CSHARP_SCALAR_PINS, target)) throw new CSharpIntegerError('ASSIGNMENT_TYPE');
  if (target === 'bool' || value.type === 'bool') {
    if (target !== 'bool' || value.type !== 'bool') throw new CSharpIntegerError('BOOLEAN_ASSIGNMENT');
    csharpBooleanUnary(value); // Validate the native fact, including a possible constant.
    return { ...value };
  }
  return csharpIntegerAssignable(value, target);
}

/** Mutable bindings retain their type, never their initializer's constant value. */
export function csharpScalarLocal(type: CSharpScalarType | 'var', isConst: boolean, initializer: CSharpScalarFact) {
  if (isConst && type === 'var') throw new CSharpIntegerError('CONST_VAR');
  const declaredType = type === 'var' ? initializer.type : type;
  const converted = csharpScalarAssignable(initializer, declaredType);
  if (isConst && converted.constant === undefined) throw new CSharpIntegerError('CONST_INITIALIZER');
  return { declaredType, converted, read: isConst ? converted : { type: declaredType } as CSharpScalarFact };
}
