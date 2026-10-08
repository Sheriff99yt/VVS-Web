import { expect, test } from 'bun:test';
import { analyzeProject, normalizeProjectSnapshot, transactFunctionCall, type ProjectSnapshot } from '@vvs/graph-types';
import fixtures from '../../../../packages/source-import/test/direct-call-evaluation-cases.json';
import { previewJavaScriptImport } from '../../../../packages/source-import/src/parser';
import { previewPythonImport } from '../../../../packages/source-import/src/python';
import { previewGoImport } from '../../../../packages/source-import/src/go';
import { configureGoTestRuntime } from '../../../../packages/source-import/test/goRuntime';
import { reviewSourceImportGraph, acceptSourceImportReview, reviewSourceReimport, acceptSourceReimport, normalizedImportSyntax } from '../../../../packages/source-import/src/validation';
import { normalizedPythonSyntax } from '../../../../packages/source-import/src/python';
import { normalizedGoSyntax } from '../../../../packages/source-import/src/go';
import { emitProjectLikeCodePanel } from './emitProjectCode';
import { transpileGraph } from '@vvs/transpiler';
configureGoTestRuntime();

test('direct call body preview preserves authored Go native parameter signatures and reload', async () => {
  const fixture = fixtures.go[0], fileName = 'Calls.go', preview = await previewGoImport(fixture.source);
  const region = preview.regions.find(region => region.kind === 'candidate')!;
  const review = reviewSourceImportGraph(preview, region, fileName, false, 'library');
  expect(review.diagnostics).toEqual([]);
  const project = await acceptSourceImportReview(review, fixture.source, fileName, false, 'library');
  const fn = project.functions.find(fn => fn.name === 'compose')!, tab = fn.overloads[0].graphTabId ?? fn.id;
  const emit = (project: ProjectSnapshot) => {
    const body = project.documents[tab];
    return transpileGraph({ ...project, projectEvents: project.events, nodes: body.nodes, edges: body.edges, tabId: tab, targetLanguage: 'go', moduleName: project.projectDetails.moduleName });
  };
  const result = emit(project), code = result.files[0].content;
  expect(code).toStartWith('func compose(input int, flag bool) bool {');
  expect(code).not.toContain('float64');
  const definition = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === fn.id)!;
  expect(result.sourceMap[definition.id]?.length).toBeGreaterThan(0);
  const full = emitProjectLikeCodePanel(project).files[0].content;
  expect(normalizedGoSyntax(full.slice(0, full.indexOf('func compose(')) + code)).toBe(normalizedGoSyntax(full));
  expect(emit(loaded(project)).files[0].content).toBe(code);
});

const loaded = (project: ProjectSnapshot) => normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
const normalizers = { javascript: normalizedImportSyntax, python: normalizedPythonSyntax, go: normalizedGoSyntax };
const previews = { javascript: previewJavaScriptImport, python: previewPythonImport, go: previewGoImport };

for (const language of ['javascript', 'python', 'go'] as const) for (const fixture of fixtures[language]) test(`direct call evaluation Code panel ${language}/${fixture.id}`, async () => {
  const fileName = `Calls.${{ javascript: 'js', python: 'py', go: 'go' }[language]}`;
  const preview = await previews[language](fixture.source);
  expect(preview.diagnostics).toEqual([]);
  const region = preview.regions.find(region => region.kind === 'candidate' && region.start === 0 && region.end === fixture.source.length && region.proposedKind === 'function-file');
  expect(region).toBeDefined();
  const review = reviewSourceImportGraph(preview, region!, fileName, false, 'library');
  expect(review.diagnostics).toEqual([]);
  const project = await acceptSourceImportReview(review, fixture.source, fileName, false, 'library');
  expect(project.functions.map(fn => fn.name)).toEqual(fixture.functions);
  const result = emitProjectLikeCodePanel(project);
  expect(result.files).toHaveLength(1);
  expect(normalizers[language](result.files[0].content)).toBe(normalizers[language](fixture.source));
  expect(result.files[0].content).toBe(review.generated);
  const calls = Object.values(project.documents).flatMap(doc => doc.nodes.filter(node => node.data.kindId === 'vvs.project.call_function').map(node => ({ node, doc })));
  expect(calls.length).toBeGreaterThan(1);
  for (const { node, doc } of calls) {
    expect(result.sourceMap[node.id]?.length, node.id).toBeGreaterThan(0);
    expect(node.data.properties?.callPlacement).toMatch(/^(expression|statement)$/);
    if (node.data.properties?.callPlacement === 'expression') {
      expect([...node.data.inputs, ...node.data.outputs].some(pin => pin.type === 'execution')).toBe(false);
      expect(doc.edges.filter(edge => edge.source === node.id)).toHaveLength(1);
    }
  }
  // Unknown native return values must remain unknown rather than fabricated
  // scalar facts, including operand-returning JS/Python conditional operators.
  if (language !== 'go') for (const { node } of calls) expect(node.data.outputs.filter(pin => pin.type !== 'execution').map(pin => pin.type)).toEqual(['data_any']);
  const saved = loaded(project);
  expect(saved.documents).toEqual(project.documents);
  const noProvenance = structuredClone(saved);
  for (const doc of Object.values(noProvenance.documents)) for (const node of doc.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  expect(emitProjectLikeCodePanel(loaded(noProvenance)).files).toEqual(result.files);
  const unchanged = await reviewSourceReimport(saved, fixture.source, fileName);
  expect(unchanged.diagnostics).toEqual([]);
  expect(acceptSourceReimport(unchanged, saved, fixture.source)).toEqual(saved);
  for (const mutation of ['eager', 'shared', 'missing-target'] as const) {
    const invalid = structuredClone(saved);
    const doc = Object.values(invalid.documents).find(doc => doc.nodes.some(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement === 'expression'))!;
    const call = doc.nodes.find(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement === 'expression')!;
    if (mutation === 'eager') call.data.properties!.callPlacement = 'statement';
    else if (mutation === 'shared') { const edge = doc.edges.find(edge => edge.source === call.id)!; doc.edges.push({ ...edge, id: edge.id + '-shared' }); }
    else { call.data.graphBinding!.symbolId = 'missing-call-target'; call.data.properties!.functionId = 'missing-call-target'; }
    expect(analyzeProject(loaded(invalid)).diagnostics.some(item => item.level === 'error'), mutation).toBe(true);
    expect(() => emitProjectLikeCodePanel(loaded(invalid)), mutation).toThrow();
  }
  const expressionCall = calls.find(item => item.node.data.properties?.callPlacement === 'expression')!.node;
  const draft = { ...saved, ...transactFunctionCall(saved, expressionCall.id, { placement: 'statement' }) };
  expect(Object.values(draft.documents).flatMap(doc => doc.edges)).toEqual(Object.values(saved.documents).flatMap(doc => doc.edges));
  expect(() => emitProjectLikeCodePanel(loaded(draft))).toThrow();
  const recovered = { ...loaded(draft), ...transactFunctionCall(loaded(draft), expressionCall.id, { placement: 'expression' }) };
  expect(emitProjectLikeCodePanel(recovered).files).toEqual(result.files);
  expect(recovered.documents).toEqual(saved.documents);
});

for (const language of ['javascript', 'python'] as const) test(`direct call evaluation Code panel ${language} rejects fabricated conditional scalar results after reload`, async () => {
  const fixture = fixtures[language].find(fixture => fixture.id === 'composed-occurrences')!;
  const fileName = `Calls.${language === 'javascript' ? 'js' : 'py'}`;
  const preview = await previews[language](fixture.source);
  expect(preview.diagnostics).toEqual([]);
  const region = preview.regions.find(region => region.kind === 'candidate' && region.start === 0 && region.end === fixture.source.length && region.proposedKind === 'function-file');
  expect(region).toBeDefined();
  const review = reviewSourceImportGraph(preview, region!, fileName, false, 'library');
  expect(review.diagnostics).toEqual([]);
  const project = await acceptSourceImportReview(review, fixture.source, fileName, false, 'library');
  const baseline = emitProjectLikeCodePanel(project);
  const conditional = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'expr_native_operator'
    && node.data.properties?.operator === (language === 'javascript' ? '&&' : 'and'))!;
  expect(conditional).toBeDefined();
  expect(conditional.data.properties?.nativeDomain).toBe('unknown');
  expect(conditional.data.outputs.map(pin => pin.type)).toEqual(['data_any']);
  const original = structuredClone(conditional.data);
  const invalid = structuredClone(project);
  const authored = Object.values(invalid.documents).flatMap(doc => doc.nodes).find(node => node.id === conditional.id)!;
  authored.data.properties!.nativeDomain = 'number';
  authored.data.outputs[0].type = 'data_number';
  const reloaded = loaded(invalid);
  const retained = Object.values(reloaded.documents).flatMap(doc => doc.nodes).find(node => node.id === conditional.id)!;
  expect(retained.data).toEqual(authored.data);
  expect(Object.values(reloaded.documents).flatMap(doc => doc.edges)).toEqual(Object.values(project.documents).flatMap(doc => doc.edges));
  expect(analyzeProject(reloaded).diagnostics.some(item => item.level === 'error')).toBe(true);
  expect(() => emitProjectLikeCodePanel(reloaded)).toThrow();
  retained.data = original;
  expect(emitProjectLikeCodePanel(loaded(reloaded)).files).toEqual(baseline.files);
});
