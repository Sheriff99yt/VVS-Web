import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import cases from '../test/native-control-source-cases.json';
import { analyzeNativeLocalSourceBodies } from '../src/nativeLocalSourceBodies';
import { configureNativeInventoryRuntime } from '../test/nativeInventoryRuntime';
const root = join(import.meta.dir, '../../..');
const retry = process.argv.find(argument => argument.startsWith('--retry-native='));
const compiler = Bun.spawn(['python', '-X', 'utf8', 'tools/validate_native_control_source.py', ...(retry ? [retry] : [])], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (await compiler.exited !== 0) throw new Error('Independent control-body compiler contrasts failed');
configureNativeInventoryRuntime();
const native = JSON.parse(readFileSync(join(root, 'scratch/native-control-source/results.json'), 'utf8')) as { cases: { language: string; id: string; sourceSha256: string; expectedValid: boolean; exitCode: number }[]; failures: string[] };
const count = Object.values(cases).reduce((sum, fixtures) => sum + fixtures.length, 0);
if (native.failures.length || native.cases.length !== count) throw new Error('Complete native control source evidence is required');
const observations = [];
for (const language of ['cpp', 'rust', 'gdscript'] as const) for (const fixture of cases[language]) {
  const observed = native.cases.find(item => item.language === language && item.id === fixture.id);
  if (!observed || observed.sourceSha256 !== new Bun.CryptoHasher('sha256').update(fixture.source).digest('hex') || observed.expectedValid !== fixture.valid || (observed.exitCode === 0) !== fixture.valid) throw new Error(`Native input/acceptance drift: ${language}/${fixture.id}`);
  const report = await analyzeNativeLocalSourceBodies(fixture.source, language, { controlBodies: true, inferredLocals: true });
  const mapped = !report.headerDiagnostics.length && !!report.records.length && report.records.every(record => record.statements && !record.diagnostic);
  if (mapped !== fixture.mapped || !fixture.mapped && !report.records.some(record => record.diagnostic?.code.includes((fixture as { diagnostic: string }).diagnostic))) throw new Error(`Control source policy drift: ${language}/${fixture.id} ${JSON.stringify(report.records)}`);
  observations.push({ language, id: fixture.id, sourceSha256: observed.sourceSha256, nativeValid: fixture.valid, sourceTree: mapped, records: report.records });
}
const report = { scope: 'Native nested source-body/type/binding prerequisites, not graph/worker/Code-panel acceptance', native, observations };
writeFileSync(join(root, 'scratch/native-control-source/analysis.json'), JSON.stringify(report, null, 2) + '\n');
if (process.argv.includes('--write')) writeFileSync(join(root, 'docs/design/native_control_source_evidence.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`${count} exact native control inputs checked; nested source trees retain graph admission blocked.`);
