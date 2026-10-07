import { expect, test } from 'bun:test';
import { normalizedImportSyntax } from '@vvs/source-import/validation';
import { spawnSync } from 'node:child_process';
import { analyzeProject, defineNodeSymbolId, normalizeProjectSnapshot, validateSourceBindingLexicalSemantics, validSourceBindingName } from '@vvs/graph-types';
import saved from '../../../../packages/source-import/test/source-binding-group-graphs.fixture.json';
import { applyVariableRenameToDocuments, prepareVariableRename } from './symbolLifecycle';
import { emitProjectLikeCodePanel } from './emitProjectCode';

const load = (key: keyof typeof saved) => normalizeProjectSnapshot(structuredClone(saved[key]))!;
const childBinding = (project: ReturnType<typeof load>) => {
  const node = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'var_define' && node.data.properties?.sourceBindingOwner)!;
  return project.variables.find(variable => variable.id === defineNodeSymbolId(node))!;
};

for (const language of ['javascript', 'python'] as const) {
  const key = language === 'javascript' ? 'javascript/ordered-const' : 'python/fresh-targets';
  test(`lexical rename rejects invalid, duplicate, parameter and builtin capture atomically ${language}`, () => {
    const project = load(key), variable = childBinding(project), before = JSON.stringify(project);
    for (const name of ['not a name', 'second', 'a', language === 'python' ? 'float' : 'Number', language === 'python' ? '__debug__' : 'await']) {
      expect(() => prepareVariableRename(project, { ...variable, name }), name).toThrow();
      expect(JSON.stringify(project)).toBe(before);
      // Bypass the UI and verify the saved graph/Code-panel contract too.
      const renamed = { ...variable, name };
      const changed = { ...project, documents: applyVariableRenameToDocuments(project.documents, renamed), variables: project.variables.map(item => item.id === renamed.id ? renamed : item) };
      expect(validateSourceBindingLexicalSemantics(changed).length, name).toBeGreaterThan(0);
      expect(analyzeProject(changed).ok, name).toBe(false);
      expect(() => emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(changed)))!), name).toThrow();
    }
  });
  test(`Unicode binding edits retain independent native syntax and reload identity ${language}`, () => {
    const project = load(key), variable = childBinding(project), prepared = prepareVariableRename(project, { ...variable, name: 'π' });
    const edited = { ...project, ...prepared }, content = emitProjectLikeCodePanel(edited).files[0].content;
    expect(content).toContain('π');
    expect(analyzeProject(edited).ok).toBe(true);
    expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(edited)))!).files[0].content).toBe(content);
    if (language === 'javascript') expect(() => normalizedImportSyntax(content)).not.toThrow();
    else {
      const native = spawnSync('python', ['-X', 'utf8', '-c', 'import ast,sys; assert sys.version_info[:2]==(3,11); source=sys.stdin.read(); tree=ast.parse(source); compile(tree,"edited.py","exec"); assert any(isinstance(n,ast.Name) and n.id=="π" for n in ast.walk(tree))'], { input: content, encoding: 'utf8' });
      expect(native.status, native.stderr).toBe(0);
    }
  });
  test(`local rename cannot capture a resolved module function ${language}`, () => {
    const project = load(language === 'javascript' ? 'javascript/resolved-call-initializer' : 'python/resolved-call-rhs');
    expect(() => prepareVariableRename(project, { ...childBinding(project), name: 'chain' })).toThrow('captures');
  });
}

test('same-block duplicate detection uses actual lexical scope, independent of scopedNodeId and source provenance', () => {
  const project = load('javascript/nested-shadow'), variable = childBinding(project);
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) delete node.data.properties?.sourceOrigin;
  expect(validateSourceBindingLexicalSemantics(project)).toEqual([]); // Legal outer/inner first shadowing.
  expect(() => prepareVariableRename(project, { ...variable, name: 'second' })).toThrow('same lexical scope');
  const legal = prepareVariableRename(project, { ...variable, name: 'a' }); // Nested local may shadow an unused parameter.
  expect(analyzeProject({ ...project, ...legal }).ok).toBe(true);
});

test('Python Unicode normalization cannot create two authored bindings with one native identity', () => {
  const project = load('python/fresh-targets'), first = childBinding(project);
  const renamed = prepareVariableRename(project, { ...first, name: 'K' });
  const edited = { ...project, ...renamed }, second = edited.variables.find(variable => variable.name === 'second')!;
  expect(() => prepareVariableRename(edited, { ...second, name: 'K' })).toThrow('same lexical scope');
  const native = spawnSync('python', ['-X', 'utf8', '-c', 'import ast,sys; assert sys.version_info[:2]==(3,11); t=ast.parse("K = K = 1"); assert [n.id for n in t.body[0].targets]==["K","K"]; compile(t,"normalization.py","exec")'], { encoding: 'utf8' });
  expect(native.status, native.stderr).toBe(0);
});

test('nested renames reject outer-local and parameter capture at actual operand consumers', () => {
  for (const [key, name, message] of [
    ['javascript/nested-outer-read', 'outer', 'authored local'],
    ['javascript/nested-parameter-read', 'a', 'parameter wire'],
  ] as const) {
    const project = load(key), variable = childBinding(project);
    expect(validateSourceBindingLexicalSemantics(project)).toEqual([]);
    expect(() => prepareVariableRename(project, { ...variable, name })).toThrow(message);
  }
});

test('sibling blocks keep distinct same-named locals and can rename independently', () => {
  const project = load('javascript/sibling-block-bindings');
  expect(validateSourceBindingLexicalSemantics(project)).toEqual([]);
  const edited = { ...project, ...prepareVariableRename(project, { ...childBinding(project), name: 'editedFirst' }) };
  expect(analyzeProject(edited).ok).toBe(true);
  const content = emitProjectLikeCodePanel(edited).files[0].content;
  expect(content).toContain('const editedFirst');
  expect(content).toContain('const first');
  expect(() => normalizedImportSyntax(content)).not.toThrow();
});

test('identifier domains preserve JS Unicode/$ and Python soft keywords while rejecting hard keywords', () => {
  for (const name of ['π', '$value', 'a\u200cb']) expect(validSourceBindingName(name, 'javascript')).toBe(true);
  for (const name of ['π', 'match', 'case', '𝒊𝒇']) expect(validSourceBindingName(name, 'python')).toBe(true);
  for (const name of ['await', 'eval', 'arguments', '1a', '']) expect(validSourceBindingName(name, 'javascript')).toBe(false);
  for (const name of ['None', '__debug__', '$value', 'a\u200cb', 'Ⓐ', '\u037a', '\u1c89', 'name\n']) expect(validSourceBindingName(name, 'python'), name).toBe(false);
});
