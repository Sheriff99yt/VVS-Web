import type { IrIfBranch, IrScopeBlock } from '../ir/types';
import type { PrintContext } from './types';
import { optionalSuitePresent } from '../ir/suites';

/** Native control layout follows the authored containers, never a wrapper
 * inferred from statement count or another language's declaration policy. */
export function nativeScopeLayout(stmt: IrScopeBlock, ctx: PrintContext): 'block' | 'suite' | 'embedded' {
  if (!stmt.nativeLanguage || stmt.nativeLanguage !== ctx.family
    || !(ctx.family === 'gdscript' ? stmt.nativeStyle === 'suite' && stmt.body.length > 0
      : ['cpp', 'rust'].includes(ctx.family) && (stmt.nativeStyle === 'block' || ctx.family === 'cpp' && stmt.nativeStyle === 'embedded'))
    || stmt.nativeTail && ctx.family !== 'rust') throw new Error('NATIVE_SCOPE_CONTEXT');
  if (stmt.nativeStyle === 'embedded' && (stmt.body.length !== 1 || !['Return', 'AssignVariable', 'EmptyStatement'].includes(stmt.body[0].kind))) throw new Error('NATIVE_EMBEDDED_BODY');
  return stmt.nativeStyle;
}

export function assertNativeBranchLayout(stmt: IrIfBranch, ctx: PrintContext): void {
  const native = stmt.nativeControl;
  if (!native || native.language !== ctx.family || !['cpp', 'rust', 'gdscript'].includes(ctx.family)
    || !['statement', 'rust-tail'].includes(native.style) || native.style === 'rust-tail' && ctx.family !== 'rust'
    || stmt.trueBody.length !== 1 || stmt.trueBody[0].kind !== 'ScopeBlock' || stmt.trueBody[0].nativeLanguage !== native.language
    || optionalSuitePresent(stmt.falseBody, stmt.falseBodyPresent) && (stmt.falseBody.length !== 1
      || !(stmt.falseBody[0].kind === 'ScopeBlock' && stmt.falseBody[0].nativeLanguage === native.language
        || stmt.falseBody[0].kind === 'IfBranch' && stmt.falseBody[0].nativeControl?.language === native.language))) throw new Error('NATIVE_BRANCH_CONTEXT');
}
