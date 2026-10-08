import { expect, test } from 'bun:test';
import { analyzeProject, normalizeProjectSnapshot, transactCSharpScalarLocal, transactCSharpScalarSignature, transactCSharpScalarExpressionProperty, type ProjectSnapshot } from '@vvs/graph-types';
import { reviewCSharpImportGraph, acceptSourceImportReview } from '../../../../packages/source-import/src/validation';
import { configureCSharpTestRuntime } from '../../../../packages/source-import/test/csharpRuntime';
import { CSHARP_BOOLEAN_BINDING_CASES } from '../../../../packages/source-import/test/csharpBooleanBindingCases';
import { emitProjectLikeCodePanel } from './emitProjectCode';
configureCSharpTestRuntime();

async function browserProject() {
  const spec = CSHARP_BOOLEAN_BINDING_CASES.find(spec => spec.id === 'browser-module')!;
  const review = await reviewCSharpImportGraph(spec.source, 'BooleanBindings.cs');
  expect(review.diagnostics).toEqual([]);
  return acceptSourceImportReview(review, spec.source, 'BooleanBindings.cs', false, 'library');
}
function loaded(project: ProjectSnapshot) { return normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!; }
const wires = (project: ProjectSnapshot) => Object.values(project.documents).flatMap(doc => doc.edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle]));

for (const spec of CSHARP_BOOLEAN_BINDING_CASES.filter(spec => spec.valid && spec.supported !== false)) test(`C# Boolean bindings actual Code panel and provenance-free save: ${spec.id}`, async () => {
  const review = await reviewCSharpImportGraph(spec.source, 'BooleanBindings.cs');
  expect(review.diagnostics).toEqual([]);
  const project = await acceptSourceImportReview(review, spec.source, 'BooleanBindings.cs', false, 'library');
  const output = emitProjectLikeCodePanel(project), source = output.files.map(file => file.content).join('\n');
  expect(source).not.toContain('(x)'); expect(source).not.toContain('null');
  for (const name of spec.functions) expect(source).toContain(`${name}(`);
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) {
    if (!['function_implement', 'var_define', 'variable_set', 'parameter_set', 'csharp_scope', 'csharp_declaration_group', 'flow_branch', 'flow_return'].includes(String(node.data.kindId)) && !node.data.kindId?.startsWith('expr_native')) continue;
    expect(output.sourceMap[node.id]?.length, node.id).toBeGreaterThan(0);
    for (const span of output.sourceMap[node.id]) { expect(span.startLine).toBeGreaterThan(0); expect(span.endLine).toBeGreaterThanOrEqual(span.startLine); expect(span.startCol).toBeGreaterThan(0); }
  }
  const withoutOrigins = structuredClone(project);
  for (const doc of Object.values(withoutOrigins.documents)) for (const node of doc.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(loaded(withoutOrigins)).files).toEqual(output.files);
});

test('C# Boolean authored readonly and incompatible local type drafts block the Code panel until repaired', async () => {
  const project = await browserProject(), before = emitProjectLikeCodePanel(project).files;
  const enabled = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'var_define' && node.data.properties?.name === 'enabled')!;
  const inferred = { ...project, ...transactCSharpScalarLocal(project, enabled.id, { style: 'csharp-var' }) };
  expect(emitProjectLikeCodePanel(inferred).files[0].content).toContain('var enabled = true;');
  const readonly = { ...inferred, ...transactCSharpScalarLocal(inferred, enabled.id, { style: 'csharp-const' }) };
  expect(readonly.variables.find(variable => variable.name === 'enabled')!.flags!.readonly).toBe(true);
  const readonlyReloaded = loaded(readonly);
  expect(() => emitProjectLikeCodePanel(readonlyReloaded)).toThrow();
  const recovered = { ...readonlyReloaded, ...transactCSharpScalarLocal(readonlyReloaded, enabled.id, { style: 'csharp-typed', nativeType: 'bool' }) };
  expect(emitProjectLikeCodePanel(recovered).files).toEqual(before);
  const invalid = { ...recovered, ...transactCSharpScalarLocal(recovered, enabled.id, { nativeType: 'int' }) };
  const invalidReloaded = loaded(invalid);
  expect(invalidReloaded.documents[project.functions[0].id].nodes.find(node => node.id === enabled.id)!.data.properties!.nativeType).toBe('int');
  expect(() => emitProjectLikeCodePanel(invalidReloaded)).toThrow();
  const repaired = { ...invalidReloaded, ...transactCSharpScalarLocal(invalidReloaded, enabled.id, { nativeType: 'bool' }) };
  expect(emitProjectLikeCodePanel(repaired).files).toEqual(before); expect(wires(repaired)).toEqual(wires(project));
});

test('C# Boolean signature mismatch is authored, saved, diagnosed and reversible without rewriting arithmetic', async () => {
  const project = await browserProject(), before = emitProjectLikeCodePanel(project).files;
  const fn = project.functions.find(fn => fn.name === 'Compose')!, definition = project.documents['main-graph'].nodes.find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn.id)!;
  const edited = structuredClone(definition.data), parameters = edited.properties!.nativeParameters as { id: string; nativeType: string }[];
  parameters.find(parameter => parameter.nativeType === 'int')!.nativeType = 'bool';
  const invalid = { ...project, ...transactCSharpScalarSignature(project, definition.id, edited) }, reloaded = loaded(invalid);
  expect(reloaded.functions.find(item => item.id === fn.id)!.overloads[0].parameters[0].type).toBe('data_boolean');
  expect(analyzeProject(reloaded).diagnostics.some(item => item.level === 'error')).toBe(true);
  expect(() => emitProjectLikeCodePanel(reloaded)).toThrow();
  const recovery = structuredClone(reloaded.documents['main-graph'].nodes.find(node => node.id === definition.id)!.data);
  (recovery.properties!.nativeParameters as { id: string; nativeType: string }[])[0].nativeType = 'int';
  const repaired = { ...reloaded, ...transactCSharpScalarSignature(reloaded, definition.id, recovery) };
  expect(emitProjectLikeCodePanel(repaired).files).toEqual(before); expect(wires(repaired)).toEqual(wires(project));
});

test('C# Code panel literal type editing derives both var bindings only when the token is valid', async () => {
  const project = await browserProject(), before = emitProjectLikeCodePanel(project).files, fn = project.functions.find(fn => fn.name === 'Change')!;
  const literal = project.documents[fn.id].nodes.find(node => node.data.kindId === 'expr_native_literal')!;
  const domainDraft = { ...project, ...transactCSharpScalarExpressionProperty(project, literal.id, 'nativeDomain', 'csharp-integer') };
  expect(() => emitProjectLikeCodePanel(loaded(domainDraft))).toThrow();
  expect(domainDraft.variables.filter(variable => variable.graphTabId === fn.id).map(variable => variable.type)).toEqual(['data_boolean', 'data_boolean']);
  const integer = { ...domainDraft, ...transactCSharpScalarExpressionProperty(loaded(domainDraft), literal.id, 'payload', '1') };
  expect(integer.variables.filter(variable => variable.graphTabId === fn.id).map(variable => variable.type)).toEqual(['data_number', 'data_number']);
  expect(emitProjectLikeCodePanel(integer).files[0].content).toContain('var first = 1;');
  expect(emitProjectLikeCodePanel(loaded(integer)).files).toEqual(emitProjectLikeCodePanel(integer).files);
  const boolDraft = { ...integer, ...transactCSharpScalarExpressionProperty(integer, literal.id, 'nativeDomain', 'csharp-bool') };
  expect(() => emitProjectLikeCodePanel(loaded(boolDraft))).toThrow();
  const boolean = { ...boolDraft, ...transactCSharpScalarExpressionProperty(loaded(boolDraft), literal.id, 'payload', 'true') };
  expect(emitProjectLikeCodePanel(boolean).files).toEqual(before); expect(wires(boolean)).toEqual(wires(project));
});
