import { runRosettaSuite } from './rosettaSuite';
import { describe, expect, test } from 'bun:test';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { lintFidelity } from '../src/fidelity';
import { resolvePack } from '../src/resolve';
import {
  ROSETTA_FAMILIES,
  extractGoldenBody,
  loadRosettaFixture,
  rosettaDir,
  transpileRosettaFixture,
} from '../src/rosettaHarness';

const ROSETTA_DIR = rosettaDir();

const fixtures = readdirSync(ROSETTA_DIR)
  .filter((f) => f.endsWith('.fixture.json'))
  .map((f) => f.replace('.fixture.json', ''));

describe('Rosetta golden suite', () => {
  for (const fixtureName of fixtures) {
    for (const family of loadRosettaFixture(fixtureName).families ?? ROSETTA_FAMILIES) {
      test(`${fixtureName} × ${family} matches golden`, () => {
        const fixture = loadRosettaFixture(fixtureName);
        const expectedError = fixture.expectedErrors?.[family];
        if (expectedError) { expect(() => transpileRosettaFixture(fixture, family)).toThrow(expectedError); return; }
        const golden = readFileSync(
          join(ROSETTA_DIR, `${fixtureName}.${family}.golden.txt`),
          'utf8'
        );
        const result = transpileRosettaFixture(fixture, family);
        const body = extractGoldenBody(
          result.files[0]!.content,
          family,
          fixture.goldenExtract ?? 'on_start'
        );
        expect(body).toBe(golden);
      });
    }
  }
});

const SPAN_EXPECTATIONS: Record<string, { sourceMapIds: string[]; contentAnchors: string[] }> = {
  source_pass: { sourceMapIds: ['authored-pass'], contentAnchors: ['pass'] },
  print: { sourceMapIds: ['print-hello'], contentAnchors: ['Hello Rosetta'] },
  branch: { sourceMapIds: ['branch'], contentAnchors: ['yes', 'if '] },
  assign: { sourceMapIds: ['set-count'], contentAnchors: ['42'] },
  dispatch: { sourceMapIds: ['dispatch-go'], contentAnchors: ['on_go'] },
  wait: { sourceMapIds: ['wait-2s'], contentAnchors: ['sleep'] },
  convert: { sourceMapIds: ['to-string', 'print-score'], contentAnchors: ['str(', 'Score'] },
  call: { sourceMapIds: ['call-greet'], contentAnchors: ['Greet'] },
  for: { sourceMapIds: ['for-loop'], contentAnchors: ['for ', 'print('] },
  while: { sourceMapIds: ['while-loop'], contentAnchors: ['while ', 'loop'] },
  switch: { sourceMapIds: ['switch-node'], contentAnchors: ['match ', 'one'] },
  sequence: { sourceMapIds: ['seq'], contentAnchors: ['sequence', 'first', 'second'] },
  await_wait: { sourceMapIds: ['await-2s'], contentAnchors: ['await', 'sleep'] },
  import_module: { sourceMapIds: ['import-utils'], contentAnchors: ['utils'] },
  call_native: { sourceMapIds: ['native-print'], contentAnchors: ['print('] },
};

describe('Rosetta span invariants', () => {
  for (const fixtureName of fixtures) {
    const fixture = loadRosettaFixture(fixtureName);
    for (const family of fixture.families ?? ['python'] as const) {
    if (fixture.expectedErrors?.[family]) continue;
    test(`${fixtureName} × ${family} behavioral nodes appear in sourceMap`, () => {
      const expected = SPAN_EXPECTATIONS[fixtureName] ?? { sourceMapIds: [], contentAnchors: [] };
      const result = transpileRosettaFixture(fixture, family);
      const content = result.files[0]!.content;
      for (const nodeId of expected.sourceMapIds) {
        expect(result.sourceMap[nodeId]).toBeDefined();
      }
      for (const anchor of expected.contentAnchors) {
        expect(content).toContain(anchor);
      }
      for (const node of Object.values(fixture.project?.documents ?? {}).flatMap(document => document.nodes).filter(node => node.data.kindId !== 'function_entry')) {
        expect(result.sourceMap[node.id]?.length).toBeGreaterThan(0);
        if (node.data.kindId !== 'vvs.project.call_function') continue;
        const ranges = result.sourceMap[node.id];
        const lines = content.split('\n');
        const callee = fixture.project!.functions.find(fn => fn.id === node.data.graphBinding?.symbolId)!;
        expect(ranges.some(range => range.startLine === range.endLine && lines[range.startLine - 1]?.slice(range.startCol - 1, range.endCol - 1).includes(`${callee.name}(`))).toBe(true);
      }
    });
    }
  }
});

describe('pack resolver', () => {
  test('javascript es2022 overlay merges when capability present', () => {
    const profile = resolvePack('javascript', ['es2022']);
    expect(profile.sourcePackIds).toContain('javascript.base@1');
    expect(profile.sourcePackIds).toContain('javascript.es2022@1');
    expect(profile.templates.NullCoalesce?.quasi).toBe('{left} ?? {right}');
  });
});

describe('fidelity linter on Rosetta output', () => {
  for (const fixtureName of fixtures) {
    const fixture = loadRosettaFixture(fixtureName);
    for (const family of fixture.families ?? ['python'] as const) {
    if (fixture.expectedErrors?.[family]) continue;
    test(`${fixtureName} × ${family} passes fidelity lint`, () => {
      const result = transpileRosettaFixture(fixture, family);
      const owners = fixture.project ? Object.values(fixture.project.documents).flatMap(document => document.nodes).filter(node => node.data.kindId !== 'function_entry').map(node => node.id) : Object.keys(result.sourceMap);
      const violations = lintFidelity({
        statements: owners.map((nodeId) => ({ sourceGraphNodeId: nodeId })),
        sourceMap: result.sourceMap,
      });
      expect(violations).toEqual([]);
    });
    }
  }
});

test('standalone Rosetta runner verifies explicit native rejection without a fake golden', () => {
  const result = runRosettaSuite({ fixtures: ['call_native'], families: ['gdscript'] });
  expect(result.ok).toBe(true); expect(result.total).toBe(1);
  expect(result.results[0].expectedError).toBe('SOURCE_SUITE_REQUIRED'); expect(result.results[0].goldenPath).toBeUndefined();
});
