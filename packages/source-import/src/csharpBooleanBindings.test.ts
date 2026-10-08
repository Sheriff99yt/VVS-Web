import { expect, test } from 'bun:test';
import { configureCSharpTestRuntime } from '../test/csharpRuntime';
import { CSHARP_BOOLEAN_BINDING_CASES } from '../test/csharpBooleanBindingCases';
import { analyzeCSharpIntegralBindings } from './csharpBindings';
import { reviewCSharpImportGraph, acceptSourceImportReview, reviewSourceReimport, acceptSourceReimport } from './validation';
import { analyzeProject, nativeSignature, inferCSharpLinearLocals, normalizeProjectSnapshot } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
configureCSharpTestRuntime();

for (const spec of CSHARP_BOOLEAN_BINDING_CASES) test(`C# Boolean bindings source admission: ${spec.id}`, async () => {
  const bindings = await analyzeCSharpIntegralBindings(spec.source);
  if (spec.valid && spec.supported !== false || spec.analysisOnly) {
    expect(bindings.diagnostics).toEqual([]);
    expect(bindings.scope).toBe('predefined-scalar-method-bindings');
    for (const reference of bindings.references) {
      expect(bindings.bindings.some(binding => binding.id === reference.bindingId)).toBe(true);
      expect(spec.source.slice(reference.start, reference.end).replace(/^@/, '')).toBe(bindings.bindings.find(binding => binding.id === reference.bindingId)!.name);
    }
  } else expect(bindings.diagnostics.length).toBeGreaterThan(0);
  const review = await reviewCSharpImportGraph(spec.source, 'BooleanBindings.cs');
  if (!spec.valid || spec.supported === false) {
    expect(review.diagnostics.length).toBeGreaterThan(0); expect(review.snapshot).toBeUndefined(); return;
  }
  expect(review.diagnostics).toEqual([]);
  const project = await acceptSourceImportReview(review, spec.source, 'BooleanBindings.cs', false, 'library');
  expect(project.functions.map(fn => fn.name)).toEqual(spec.functions);
  expect(analyzeProject(project).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const before = transpileProject({ ...project, projectEvents: project.events }).files;
  const withoutOrigins = structuredClone(project);
  for (const doc of Object.values(withoutOrigins.documents)) for (const node of doc.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  const provenanceFree = normalizeProjectSnapshot(JSON.parse(JSON.stringify(withoutOrigins)))!;
  expect(transpileProject({ ...provenanceFree, projectEvents: provenanceFree.events }).files).toEqual(before);
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  const reimport = await reviewSourceReimport(loaded, spec.source, 'BooleanBindings.cs');
  expect(reimport.diagnostics).toEqual([]);
  expect(acceptSourceReimport(reimport, loaded, spec.source)).toEqual(loaded);
});

test('C# Boolean binding facts keep readonly constants separate from mutable runtime reads', async () => {
  const spec = CSHARP_BOOLEAN_BINDING_CASES.find(spec => spec.id === 'browser-module')!;
  const report = await analyzeCSharpIntegralBindings(spec.source);
  expect(report.bindings.find(binding => binding.name === 'yes')?.fact).toEqual({ type: 'bool', constant: true });
  expect(report.bindings.find(binding => binding.name === 'enabled')?.fact).toEqual({ type: 'bool' });
  expect(report.bindings.filter(binding => binding.name === 'step').map(binding => binding.id).length).toBe(2);
  expect(new Set(report.bindings.filter(binding => binding.name === 'step').map(binding => binding.scopeId)).size).toBe(2);
  const review = await reviewCSharpImportGraph(spec.source, 'BooleanBindings.cs');
  const project = review.snapshot!, fn = project.functions[0], doc = project.documents[fn.id];
  const definition = project.documents['main-graph'].nodes.find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn.id)!;
  const entry = doc.nodes.find(node => node.data.kindId === 'function_entry')!;
  const flow = inferCSharpLinearLocals(doc, nativeSignature(definition.data)!, entry.id);
  const joined = project.variables.find(variable => variable.name === 'joined')!;
  expect(flow.bindings.get(joined.id)?.initialized).toBe(true);
  for (const mutate of [
    (candidate: typeof project) => { const setter = candidate.documents[fn.id].nodes.find(node => node.data.kindId === 'parameter_set' && node.data.properties?.parameterName === 'flag')!; setter.data.graphBinding!.parameterId = 'foreign'; },
    (candidate: typeof project) => { const get = candidate.documents[fn.id].nodes.find(node => node.data.kindId === 'variable_get' && node.data.properties?.variableName === 'enabled')!; get.data.outputs[0].type = 'data_number'; },
  ]) {
    const candidate = structuredClone(project); mutate(candidate);
    expect(() => transpileProject({ ...candidate, projectEvents: candidate.events })).toThrow();
  }
});
