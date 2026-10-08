import type { NativeScalarLanguage } from '@vvs/graph-types';
import type { NativeControlScenario } from './nativeControlFixtures';

// Hand-authored expected constructs, independent of graph traversal and packs.
export function nativeControlExpected(language: NativeScalarLanguage, scenario: NativeControlScenario): string {
  const gd = language === 'gdscript', cpp = language === 'cpp';
  const unit = scenario === 'unit-empty' || scenario === 'empty-statement';
  const header = gd ? `func sample(input: int, flag: bool) -> ${unit ? 'void' : 'int'}:`
    : cpp ? `${unit ? 'void' : 'int'} sample(int input, bool flag) {`
      : `fn sample(input: i32, flag: bool)${unit ? '' : ' -> i32'} {`;
  const line = (depth: number, text: string) => '    '.repeat(depth) + text;
  const condition = gd ? 'if flag:' : cpp ? 'if (flag)' : 'if flag';
  const alternate = gd ? 'else:' : 'else';
  const scope = (depth: number, body: string[], embedded = false) => gd || embedded ? body : [line(depth, '{'), ...body, line(depth, '}')];
  const ret = scenario === 'typed-tail' ? 'input' : unit ? gd ? 'return' : 'return;' : gd ? 'return input' : 'return input;';
  let body: string[];
  if (scenario === 'composed') {
    const value = gd ? 'var value: int = input' : cpp ? 'int value = input;' : 'let mut value: i32 = input;';
    const left = gd ? 'var step: int = input' : cpp ? 'int step = input;' : 'let mut step: i32 = input;';
    const right = gd ? 'var step: int = input' : cpp ? 'const int step = input;' : 'let step: i32 = input;';
    const assign = gd ? 'value = step' : 'value = step;';
    body = [line(2, value), line(2, condition), ...scope(2, [line(3, left), line(3, condition), ...scope(3, [line(4, assign)]), line(3, alternate), ...scope(3, [line(4, assign)])]), line(2, alternate), ...scope(2, [line(3, right), line(3, assign)]), line(2, gd ? 'return value' : 'return value;')];
  } else if (scenario === 'unit-empty' || scenario === 'empty-statement') {
    const left = scenario === 'empty-statement' ? [line(3, ';')] : gd ? [line(3, 'pass')] : [];
    body = [line(2, condition), ...scope(2, left, scenario === 'empty-statement'), line(2, alternate), ...scope(2, [line(3, ret)])];
  } else {
    body = [line(2, condition), ...scope(2, [line(3, ret)], cpp)];
    if (scenario === 'else-if') {
      body.push(...(gd ? [line(2, 'elif flag:')] : [line(2, alternate), line(2, condition)]), ...scope(2, [line(3, ret)]));
    }
    body.push(line(2, alternate), ...scope(2, [line(3, ret)]));
  }
  return [header, ...body, ...(!gd ? [line(1, '}')] : [])].join('\n');
}
