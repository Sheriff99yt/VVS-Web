import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { normalizeProjectSnapshot, analyzeProject, transactNativeScalarLocal, reconcileNativeScalarInferences, type ProjectSnapshot } from '@vvs/graph-types';
import { NATIVE_CONTROL_SCENARIOS, nativeControlProjectFixture } from '../../../packages/transpiler/test/nativeControlFixtures';
import originalCases from '../../../packages/graph-types/test/native-control-graph-cases.json';
import { emitProjectLikeCodePanel } from '../src/lib/emitProjectCode';
const root = join(import.meta.dir, '../../..'), directory = join(root, 'scratch/native-control-emit');
mkdirSync(directory, { recursive: true });
const fixtures: Record<string, { id: string; source: string; valid: boolean }[]> = { cpp: [], rust: [], gdscript: [] };
const observations = [];
for (const { language, scenario } of NATIVE_CONTROL_SCENARIOS) {
  const path = join(directory, `${language}-${scenario}.vvs.json`);
  writeFileSync(path, JSON.stringify(nativeControlProjectFixture(language, scenario), null, 2) + '\n');
  const project = normalizeProjectSnapshot(JSON.parse(readFileSync(path, 'utf8'))) as ProjectSnapshot;
  const errors = analyzeProject(project).diagnostics.filter(item => item.level === 'error');
  if (errors.length) throw new Error(JSON.stringify(errors));
  const output = emitProjectLikeCodePanel(project);
  if (output.files.length !== 1) throw new Error('Native authored control module must own exactly one file');
  const generated = output.files[0].content;
  const original = scenario === 'empty-statement' ? 'void sample(int input, bool flag) { if (flag) ; else { return; } }\n' : originalCases[language].find(item => item.id === scenario)!.source;
  fixtures[language].push({ id: `${scenario}-original`, source: original, valid: true }, { id: `${scenario}-generated`, source: generated, valid: true });
  let owners = 0;
  const lines = generated.split('\n');
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) {
    if (node.data.kindId === 'function_entry') continue;
    const ranges = output.sourceMap[node.id];
    if (!ranges?.length || ranges.some(range => range.startLine < 1 || range.endLine > lines.length || range.endLine < range.startLine || range.startCol < 1 || range.endCol > lines[range.endLine - 1].length + 1)) throw new Error(`Visible native owner span drift: ${language}/${scenario}/${node.id}`);
    owners++;
  }
  writeFileSync(join(directory, `${language}-${scenario}.code-panel.json`), JSON.stringify(output, null, 2) + '\n');
  const withoutProvenance = structuredClone(project);
  for (const doc of Object.values(withoutProvenance.documents)) for (const node of doc.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
  if (emitProjectLikeCodePanel(withoutProvenance).files[0].content !== generated) throw new Error('Authored control output used source provenance');
  observations.push({ language, scenario, owners, savedGraphSha256: new Bun.CryptoHasher('sha256').update(JSON.stringify(project)).digest('hex'), generatedSha256: new Bun.CryptoHasher('sha256').update(generated).digest('hex') });
  if (scenario === 'composed') {
    const transaction = transactNativeScalarLocal(project, 'right-step', { name: 'other_step' });
    const changed = { ...project, ...transaction };
    const edited = emitProjectLikeCodePanel(changed).files[0].content;
    if (edited === generated || !edited.includes('other_step')) throw new Error('Native scoped local rename missed the actual saved operands');
    fixtures[language].push({ id: 'composed-local-rename', source: edited, valid: true });
    const inferred = structuredClone(project);
    for (const node of inferred.documents.sample.nodes.filter(node => node.data.kindId === 'var_define')) {
      node.data.properties = { ...node.data.properties, nativeInferenceMode: language === 'cpp' ? 'cpp-auto' : language === 'rust' ? 'rust-let' : 'gdscript-inferred', nativeAuthoredType: language === 'cpp' ? 'auto' : language === 'rust' ? '' : ':=' };
    }
    const deductions = reconcileNativeScalarInferences(inferred, 'sample-define');
    if (deductions.diagnostics.length) throw new Error(deductions.diagnostics.join(', '));
    fixtures[language].push({ id: 'composed-inferred-scopes', source: emitProjectLikeCodePanel({ ...inferred, ...deductions }).files[0].content, valid: true });
  }
  if (scenario === 'all-return') {
    const rejected = generated.replace('return input', 'return MissingValue');
    if (rejected === generated) throw new Error('Native control rejection calibration missed Return');
    fixtures[language].push({ id: 'missing-native-binding', source: rejected, valid: false });
  }
}
writeFileSync(join(directory, 'fixtures.json'), JSON.stringify(fixtures, null, 2) + '\n');
const retry = process.argv.find(argument => argument.startsWith('--retry-native='));
const compiler = Bun.spawn(['python', '-X', 'utf8', 'tools/validate_native_control_emit.py', ...(retry ? [retry] : [])], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (await compiler.exited !== 0) throw new Error('Native control Code-panel compiler contrasts failed');
const native = JSON.parse(readFileSync(join(directory, 'results.json'), 'utf8'));
const report = { scope: 'Authored native visible graph/IR26/disk-loaded canonical Code-panel/native syntax-type evidence; no source-worker or browser admission certification', observations, native };
writeFileSync(join(root, 'docs/design/native_control_emit_evidence.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`${observations.length} disk-loaded native control graphs with ${observations.reduce((sum, item) => sum + item.owners, 0)} visible owners verified through Code panel and pinned compiler checks.`);
