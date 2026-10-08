import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeNativeControlFunctionGraph, analyzeNativeScalarFunctionGraph, type GraphDocument, type VVSNodeData, type NativeScalarLanguage } from '@vvs/graph-types';
import cases from '../../graph-types/test/native-control-graph-cases.json';
import savedGraphs from '../../graph-types/test/native-control-graphs.fixture.json';
import { analyzeNativeLocalBindings } from '../src/nativeLocalBindings';
import { analyzeNativeInitialization } from '../src/nativeInitialization';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
import { toReviewSpan } from '../src/sourceOffsets';
const root = join(import.meta.dir, '../../..');
const retry = process.argv.find(argument => argument.startsWith('--retry-native='));
const compiler = Bun.spawn(['python', '-X', 'utf8', 'tools/validate_native_control_graphs.py', ...(retry ? [retry] : [])], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (await compiler.exited !== 0) throw new Error('Independent nested control graph domain compiler contrasts failed');
type Location = { offset: number; tokLen: number };
const native = JSON.parse(readFileSync(join(root, 'scratch/native-control-graphs/results.json'), 'utf8')) as { cases: { language: string; id: string; sourceSha256: string; expectedValid: boolean; exitCode: number }[]; failures: string[]; clangOwnership: { id: string; sourceSha256: string; exitCode: number; declarations: { id: string; name: string; location: Location }[]; references: { targetId: string; name: string; range: { begin: Location; end: Location } }[] }[] };
const count = Object.values(cases).reduce((sum, fixtures) => sum + fixtures.length, 0);
if (native.failures.length || native.cases.length !== count) throw new Error('Complete native graph domain evidence is required');
for (const language of ['cpp', 'rust', 'gdscript'] as const) for (const fixture of cases[language]) {
  const observed = native.cases.find(item => item.language === language && item.id === fixture.id);
  if (!observed || observed.sourceSha256 !== new Bun.CryptoHasher('sha256').update(fixture.source).digest('hex') || observed.expectedValid !== fixture.valid || (observed.exitCode === 0) !== fixture.valid) throw new Error(`Native graph-domain input/acceptance drift: ${language}/${fixture.id}`);
}
const observations = savedGraphs.map(saved => {
  const language = saved.language as NativeScalarLanguage, definition = saved.definition as VVSNodeData, doc = saved.document as GraphDocument;
  const fixture = cases[language].find(item => item.id === saved.nativeCaseId);
  if (!fixture?.valid || !fixture.graphSupported) throw new Error('Saved graph native domain witness is missing');
  const before = JSON.stringify(doc);
  const analysis = analyzeNativeControlFunctionGraph(definition, doc, language);
  const product = analyzeNativeScalarFunctionGraph(definition, doc, language);
  if (JSON.stringify(product) !== JSON.stringify(analysis) || JSON.stringify(doc) !== before) throw new Error('Native product reader differs or mutated saved state');
  return { language, nativeCaseId: saved.nativeCaseId, savedGraphSha256: new Bun.CryptoHasher('sha256').update(before).digest('hex'), analysis };
});
configureNativeInventoryRuntime();
let declarationPointReferences = 0;
if (native.clangOwnership.length !== 2) throw new Error('Two independent Clang declaration-point observations are required');
for (const observed of native.clangOwnership) {
  const fixture = cases.cpp.find(item => item.id === observed.id)!;
  if (!fixture || observed.exitCode !== 0 || observed.sourceSha256 !== new Bun.CryptoHasher('sha256').update(fixture.source).digest('hex')) throw new Error('Clang declaration-point source/profile drift');
  const lexical = await analyzeNativeLocalBindings(fixture.source, 'cpp');
  if (lexical.diagnostics.length) throw new Error('Declaration-point lexical analysis drift');
  for (const reference of lexical.references) {
    const original = observed.references.find(item => {
      const span = toReviewSpan(fixture.source, { start: item.range.begin.offset, end: item.range.end.offset + item.range.end.tokLen }, 'utf8');
      return span.start === reference.start && span.end === reference.end;
    });
    const declaration = observed.declarations.find(item => item.id === original?.targetId);
    if (!declaration) throw new Error('Independent Clang binding reference is missing');
    const span = toReviewSpan(fixture.source, { start: declaration.location.offset, end: declaration.location.offset + declaration.location.tokLen }, 'utf8');
    const binding = lexical.bindings.find(item => item.id === reference.bindingId)!;
    if (span.start !== binding.start || span.end !== binding.end || declaration.name !== binding.name) throw new Error('Native declaration-point binding differs');
    declarationPointReferences++;
  }
  const initialization = await analyzeNativeInitialization(fixture.source, 'cpp');
  if (!initialization.reads.some(read => !read.initialized)) throw new Error('Cpp unsafe self-read was lost');
}
const rustShadow = cases.rust.find(item => item.id === 'shadow-initializer')!;
const rustInitialization = await analyzeNativeInitialization(rustShadow.source, 'rust');
if (rustInitialization.diagnostics.length || rustInitialization.reads.some(read => !read.initialized)) throw new Error('Rust preceding initializer shadow binding drift');
const report = { scope: 'Native nested saved CFG/type/scope prerequisites plus independently handwritten compile/check-only domain witnesses; no emitted source comparison or worker/browser certification', native, observations, declarationPointReferences };
writeFileSync(join(root, 'scratch/native-control-graphs/analysis.json'), JSON.stringify(report, null, 2) + '\n');
if (process.argv.includes('--write')) writeFileSync(join(root, 'docs/design/native_control_graph_evidence.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`${count} exact native domain inputs and ${observations.length} fixed saved control graphs checked; worker source admission remains separate.`);
