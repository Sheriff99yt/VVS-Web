import { expect, test } from 'bun:test';
import { parse } from 'acorn';
import { spawnSync } from 'node:child_process';
import { analyzeProject, sourceBindingGroup, normalizeProjectSnapshot, editSourceDeclarationGroup, validateSourceBindingLexicalSemantics, defineNodeSymbolId } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import cases from '../test/source-binding-group-cases.json';
import saved from '../test/source-binding-group-graphs.fixture.json';
import { IR_VERSION } from '../../transpiler/src/ir/types';
import { validateImportSnapshot, reviewSourceImportGraph } from './validation';
import { previewJavaScriptImport } from './parser';
import { previewPythonImport } from './python';

for (const language of ['javascript', 'python'] as const) test(`entry/class-body groups retain lexical validation ${language}`, async () => {
  const source = language === 'javascript' ? 'class Machine { on_start() { const first = Number(1), second = first + 2; return second; } }'
    : 'class Machine:\n    def on_start(self):\n        first = second = float(1)\n        return second\n';
  const preview = await (language === 'javascript' ? previewJavaScriptImport : previewPythonImport)(source);
  const review = reviewSourceImportGraph(preview, preview.regions.find(region => region.kind === 'candidate')!, `entry.${language === 'javascript' ? 'js' : 'py'}`, language === 'javascript', language === 'javascript' ? 'program' : 'library');
  expect(review.diagnostics).toEqual([]);
  const project = review.snapshot!;
  expect(validateSourceBindingLexicalSemantics(project)).toEqual([]);
  const declaration = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.properties?.sourceBindingOwner && node.data.kindId === 'var_define')!;
  const id = defineNodeSymbolId(declaration), name = language === 'javascript' ? 'Number' : 'float';
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) {
    delete node.data.properties?.sourceOrigin;
    if ((node.data.graphBinding?.symbolId ?? node.data.properties?.symbolId) === id) node.data.properties = { ...node.data.properties, name, variableName: name };
  }
  project.variables = project.variables.map(variable => variable.id === id ? { ...variable, name } : variable);
  expect(validateSourceBindingLexicalSemantics(project).some(diagnostic => diagnostic.code === 'SOURCE_BINDING_CALLABLE_CAPTURE')).toBe(true);
  expect(analyzeProject(project).ok).toBe(false);
  expect(() => transpileProject({ ...project, projectEvents: project.events })).toThrow();
});

const load = (key: string) => normalizeProjectSnapshot(structuredClone(saved[key as keyof typeof saved]))!;
for (const language of ['javascript', 'python'] as const) for (const fixture of cases[language]) test(`visible saved binding group ${language}/${fixture.id}`, () => {
  const snapshot = load(`${language}/${fixture.id}`);
  expect(IR_VERSION).toBe(23);
  const validated = validateImportSnapshot(snapshot, fixture.source);
  const emit = transpileProject({ ...validated.snapshot, projectEvents: snapshot.events });
  expect(emit.files[0].content).toBe(validated.generated);
  if (language === 'javascript') {
    const normalize = (source: string) => JSON.stringify(parse(source, { ecmaVersion: 2022, sourceType: 'module' }), (key, value) => ['start', 'end', 'raw'].includes(key) ? undefined : Array.isArray(value) ? value.filter(item => item?.type !== 'EmptyStatement') : value);
    expect(normalize(validated.generated)).toBe(normalize(fixture.source));
  } else {
    const native = spawnSync('python', ['-X', 'utf8', '-c', 'import ast,json,sys; assert sys.version_info[:2]==(3,11); pair=json.load(sys.stdin); a,b=map(ast.parse,pair); compile(b,"mapped.py","exec"); assert ast.dump(a)==ast.dump(b)'], { input: JSON.stringify([fixture.source, validated.generated]), encoding: 'utf8' });
    expect(native.status, native.stderr).toBe(0);
  }
  const doc = snapshot.documents[snapshot.functions[0].id], owner = doc.nodes.find(node => node.data.kindId === 'source_binding_group')!;
  const group = sourceBindingGroup(doc, owner.id, language, snapshot.variables);
  for (const target of group.targets) expect(emit.sourceMap[target.id]?.length).toBeGreaterThan(0);
  expect(emit.sourceMap[owner.id]?.length).toBeGreaterThan(0);
  if (language === 'python') {
    expect(doc.edges.filter(edge => edge.target === owner.id && edge.data?.pinType !== 'execution').length + Number(Object.hasOwn(owner.data.inlineValues, 'value'))).toBe(1);
    expect(group.targets.every(target => target.data.inputs.every(pin => pin.type === 'execution'))).toBe(true);
    if (fixture.id === 'shared-list-value') expect(validated.generated.match(/\[a\]/g)).toHaveLength(1);
    if (fixture.id === 'resolved-call-rhs') expect(validated.generated.match(/chain\(a\)/g)).toHaveLength(2); // Header plus one RHS invocation.
  }
  for (const document of Object.values(snapshot.documents)) for (const node of document.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(transpileProject({ ...snapshot, projectEvents: snapshot.events }).files).toEqual(emit.files);
  expect(transpileProject({ ...load(`${language}/${fixture.id}`), projectEvents: snapshot.events }).files).toEqual(emit.files);
});
for (const language of ['javascript', 'python'] as const) test(`malformed saved group rejects ${language}`, () => {
  const key = `${language}/${cases[language][0].id}`;
  for (const mutation of ['owner', 'orphan', 'cycle', 'fanout', 'initializer', 'mode', 'order']) {
    const snapshot = load(key), doc = snapshot.documents[snapshot.functions[0].id];
    const owner = doc.nodes.find(node => node.data.kindId === 'source_binding_group')!, group = sourceBindingGroup(doc, owner.id, language, snapshot.variables), first = group.targets[0], second = group.targets[1];
    if (mutation === 'owner') doc.nodes = doc.nodes.filter(node => node.id !== owner.id);
    if (mutation === 'orphan') first.data.properties!.groupOwnerId = 'foreign';
    if (mutation === 'cycle') doc.edges.push({ ...doc.edges.find(edge => edge.source === owner.id && edge.sourceHandle === 'bindings_exec')!, id: 'cycle', source: second.id, sourceHandle: 'exec_out', target: first.id });
    if (mutation === 'fanout') doc.edges.push({ ...doc.edges.find(edge => edge.source === owner.id && edge.sourceHandle === 'bindings_exec')!, id: 'fanout', target: second.id });
    if (mutation === 'initializer') {
      if (language === 'javascript') doc.edges = doc.edges.filter(edge => !(edge.target === first.id && edge.data?.pinType !== 'execution'));
      else first.data.inputs.push({ id: 'value', label: 'Duplicate RHS', type: 'data_any' });
    }
    if (mutation === 'mode') owner.data.properties!.bindingForm = 'foreign';
    for (const document of Object.values(snapshot.documents)) for (const node of document.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    if (mutation === 'order') {
      if (language === 'javascript') {
        const start = doc.edges.find(edge => edge.source === owner.id && edge.sourceHandle === 'bindings_exec')!, next = doc.edges.find(edge => edge.source === first.id && edge.data?.pinType === 'execution')!, last = doc.edges.find(edge => edge.source === second.id && edge.data?.pinType === 'execution');
        start.target = second.id; next.source = second.id; next.target = first.id; if (last) last.source = first.id;
      } else owner.data.inlineValues.value = 1; // Cannot compete with its one wired RHS.
    }
    expect(analyzeProject(snapshot).ok, mutation).toBe(false);
    expect(() => transpileProject({ ...snapshot, projectEvents: snapshot.events }), mutation).toThrow();
  }
});
test('shared JS keyword edit updates all visible children and readonly mirrors without changing the source snapshot', () => {
  const snapshot = load('javascript/ordered-const'), before = JSON.stringify(snapshot), tabId = snapshot.functions[0].id;
  const owner = snapshot.documents[tabId].nodes.find(node => node.data.kindId === 'source_binding_group')!;
  const edit = editSourceDeclarationGroup(snapshot.documents[tabId], snapshot.variables, owner.id, 'let');
  const changed = { ...snapshot, variables: edit.variables, documents: { ...snapshot.documents, [tabId]: edit.document } };
  expect(changed.variables.every(variable => !variable.flags?.readonly)).toBe(true);
  expect(transpileProject({ ...changed, projectEvents: changed.events }).files[0].content).toContain('let first =');
  expect(JSON.stringify(snapshot)).toBe(before);
});

for (const language of ['javascript', 'python'] as const) test(`binding group rejects derived type drift ${language}`, () => {
  const snapshot = load(`${language}/${cases[language][0].id}`), doc = snapshot.documents[snapshot.functions[0].id];
  const group = doc.nodes.find(node => node.data.kindId === 'source_binding_group')!, target = sourceBindingGroup(doc, group.id, language, snapshot.variables).targets[0];
  const consumer = language === 'python' ? group : target;
  const edge = doc.edges.find(edge => edge.target === consumer.id && edge.targetHandle === 'value')!;
  doc.nodes.find(node => node.id === edge.source)!.data.outputs.find(pin => pin.id === edge.sourceHandle)!.type = 'data_boolean';
  expect(analyzeProject(snapshot).diagnostics.some(diagnostic => diagnostic.code === 'SOURCE_BINDING_GROUP_INVALID')).toBe(true);
  expect(() => transpileProject({ ...snapshot, projectEvents: snapshot.events })).toThrow();
});
test('sibling calls require their actual left-to-right evaluation chain', () => {
  const snapshot = load('javascript/sibling-call-initializers'), doc = snapshot.documents[snapshot.functions[0].id], owner = doc.nodes.find(node => node.data.kindId === 'source_binding_group')!;
  const group = sourceBindingGroup(doc, owner.id, 'javascript', snapshot.variables), first = group.chain[0], second = group.chain[1], target = group.targets[0];
  const start = doc.edges.find(edge => edge.source === owner.id && edge.sourceHandle === 'bindings_exec')!, middle = doc.edges.find(edge => edge.source === first.id && edge.data?.pinType === 'execution')!, end = doc.edges.find(edge => edge.source === second.id && edge.data?.pinType === 'execution')!;
  start.target = second.id; middle.source = second.id; middle.target = first.id; end.source = first.id; end.target = target.id;
  expect(() => sourceBindingGroup(doc, owner.id, 'javascript', snapshot.variables)).toThrow('CALL_ORDER');
  expect(() => transpileProject({ ...snapshot, projectEvents: snapshot.events })).toThrow();
});
