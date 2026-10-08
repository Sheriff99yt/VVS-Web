import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeProject, normalizeProjectSnapshot, transactNativeControl, transactNativeScalarExpressionProperty, transactNativeScalarLocal,
  type ProjectSnapshot, type NativeScalarLanguage } from '@vvs/graph-types';
import { configureNativeInventoryRuntime } from '../../../packages/source-import/test/nativeInventoryRuntime';
import baseSources from '../../../packages/source-import/test/native-control-source-cases.json';
import admissionSources from '../../../packages/source-import/test/native-control-admission-cases.json';
import { normalizedNativeScalarSyntax } from '../../../packages/source-import/src/nativeScalarSyntax';
import { createSourceImportWorkerService } from '../src/lib/sourceImportWorkerService';
import type { WorkerGraphReview } from '../src/lib/sourceImportWorkerProtocol';
import { emitProjectLikeCodePanel } from '../src/lib/emitProjectCode';

configureNativeInventoryRuntime();
const root = join(import.meta.dir, '../../..'), directory = join(root, 'scratch/native-control-admission');
mkdirSync(directory, { recursive: true });
type NativeInput = { id: string; source: string; valid: boolean };
type SourceFixture = NativeInput & { functions: readonly string[]; retainedOriginal?: string };
type NativeFact = { language: string; id: string; sourceSha256: string; expectedValid: boolean; exitCode: number; command: string[]; errors: string[] };
type NativeReport = { cases: NativeFact[]; failures: string[]; freshChecked: number; retainedAdmissionCases: number;
  retainedOriginalSources: { cases: NativeFact[]; checked: number; report: string; verification: string } };
const fixtures: Record<NativeScalarLanguage, NativeInput[]> = { cpp: [], rust: [], gdscript: [] };
const observations: { language: NativeScalarLanguage; id: string; originalSha256: string; originalFact: string;
  savedGraphSha256: string; generatedSha256: string; functions: string[]; owners: number; sourceOwnedNodes: number }[] = [];
const edits: { language: NativeScalarLanguage; id: string; nodeId: string; generatedSha256: string; owners: number }[] = [];
const savedMutations: { language: NativeScalarLanguage; id: string; diagnosticCodes: string[] }[] = [];
const hash = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex');
const require = (condition: unknown, message: string): void => { if (!condition) throw new Error(message); };
const expectedBaseFunctions: Record<string, string[]> = { composed: ['select'], 'all-return': ['choose'], 'return-path': ['live'],
  'block-local': ['scoped'], 'empty-unit': ['unit'], 'tail-branch': ['tail'], 'elif-only-path': ['elif_path'] };

function saveAndLoad(project: ProjectSnapshot, stem: string): ProjectSnapshot {
  const path = join(directory, `${stem}.vvs.json`);
  writeFileSync(path, JSON.stringify(project, null, 2) + '\n');
  const saved = JSON.parse(readFileSync(path, 'utf8')) as ProjectSnapshot;
  const loaded = normalizeProjectSnapshot(saved);
  if (!loaded) throw new Error(`Cannot reload native admission graph: ${stem}`);
  // Loading is not a body/port/index repair transaction.
  require(JSON.stringify(loaded.documents) === JSON.stringify(project.documents), `Saved native document changed on reload: ${stem}`);
  return loaded;
}
function emitOwned(project: ProjectSnapshot, stem: string) {
  const errors = analyzeProject(project).diagnostics.filter(item => item.level === 'error');
  require(!errors.length, `${stem}: ${JSON.stringify(errors)}`);
  const output = emitProjectLikeCodePanel(project);
  require(output.files.length === 1, `${stem}: native module must own exactly one file`);
  const source = output.files[0].content, lines = source.split('\n');
  require(!source.includes('(x)'), `${stem}: unsupported output cannot certify native admission`);
  let owners = 0;
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) {
    if (node.data.kindId === 'function_entry') continue;
    const spans = output.sourceMap[node.id];
    require(spans?.length, `${stem}: missing visible owner ${node.id}`);
    for (const span of spans ?? []) require(span.startLine > 0 && span.endLine >= span.startLine && span.endLine <= lines.length
      && span.startCol > 0 && span.startCol <= lines[span.startLine - 1].length + 1
      && span.endCol > 0 && span.endCol <= lines[span.endLine - 1].length + 1, `${stem}: invalid visible source range ${node.id}`);
    owners++;
  }
  writeFileSync(join(directory, `${stem}.code-panel.json`), JSON.stringify(output, null, 2) + '\n');
  return { output, source, owners };
}
function checkSourceOwnership(project: ProjectSnapshot, fixture: SourceFixture, stem: string): number {
  let owners = 0;
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) {
    const origin = node.data.properties?.sourceOrigin as { start: number; end: number; sourceSha256: string } | undefined;
    require(origin && Number.isInteger(origin.start) && Number.isInteger(origin.end) && origin.start >= 0 && origin.end <= fixture.source.length
      && origin.end > origin.start && fixture.source.slice(origin.start, origin.end).trim().length > 0
      && origin.sourceSha256 === hash(fixture.source), `${stem}: actual source owner/span mismatch ${node.id}`);
    owners++;
  }
  return owners;
}
function expectSavedBlocked(project: ProjectSnapshot, language: NativeScalarLanguage, id: string): ProjectSnapshot {
  const loaded = saveAndLoad(project, `${language}-${id}`);
  const diagnostics = analyzeProject(loaded).diagnostics.filter(item => item.level === 'error');
  require(diagnostics.length, `${language}/${id}: invalid saved graph was admitted`);
  let blocked = false;
  try { emitProjectLikeCodePanel(loaded); } catch { blocked = true; }
  require(blocked, `${language}/${id}: invalid saved graph still generated code`);
  savedMutations.push({ language, id, diagnosticCodes: [...new Set(diagnostics.map(item => item.code ?? 'UNKNOWN'))] });
  return loaded;
}
function recordEdit(project: ProjectSnapshot, language: NativeScalarLanguage, id: string, nodeId: string, original: string): ProjectSnapshot {
  const loaded = saveAndLoad(project, `${language}-${id}`), emitted = emitOwned(loaded, `${language}-${id}`);
  require(emitted.source !== original, `${language}/${id}: authored edit did not change actual generated source`);
  fixtures[language].push({ id, source: emitted.source, valid: true });
  edits.push({ language, id, nodeId, generatedSha256: hash(emitted.source), owners: emitted.owners });
  return loaded;
}

for (const language of ['cpp', 'rust', 'gdscript'] as const) {
  const base: SourceFixture[] = baseSources[language].filter(item => item.mapped && item.id !== 'nested-joins')
    .map(item => ({ ...item, functions: expectedBaseFunctions[item.id], retainedOriginal: `${language}/${item.id}` }));
  const cases: SourceFixture[] = [...base, ...admissionSources[language]];
  for (const fixture of cases) {
    const stem = `${language}-${fixture.id}`, fileName = `${fixture.id}.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language]}`;
    require(fixture.functions?.length, `${stem}: independent expected function owners missing`);
    // This is the real worker service handler, running in process with pinned
    // parser assets. Browser Worker/message transport is a separate UI gate.
    const service = createSourceImportWorkerService();
    const config = { language, source: fixture.source, fileName, mapStart: false, entryPolicy: 'library' as const };
    const response = await service({ ...config, id: 1, kind: 'review', regionIndex: 0 });
    if (!response.ok) throw new Error(`${stem}: worker review failed: ${response.error}`);
    const review = response.result as WorkerGraphReview;
    require(review.snapshot && !review.diagnostics.length, `${stem}: ${review.diagnostics.join('\n')}`);
    const accepted = await service({ ...config, id: 2, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) });
    if (!accepted.ok) throw new Error(`${stem}: sealed worker acceptance failed: ${accepted.error}`);
    const project = saveAndLoad(accepted.result as ProjectSnapshot, stem);
    require(JSON.stringify(project.functions.map(fn => fn.name)) === JSON.stringify(fixture.functions), `${stem}: function ownership/order changed`);
    const { source: generated, owners } = emitOwned(project, stem);
    require(generated === review.generated, `${stem}: canonical Code-panel output differs from the accepted source review`);
    require(normalizedNativeScalarSyntax(generated, language) === normalizedNativeScalarSyntax(fixture.source, language), `${stem}: actual source/Code-panel native structure changed`);
    const sourceOwnedNodes = checkSourceOwnership(project, fixture, stem);
    const noProvenance = structuredClone(project);
    for (const doc of Object.values(noProvenance.documents)) for (const node of doc.nodes) {
      delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport;
      delete node.data.properties?.sourceParameterOrigins; delete node.data.properties?.sourceValueOrigin;
    }
    require(emitProjectLikeCodePanel(noProvenance).files[0].content === generated, `${stem}: cached import source substituted for visible graph output`);
    fixtures[language].push({ id: `${fixture.id}-generated`, source: generated, valid: true });
    if (!fixture.retainedOriginal) fixtures[language].push({ id: `${fixture.id}-original`, source: fixture.source, valid: true });
    observations.push({ language, id: fixture.id, originalSha256: hash(fixture.source), originalFact: fixture.retainedOriginal ?? `${language}/${fixture.id}-original`,
      savedGraphSha256: hash(JSON.stringify(project)), generatedSha256: hash(generated), functions: project.functions.map(fn => fn.name), owners, sourceOwnedNodes });

    if (fixture.id === 'browser-module') {
      const declaration = Object.values(project.documents).flatMap(doc => doc.nodes)
        .find(node => node.data.kindId === 'var_define' && typeof node.data.properties?.scopeOwnerId === 'string')!;
      require(declaration, `${stem}: complex module has no actual scoped declaration`);
      const renamed = transactNativeScalarLocal(project, declaration.id, { name: 'renamed_step' });
      recordEdit({ ...project, ...renamed }, language, 'browser-module-local-rename', declaration.id, generated);

      const condition = Object.values(project.documents).flatMap(doc => doc.nodes)
        .find(node => node.data.kindId === 'flow_branch' && Object.values(project.documents).some(doc => doc.edges.some(edge => edge.target === node.id && edge.targetHandle === 'condition'
          && doc.nodes.some(candidate => candidate.id === edge.source && candidate.data.kindId === 'expr_native_operator' && candidate.data.properties?.nativeForm === 'binary'
            && ['<', '>', '<=', '>=', '==', '!='].includes(String(candidate.data.properties?.operator))))))!;
      require(condition, `${stem}: complex module has no authored comparison condition`);
      const doc = Object.values(project.documents).find(doc => doc.nodes.some(node => node.id === condition.id))!;
      const conditionEdge = doc.edges.find(edge => edge.target === condition.id && edge.targetHandle === 'condition')!;
      const operator = doc.nodes.find(node => node.id === conditionEdge.source)!, originalOperator = operator.data.properties!.operator as string;
      const operatorEdit = transactNativeScalarExpressionProperty(project, operator.id, 'operator', originalOperator === '<=' ? '<' : '<=');
      recordEdit({ ...project, ...operatorEdit }, language, 'browser-module-condition-edit', operator.id, generated);
      const invalidEdit = transactNativeScalarExpressionProperty(project, operator.id, 'operator', '+');
      const invalid = expectSavedBlocked({ ...project, ...invalidEdit }, language, 'browser-module-invalid-condition');
      const recovered = transactNativeScalarExpressionProperty(invalid, operator.id, 'operator', originalOperator);
      const recovery = saveAndLoad({ ...invalid, ...recovered }, `${language}-browser-module-recovered-condition`);
      require(emitOwned(recovery, `${language}-browser-module-recovered-condition`).source === generated, `${stem}: condition recovery changed authored module output`);

      const badIndex = structuredClone(project), variable = badIndex.variables.find(variable => variable.id === declaration.data.properties!.symbolId)!;
      variable.scopedNodeId = 'foreign-saved-scope';
      expectSavedBlocked(badIndex, language, 'browser-module-foreign-index');
      const branch = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'flow_branch' && node.data.properties?.nativeHasAlternative === true)!;
      const missingAlternative = transactNativeControl(project, branch.id, { hasAlternative: false });
      const invalidAlternative = expectSavedBlocked({ ...project, ...missingAlternative }, language, 'browser-module-invalid-alternative');
      const restored = transactNativeControl(invalidAlternative, branch.id, { hasAlternative: true });
      require(emitOwned(saveAndLoad({ ...invalidAlternative, ...restored }, `${language}-browser-module-restored-alternative`), `${language}-browser-module-restored-alternative`).source === generated,
        `${stem}: alternative recovery changed retained nodes or edges`);
      const rejected = generated.replace(/\breturn\s+(?:input|value)(?=\s*(?:;|\n|$))/, 'return MissingNativeValue');
      require(rejected !== generated, `${stem}: undeclared-binding native rejection calibration failed`);
      fixtures[language].push({ id: 'browser-module-rejected-native-binding', source: rejected, valid: false });
    }
    if (fixture.id === 'all-return' && language === 'cpp') {
      const scope = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'native_scope' && node.data.properties?.nativeScopeStyle === 'embedded')!;
      require(scope, `${stem}: embedded C++ arm is absent`);
      recordEdit({ ...project, ...transactNativeControl(project, scope.id, { scopeStyle: 'block' }) }, language, 'imported-scope-style-edit', scope.id, generated);
    }
    if (fixture.id === 'all-return' && language === 'rust') {
      const branch = Object.values(project.documents).flatMap(doc => doc.nodes).find(node => node.data.kindId === 'flow_branch')!;
      const tail = transactNativeControl(project, branch.id, { branchStyle: 'rust-tail' });
      const changed = saveAndLoad({ ...project, ...tail }, `${language}-imported-tail-style-edit`);
      // Explicit Returns remain visible and divergent. The native spelling may
      // be identical even though the authored Branch/Scope tail contexts change.
      const output = emitOwned(changed, `${language}-imported-tail-style-edit`);
      require(Object.values(changed.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'native_scope').every(node => node.data.properties?.nativeScopeTail === true), `${stem}: tail arm ownership did not update`);
      require(output.source === generated, `${stem}: tail-context edit rewrote explicit authored Returns`);
      savedMutations.push({ language, id: 'imported-tail-style-edit', diagnosticCodes: [] });
    }
  }
}

writeFileSync(join(directory, 'fixtures.json'), JSON.stringify(fixtures, null, 2) + '\n');
const retry = process.argv.find(argument => argument.startsWith('--retry-native='));
const compiler = Bun.spawn(['python', '-X', 'utf8', 'tools/validate_native_control_admission.py', ...(retry ? [retry] : [])], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
if (await compiler.exited !== 0) throw new Error('Imported native control compiler contrasts failed');
const native = JSON.parse(readFileSync(join(directory, 'results.json'), 'utf8')) as NativeReport;
require(!native.failures.length, 'Native source-admission evidence contains failures');
for (const [language, cases] of Object.entries(fixtures)) for (const fixture of cases) {
  const fact = native.cases.find(item => item.language === language && item.id === fixture.id);
  require(fact && fact.sourceSha256 === hash(fixture.source) && fact.expectedValid === fixture.valid && (fact.exitCode === 0) === fixture.valid && !fact.errors.length,
    `Actual imported Code-panel bytes/native expectation mismatch: ${language}/${fixture.id}`);
}
for (const observation of observations) {
  const [language, id] = observation.originalFact.split('/');
  const fact = [...native.retainedOriginalSources.cases, ...native.cases].find(item => item.language === language && item.id === id && item.sourceSha256 === observation.originalSha256);
  require(fact && fact.expectedValid && fact.exitCode === 0 && !fact.errors.length, `Exact independent original native fact missing: ${observation.originalFact}`);
}
const report = { scope: 'Handwritten original sources, real in-process worker service sealed acceptance, disk-loaded imported graph/IR26/canonical Code-panel/native syntax-type/edit/recovery evidence; browser Worker transport and UI/reimport workflows are separate gates',
  excludedSourceComments: ['cpp/nested-joins', 'rust/nested-joins', 'gdscript/nested-joins'], observations, edits, savedMutations, native };
writeFileSync(join(root, 'docs/design/native_control_admission_evidence.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`${observations.length} disk-loaded native control imports/${observations.reduce((sum, item) => sum + item.functions.length, 0)} functions/${observations.reduce((sum, item) => sum + item.owners, 0)} visible owners; ${edits.length} emitted edits; ${native.freshChecked} freshly checked native inputs/${native.retainedAdmissionCases} exact retained admission inputs; ${native.retainedOriginalSources.checked} unchanged original native facts retained. No fixture programs executed.`);
