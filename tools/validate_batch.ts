import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Run the whole batch, retaining failures rather than stopping after the first.
const directory = join(import.meta.dir, '../scratch/batch-validation');
mkdirSync(directory, { recursive: true });
const steps: [string, string[]][] = [
  ['docs-source', ['bun', 'apps/web/scripts/write-public-seo.ts']],
  ['reverse-import-feedback', ['bun', 'packages/source-import/scripts/report-expansion.ts', '--write']],
  ['coverage-ledger', ['bun', 'packages/source-import/scripts/report-coverage.ts', '--write']],
  ['csharp-native', ['bun', 'packages/source-import/scripts/validate-csharp-native.ts', '--write']],
  ['csharp-branch-units', ['bun', 'test', 'packages/source-import/src/csharpBranchGraphs.test.ts', 'packages/source-import/src/csharpBranchBindings.test.ts', 'packages/source-import/src/csharpPlan.test.ts', 'packages/source-import/src/csharpReview.test.ts', 'packages/transpiler/src/csharpLocalGraphs.test.ts', 'packages/source-import/src/csharpBooleanGraphs.test.ts']],
  ['csharp-branch-native', ['bun', 'packages/source-import/scripts/validate-csharp-branches.ts', '--write']],
  ['source-import-types', ['bun', 'packages/source-import/scripts/check-types.ts']],
  ['binding-write-units', ['bun', 'test', 'packages/source-import/src/nativeParameterWrites.test.ts', 'packages/source-import/src/csharpBooleanBindings.test.ts', 'packages/source-import/src/csharpBindings.test.ts', 'packages/graph-types/src/csharpScalarBindings.test.ts', 'packages/syntax-registry/src/nativeParameterWriteCatalog.test.ts', 'apps/web/src/lib/csharpBooleanBindingCodePanel.test.ts']],
  ['packages', ['bun', 'test', 'packages/syntax-packs', 'packages/transpiler', 'packages/graph-types', 'packages/language-profiles', 'packages/syntax-registry', 'packages/source-import', 'packages/environment-templates']],
  ['server-build', ['go', 'build', './...']],
  ['server-tests', ['go', 'test', './...']],
  ['web', ['bun', 'run', '--filter', 'web', 'test']],
  ['lint', ['bun', 'run', 'lint']],
  ['native-types', ['bun', 'run', '--filter', 'vvs-vscode', 'check']],
  ['go-native', ['bun', 'packages/source-import/scripts/validate-go-native.ts']],
  ['native-readiness', ['python', 'tools/validate_native_readiness.py']],
  ['native-bindings', ['bun', 'packages/source-import/scripts/validate-native-bindings.ts']],
  ['native-initialization', ['bun', 'packages/source-import/scripts/validate-native-initialization.ts']],
  ['native-scalars', ['bun', 'packages/source-import/scripts/validate-native-scalars.ts']],
  ['native-constants', ['bun', 'packages/source-import/scripts/validate-native-constants.ts']],
  ['native-source-expressions', ['bun', 'packages/source-import/scripts/validate-native-source-expressions.ts']],
  ['native-signatures', ['bun', 'packages/source-import/scripts/validate-native-signatures.ts']],
  ['native-signature-print', ['bun', 'packages/source-import/scripts/validate-native-signature-print.ts']],
  ['native-scalar-graphs', ['bun', 'apps/web/scripts/validate_native_scalar_graphs.ts']],
  ['native-source-graphs', ['bun', 'apps/web/scripts/validate_native_source_graphs.ts']],
  ['native-runtime-types', ['bun', 'packages/source-import/scripts/validate-native-runtime-types.ts']],
  ['native-local-inference', ['bun', 'packages/source-import/scripts/validate-native-local-inference.ts']],
  ['native-control-retained', ['bun', 'packages/source-import/scripts/validate-native-local-source.ts', '--retry-native=']],
  ['native-control-units', ['bun', 'test', 'packages/source-import/src/nativeControlSourceBodies.test.ts']],
  ['native-control-graph-units', ['bun', 'test', 'packages/graph-types/src/nativeControlFunctionGraphs.test.ts']],
  ['native-control-graph-native', ['bun', 'packages/source-import/scripts/validate-native-control-graphs.ts', '--write']],
  ['native-control-emit-units', ['bun', 'test', 'apps/web/src/lib/nativeControlCodePanel.test.ts']],
  ['native-control-emit', ['bun', 'apps/web/scripts/validate_native_control_emit.ts']],
  ['native-control-admission-units', ['bun', 'test', 'packages/source-import/src/nativeControlMaterialize.test.ts', 'packages/graph-types/src/nativeControlCreation.test.ts', 'packages/graph-types/src/nativeControlEdits.test.ts', 'packages/syntax-registry/src/nativeControlCatalog.test.ts', 'apps/web/src/lib/nativeControlWorker.test.ts', 'apps/web/src/lib/agent/nativeControlTools.test.ts']],
  ['native-control-admission', ['bun', 'apps/web/scripts/validate_native_control_admission.ts']],
  ['binding-write-native', ['bun', 'apps/web/scripts/validate_binding_writes.ts']],
  ['direct-call-native', ['bun', 'apps/web/scripts/validate_direct_calls.ts']],
  ['unit-invocation-native', ['bun', 'apps/web/scripts/validate_unit_invocations.ts']],
  ['native-control-source', ['bun', 'packages/source-import/scripts/validate-native-control-source.ts', '--write']],
  ['native-local-source', ['bun', 'packages/source-import/scripts/validate-native-local-source.ts']],
  ['native-constant-graphs', ['bun', 'apps/web/scripts/validate_native_constant_graphs.ts']],
  ['native-scalar-names', ['bun', 'packages/source-import/scripts/validate-native-scalar-names.ts']],
  ['native-fixture-paths', ['python', '-X', 'utf8', 'tools/test_native_fixture_paths.py']],
  ['native-grammar-build', ['python', 'tools/build_gdscript_grammar.py']],
  ['native-host', ['bun', 'run', '--filter', 'vvs-vscode', 'test:host']],
  ['build', ['bun', 'run', 'build']],
  ['goldens', ['bun', 'apps/web/scripts/validate_test_projects_folder.ts']],
  ['code-panel', ['bun', 'apps/web/scripts/extract_test_project_outputs.ts']],
  ['browser-import', ['python', '-u', 'apps/web/scripts/verify-source-import-browser.py']],
  ['native-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py']],
  ['native-runtime-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--runtime-only']],
  ['native-control-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--native-controls-only']],
  ['binding-write-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--binding-writes-only']],
  ['direct-call-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--direct-calls-only']],
  ['unit-invocation-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--unit-invocations-only']],
  ['native-group-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--groups-only']],
  ['native-inference-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--inference-only']],
  ['native-local-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--locals-only']],
  ['csharp-branch-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--csharp-branches-only']],
  ['class-pass-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--class-pass-only']],
  ['binding-group-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-browser.py', '--binding-groups-only']],
  ['csharp-browser', ['python', '-u', 'apps/web/scripts/verify-source-import-csharp.py']],
  ['strict-parse', ['bun', 'run', '--filter', '@vvs/syntax-packs', 'validate:parse', '--strict']],
  ['pages-build', ['bun', 'run', '--filter', 'web', 'pages:build']],
  ['docs-artifacts', ['bun', 'apps/web/scripts/verify-doc-artifacts.ts']],
  ['native-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py']],
  ['native-runtime-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--runtime-only']],
  ['native-control-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--native-controls-only']],
  ['binding-write-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--binding-writes-only']],
  ['direct-call-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--direct-calls-only']],
  ['unit-invocation-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--unit-invocations-only']],
  ['native-group-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--groups-only']],
  ['native-inference-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--inference-only']],
  ['csharp-branch-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--csharp-branches-only']],
  ['class-pass-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--class-pass-only']],
  ['binding-group-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--binding-groups-only']],
  ['native-local-pages-browser', ['python', '-u', 'apps/web/scripts/verify-native-scalar-export.py', '--locals-only']],
];
const selectedNames = process.argv.find(argument => argument.startsWith('--only='))?.slice(7).split(',');
// Dependency batches name affected files without restarting unrelated green
// suites. Test-name patterns below still select failed/new cases on repair.
const testManifestPath = process.argv.find(argument => argument.startsWith('--test-file-manifest='))?.slice('--test-file-manifest='.length);
if (testManifestPath) {
  const manifest = JSON.parse(readFileSync(testManifestPath, 'utf8')) as { packages?: string[]; web?: string[] };
  for (const name of ['packages', 'web'] as const) if (manifest[name]) {
    if (!manifest[name]!.length || manifest[name]!.some(path => !existsSync(path) || !/\.test\.(ts|tsx)$/.test(path))) throw new Error(`Invalid ${name} test-file manifest`);
    steps.find(step => step[0] === name)![1] = ['bun', 'test', ...manifest[name]!];
  }
}
const directCallRetry = process.argv.find(argument => argument.startsWith('--retry-direct-calls='))?.slice('--retry-direct-calls='.length);
const unitInvocationRetry = process.argv.find(argument => argument.startsWith('--retry-unit-invocations='))?.slice('--retry-unit-invocations='.length);
if (unitInvocationRetry !== undefined) steps.find(step => step[0] === 'unit-invocation-native')![1].push(`--retry-native=${unitInvocationRetry}`);
const unitInvocationLanguages = process.argv.find(argument => argument.startsWith('--unit-invocation-languages='));
for (const [name, flag] of [['unit-invocation-browser', '--unit-invocation-production-languages='], ['unit-invocation-pages-browser', '--unit-invocation-pages-languages=']]) {
  const specific = process.argv.find(argument => argument.startsWith(flag));
  const selection = specific ? `--unit-invocation-languages=${specific.slice(flag.length)}` : unitInvocationLanguages;
  if (selection) steps.find(step => step[0] === name)![1].push(selection);
}
if (directCallRetry !== undefined) steps.find(step => step[0] === 'direct-call-native')![1].push(`--retry-native=${directCallRetry}`);
const directCallLanguages = process.argv.find(argument => argument.startsWith('--direct-call-languages='));
for (const [name, flag] of [['direct-call-browser', '--direct-call-production-languages='], ['direct-call-pages-browser', '--direct-call-pages-languages=']]) {
  const specific = process.argv.find(argument => argument.startsWith(flag));
  const selection = specific ? `--direct-call-languages=${specific.slice(flag.length)}` : directCallLanguages;
  if (selection) steps.find(step => step[0] === name)![1].push(selection);
}
const webTestRetry = process.argv.find(argument => argument.startsWith('--retry-web-tests='))?.slice('--retry-web-tests='.length);
if (webTestRetry) steps.find(step => step[0] === 'web')![1].push('--test-name-pattern', webTestRetry);
const bindingWriteTestRetry = process.argv.find(argument => argument.startsWith('--retry-binding-write-tests='))?.slice('--retry-binding-write-tests='.length);
if (bindingWriteTestRetry) steps.find(step => step[0] === 'binding-write-units')![1].push('--test-name-pattern', bindingWriteTestRetry);
const bindingWriteRetry = process.argv.find(argument => argument.startsWith('--retry-binding-writes='))?.slice('--retry-binding-writes='.length);
if (bindingWriteRetry !== undefined) steps.find(step => step[0] === 'binding-write-native')![1].push(`--retry-native=${bindingWriteRetry}`);
const bindingWriteLanguages = process.argv.find(argument => argument.startsWith('--binding-write-languages='));
for (const [name, flag] of [['binding-write-browser', '--binding-write-production-languages='], ['binding-write-pages-browser', '--binding-write-pages-languages=']]) {
  const specific = process.argv.find(argument => argument.startsWith(flag));
  const selection = specific ? `--binding-write-languages=${specific.slice(flag.length)}` : bindingWriteLanguages;
  if (selection) steps.find(step => step[0] === name)![1].push(selection);
}
const controlBrowserLanguages = process.argv.find(argument => argument.startsWith('--native-control-languages='));
for (const [name, flag] of [['native-control-browser', '--native-control-production-languages='], ['native-control-pages-browser', '--native-control-pages-languages=']]) {
  const specific = process.argv.find(argument => argument.startsWith(flag));
  const selection = specific ? `--native-control-languages=${specific.slice(flag.length)}` : controlBrowserLanguages;
  if (selection) steps.find(step => step[0] === name)![1].push(selection);
}
if (process.argv.includes('--gdscript-creation-only')) for (const name of ['class-pass-browser', 'class-pass-pages-browser']) {
  const command = steps.find(step => step[0] === name)![1];
  command[command.indexOf('--class-pass-only')] = '--gdscript-creation-only';
}
// Retain green runtime workflows when repairing only scalar lifecycle checks.
if (process.argv.includes('--scalar-only')) for (const name of ['native-browser', 'native-pages-browser']) {
  steps.find(step => step[0] === name)![1].push('--scalar-only');
}
const branchTestRetry = process.argv.find(argument => argument.startsWith('--retry-csharp-branch-tests='))?.slice('--retry-csharp-branch-tests='.length);
if (branchTestRetry) steps.find(step => step[0] === 'csharp-branch-units')![1].push('--test-name-pattern', branchTestRetry);
const controlRetry = process.argv.find(argument => argument.startsWith('--retry-native-control-source='))?.slice('--retry-native-control-source='.length);
if (controlRetry !== undefined) steps.find(step => step[0] === 'native-control-source')![1].push(`--retry-native=${controlRetry}`);
const controlTestRetry = process.argv.find(argument => argument.startsWith('--retry-native-control-tests='))?.slice('--retry-native-control-tests='.length);
if (controlTestRetry) steps.find(step => step[0] === 'native-control-units')![1].push('--test-name-pattern', controlTestRetry);
const controlGraphTestRetry = process.argv.find(argument => argument.startsWith('--retry-native-control-graph-tests='))?.slice('--retry-native-control-graph-tests='.length);
if (controlGraphTestRetry) steps.find(step => step[0] === 'native-control-graph-units')![1].push('--test-name-pattern', controlGraphTestRetry);
const controlGraphNativeRetry = process.argv.find(argument => argument.startsWith('--retry-native-control-graph-source='))?.slice('--retry-native-control-graph-source='.length);
if (controlGraphNativeRetry !== undefined) steps.find(step => step[0] === 'native-control-graph-native')![1].push(`--retry-native=${controlGraphNativeRetry}`);
const controlEmitRetry = process.argv.find(argument => argument.startsWith('--retry-native-control-emit='))?.slice('--retry-native-control-emit='.length);
if (controlEmitRetry !== undefined) steps.find(step => step[0] === 'native-control-emit')![1].push(`--retry-native=${controlEmitRetry}`);
const controlEmitTestRetry = process.argv.find(argument => argument.startsWith('--retry-native-control-emit-tests='))?.slice('--retry-native-control-emit-tests='.length);
if (controlEmitTestRetry) steps.find(step => step[0] === 'native-control-emit-units')![1].push('--test-name-pattern', controlEmitTestRetry);
const controlAdmissionTestRetry = process.argv.find(argument => argument.startsWith('--retry-native-control-admission-tests='))?.slice('--retry-native-control-admission-tests='.length);
if (controlAdmissionTestRetry) steps.find(step => step[0] === 'native-control-admission-units')![1].push('--test-name-pattern', controlAdmissionTestRetry);
const controlAdmissionRetry = process.argv.find(argument => argument.startsWith('--retry-native-control-admission='))?.slice('--retry-native-control-admission='.length);
if (controlAdmissionRetry !== undefined) steps.find(step => step[0] === 'native-control-admission')![1].push(`--retry-native=${controlAdmissionRetry}`);
const packageTestRetry = process.argv.find(argument => argument.startsWith('--retry-package-tests='))?.slice('--retry-package-tests='.length);
if (packageTestRetry) steps.find(step => step[0] === 'packages')![1].push('--test-name-pattern', packageTestRetry);
const constantRetry = process.argv.find(argument => argument.startsWith('--retry-native-constants='))?.slice('--retry-native-constants='.length);
if (constantRetry) steps.find(step => step[0] === 'native-constants')![1].push(`--retry-native=${constantRetry}`);
const signatureRetry = process.argv.find(argument => argument.startsWith('--retry-native-signatures='))?.slice('--retry-native-signatures='.length);
const sourceGraphRetry = process.argv.find(argument => argument.startsWith('--retry-native-source-graphs='))?.slice('--retry-native-source-graphs='.length);
const runtimeTypeRetry = process.argv.find(argument => argument.startsWith('--retry-native-runtime-types='))?.slice('--retry-native-runtime-types='.length);
const localInferenceRetry = process.argv.find(argument => argument.startsWith('--retry-native-local-inference='))?.slice('--retry-native-local-inference='.length);
if (localInferenceRetry !== undefined) steps.find(step => step[0] === 'native-local-inference')![1].push(`--retry-native=${localInferenceRetry}`);
const localSourceRetry = process.argv.find(argument => argument.startsWith('--retry-native-local-source='))?.slice('--retry-native-local-source='.length);
if (localSourceRetry !== undefined) steps.find(step => step[0] === 'native-local-source')![1].push(`--retry-native=${localSourceRetry}`);
if (runtimeTypeRetry !== undefined) steps.find(step => step[0] === 'native-runtime-types')![1].push(`--retry-native=${runtimeTypeRetry}`);
if (sourceGraphRetry !== undefined) steps.find(step => step[0] === 'native-source-graphs')![1].push(`--retry-native=${sourceGraphRetry}`);
const constantGraphRetry = process.argv.find(argument => argument.startsWith('--retry-native-constant-graphs='))?.slice('--retry-native-constant-graphs='.length);
if (constantGraphRetry) steps.find(step => step[0] === 'native-constant-graphs')![1].push(`--retry-native=${constantGraphRetry}`);
if (process.argv.includes('--retry-failed-native-scalar-names')) steps.find(step => step[0] === 'native-scalar-names')![1].push('--retry-failed-native');
if (signatureRetry) steps.find(step => step[0] === 'native-signatures')![1].push(`--retry-native=${signatureRetry}`);
if (selectedNames?.some(name => !steps.some(step => step[0] === name))) throw new Error('Unknown validation stage');
// Pages overwrites .next with export/base-path configuration. A partial production
// browser retry must restore the normal artifact before starting Next's server.
if (selectedNames?.some(name => ['unit-invocation-browser', 'direct-call-browser', 'binding-write-browser', 'native-control-browser', 'csharp-branch-browser', 'class-pass-browser', 'binding-group-browser', 'browser-import', 'csharp-browser', 'native-browser', 'native-runtime-browser', 'native-local-browser', 'native-group-browser', 'native-inference-browser'].includes(name)) && !selectedNames.includes('build')) {
  const artifact = join(import.meta.dir, '../apps/web/.next/required-server-files.json');
  const config = existsSync(artifact) ? JSON.parse(readFileSync(artifact, 'utf8')).config : undefined;
  if (!config || config.output === 'export' || config.env?.NEXT_PUBLIC_SITE_BASE_PATH) {
    selectedNames.push('build');
    console.log('Production browser checks require a normal build; adding the build prerequisite.');
  }
}
const previous = selectedNames && existsSync(join(directory, 'results.json')) ? JSON.parse(readFileSync(join(directory, 'results.json'), 'utf8')) as { name: string; exitCode: number }[] : [];
const results = previous.filter(result => !selectedNames?.includes(result.name));
// Consumers must not spend a build/browser cycle on a batch whose required
// contracts or artifact preparation already failed. Only fresh selected gates
// are prerequisites; retained historical failures describe different evidence.
const prerequisites: Record<string, string[]> = {
  packages: ['source-import-types'],
  web: ['source-import-types'],
  'unit-invocation-native': ['source-import-types'],
  'unit-invocation-browser': ['unit-invocation-native', 'packages', 'web', 'lint', 'source-import-types', 'build'],
  'unit-invocation-pages-browser': ['unit-invocation-native', 'packages', 'web', 'lint', 'source-import-types', 'pages-build', 'unit-invocation-browser'],
  'direct-call-native': ['source-import-types'],
  'direct-call-browser': ['direct-call-native', 'packages', 'web', 'lint', 'source-import-types', 'build'],
  'direct-call-pages-browser': ['direct-call-native', 'packages', 'web', 'lint', 'source-import-types', 'pages-build', 'direct-call-browser'],
  'binding-write-native': ['source-import-types', 'binding-write-units'],
  'binding-write-browser': ['build', 'binding-write-units', 'binding-write-native', 'source-import-types', 'lint'],
  'binding-write-pages-browser': ['binding-write-browser', 'pages-build', 'binding-write-units', 'binding-write-native', 'source-import-types', 'lint'],
  'native-control-source': ['source-import-types'],
  'native-control-graph-native': ['source-import-types'],
  'native-control-emit': ['source-import-types', 'packages', 'native-control-emit-units'],
  'native-control-admission': ['source-import-types', 'native-control-admission-units'],
  'native-control-browser': ['build', 'native-control-admission-units', 'native-control-admission', 'source-import-types', 'lint'],
  'native-control-pages-browser': ['native-control-browser', 'pages-build', 'native-control-admission-units', 'native-control-admission', 'source-import-types', 'lint'],
  'csharp-branch-native': ['csharp-branch-units', 'source-import-types'],
  'csharp-branch-browser': ['build', 'csharp-branch-units', 'csharp-branch-native', 'source-import-types'],
  'csharp-branch-pages-browser': ['pages-build', 'csharp-branch-units', 'csharp-branch-native', 'source-import-types'],
  'class-pass-browser': ['build', 'packages', 'web', 'source-import-types'],
  'class-pass-pages-browser': ['pages-build', 'packages', 'web', 'source-import-types'],
  'binding-group-browser': ['build', 'packages', 'web', 'source-import-types'],
  'binding-group-pages-browser': ['pages-build', 'packages', 'web', 'source-import-types'],
  'native-signature-print': ['packages', 'source-import-types'],
  'native-scalar-graphs': ['packages', 'source-import-types'],
  'native-inference-browser': ['build', 'packages', 'web', 'native-source-graphs'],
  'native-inference-pages-browser': ['pages-build', 'packages', 'web', 'native-source-graphs'],
  'native-source-graphs': ['packages', 'source-import-types', 'web'],
  'native-runtime-types': ['packages', 'source-import-types'],
  'native-local-inference': ['packages', 'source-import-types'],
  'native-local-source': ['packages', 'source-import-types'],
  'native-constant-graphs': ['packages', 'source-import-types', 'web'],
  'native-scalar-names': ['packages', 'source-import-types'],
  'native-source-expressions': ['native-constants'],
  'native-bindings': ['native-readiness'],
  build: ['unit-invocation-native', 'direct-call-native', 'binding-write-units', 'binding-write-native', 'native-control-admission-units', 'native-control-admission', 'csharp-branch-units', 'csharp-branch-native', 'packages', 'web', 'lint', 'source-import-types', 'native-types', 'csharp-native', 'go-native', 'native-readiness', 'native-bindings', 'native-initialization', 'native-scalars', 'native-constants', 'native-source-expressions', 'native-signatures', 'native-signature-print', 'native-scalar-graphs', 'native-source-graphs', 'native-constant-graphs', 'native-scalar-names', 'native-grammar-build'],
  'browser-import': ['build', 'csharp-native', 'packages', 'web'],
  'native-browser': ['build', 'packages', 'web', 'native-source-graphs'],
  'native-runtime-browser': ['build', 'packages', 'web', 'native-source-graphs'],
  'native-group-browser': ['build', 'packages', 'web', 'native-source-graphs'],
  'native-local-browser': ['build', 'packages', 'web', 'native-source-graphs'],
  'native-pages-browser': ['pages-build', 'packages', 'web', 'native-source-graphs'],
  'native-runtime-pages-browser': ['pages-build', 'packages', 'web', 'native-source-graphs'],
  'native-group-pages-browser': ['pages-build', 'packages', 'web', 'native-source-graphs'],
  'native-local-pages-browser': ['pages-build', 'packages', 'web', 'native-source-graphs'],
  'csharp-browser': ['build', 'csharp-native', 'packages', 'web'],
  'pages-build': ['unit-invocation-native', 'unit-invocation-browser', 'direct-call-native', 'direct-call-browser', 'binding-write-browser', 'binding-write-units', 'binding-write-native', 'native-control-admission-units', 'native-control-admission', 'source-import-types', 'csharp-branch-units', 'csharp-branch-native', 'docs-source', 'build', 'csharp-native', 'packages', 'web', 'lint'],
  'docs-artifacts': ['pages-build'],
};
const freshResults = new Map<string, number>();
for (const [name, command] of steps.filter(step => selectedNames ? selectedNames.includes(step[0]) : !['unit-invocation-native', 'unit-invocation-browser', 'unit-invocation-pages-browser', 'direct-call-native', 'direct-call-browser', 'direct-call-pages-browser', 'binding-write-units', 'binding-write-native', 'binding-write-browser', 'binding-write-pages-browser', 'native-control-admission-units', 'native-control-admission', 'native-control-browser', 'native-control-pages-browser', 'native-control-emit', 'native-control-emit-units', 'native-control-graph-native', 'native-control-graph-units', 'native-control-retained', 'native-control-units', 'native-control-source', 'csharp-branch-units', 'csharp-branch-native', 'csharp-branch-browser', 'csharp-branch-pages-browser', 'class-pass-browser', 'class-pass-pages-browser', 'binding-group-browser', 'binding-group-pages-browser', 'csharp-browser', 'native-browser', 'native-pages-browser', 'native-runtime-browser', 'native-runtime-pages-browser', 'native-inference-browser', 'native-inference-pages-browser', 'native-local-browser', 'native-local-pages-browser', 'native-group-browser', 'native-group-pages-browser', 'native-readiness', 'native-bindings', 'native-initialization', 'native-scalars', 'native-constants', 'native-source-expressions', 'native-signatures', 'native-signature-print', 'native-scalar-graphs', 'native-source-graphs', 'native-runtime-types', 'native-local-source', 'native-local-inference', 'native-constant-graphs', 'native-scalar-names', 'native-grammar-build'].includes(step[0]))) {
  const failed = (prerequisites[name] ?? []).filter(required => freshResults.has(required) && freshResults.get(required) !== 0);
  if (failed.length) {
    writeFileSync(join(directory, `${name}.log`), `Skipped: failed batch prerequisites ${failed.join(', ')}.\n`);
    results.push({ name, exitCode: 1 }); freshResults.set(name, 1);
    console.log(`${name}: SKIP (failed prerequisites: ${failed.join(', ')})`);
    continue;
  }
  console.log(`Starting ${name}`);
  writeFileSync(join(directory, `${name}.log`), '');
  const log = Bun.file(join(directory, `${name}.log`));
  let server: ReturnType<typeof Bun.spawn> | undefined;
  let exitCode = 1;
  try {
    if (name === 'unit-invocation-browser' || name === 'direct-call-browser' || name === 'binding-write-browser' || name === 'native-control-browser' || name === 'csharp-branch-browser' || name === 'class-pass-browser' || name === 'binding-group-browser' || name === 'browser-import' || name === 'csharp-browser' || name === 'native-browser' || name === 'native-runtime-browser' || name === 'native-local-browser' || name === 'native-group-browser' || name === 'native-inference-browser') {
      writeFileSync(join(directory, 'browser-server.log'), '');
      server = Bun.spawn(['node', 'node_modules/next/dist/bin/next', 'start', '-p', '3137'], { cwd: join(import.meta.dir, '../apps/web'), stdout: Bun.file(join(directory, 'browser-server.log')), stderr: Bun.file(join(directory, 'browser-server.log')) });
      let ready = false;
      for (let attempt = 0; attempt < 60 && !ready; attempt++) {
        if (server.exitCode !== null) throw new Error('Production server exited before verification');
        try { ready = (await fetch('http://localhost:3137')).ok; } catch { /* Await server readiness. */ }
        if (!ready) await Bun.sleep(500);
      }
      if (!ready) throw new Error('Production server did not start');
    }
    const child = Bun.spawn(command, { cwd: join(import.meta.dir, name.startsWith('server-') ? '../server' : '..'), stdout: log, stderr: log, env: { ...Bun.env, VVS_TEST_URL: 'http://localhost:3137' } });
    exitCode = await child.exited;
  } catch (error) { console.error(`${name}: ${String(error)}`); }
  finally { server?.kill(); }
  results.push({ name, exitCode });
  freshResults.set(name, exitCode);
  console.log(`${name}: ${exitCode === 0 ? 'PASS' : 'FAIL'} (${exitCode})`);
}
writeFileSync(join(directory, 'results.json'), JSON.stringify(results, null, 2));
// A focused retry reports its own outcome while retaining older failures in the
// ledger. It must not silently certify the full suite that originally failed.
process.exitCode = results.some(result => result.exitCode !== 0 && (!selectedNames || selectedNames.includes(result.name))) ? 1 : 0;
