import { expect, test } from 'bun:test';
import { configureCSharpTestRuntime } from '../test/csharpRuntime';
import { CSHARP_BRANCH_GRAPH_CASES } from '../test/csharpBranchGraphCases';
import { reviewCSharpImportGraph, acceptSourceImportReview, validateImportSnapshot, reviewSourceReimport, acceptSourceReimport } from './validation';
import { transpileProject } from '@vvs/transpiler';
import { normalizeProjectSnapshot, inferCSharpLocalForEdit, nativeSignature } from '@vvs/graph-types';
import { normalizedCSharpSyntax } from './csharpSyntax';
configureCSharpTestRuntime();
for (const fixture of CSHARP_BRANCH_GRAPH_CASES) test(`visible native branch admission and saved lifecycle: ${fixture.id}`, async () => {
  const review = await reviewCSharpImportGraph(fixture.source, 'Branches.cs');
  expect(review.diagnostics).toEqual([]); expect(review.snapshot).toBeDefined();
  const snapshot = await acceptSourceImportReview(review, fixture.source, 'Branches.cs', false, 'library');
  expect(normalizedCSharpSyntax(review.generated)).toBe(normalizedCSharpSyntax(fixture.source));
  const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(snapshot)))!;
  expect(validateImportSnapshot(loaded, fixture.source).generated).toBe(review.generated);
  const incoming = await reviewSourceReimport(loaded, fixture.source, 'Branches.cs');
  expect(incoming.diagnostics).toEqual([]); expect(acceptSourceReimport(incoming, loaded, fixture.source)).toEqual(loaded);
  for (const doc of Object.values(loaded.documents)) for (const node of doc.nodes) delete node.data.properties?.sourceOrigin;
  expect(transpileProject({ ...loaded, projectEvents: loaded.events }).files[0].content).toBe(review.generated);
});
test('saved branch rewiring cannot leak assignments, foreign scopes or hidden conditions', async () => {
  const source = CSHARP_BRANCH_GRAPH_CASES.find(spec => spec.id.endsWith('both-assign'))!.source;
  const review = await reviewCSharpImportGraph(source, 'Branches.cs');
  expect(review.diagnostics).toEqual([]);
  const snapshot = review.snapshot!;
  for (const mutate of ['else-edge', 'condition-pin', 'hidden-condition', 'duplicate-arm', 'orphan-return'] as const) {
    const broken = structuredClone(snapshot), doc = broken.documents[broken.functions[0].id];
    const branch = doc.nodes.find(node => node.data.kindId === 'flow_branch')!;
    if (mutate === 'else-edge') doc.edges = doc.edges.filter(edge => edge.source !== branch.id || edge.sourceHandle !== 'false_exec');
    if (mutate === 'condition-pin') branch.data.inputs.find(pin => pin.id === 'condition')!.type = 'data_number';
    if (mutate === 'hidden-condition') branch.data.inlineValues.condition = true;
    if (mutate === 'duplicate-arm') { const yes = doc.edges.find(edge => edge.source === branch.id && edge.sourceHandle === 'true_exec')!; const no = doc.edges.find(edge => edge.source === branch.id && edge.sourceHandle === 'false_exec')!; no.target = yes.target; }
    if (mutate === 'orphan-return') doc.edges = doc.edges.filter(edge => edge.target !== doc.nodes.find(node => node.data.kindId === 'flow_return')!.id);
    expect(() => validateImportSnapshot(broken, source), mutate).toThrow();
  }
});
test('native invalid joins and unsupported unreachable source remain atomic', async () => {
  for (const body of ['int Value; if (Input > 0) Value = Input; return Value;', 'int Value; if (Input > 0) Value = Input; else Value++; return Value;', 'if (Input > 0) { int Inner = Input; } return Inner;', 'if (Input > 0) return Input; else return 0; int Dead;', 'if (Input) return Input; else return 0;']) {
    const review = await reviewCSharpImportGraph(`class Branches { public static int Test(int Input) { ${body} } }`, 'Branches.cs');
    expect(review.snapshot).toBeUndefined(); expect(review.diagnostics.length).toBeGreaterThan(0);
  }
});

test('branch-local inspector inference and saved scope corruption remain native', async () => {
  const fixture = CSHARP_BRANCH_GRAPH_CASES.find(spec => spec.id.endsWith('sibling-branch-locals'))!;
  const review = await reviewCSharpImportGraph(fixture.source, 'Branches.cs');
  expect(review.diagnostics).toEqual([]);
  const snapshot = review.snapshot!, doc = snapshot.documents[snapshot.functions[0].id];
  const definition = snapshot.documents['main-graph'].nodes.find(node => node.data.kindId === 'function_implement')!;
  const entry = doc.nodes.find(node => node.data.kindId === 'function_entry')!;
  for (const declaration of doc.nodes.filter(node => node.data.kindId === 'var_define')) {
    expect(inferCSharpLocalForEdit(doc, nativeSignature(definition.data)!, entry.id, declaration.id).type).toBe('int');
  }
  const broken = structuredClone(snapshot), body = broken.documents[broken.functions[0].id];
  const siblings = body.nodes.filter(node => node.data.kindId === 'var_define' && node.data.properties?.name === 'Same');
  siblings[1].data.properties!.scopeOwnerId = siblings[0].data.properties!.scopeOwnerId;
  expect(() => validateImportSnapshot(broken, fixture.source)).toThrow();
});
test('saved branch return types are checked on every arm and dead paths retain native type errors', async () => {
  const source = 'class Branches { public static int Test(int Input) { if (Input > 0) return Input; else return 0; } }';
  const review = await reviewCSharpImportGraph(source, 'Branches.cs');
  expect(review.diagnostics).toEqual([]);
  const broken = structuredClone(review.snapshot!), body = broken.documents[broken.functions[0].id];
  const zero = body.nodes.find(node => node.data.kindId === 'expr_native_literal')!;
  zero.data.properties!.payload = '2147483648U';
  expect(() => validateImportSnapshot(broken, source)).toThrow();
  const dead = await reviewCSharpImportGraph('class Branches { public static int Test(int Input) { if (false) { byte Value = 256; return Value; } else return Input; } }', 'Branches.cs');
  expect(dead.snapshot).toBeUndefined(); expect(dead.diagnostics.length).toBeGreaterThan(0);
});
