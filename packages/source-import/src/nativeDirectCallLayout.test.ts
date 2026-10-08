import { expect, test } from 'bun:test';
import { normalizeProjectSnapshot } from '@vvs/graph-types';
import { transpileProject } from '@vvs/transpiler';
import cases from '../test/native-direct-call-cases.json';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { previewNativeScalarSourceGraphs } from './nativeScalarSourceGraphs';
import { normalizedNativeScalarSyntax } from './nativeScalarSyntax';

configureNativeInventoryRuntime();

for (const language of ['cpp', 'rust', 'gdscript'] as const) for (const controls of [true, false]) {
  test(`native Call statement layout remains selectable ${language}/${controls ? 'controls' : 'flat'}`, async () => {
    // Existing handwritten originals already cover the actual call contracts.
    // Controls include calls followed by Branch, native Scope/declaration/set chains,
    // and nested calls; the flat original includes a call followed by Return.
    const fixture = cases[language].find(fixture => fixture.id === (controls ? 'composed' : 'unit'))!;
    const preview = await previewNativeScalarSourceGraphs(fixture.source, language, {
      fileName: `layout.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`,
      entryPolicy: 'library', runtimeExpressions: true, localStatements: true,
      inferredLocals: true, groupedDeclarations: true, controlBodies: controls,
    });
    expect(preview.diagnostics).toEqual([]);
    const project = normalizeProjectSnapshot(JSON.parse(JSON.stringify(preview.snapshot!)))!;
    const body = project.documents[project.functions.find(fn => fn.name === 'update')!.id];
    const positions = body.nodes.map(node => `${node.position.x}:${node.position.y}`);
    expect(new Set(positions).size).toBe(body.nodes.length);
    const calls = body.nodes.filter(node => node.data.kindId === 'vvs.project.call_function' && node.data.properties?.callPlacement === 'statement');
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      const continuation = body.edges.find(edge => edge.source === call.id && edge.data?.pinType === 'execution');
      // A final call in a Scope has no authored outgoing edge; the Scope owns
      // the continuation. Check each actual sibling continuation directly.
      if (!continuation) continue;
      const next = body.nodes.find(node => node.id === continuation.target)!;
      expect(next.position.x).toBeGreaterThan(call.position.x);
      expect(next.position).not.toEqual(call.position);
      if (!controls) expect(call.position.y).toBe(0);
    }
    if (controls) {
      expect(calls.some(call => body.edges.some(edge => edge.source === call.id && body.nodes.some(node => node.id === edge.target && node.data.kindId === 'flow_branch')))).toBe(true);
    }
    const output = transpileProject({ ...project, projectEvents: project.events });
    expect(normalizedNativeScalarSyntax(output.files[0].content, language)).toBe(normalizedNativeScalarSyntax(fixture.source, language));
    const loaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
    expect(loaded.documents[project.functions.find(fn => fn.name === 'update')!.id]).toEqual(body);
    expect(transpileProject({ ...loaded, projectEvents: loaded.events }).files).toEqual(output.files);
  });
}
