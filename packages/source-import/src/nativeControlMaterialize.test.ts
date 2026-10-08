import { expect, test } from 'bun:test';
import { analyzeNativeControlFunctionGraph, analyzeNativeScalarFunctionGraph, analyzeProject, applyFunctionEntryBinding, applyFunctionImplementBinding, normalizeProjectSnapshot, nativeScalarSignaturePin, type FunctionSymbol, type GraphDocument, type VVSNodeData } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import sourceCases from '../test/native-control-source-cases.json';
import admissionCases from '../test/native-control-admission-cases.json';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { analyzeNativeLocalSourceBodies, type NativeLocalSourceStatement } from './nativeLocalSourceBodies';
import { analyzeNativeSourceSignatures } from './nativeSourceSignatures';
import { materializeNativeLocalBody } from './nativeLocalMaterialize';
import { previewNativeScalarSourceGraphs } from './nativeScalarSourceGraphs';
import { normalizedNativeScalarSyntax } from './nativeScalarSyntax';
import type { NativeInventoryLanguage } from './nativeSyntaxInventory';
configureNativeInventoryRuntime();
const languages = ['cpp', 'rust', 'gdscript'] as const;
const fixtureSources = (id: string) => Object.fromEntries(languages.map(language => [language, admissionCases[language].find(item => item.id === id)!.source])) as Record<typeof languages[number], string>;
const fileName = (language: NativeInventoryLanguage) => `Control.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`;
const options = (language: NativeInventoryLanguage) => ({ fileName: fileName(language), entryPolicy: 'library' as const, runtimeExpressions: true, localStatements: true, inferredLocals: true, groupedDeclarations: true, controlBodies: true });
const data = (kindId: string): VVSNodeData => ({ kindId, label: kindId, inputs: [], outputs: [], inlineValues: {}, properties: {} });
async function ownedBody(source: string, language: NativeInventoryLanguage) {
  const headers = await analyzeNativeSourceSignatures(source, language), signature = headers.signatures[0];
  const report = await analyzeNativeLocalSourceBodies(source, language, { controlBodies: true, inferredLocals: true });
  expect(headers.diagnostics).toEqual([]); expect(report.records[0].diagnostic).toBeUndefined();
  const parameters = signature.parameters.map((parameter, index) => ({ id: `parameter-${index}`, name: parameter.name, mode: 'positional' as const, nativeType: parameter.nativeType, authoredType: parameter.authoredType, mutable: parameter.mutable }));
  const fn: FunctionSymbol = { kind: 'function', id: 'source-body', name: signature.name, classId: 'global', binding: 'module', visibility: 'public',
    overloads: [{ id: 'o1', graphTabId: 'source-body', parameters: parameters.map(parameter => ({ id: parameter.id, label: parameter.name, type: nativeScalarSignaturePin(parameter.nativeType, language)! })),
      returnType: signature.nativeReturnType === (language === 'rust' ? '()' : 'void') ? 'void' : nativeScalarSignaturePin(signature.nativeReturnType, language)! }] };
  const definition = applyFunctionImplementBinding({ ...data('function_implement'), properties: { nativeSignatureLanguage: language, functionName: signature.name,
    nativeParameters: parameters, nativeReturnType: signature.nativeReturnType, nativeAuthoredReturnType: signature.authoredReturnType,
    nativeExplicitUnitReturn: !!signature.returnTypeSpan, nativeModifiers: [...signature.modifiers] } }, fn);
  const entry = { id: 'entry', type: 'vvs_standard_node', position: { x: 0, y: 0 }, data: applyFunctionEntryBinding({ ...data('function_entry'), properties: { nativeSignatureLanguage: language } }, fn) };
  const document: GraphDocument = { nodes: [entry], edges: [] };
  const build = (statements = report.records[0].statements!) => materializeNativeLocalBody(statements, language, document, definition,
    { entryId: entry.id, symbolId: fn.id, parameters, returnType: signature.nativeReturnType }, report.sourceSha256, 'global', true, true, true);
  return { build, statements: report.records[0].statements!, definition, document, sourceSha256: report.sourceSha256 };
}

for (const language of languages) for (const fixture of sourceCases[language].filter(fixture => fixture.mapped)) test(`recursive native materialization from actual source: ${language}/${fixture.id}`, async () => {
  const owned = await ownedBody(fixture.source, language), before = JSON.stringify(owned.document), sourceTree = JSON.stringify(owned.statements);
  const built = owned.build();
  expect(JSON.stringify(owned.document)).toBe(before); expect(JSON.stringify(owned.statements)).toBe(sourceTree); expect(built.graphAdmission).toBe('blocked');
  const analysis = analyzeNativeControlFunctionGraph(owned.definition, built.document, language);
  expect(analyzeNativeScalarFunctionGraph(owned.definition, built.document, language)).toEqual(analysis);
  for (const local of analysis.locals!) {
    const variable = built.variables.find(variable => variable.id === local.id)!;
    expect(variable.scopedNodeId).toBe(local.scopeOwnerId);
    const declaration = built.document.nodes.find(node => node.id === local.declarationId)!;
    expect(declaration.data.properties?.scopeOwnerId).toBe(local.scopeOwnerId);
    if (local.scopeOwnerId) expect(built.document.nodes.find(node => node.id === local.scopeOwnerId)?.data.kindId).toBe('native_scope');
  }
  for (const node of built.document.nodes.filter(node => node.id !== 'entry')) {
    const at = node.data.properties!.sourceOrigin as { start: number; end: number; sourceSha256: string };
    expect(at.sourceSha256).toBe(owned.sourceSha256); expect(fixture.source.slice(at.start, at.end).trim()).not.toBe('');
  }
  const reloaded = JSON.parse(JSON.stringify(built.document)) as GraphDocument;
  expect(analyzeNativeControlFunctionGraph(owned.definition, reloaded, language)).toEqual(analysis);
  const preview = await previewNativeScalarSourceGraphs(fixture.source, language, options(language));
  if (fixture.id === 'nested-joins') {
    expect(preview.snapshot).toBeUndefined(); expect(preview.diagnostics[0].code).toContain('COMMENT_MAPPING_REQUIRED');
    return; // Source-only body analysis does not admit an unrepresented module comment.
  }
  expect(preview.diagnostics).toEqual([]); expect(preview.graphAdmission).toBe('blocked');
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(preview.snapshot)))!;
  expect(analyzeProject(loaded).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const result = transpileProject({ ...loaded, projectEvents: loaded.events });
  expect(result.files).toHaveLength(1); expect(normalizedNativeScalarSyntax(result.files[0].content, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
  for (const node of Object.values(loaded.documents).flatMap(document => document.nodes).filter(node => node.data.kindId !== 'function_entry')) expect(result.sourceMap[node.id]?.length).toBeGreaterThan(0);
});

for (const language of languages) test(`control source materialization stays explicitly opt-in: ${language}`, async () => {
  const source = sourceCases[language].find(fixture => fixture.id === 'all-return')!.source;
  expect((await previewNativeScalarSourceGraphs(source, language, { ...options(language), controlBodies: false })).snapshot).toBeUndefined();
  const owned = await ownedBody(source, language);
  expect(() => materializeNativeLocalBody(owned.statements, language, owned.document, owned.definition,
    { entryId: 'entry', symbolId: 'source-body', parameters: [], returnType: language === 'rust' ? 'i32' : 'int' }, owned.sourceSha256, 'global')).toThrow('CONTROL_MAPPING_REQUIRED');
});

const composed = fixtureSources('grouped-inferred');
for (const language of languages) test(`nested native grouped and inferred declaration identities: ${language}`, async () => {
  const preview = await previewNativeScalarSourceGraphs(composed[language], language, options(language));
  expect(preview.diagnostics).toEqual([]);
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(preview.snapshot)))!;
  const result = transpileProject({ ...loaded, projectEvents: loaded.events });
  expect(normalizedNativeScalarSyntax(result.files[0].content, language)).toBe(normalizedNativeScalarSyntax(composed[language], language));
  const doc = loaded.documents[loaded.functions[0].id], locals = doc.nodes.filter(node => node.data.kindId === 'var_define');
  expect(locals.some(node => !!node.data.properties?.scopeOwnerId)).toBe(true);
  if (language === 'cpp') expect(doc.nodes.filter(node => node.data.kindId === 'native_declaration_group')).toHaveLength(1);
  for (const local of locals) expect(loaded.variables.find(variable => variable.id === local.data.properties?.symbolId)?.scopedNodeId).toBe(local.data.properties?.scopeOwnerId);
});

const nestedAlternative = fixtureSources('nested-alternative');
for (const language of languages) test(`authored else plus nested if retains its actual intervening scope: ${language}`, async () => {
  const preview = await previewNativeScalarSourceGraphs(nestedAlternative[language], language, options(language));
  expect(preview.diagnostics).toEqual([]);
  const project = preview.snapshot!, body = project.documents[project.functions[0].id];
  const outer = body.nodes.find(node => node.data.kindId === 'flow_branch')!;
  const alternativeEdge = body.edges.find(edge => edge.source === outer.id && edge.sourceHandle === 'false_exec')!;
  const alternative = body.nodes.find(node => node.id === alternativeEdge.target)!;
  expect(alternative.data.kindId).toBe('native_scope');
  const bodyEdge = body.edges.find(edge => edge.source === alternative.id && edge.sourceHandle === 'body_exec')!;
  expect(body.nodes.find(node => node.id === bodyEdge.target)?.data.kindId).toBe('flow_branch');
  const generated = transpileProject({ ...project, projectEvents: project.events }).files[0].content;
  expect(normalizedNativeScalarSyntax(generated, language)).toBe(normalizedNativeScalarSyntax(nestedAlternative[language], language));
});

const empty = fixtureSources('empty-explicit-unit');
const initializedUnit = fixtureSources('initialized-unit');
for (const language of ['cpp', 'rust'] as const) test(`native control structural comparison preserves empty block ownership: ${language}`, () => {
  const prefix = language === 'cpp' ? 'void empty(bool flag) ' : 'fn empty(flag: bool) ';
  const compact = prefix + '{ if ' + (language === 'cpp' ? '(flag)' : 'flag') + ' { } }';
  const formatted = compact.replace('{ }', '{\n    }');
  expect(normalizedNativeScalarSyntax(formatted, language)).toBe(normalizedNativeScalarSyntax(compact, language));
  const nested = compact.replace('{ }', '{ { } }');
  expect(normalizedNativeScalarSyntax(nested, language)).not.toBe(normalizedNativeScalarSyntax(compact, language));
  const visibleStatement = compact.replace('{ }', '{ return; }');
  expect(normalizedNativeScalarSyntax(visibleStatement, language)).not.toBe(normalizedNativeScalarSyntax(compact, language));
});
for (const language of languages) test(`native typed and inferred unit fallthrough has no invented scope or return: ${language}`, async () => {
  const preview = await previewNativeScalarSourceGraphs(initializedUnit[language], language, options(language));
  expect(preview.diagnostics).toEqual([]);
  const project = normalizeProjectSnapshot(JSON.parse(JSON.stringify(preview.snapshot)))!, body = project.documents[project.functions[0].id];
  expect(body.nodes.filter(node => node.data.kindId === 'var_define')).toHaveLength(2);
  expect(body.nodes.some(node => ['native_scope', 'flow_return', 'source_pass'].includes(String(node.data.kindId)))).toBe(false);
  expect(project.variables).toHaveLength(2);
  expect(project.variables.every(variable => variable.scopedNodeId === undefined)).toBe(true);
  const generated = transpileProject({ ...project, projectEvents: project.events }).files[0].content;
  expect(normalizedNativeScalarSyntax(generated, language)).toBe(normalizedNativeScalarSyntax(initializedUnit[language], language));
  const missingValueReturn = initializedUnit[language].replace(language === 'rust' ? '(input: i32) {' : language === 'gdscript' ? '-> void:' : 'void initialized',
    language === 'rust' ? '(input: i32) -> i32 {' : language === 'gdscript' ? '-> int:' : 'int initialized');
  const rejected = await previewNativeScalarSourceGraphs(missingValueReturn, language, options(language));
  expect(rejected.snapshot).toBeUndefined(); expect(rejected.diagnostics.length).toBeGreaterThan(0);
});
for (const language of languages) test(`authored native empty and explicit unit returns: ${language}`, async () => {
  const preview = await previewNativeScalarSourceGraphs(empty[language], language, options(language));
  expect(preview.diagnostics).toEqual([]);
  const project = preview.snapshot!, nodes = project.documents[project.functions[0].id].nodes;
  expect(nodes.filter(node => node.data.kindId === 'flow_return')).toHaveLength(1);
  if (language === 'cpp') { expect(nodes.filter(node => node.data.kindId === 'native_empty')).toHaveLength(1); expect(nodes.filter(node => node.data.kindId === 'native_scope').every(node => node.data.properties?.nativeScopeStyle === 'embedded')).toBe(true); }
  const generated = transpileProject({ ...project, projectEvents: project.events }).files[0].content;
  expect(normalizedNativeScalarSyntax(generated, language)).toBe(normalizedNativeScalarSyntax(empty[language], language));
});

for (const language of languages) test(`composed native control modules keep every function and nested binding: ${language}`, async () => {
  const source = admissionCases[language].find(fixture => fixture.id === 'three-function-module')!.source;
  const preview = await previewNativeScalarSourceGraphs(source, language, options(language));
  expect(preview.diagnostics).toEqual([]);
  const project = normalizeProjectSnapshot(JSON.parse(JSON.stringify(preview.snapshot)))!;
  expect(project.functions.map(fn => fn.name)).toEqual(['select', 'grouped', 'empty']);
  expect(analyzeProject(project).diagnostics.filter(diagnostic => diagnostic.level === 'error')).toEqual([]);
  const generated = transpileProject({ ...project, projectEvents: project.events });
  expect(generated.files).toHaveLength(1);
  expect(normalizedNativeScalarSyntax(generated.files[0].content, language)).toBe(normalizedNativeScalarSyntax(source, language));
  for (const fn of project.functions) {
    const body = project.documents[fn.id];
    for (const local of project.variables.filter(variable => variable.graphTabId === fn.id)) expect(body.nodes.some(node => node.data.properties?.symbolId === local.id && node.data.kindId === 'var_define')).toBe(true);
  }
});

for (const language of languages) for (const mutation of ['shared-arm', 'completion', 'scope-syntax', 'declaration-scope', 'scope-escape'] as const) test(`recursive source materialization rejects forged ownership: ${language}/${mutation}`, async () => {
  const source = sourceCases[language].find(fixture => fixture.id === 'composed')!.source, owned = await ownedBody(source, language);
  const statements = structuredClone(owned.statements) as NativeLocalSourceStatement[];
  const branch = statements.find(statement => statement.kind === 'branch') as Extract<NativeLocalSourceStatement, { kind: 'branch' }>;
  const changed = branch as unknown as { completes: boolean; arms: { body: { syntaxKind: string; scopeId: string; statements: NativeLocalSourceStatement[] } }[]; alternative: NativeLocalSourceStatement };
  if (mutation === 'shared-arm') changed.alternative = changed.arms[0].body as unknown as NativeLocalSourceStatement;
  if (mutation === 'completion') changed.completes = true;
  if (mutation === 'scope-syntax') changed.arms[0].body.syntaxKind = 'invented_scope';
  if (mutation === 'declaration-scope') {
    const nested = changed.arms[0].body.statements.find(statement => statement.kind === 'declaration') as Extract<NativeLocalSourceStatement, { kind: 'declaration' }>;
    (nested.binding as unknown as { scopeId: string }).scopeId = 'foreign-source-scope';
  }
  if (mutation === 'scope-escape') {
    const nested = changed.arms[0].body.statements.find(statement => statement.kind === 'declaration') as Extract<NativeLocalSourceStatement, { kind: 'declaration' }>;
    const final = statements.at(-1) as Extract<NativeLocalSourceStatement, { kind: 'return' }>;
    (final as unknown as { value: object }).value = { kind: 'local', bindingId: nested.binding.id, nativeType: nested.nativeType, start: final.start, end: final.end, declaration: { start: nested.binding.start, end: nested.binding.end } };
  }
  expect(() => owned.build(statements)).toThrow();
  expect(owned.document.nodes).toHaveLength(1); expect(owned.document.edges).toHaveLength(0);
});
