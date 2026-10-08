import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeProject, normalizeProjectSnapshot, nativeSignature, CSHARP_SCALAR_PINS,
  editNativeScalarParameterType, editNativeScalarParameterMutability, transactNativeScalarSignature,
  transactCSharpScalarSignature, transactCSharpScalarLocal, transactCSharpScalarExpressionProperty, transactNativeScalarExpressionProperty,
  withNativeParameters, type ProjectSnapshot, type NativeScalarLanguage } from '@vvs/graph-types';
import { configureNativeInventoryRuntime } from '../../../packages/source-import/test/nativeInventoryRuntime';
import { configureCSharpTestRuntime } from '../../../packages/source-import/test/csharpRuntime';
import nativeCases from '../../../packages/source-import/test/native-parameter-write-cases.json';
import { normalizedNativeScalarSyntax } from '../../../packages/source-import/src/nativeScalarSyntax';
import { normalizedCSharpSyntax } from '../../../packages/source-import/src/csharpSyntax';
import { analyzeCSharpIntegralBindings } from '../../../packages/source-import/src/csharpBindings';
import { analyzeNativeLocalBindings } from '../../../packages/source-import/src/nativeLocalBindings';
import { runPinnedCSharpOracle, type CSharpOracleInput } from '../../../packages/source-import/scripts/csharpNativeOracle';
import { createSourceImportWorkerService } from '../src/lib/sourceImportWorkerService';
import type { WorkerGraphReview } from '../src/lib/sourceImportWorkerProtocol';
import { emitProjectLikeCodePanel } from '../src/lib/emitProjectCode';

configureNativeInventoryRuntime(); configureCSharpTestRuntime();
type Language = NativeScalarLanguage | 'csharp';
type Fixture = { id: string; source: string; valid: boolean; mapped?: boolean; supported?: boolean; analysisOnly?: boolean; functions: string[];
  bindingTargets?: { start: number; end: number; name: string; kind: string; slot?: number; declaration: { start: number; end: number } }[] };
type NativeInput = { id: string; source: string; valid: boolean };
const root = join(import.meta.dir, '../../..'), directory = join(root, 'scratch/binding-writes');
mkdirSync(directory, { recursive: true });
const csharpCases = JSON.parse(readFileSync(join(root, 'packages/source-import/test/csharp-boolean-binding-cases.json'), 'utf8')) as Fixture[];
const cases: Record<Language, Fixture[]> = { ...nativeCases, csharp: csharpCases };
const nativeInputs: Record<NativeScalarLanguage, NativeInput[]> = { cpp: [], rust: [], gdscript: [] };
const csharpInputs: (CSharpOracleInput['cases'][number] & { expectedValid: boolean; sourceSha256: string })[] = [];
const originalBindings = new Map<string, Awaited<ReturnType<typeof analyzeCSharpIntegralBindings>>>();
const cppBindings = new Map<string, { source: string; report: Awaited<ReturnType<typeof analyzeNativeLocalBindings>>; targets: Fixture['bindingTargets'] }>();
const observations: Record<string, unknown>[] = [], edits: Record<string, unknown>[] = [], mutations: Record<string, unknown>[] = [];
const hash = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex');
const require = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const retry = process.argv.find(arg => arg.startsWith('--retry-native='))?.slice('--retry-native='.length).split(',').filter(Boolean);
const normalize = (source: string, language: Language) => language === 'csharp' ? normalizedCSharpSyntax(source) : normalizedNativeScalarSyntax(source, language);
function input(language: Language, id: string, source: string, valid: boolean) {
  if (language === 'csharp') csharpInputs.push({ id: `${language}/${id}`, expectedValid: valid, sourceSha256: hash(source), files: [
    { path: 'BindingWrites.cs', source },
    { path: 'BindingWriteNativeWitness.cs', source: 'class BindingWriteNativeWitness { static void Check() { bool observed = true; } }' },
  ] });
  else nativeInputs[language].push({ id, source, valid });
}
function reload(project: ProjectSnapshot, stem: string) {
  const path = join(directory, stem + '.vvs.json');
  writeFileSync(path, JSON.stringify(project, null, 2) + '\n');
  const loaded = normalizeProjectSnapshot(JSON.parse(readFileSync(path, 'utf8')))!;
  require(loaded && JSON.stringify(loaded.documents) === JSON.stringify(project.documents), `${stem}: hydration rewrote authored documents`);
  return loaded;
}
function emit(project: ProjectSnapshot, stem: string) {
  const errors = analyzeProject(project).diagnostics.filter(item => item.level === 'error');
  require(!errors.length, `${stem}: ${JSON.stringify(errors)}`);
  const result = emitProjectLikeCodePanel(project);
  require(result.files.length === 1 && !result.files[0].content.includes('(x)'), `${stem}: unsupported or split Code-panel output`);
  const source = result.files[0].content, lines = source.split('\n');
  let owners = 0;
  for (const document of Object.values(project.documents)) for (const node of document.nodes) {
    if (['function_entry', 'function_define'].includes(String(node.data.kindId))) continue;
    const spans = result.sourceMap[node.id];
    require(spans?.length, `${stem}: missing Code-panel owner ${node.id}`);
    for (const span of spans ?? []) require(span.startLine > 0 && span.endLine >= span.startLine && span.endLine <= lines.length
      && span.startCol > 0 && span.startCol <= lines[span.startLine - 1].length + 1
      && span.endCol > 0 && span.endCol <= lines[span.endLine - 1].length + 1, `${stem}: invalid visible source range ${node.id}`);
    owners++;
  }
  writeFileSync(join(directory, stem + '.code-panel.json'), JSON.stringify(result, null, 2) + '\n');
  return { source, owners };
}
function blocked(project: ProjectSnapshot, language: Language, id: string) {
  const saved = reload(project, `${language}-${id}`), errors = analyzeProject(saved).diagnostics.filter(item => item.level === 'error');
  require(errors.length, `${language}/${id}: invalid saved ownership/types admitted`);
  let rejected = false; try { emitProjectLikeCodePanel(saved); } catch { rejected = true; }
  require(rejected, `${language}/${id}: invalid saved graph generated source`);
  mutations.push({ language, id, diagnostics: [...new Set(errors.map(item => item.code))] });
  return saved;
}
function edited(project: ProjectSnapshot, language: Language, id: string, original: string) {
  const saved = reload(project, `${language}-${id}`), output = emit(saved, `${language}-${id}`);
  require(output.source !== original, `${language}/${id}: authored edit unchanged`);
  input(language, id, output.source, true);
  edits.push({ language, id, generatedSha256: hash(output.source), owners: output.owners });
  return saved;
}
for (const language of ['cpp', 'rust', 'gdscript', 'csharp'] as const) for (const fixture of cases[language]) {
  const stem = `${language}-${fixture.id}`, fileName = `BindingWrites.${{ cpp: 'cpp', rust: 'rs', gdscript: 'gd', csharp: 'cs' }[language]}`;
  input(language, `${fixture.id}-original`, fixture.source, fixture.valid);
  if (language === 'csharp' && fixture.analysisOnly) originalBindings.set(`csharp/${fixture.id}-original`, await analyzeCSharpIntegralBindings(fixture.source));
  if (language === 'cpp' && fixture.analysisOnly) cppBindings.set(`${fixture.id}-original`, {
    source: fixture.source, report: await analyzeNativeLocalBindings(fixture.source, language), targets: fixture.bindingTargets,
  });
  const service = createSourceImportWorkerService(), config = { language, source: fixture.source, fileName, mapStart: false, entryPolicy: 'library' as const };
  const response = await service({ ...config, id: 1, kind: 'review', regionIndex: 0 });
  if (!fixture.valid || fixture.mapped === false || fixture.supported === false) {
    require(!response.ok || !(response.result as WorkerGraphReview).snapshot, `${stem}: native-invalid or unmapped source was admitted`);
    mutations.push({ language, id: fixture.id, nativeValid: fixture.valid, graphAdmission: 'blocked' });
    continue;
  }
  require(response.ok, `${stem}: worker review failed`);
  if (!response.ok) throw new Error(response.error);
  const review = response.result as WorkerGraphReview;
  require(review.snapshot && !review.diagnostics.length, `${stem}: ${review.diagnostics.join('; ')}`);
  const accepted = await service({ ...config, id: 2, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) });
  if (!accepted.ok) throw new Error(`${stem}: sealed worker accept: ${accepted.error}`);
  const project = reload(accepted.result as ProjectSnapshot, stem), output = emit(project, stem);
  require(project.functions.map(fn => fn.name).join('|') === fixture.functions.join('|'), `${stem}: actual functions/order differ`);
  require(output.source === review.generated && normalize(output.source, language) === normalize(fixture.source, language), `${stem}: source/worker/Code-panel structural drift`);
  for (const document of Object.values(project.documents)) for (const node of document.nodes) {
    const origin = node.data.properties?.sourceOrigin as { start: number; end: number; sourceSha256: string } | undefined;
    require(origin && origin.start >= 0 && origin.end > origin.start && origin.end <= fixture.source.length && origin.sourceSha256 === hash(fixture.source), `${stem}: source ownership drift ${node.id}`);
  }
  const noProvenance = structuredClone(project);
  for (const document of Object.values(noProvenance.documents)) for (const node of document.nodes) {
    delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; delete node.data.properties?.sourceParameterOrigins;
  }
  require(emitProjectLikeCodePanel(noProvenance).files[0].content === output.source, `${stem}: cached source substituted for visible ownership`);
  input(language, `${fixture.id}-generated`, output.source, true);
  observations.push({ language, id: fixture.id, originalSha256: hash(fixture.source), generatedSha256: hash(output.source),
    functions: fixture.functions, visibleCodeOwners: output.owners, parameterSetters: Object.values(project.documents).flatMap(doc => doc.nodes).filter(node => node.data.kindId === 'parameter_set').length });
  if (language === 'csharp') originalBindings.set(`csharp/${fixture.id}-original`, await analyzeCSharpIntegralBindings(fixture.source));
  if (language === 'cpp' && ['shadow', 'browser-module'].includes(fixture.id)) cppBindings.set(`${fixture.id}-original`, {
    source: fixture.source, report: await analyzeNativeLocalBindings(fixture.source, language), targets: fixture.bindingTargets,
  });
  if (fixture.id !== 'browser-module') continue;
  const nodes = Object.values(project.documents).flatMap(doc => doc.nodes), setter = nodes.find(node => node.data.kindId === 'parameter_set')!;
  require(setter, `${stem}: composed module lacks a parameter write`);
  const bodyId = Object.entries(project.documents).find(([, document]) => document.nodes.some(node => node.id === setter.id))![0];
  const edgeShape = JSON.stringify(project.documents[bodyId].edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle]));
  for (const [id, mutate] of [
    ['forged-slot', (p: ProjectSnapshot) => { p.documents[bodyId].nodes.find(node => node.id === setter.id)!.data.graphBinding!.parameterId = 'foreign-slot'; }],
    ['forged-owner', (p: ProjectSnapshot) => { p.documents[bodyId].nodes.find(node => node.id === setter.id)!.data.graphBinding!.symbolId = p.functions.find(fn => fn.id !== setter.data.graphBinding!.symbolId)!.id; }],
    ['hidden-value', (p: ProjectSnapshot) => { p.documents[bodyId].nodes.find(node => node.id === setter.id)!.data.inlineValues = { val: true }; }],
    ['forged-entry', (p: ProjectSnapshot) => { p.documents[bodyId].nodes.find(node => node.data.kindId === 'function_entry')!.data.outputs.find(pin => pin.id === setter.data.graphBinding!.parameterId)!.type = 'data_any'; }],
  ] as const) { const changed = structuredClone(project); mutate(changed); blocked(changed, language, id); }
  const definition = nodes.find(node => node.data.kindId === 'function_implement' && node.data.graphBinding?.symbolId === setter.data.graphBinding?.symbolId)!;
  const parameters = nativeSignature(definition.data)!;
  const slot = parameters.find(parameter => parameter.id === setter.data.graphBinding?.parameterId)!;
  const changed = language === 'csharp' ? withNativeParameters(definition.data, parameters.map(parameter => parameter.id === slot.id ? { ...parameter, nativeType: parameter.nativeType === 'bool' ? 'int' : 'bool' } : parameter))
    : editNativeScalarParameterType(definition.data, slot.id, slot.nativeType === 'bool' ? language === 'rust' ? 'i32' : 'int' : 'bool');
  const applySignature = (p: ProjectSnapshot, data: typeof definition.data) => language === 'csharp'
    ? { ...p, ...transactCSharpScalarSignature(p, definition.id, data) } : { ...p, ...transactNativeScalarSignature(p, definition.id, data) };
  const invalid = blocked(applySignature(project, changed), language, 'signature-type-invalid');
  require(JSON.stringify(invalid.documents[bodyId].edges.map(edge => [edge.id, edge.source, edge.sourceHandle, edge.target, edge.targetHandle])) === edgeShape, `${stem}: signature edit dropped authored wiring`);
  const recovered = reload(applySignature(invalid, definition.data), `${language}-signature-type-recovered`);
  require(emit(recovered, `${language}-signature-type-recovered`).source === output.source, `${stem}: signature recovery changed actual source`);
  if (language === 'cpp' || language === 'rust') {
    const readonly = blocked(applySignature(project, editNativeScalarParameterMutability(definition.data, slot.id, false)), language, 'parameter-readonly-invalid');
    require(emit(reload(applySignature(readonly, definition.data), `${language}-parameter-readonly-recovered`), `${language}-parameter-readonly-recovered`).source === output.source, `${stem}: readonly recovery failed`);
  }
  const literal = nodes.find(node => node.data.kindId === 'expr_native_literal' && node.data.properties?.payload === 'true')!;
  require(literal, `${stem}: composed Boolean initializer absent`);
  const literalProject = { ...project, ...(language === 'csharp'
    ? transactCSharpScalarExpressionProperty(project, literal.id, 'payload', 'false') : transactNativeScalarExpressionProperty(project, literal.id, 'payload', 'false')) };
  edited(literalProject, language, 'boolean-initializer-edit', output.source);
  if (language === 'csharp') {
    const local = nodes.find(node => node.data.kindId === 'var_define' && node.data.properties?.nativeLocalStyle === 'csharp-var')!;
    require(local, `${stem}: composed inferred Boolean declaration absent`);
    edited({ ...project, ...transactCSharpScalarLocal(project, local.id, { style: 'csharp-typed' }) }, language, 'inferred-to-typed-local-edit', output.source);
    const chainOwner = project.functions.find(fn => fn.name === 'Change')!;
    const chainLiteral = project.documents[chainOwner.id].nodes.find(node => node.data.kindId === 'expr_native_literal')!;
    const wrongDomain = { ...project, ...transactCSharpScalarExpressionProperty(project, chainLiteral.id, 'nativeDomain', 'csharp-integer') };
    const savedWrongDomain = blocked(wrongDomain, language, 'inferred-literal-domain-invalid');
    const changedChain = edited({ ...savedWrongDomain, ...transactCSharpScalarExpressionProperty(savedWrongDomain, chainLiteral.id, 'payload', '1') }, language, 'inferred-literal-chain-edit', output.source);
    for (const variable of changedChain.variables.filter(variable => variable.graphTabId === chainOwner.id)) require(variable.type === CSHARP_SCALAR_PINS.int, `${stem}: inferred chain index did not reconcile`);
    const booleanDomain = blocked({ ...changedChain, ...transactCSharpScalarExpressionProperty(changedChain, chainLiteral.id, 'nativeDomain', 'csharp-bool') }, language, 'inferred-literal-domain-recovery-invalid');
    const recoveredChain = reload({ ...booleanDomain, ...transactCSharpScalarExpressionProperty(booleanDomain, chainLiteral.id, 'payload', 'true') }, `${language}-inferred-chain-recovered`);
    require(emit(recoveredChain, `${language}-inferred-chain-recovered`).source === output.source, `${stem}: inferred literal chain recovery changed source`);
  }
}

writeFileSync(join(directory, 'native-fixtures.json'), JSON.stringify(nativeInputs, null, 2) + '\n');
const selectedNative = retry?.filter(key => !key.startsWith('csharp/'));
const compiler = Bun.spawn(['python', '-X', 'utf8', 'tools/validate_binding_writes.py', ...(selectedNative ? [`--retry-native=${selectedNative.join(',')}`] : [])], { cwd: root, stdout: 'inherit', stderr: 'inherit' });
const compilerExit = await compiler.exited;
const native = JSON.parse(readFileSync(join(directory, 'results.json'), 'utf8'));
const oldCSharpPath = join(directory, 'csharp-results.json'), oldCSharp = existsSync(oldCSharpPath) ? JSON.parse(readFileSync(oldCSharpPath, 'utf8')) : undefined;
const nativePinsSha256 = hash(readFileSync(join(root, 'packages/source-import/test/native-csharp/pins.json'), 'utf8'));
const selectedCSharp = retry ? csharpInputs.filter(item => retry.includes(item.id)) : csharpInputs;
if (retry) require(retry.every(key => key.startsWith('csharp/') ? csharpInputs.some(item => item.id === key) : native.cases.some((item: { language: string; id: string }) => `${item.language}/${item.id}` === key)), 'Unknown native retry identity');
const compiledCSharp = runPinnedCSharpOracle({ cases: selectedCSharp }, { cacheFile: join(directory, 'csharp-oracle-cache.json') });
const csharpFacts = csharpInputs.map(item => {
  const selected = selectedCSharp.some(candidate => candidate.id === item.id), previous = oldCSharp?.cases?.find((row: { id: string }) => row.id === item.id);
  if (!selected) require(previous && previous.sourceSha256 === item.sourceSha256 && previous.expectedValid === item.expectedValid
    && oldCSharp.nativePinsSha256 === nativePinsSha256 && JSON.stringify(previous.files) === JSON.stringify(item.files)
    && JSON.stringify(oldCSharp.native) === JSON.stringify(compiledCSharp.native), `Retained C# source/profile differs: ${item.id}`);
  const observation = selected ? compiledCSharp.observations.find(row => row.id === item.id)! : previous.observation;
  require(observation, `${item.id}: missing independent Roslyn observation`);
  return { ...item, observation, evidenceMode: selected ? 'fresh' : 'retained' };
});
const nativeFailures: string[] = [...native.failures, ...csharpFacts.filter(item => item.observation.ok !== item.expectedValid)
  .map(item => `${item.id}: independent Roslyn validity differs ${JSON.stringify(item.observation)}`)];
const csharp = { native: compiledCSharp.native, nativePinsSha256, cases: csharpFacts, freshChecked: selectedCSharp.length, retainedChecked: csharpInputs.length - selectedCSharp.length };
writeFileSync(oldCSharpPath, JSON.stringify(csharp, null, 2) + '\n');
for (const [id, { source, report, targets }] of cppBindings) {
  const nativeFact = native.clangOwnership.find((item: { id: string }) => item.id === id);
  require(nativeFact && !report.diagnostics.length, `${id}: independent Clang ownership fact/binding report missing`);
  const position = (offset: number) => Buffer.from(source).subarray(0, offset).toString('utf8').length;
  const nativeDeclarations = nativeFact.declarations as { id: string; name: string; kind: string; location: { offset: number; tokLen: number } }[];
  const nativeReferences = nativeFact.references as { targetId: string; name: string; range: { begin: { offset: number }; end: { offset: number; tokLen: number } } }[];
  const assignmentTargets = nativeFact.assignmentTargets as typeof nativeReferences;
  for (const reference of report.references) {
    const binding = report.bindings.find(item => item.id === reference.bindingId)!;
    const actual = nativeReferences.find(item => position(item.range.begin.offset) === reference.start && position(item.range.end.offset + item.range.end.tokLen) === reference.end);
    const declaration = nativeDeclarations.find(item => item.id === actual?.targetId);
    require(actual?.name === binding.name && declaration?.name === binding.name
      && declaration.kind === (binding.kind === 'parameter' ? 'ParmVarDecl' : 'VarDecl')
      && position(declaration.location.offset) === binding.start && position(declaration.location.offset + declaration.location.tokLen) === binding.end,
    `${id}: Clang declaration/reference target differs at ${reference.start}`);
    require(reference.access !== 'write' || assignmentTargets.some(item => item.targetId === actual?.targetId
      && position(item.range.begin.offset) === reference.start && position(item.range.end.offset + item.range.end.tokLen) === reference.end),
    `${id}: Clang write access differs at ${reference.start}`);
  }
  for (const expected of targets ?? []) {
    const actual = assignmentTargets.filter(item => position(item.range.begin.offset) === expected.start && position(item.range.end.offset + item.range.end.tokLen) === expected.end);
    const declaration = nativeDeclarations.find(item => item.id === actual[0]?.targetId);
    require(actual.length === 1 && declaration?.name === expected.name
      && declaration.kind === (expected.kind === 'parameter' ? 'ParmVarDecl' : 'VarDecl')
      && position(declaration.location.offset) === expected.declaration.start && position(declaration.location.offset + declaration.location.tokLen) === expected.declaration.end,
    `${id}: actual Clang assignment does not target handwritten declaration at ${expected.start}`);
  }
  if (targets) require(JSON.stringify(report.references.filter(item => item.access === 'write').map(reference => {
    const binding = report.bindings.find(item => item.id === reference.bindingId)!;
    return { start: reference.start, end: reference.end, name: binding.name, kind: binding.kind,
      ...(binding.kind === 'parameter' ? { slot: 0 } : {}), declaration: { start: binding.start, end: binding.end } };
  })) === JSON.stringify(targets), `${id}: independently handwritten C++ shadow targets differ`);
}
for (const [id, bindingReport] of originalBindings) {
  require(!bindingReport.diagnostics.length, `${id}: binding report failed`);
  const observation = csharpFacts.find(item => item.id === id)!.observation;
  const bindings = observation.bindings as { path: string; start: number; end: number; nativeType: string; isConst: boolean }[];
  const references = observation.referencesByBinding as { path: string; start: number; end: number; declarationStart: number; declarationEnd: number; access: string }[];
  for (const binding of bindingReport.bindings) require(bindings.some(native => native.path === 'BindingWrites.cs' && native.start === binding.start && native.end === binding.end
    && native.nativeType === binding.type && native.isConst === binding.isConst), `${id}: exact native binding/type/readonly span differs ${binding.name}`);
  for (const reference of bindingReport.references) {
    const declaration = bindingReport.bindings.find(binding => binding.id === reference.bindingId)!;
    require(references.some(native => native.path === 'BindingWrites.cs' && native.start === reference.start && native.end === reference.end
      && native.declarationStart === declaration.start && native.declarationEnd === declaration.end
      && (native.access === reference.access || native.access === 'read-write')), `${id}: exact native reference/target ownership differs`);
  }
}
writeFileSync(join(root, 'docs/design/boolean_parameter_write_evidence.json'), JSON.stringify({
  scope: 'Independent four-language Boolean binding/scalar parameter writes; worker seals, disk/provenance-free Code-panel/visible source spans, native compilation/symbol ownership, authored edit invalid persistence/recovery; browser transport/lifecycle separate',
  observations, edits, mutations, native, csharp, nativeFailures, goalCompletion: 'incomplete',
}, null, 2) + '\n');
console.log(`${observations.length} imported disk projects/${observations.reduce((sum, item) => sum + Number(item.visibleCodeOwners), 0)} visible Code-panel owners; ${edits.length} emitted edits; ${native.freshChecked + csharp.freshChecked} fresh independent native inputs/${native.retainedChecked + csharp.retainedChecked} exact retained. No fixture programs executed.`);
require(compilerExit === 0 && !nativeFailures.length, `Independent native batch failed:\n${nativeFailures.join('\n')}`);
