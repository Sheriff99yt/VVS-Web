import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runPinnedCSharpOracle } from './csharpNativeOracle';
import { configureCSharpTestRuntime } from '../test/csharpRuntime';
import { CSHARP_BRANCH_GRAPH_CASES } from '../test/csharpBranchGraphCases';
import { reviewCSharpImportGraph, acceptSourceImportReview, validateImportSnapshot } from '../src/validation';
import { normalizeProjectSnapshot } from '@vvs/graph-types';
configureCSharpTestRuntime();
const cases = [];
for (const fixture of CSHARP_BRANCH_GRAPH_CASES) {
  const review = await reviewCSharpImportGraph(fixture.source, 'Branches.cs');
  if (!review.snapshot || review.diagnostics.length) throw new Error(`${fixture.id}: ${review.diagnostics.join('; ')}`);
  const accepted = await acceptSourceImportReview(review, fixture.source, 'Branches.cs', false, 'library');
  const saved = normalizeProjectSnapshot(JSON.parse(JSON.stringify(accepted)))!;
  const generated = validateImportSnapshot(saved, fixture.source).generated;
  for (const [kind, source] of [['original', fixture.source], ['saved-generated', generated]]) {
    const observed = /\b(?:var|int) observed\b/.test(source) ? source : source + '\nclass NativeWitness { static void Check() { int observed = 0; } }';
    cases.push({ id: `${fixture.id}/${kind}`, files: [{ path: 'Branches.cs', source: observed }] });
  }
}
const result = runPinnedCSharpOracle({ cases });
if (result.observations.length !== cases.length || result.observations.some(row => row.ok !== true)) throw new Error(JSON.stringify(result.observations.filter(row => row.ok !== true)));
const directory = join(import.meta.dir, '../../../scratch/batch-validation'); mkdirSync(directory, { recursive: true });
const evidence = JSON.stringify({ scope: 'C# branch source-owned saved graph outputs; not all-language certification', native: result.native, pins: 'packages/source-import/test/native-csharp/pins.json', inputs: cases.map(item => ({ ...item, sha256: createHash('sha256').update(item.files[0].source).digest('hex') })), observations: result.observations }, null, 2) + '\n';
writeFileSync(join(directory, 'csharp-branch-native-evidence.json'), evidence);
if (process.argv.includes('--write')) writeFileSync(join(import.meta.dir, '../../../docs/design/csharp_branch_native_evidence.json'), evidence);
console.log(`${cases.length} fresh pinned C# original/saved-output compile-only checks pass; established other native inputs retained.`);
