import { expect, test } from 'bun:test';
import { analyzeNativeScalarFunctionGraph, analyzeProject, editNativeScalarParameterMutability, editNativeScalarParameterType,
  normalizeProjectSnapshot, transactNativeScalarExpressionProperty, transactNativeScalarSignature, type ProjectSnapshot, type GraphNode } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import cases from '../test/native-parameter-write-cases.json';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { analyzeNativeLocalSourceBodies, type NativeLocalSourceStatement } from './nativeLocalSourceBodies';
import { analyzeNativeSourceSignatures } from './nativeSourceSignatures';
import { analyzeNativeLocalBindings } from './nativeLocalBindings';
import { previewNativeScalarSourceGraphs } from './nativeScalarSourceGraphs';
import { normalizedNativeScalarSyntax } from './nativeScalarSyntax';
configureNativeInventoryRuntime();
const languages = ['cpp', 'rust', 'gdscript'] as const;
type Language = typeof languages[number];
const options = (language: Language, controlBodies = true) => ({ fileName: `writes.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`,
  entryPolicy: 'library' as const, runtimeExpressions: true, localStatements: true, inferredLocals: true, groupedDeclarations: true, controlBodies });
const load = (project: ProjectSnapshot) => normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
async function imported(language: Language, id: string, controls = true) {
  const fixture = cases[language].find(item => item.id === id)!;
  const preview = await previewNativeScalarSourceGraphs(fixture.source, language, options(language, controls));
  expect(preview.diagnostics).toEqual([]); expect(preview.snapshot).toBeDefined();
  return { fixture, project: load(preview.snapshot!) };
}
const emit = (project: ProjectSnapshot) => transpileProject({ ...project, projectEvents: project.events });
const definition = (project: ProjectSnapshot, symbolId: string) => Object.values(project.documents).flatMap(doc => doc.nodes)
  .find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === symbolId)!;
function flatten(statements: readonly NativeLocalSourceStatement[]): NativeLocalSourceStatement[] {
  return statements.flatMap(statement => [statement, ...(statement.kind === 'block' ? flatten(statement.statements)
    : statement.kind === 'branch' ? [...statement.arms.flatMap(arm => flatten([arm.body])), ...(statement.alternative ? flatten([statement.alternative]) : [])] : [])]);
}
for (const language of languages) test(`native parameter writes preserve exact Unicode-adjusted target/declaration spans ${language}`, async () => {
  // Module trivia stays source-only until comment ownership is implemented.
  // A non-BMP prefix independently checks the parser's UTF-16 source coordinates.
  const source = `${language === 'gdscript' ? '#' : '//'} 🧭 λ before identifiers\n${cases[language].find(item => item.id === 'browser-module')!.source}`;
  const headers = await analyzeNativeSourceSignatures(source, language);
  const body = await analyzeNativeLocalSourceBodies(source, language, { controlBodies: true });
  expect(headers.diagnostics).toEqual([]);
  for (const record of body.records) {
    expect(record.diagnostic).toBeUndefined();
    const signature = headers.signatures.find(signature => signature.start === record.owner.start)!;
    const writes = flatten(record.statements!).filter(statement => statement.kind === 'parameter-assignment');
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) {
      if (write.kind !== 'parameter-assignment') throw new Error('Unexpected statement');
      const parameter = signature.parameters[write.slot];
      expect(parameter.mutable).toBe(true); expect(write.nativeType).toBe(parameter.nativeType);
      expect(write.declaration).toEqual({ start: parameter.start, end: parameter.end });
      expect(source.slice(write.target.start, write.target.end)).toBe(parameter.name);
      expect(source.slice(write.declaration.start, write.declaration.end)).toBe(parameter.name);
      expect(write.target.start).toBeGreaterThan(write.declaration.end);
    }
  }
});
test('C++ nested shadow write targets match independent handwritten declaration spans', async () => {
  const fixture = cases.cpp.find(item => item.id === 'shadow')!;
  const report = await analyzeNativeLocalBindings(fixture.source, 'cpp');
  expect(report.diagnostics).toEqual([]);
  const targets = report.references.filter(reference => reference.access === 'write').map(reference => {
    const binding = report.bindings.find(binding => binding.id === reference.bindingId)!;
    return { start: reference.start, end: reference.end, name: binding.name, kind: binding.kind,
      ...(binding.kind === 'parameter' ? { slot: 0 } : {}), declaration: { start: binding.start, end: binding.end } };
  });
  expect(targets).toEqual(fixture.bindingTargets);
});
for (const language of languages) for (const fixture of cases[language].filter(item => !('mapped' in item) || item.mapped)) {
  test(`native parameter-write source/saved/generated ownership ${language}/${fixture.id}`, async () => {
    const { project } = await imported(language, fixture.id);
    expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
    expect(project.functions.map(fn => fn.name)).toEqual(fixture.functions);
    const result = emit(project);
    expect(result.files).toHaveLength(1);
    expect(normalizedNativeScalarSyntax(result.files[0].content, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
    for (const fn of project.functions) {
      const doc = project.documents[fn.id], header = definition(project, fn.id);
      expect(() => analyzeNativeScalarFunctionGraph(header.data, doc, language)).not.toThrow();
      const setters = doc.nodes.filter(node => node.data.kindId === 'parameter_set');
      expect(setters.length).toBeGreaterThan(0);
      for (const setter of setters) {
        const binding = setter.data.graphBinding!;
        expect(binding.kind).toBe('parameter_ref'); expect(binding.symbolId).toBe(fn.id); expect(binding.overloadId).toBe('o1');
        const slot = fn.overloads[0].parameters.find(parameter => parameter.id === binding.parameterId)!;
        expect(slot.label).toBe(setter.data.properties!.parameterName);
        expect(setter.data.inputs.find(port => port.id === 'val')!.type).toBe(slot.type);
        expect(result.sourceMap[setter.id]?.length).toBeGreaterThan(0);
        const at = setter.data.properties!.sourceTargetOrigin as { start: number; end: number };
        expect(fixture.source.slice(at.start, at.end)).toBe(slot.label);
      }
    }
    const withoutOrigins = structuredClone(project);
    for (const doc of Object.values(withoutOrigins.documents)) for (const node of doc.nodes) for (const key of ['sourceImport', 'sourceOrigin', 'sourceTargetOrigin', 'sourceDeclarationOrigin', 'sourceParameterOrigins', 'sourceValueOrigin']) delete node.data.properties?.[key];
    expect(emit(withoutOrigins).files[0].content).toBe(result.files[0].content);
  });
}
for (const language of languages) for (const id of ['plain', 'boolean', 'unit-write']) test(`native setter-only flat body reader ${language}/${id}`, async () => {
  const { project, fixture } = await imported(language, id, false);
  const fn = project.functions[0], analysis = analyzeNativeScalarFunctionGraph(definition(project, fn.id).data, project.documents[fn.id], language);
  expect(analysis.locals).toEqual([]); expect(analysis.statementIds!.length).toBeGreaterThan(0);
  expect(normalizedNativeScalarSyntax(emit(project).files[0].content, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
});
for (const language of languages) for (const fixture of cases[language].filter(item => 'mapped' in item && !item.mapped)) test(`native parameter-write source guard ${language}/${fixture.id}`, async () => {
  const preview = await previewNativeScalarSourceGraphs(fixture.source, language, options(language));
  expect(preview.snapshot).toBeUndefined(); expect(preview.diagnostics.length).toBeGreaterThan(0);
  if ('diagnostic' in fixture && fixture.diagnostic !== 'SIGNATURE') {
    const bodies = await analyzeNativeLocalSourceBodies(fixture.source, language, { controlBodies: true });
    expect(bodies.records[0].diagnostic?.code).toContain(fixture.diagnostic);
  }
});
const mutations: Record<string, (setter: GraphNode) => void> = {
  'foreign-function': setter => { setter.data.graphBinding!.symbolId = 'foreign'; },
  'foreign-overload': setter => { setter.data.graphBinding!.overloadId = 'foreign'; },
  'foreign-slot': setter => { setter.data.graphBinding!.parameterId = 'missing'; },
  'slot-mirror': setter => { setter.data.properties!.parameterId = 'parameter-2'; },
  'name-mirror': setter => { setter.data.properties!.parameterName = 'other'; },
  'native-type': setter => { setter.data.properties!.nativeType = 'bool'; },
  'readonly-mirror': setter => { setter.data.properties!.nativeMutable = false; },
  'inline-default': setter => { setter.data.inlineValues.val = 1; },
};
for (const language of languages) for (const [name, mutation] of Object.entries(mutations)) test(`saved native setter rejects ${language}/${name}`, async () => {
  const { project } = await imported(language, 'plain'), fn = project.functions[0], before = JSON.stringify(project);
  const changed = structuredClone(project), setter = changed.documents[fn.id].nodes.find(node => node.data.kindId === 'parameter_set')!;
  mutation(setter);
  const loaded = load(changed);
  expect(loaded.documents[fn.id].nodes.find(node => node.id === setter.id)!.data).toEqual(setter.data);
  expect(() => analyzeNativeScalarFunctionGraph(definition(loaded, fn.id).data, loaded.documents[fn.id], language)).toThrow();
  expect(analyzeProject(loaded).diagnostics.some(item => item.level === 'error')).toBe(true);
  expect(JSON.stringify(project)).toBe(before);
});
for (const language of languages) test(`native signature type edit retains Setter RHS and blocks/restores saved generation ${language}`, async () => {
  const { project } = await imported(language, 'plain'), fn = project.functions[0], header = definition(project, fn.id);
  const original = emit(project).files[0].content, edges = JSON.stringify(project.documents[fn.id].edges);
  const edited = transactNativeScalarSignature(project, header.id, editNativeScalarParameterType(header.data, 'parameter-0', 'bool'));
  const changed = load({ ...project, ...edited }), setter = changed.documents[fn.id].nodes.find(node => node.data.kindId === 'parameter_set')!;
  expect(setter.data.properties!.nativeType).toBe('bool'); expect(setter.data.inputs.find(port => port.id === 'val')!.type).toBe('data_boolean');
  expect(changed.documents[fn.id].edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle])).toEqual(project.documents[fn.id].edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle]));
  expect(analyzeProject(changed).diagnostics.some(item => item.level === 'error')).toBe(true);
  const restore = transactNativeScalarSignature(changed, header.id, editNativeScalarParameterType(definition(changed, fn.id).data, 'parameter-0', language === 'rust' ? 'i32' : 'int'));
  const recovered = load({ ...changed, ...restore });
  expect(emit(recovered).files[0].content).toBe(original); expect(JSON.stringify(recovered.documents[fn.id].edges)).toBe(edges);
});
for (const language of languages) test(`native signature edit coordinates existing parameter TypeRef Numeric/Bool and saved recovery ${language}`, async () => {
  for (const id of ['plain', 'boolean']) {
    const { project } = await imported(language, id), fn = project.functions[0], header = definition(project, fn.id);
    const parameter = fn.overloads[0].parameters[0];
    const nativeType = id === 'plain' ? 'bool' : language === 'rust' ? 'i32' : 'int';
    const withoutRef = transactNativeScalarSignature(project, header.id, editNativeScalarParameterType(header.data, parameter.id, nativeType));
    expect(withoutRef.functions[0].overloads[0].parameters[0].typeRef).toBeUndefined();
    parameter.typeRef = { kind: 'builtin', id: parameter.type };
    const before = JSON.stringify(project), original = emit(project).files[0].content;
    const doc = project.documents[fn.id], setter = doc.nodes.find(node => node.data.kindId === 'parameter_set')!;
    const rhs = doc.edges.find(edge => edge.target === setter.id && edge.targetHandle === 'val')!;
    const wires = doc.edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle]);
    const expressions = doc.nodes.filter(node => node.data.kindId?.startsWith('expr_'));
    const pinType = id === 'plain' ? 'data_boolean' : 'data_number';
    const transaction = transactNativeScalarSignature(project, header.id, editNativeScalarParameterType(header.data, parameter.id, nativeType));
    const changed = load({ ...project, ...transaction }), changedDoc = changed.documents[fn.id];
    expect(changed.functions[0].overloads[0].parameters[0]).toMatchObject({ type: pinType, typeRef: { kind: 'builtin', id: pinType } });
    for (const slot of changed.functions[0].overloads[0].parameters.slice(1)) expect(slot.typeRef).toBeUndefined();
    expect(changedDoc.nodes.find(node => node.id === setter.id)!.data.inputs.find(port => port.id === 'val')!.type).toBe(pinType);
    expect(changedDoc.edges.find(edge => edge.id === rhs.id)).toMatchObject({ source: rhs.source, sourceHandle: rhs.sourceHandle, target: rhs.target, targetHandle: rhs.targetHandle });
    expect(changedDoc.edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle])).toEqual(wires);
    expect(changedDoc.nodes.filter(node => node.data.kindId?.startsWith('expr_'))).toEqual(expressions);
    expect(() => analyzeNativeScalarFunctionGraph(definition(changed, fn.id).data, changedDoc, language)).toThrow();
    expect(analyzeProject(changed).diagnostics.some(item => item.level === 'error')).toBe(true);
    expect(JSON.stringify(project)).toBe(before);
    const restored = transactNativeScalarSignature(changed, header.id, header.data), recovered = load({ ...changed, ...restored });
    expect(recovered.functions[0].overloads[0].parameters[0]).toMatchObject({ type: parameter.type, typeRef: { kind: 'builtin', id: parameter.type } });
    for (const slot of recovered.functions[0].overloads[0].parameters.slice(1)) expect(slot.typeRef).toBeUndefined();
    expect(recovered.documents[fn.id].edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle])).toEqual(wires);
    expect(analyzeProject(recovered).diagnostics.filter(item => item.level === 'error')).toEqual([]);
    expect(emit(recovered).files[0].content).toBe(original);
  }
});
for (const language of ['cpp', 'rust'] as const) test(`native parameter readonly edit remains saved and recoverable ${language}`, async () => {
  const { project } = await imported(language, 'plain'), fn = project.functions[0], header = definition(project, fn.id), original = emit(project).files[0].content;
  const edit = transactNativeScalarSignature(project, header.id, editNativeScalarParameterMutability(header.data, 'parameter-0', false));
  const changed = load({ ...project, ...edit });
  expect(changed.documents[fn.id].nodes.find(node => node.data.kindId === 'parameter_set')!.data.properties!.nativeMutable).toBe(false);
  expect(analyzeProject(changed).diagnostics.some(item => item.level === 'error')).toBe(true);
  const restore = transactNativeScalarSignature(changed, header.id, editNativeScalarParameterMutability(definition(changed, fn.id).data, 'parameter-0', true));
  expect(emit(load({ ...changed, ...restore })).files[0].content).toBe(original);
});
for (const language of ['cpp', 'rust'] as const) test(`native same-spelling local cannot be forged into parameter target ${language}`, async () => {
  const { project } = await imported(language, 'shadow'), fn = project.functions[0], doc = project.documents[fn.id];
  const parameterSetter = doc.nodes.find(node => node.data.kindId === 'parameter_set')!;
  const localSetter = doc.nodes.find(node => node.data.kindId === 'variable_set' && node.data.properties?.variableName === 'input')!;
  localSetter.data = { ...structuredClone(parameterSetter.data), properties: { ...parameterSetter.data.properties } };
  const loaded = load(project);
  expect(() => analyzeNativeScalarFunctionGraph(definition(loaded, fn.id).data, loaded.documents[fn.id], language)).toThrow('PARAMETER_ASSIGNMENT_OWNER');
});
for (const language of languages) for (const role of ['function', 'overload', 'port']) test(`saved native setter rejects forged Entry ${language}/${role}`, async () => {
  const { project } = await imported(language, 'plain'), fn = project.functions[0], entry = project.documents[fn.id].nodes.find(node => node.data.kindId === 'function_entry')!;
  if (role === 'function') entry.data.graphBinding!.symbolId = 'foreign';
  else if (role === 'overload') entry.data.graphBinding!.overloadId = 'foreign';
  else entry.data.outputs.find(port => port.id === 'parameter-0')!.type = 'data_boolean';
  const loaded = load(project);
  expect(() => analyzeNativeScalarFunctionGraph(definition(loaded, fn.id).data, loaded.documents[fn.id], language)).toThrow('ENTRY');
});
for (const language of languages) test(`native signature transaction refuses foreign Setter ownership atomically ${language}`, async () => {
  const { project } = await imported(language, 'plain'), fn = project.functions[0], header = definition(project, fn.id);
  project.documents[fn.id].nodes.find(node => node.data.kindId === 'parameter_set')!.data.graphBinding!.overloadId = 'foreign';
  const before = JSON.stringify(project);
  expect(() => transactNativeScalarSignature(project, header.id, editNativeScalarParameterType(header.data, 'parameter-0', 'bool'))).toThrow('PARAMETER_ASSIGNMENT_OWNER');
  expect(JSON.stringify(project)).toBe(before);
});
for (const language of languages) test(`native draft Setter retains disconnected RHS through signature edits ${language}`, async () => {
  const { project } = await imported(language, 'boolean'), fn = project.functions[0], header = definition(project, fn.id);
  const original = emit(project).files[0].content, draft = structuredClone(project), doc = draft.documents[fn.id];
  const setter = doc.nodes.find(node => node.data.kindId === 'parameter_set')!;
  // The authored RHS is another actual Entry slot; disconnecting it leaves
  // neither a hidden value nor an orphan expression to confuse ownership.
  const originalValue = doc.edges.find(edge => edge.target === setter.id && edge.targetHandle === 'val')!;
  expect(originalValue.source).toBe(doc.nodes.find(node => node.data.kindId === 'function_entry')!.id);
  doc.edges = doc.edges.filter(edge => edge.id !== originalValue.id);
  const wireShape = doc.edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle]);
  const typed = transactNativeScalarSignature(draft, header.id, editNativeScalarParameterType(header.data, 'parameter-0', language === 'rust' ? 'i32' : 'int'));
  let changed = load({ ...draft, ...typed });
  let currentSetter = changed.documents[fn.id].nodes.find(node => node.id === setter.id)!;
  expect(currentSetter.data.properties!.nativeType).toBe(language === 'rust' ? 'i32' : 'int');
  expect(currentSetter.data.inputs.find(port => port.id === 'val')!.type).toBe('data_number');
  expect(currentSetter.data.inlineValues).toEqual({});
  expect(changed.documents[fn.id].edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle])).toEqual(wireShape);
  expect(() => analyzeNativeScalarFunctionGraph(definition(changed, fn.id).data, changed.documents[fn.id], language)).toThrow('PARAMETER_ASSIGNMENT_PORTS');
  if (language !== 'gdscript') {
    const readonly = transactNativeScalarSignature(changed, header.id, editNativeScalarParameterMutability(definition(changed, fn.id).data, 'parameter-0', false));
    changed = load({ ...changed, ...readonly });
    currentSetter = changed.documents[fn.id].nodes.find(node => node.id === setter.id)!;
    expect(currentSetter.data.properties!.nativeMutable).toBe(false);
    expect(changed.documents[fn.id].edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle])).toEqual(wireShape);
  }
  const restored = transactNativeScalarSignature(changed, header.id, header.data);
  const savedDraft = load({ ...changed, ...restored });
  expect(analyzeProject(savedDraft).diagnostics.some(item => item.level === 'error')).toBe(true);
  expect(() => analyzeNativeScalarFunctionGraph(definition(savedDraft, fn.id).data, savedDraft.documents[fn.id], language)).toThrow('PARAMETER_ASSIGNMENT_PORTS');
  expect(savedDraft.documents[fn.id].nodes.find(node => node.id === setter.id)!.data.inlineValues).toEqual({});
  savedDraft.documents[fn.id].edges.push(originalValue);
  const recovered = load(savedDraft);
  expect(analyzeProject(recovered).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  expect(emit(recovered).files[0].content).toBe(original);
});
for (const language of languages) test(`native inferred initializer cannot partially update parameter write dependencies ${language}`, async () => {
  const { project } = await imported(language, 'inferred-write'), fn = project.functions[0], doc = project.documents[fn.id];
  const declaration = doc.nodes.find(node => node.data.kindId === 'var_define')!;
  const initializerEdge = doc.edges.find(edge => edge.target === declaration.id && edge.targetHandle === 'value')!;
  const literal = doc.nodes.find(node => node.id === initializerEdge.source)!;
  const originalPayload = literal.data.properties!.payload as string, original = emit(project).files[0].content;
  const edited = transactNativeScalarExpressionProperty(project, literal.id, 'payload', 'true');
  expect(edited.diagnostics.length).toBeGreaterThan(0);
  const changed = load({ ...project, ...edited });
  expect(changed.documents[fn.id].nodes.find(node => node.id === literal.id)!.data.properties!.payload).toBe('true');
  expect(changed.variables).toEqual(project.variables);
  for (const node of doc.nodes.filter(node => node.data.kindId === 'var_define' || node.data.kindId === 'variable_get' || node.data.kindId === 'parameter_set')) {
    expect(changed.documents[fn.id].nodes.find(other => other.id === node.id)!.data).toEqual(node.data);
  }
  expect(changed.documents[fn.id].edges).toEqual(doc.edges);
  expect(analyzeProject(changed).diagnostics.some(item => item.level === 'error')).toBe(true);
  const restored = transactNativeScalarExpressionProperty(changed, literal.id, 'payload', originalPayload);
  expect(restored.diagnostics).toEqual([]);
  expect(emit(load({ ...changed, ...restored })).files[0].content).toBe(original);
});
