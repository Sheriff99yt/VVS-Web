import { classDefineNodeClassId, classHomeGraphId } from '@vvs/graph-types';
import type { IrModule } from '../ir/types';
import type { PrintContext } from '../print';

/** Placement is authored on the actual Class Declare, including body-tab previews. */
export function gdscriptClassContext(ir: IrModule): 'inner' | 'script' | undefined {
  if (ir.targetLanguage !== 'gdscript') return undefined;
  const declaration = ir.members.find(member => member.kind === 'ClassDecl');
  let properties = declaration?.properties;
  if (!declaration && ir.isFunctionTab && ir.activeFunction?.classId) {
    const cls = ir.activeClass?.id === ir.activeFunction.classId ? ir.activeClass : undefined;
    const homes = cls ? [ir.documents?.[classHomeGraphId(cls)]] : Object.values(ir.documents ?? {});
    const declarations = homes.flatMap(home => home?.nodes ?? []).filter(node => node.data.kindId === 'class_define' && classDefineNodeClassId(node) === ir.activeFunction!.classId);
    if (declarations.length > 1) throw new Error('GDSCRIPT_CLASS_OWNER_DUPLICATE');
    properties = declarations[0]?.data.properties;
  }
  if (!declaration && !properties) return undefined;
  const value = properties?.gdscriptClassContext ?? 'inner';
  if (value !== 'inner' && value !== 'script') throw new Error('GDSCRIPT_CLASS_CONTEXT');
  return value;
}

export function gdscriptMemberIndent(ir: IrModule): string | undefined {
  const context = gdscriptClassContext(ir);
  return context === undefined ? undefined : context === 'script' ? '' : '    ';
}

/** Clone the resolved layout; never mutate a cached syntax profile. */
export function applyGdscriptClassContext(ir: IrModule, ctx: PrintContext): PrintContext {
  if (gdscriptClassContext(ir) !== 'script' || !ctx.profile?.layout) return ctx;
  const layout = ctx.profile.layout;
  const indent = ctx.indent === layout.bodyIndent || ctx.indent === layout.handlerBodyIndent ? '    ' : ctx.indent;
  return { ...ctx, indent, profile: { ...ctx.profile, layout: { ...layout, memberChainIndent: '', varDeclIndent: '', bodyIndent: '    ', handlerBodyIndent: '    ' } } };
}
