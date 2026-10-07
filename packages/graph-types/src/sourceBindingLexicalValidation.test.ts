import { expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { PYTHON_IDENTIFIER_START, PYTHON_IDENTIFIER_CONTINUE } from './pythonIdentifierRanges';
import { validSourceBindingName } from './sourceBindingLexicalValidation';

test('Python binding identifier boundaries agree with pinned native Unicode/keyword/normalization semantics', () => {
  const names = new Set(['π', 'K', 'K', 'match', 'case', '𝒊𝒇', '𝑻𝒓𝒖𝒆', '__𝒅𝒆𝒃𝒖𝒈__', 'None', '__debug__', 'Ⓐ', '\u037a', '\u1c89', 'a\u200cb', 'a\u200db', 'name\n']);
  for (const [ranges, prefix] of [[PYTHON_IDENTIFIER_START, ''], [PYTHON_IDENTIFIER_CONTINUE, 'a']] as const) for (const boundary of ranges) for (const offset of [-1, 0, 1]) {
    const code = boundary + offset;
    if (code >= 0 && code <= 0x10ffff) names.add(prefix + String.fromCodePoint(code));
  }
  const inputs = [...names];
  const native = spawnSync('python', ['-X', 'utf8', '-c', 'import json,sys,unicodedata,keyword; assert sys.version_info[:2]==(3,11); assert unicodedata.unidata_version=="14.0.0"; names=json.load(sys.stdin); print(json.dumps([n.isidentifier() and not keyword.iskeyword(n) and unicodedata.normalize("NFKC",n)!="__debug__" for n in names]))'], { input: JSON.stringify(inputs), encoding: 'utf8' });
  expect(native.status, native.stderr).toBe(0);
  expect(inputs.map(name => validSourceBindingName(name, 'python'))).toEqual(JSON.parse(native.stdout));
  const compileNames = inputs.slice(0, 16);
  const compiler = spawnSync('python', ['-X', 'utf8', '-c', 'import json,sys; result=[]\nfor name in json.load(sys.stdin):\n try: compile(name+" = 1", "binding.py", "exec"); result.append(True)\n except (SyntaxError,ValueError): result.append(False)\nprint(json.dumps(result))'], { input: JSON.stringify(compileNames), encoding: 'utf8' });
  expect(compiler.status, compiler.stderr).toBe(0);
  expect(compileNames.map(name => validSourceBindingName(name, 'python'))).toEqual(JSON.parse(compiler.stdout));
});
