import { expect, test } from 'bun:test';
import { list, resolve } from './registry';

for (const language of ['cpp', 'rust', 'gdscript'] as const) test(`native control catalog owned context: ${language}`, () => {
  const options = { currentGraphId: 'body', functions: [], events: [], targetLanguage: language };
  const owned = list({ ...options, nativeControlLanguage: language }).flatMap(category => category.items);
  expect(owned.some(item => item.kindId === 'native_scope')).toBe(language !== 'gdscript');
  expect(owned.some(item => item.kindId === 'native_empty')).toBe(language === 'cpp');
  expect(owned.some(item => item.kindId === 'flow_branch')).toBe(true);
  const foreign = list({ ...options, nativeControlLanguage: language === 'rust' ? 'cpp' : 'rust' }).flatMap(category => category.items);
  expect(foreign.some(item => ['native_scope', 'native_empty'].includes(item.kindId ?? ''))).toBe(false);
});

test('native control inspector schemas expose native authored spelling and typed tail choice', () => {
  const branch = resolve('flow_branch')!;
  expect(branch.propertySchema?.find(field => field.key === 'nativeControlStyle')).toMatchObject({ label: 'Branch style', when: { nativeControlLanguage: 'rust' } });
  expect(branch.propertySchema?.find(field => field.key === 'nativeHasAlternative')?.label).toBe('Else branch');
  const scope = resolve('native_scope')!;
  expect(scope.propertySchema?.find(field => field.key === 'nativeScopeStyle')?.label).toBe('Scope style');
  expect(scope.propertySchema?.find(field => field.key === 'nativeScopeTail')).toMatchObject({ type: 'boolean', label: 'Tail expression', when: { nativeControlLanguage: 'rust' } });
});
