/** Complete unit invocation worker/disk/Code-panel/native packet; no target execution. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeProject, normalizeProjectSnapshot, transactFunctionCall, transactNativeUnitReturn, transactNativeScalarExpressionProperty, type ProjectSnapshot } from '@vvs/graph-types';
import { transpileGraph } from '@vvs/transpiler';
import frozen from '../../../packages/source-import/test/native-unit-invocation-cases.json';
import { configureCSharpTestRuntime } from '../../../packages/source-import/test/csharpRuntime';
import { configureNativeInventoryRuntime } from '../../../packages/source-import/test/nativeInventoryRuntime';
import { configureGoTestRuntime } from '../../../packages/source-import/test/goRuntime';
import { analyzeNativeLocalSourceBodies, nativeScalarSourceCallSites } from '../../../packages/source-import/src/nativeLocalSourceBodies';
import { normalizedNativeScalarSyntax } from '../../../packages/source-import/src/nativeScalarSyntax';
import { normalizedCSharpSyntax } from '../../../packages/source-import/src/csharpSyntax';
import { normalizedPythonSyntax } from '../../../packages/source-import/src/python';
import { normalizedGoSyntax } from '../../../packages/source-import/src/go';
import { normalizedImportSyntax, reviewSourceReimport, acceptSourceReimport } from '../../../packages/source-import/src/validation';
import { runPinnedCSharpOracle } from '../../../packages/source-import/scripts/csharpNativeOracle';
import { createSourceImportWorkerService } from '../src/lib/sourceImportWorkerService';
import type { WorkerGraphReview } from '../src/lib/sourceImportWorkerProtocol';
import { emitProjectLikeCodePanel } from '../src/lib/emitProjectCode';
import { loadProjectSnapshotFromPath, saveProjectSnapshotToPath } from '../src/lib/projectFolder/nodeIo';
import { compareOwnedCodePanelFunction } from './unit_invocation_acceptance_helpers';

configureCSharpTestRuntime(); configureNativeInventoryRuntime(); configureGoTestRuntime();
type Language = 'cpp' | 'rust' | 'gdscript' | 'csharp' | 'go' | 'javascript' | 'python';
type Fixture = { id: string; source: string; mapped: boolean; nativeValid: boolean | null; functions?: string[]; unitReturns?: number; unitTails?: number; voidConversions?: number; resultFacts?: string; prerequisite?: string };
const fixtures = frozen as Record<Language | 'verse', Fixture[]>;
const root = join(import.meta.dir, '../../..'), directory = join(root, 'scratch/unit-invocations');
mkdirSync(directory, { recursive: true });
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const require = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const retry = process.argv.find(arg => arg.startsWith('--retry-native='))?.slice('--retry-native='.length);
const selected = retry === undefined ? undefined : retry ? retry.split(',') : [];
const inputs: { language: Language; id: string; source: string; valid: boolean }[] = [];
const observations: object[] = [], mutations: object[] = [], failures: string[] = [];
const sites = new Map<string, ReturnType<typeof nativeScalarSourceCallSites>>();
const owners = new Map<string, readonly { name: string; start: number; end: number; nativeReturnType: string }[]>();
const extensions = { cpp: 'cpp', rust: 'rs', gdscript: 'gd', csharp: 'cs', go: 'go', javascript: 'js', python: 'py' };
const normalized = (source: string, language: Language) => language === 'csharp' ? normalizedCSharpSyntax(source) : language === 'javascript' ? normalizedImportSyntax(source)
  : language === 'python' ? normalizedPythonSyntax(source) : language === 'go' ? normalizedGoSyntax(source) : normalizedNativeScalarSyntax(source, language);
function input(language: Language, id: string, source: string, valid = true) {
  require(!inputs.some(item => item.language === language && item.id === id), `Duplicate compiler input ${language}/${id}`);
  inputs.push({ language, id, source, valid });
}
function reload(project: ProjectSnapshot, label: string) {
  const saved = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)));
  require(saved && JSON.stringify(saved.documents) === JSON.stringify(project.documents), `${label}: load changed authored graph`);
  return saved!;
}
function emit(project: ProjectSnapshot, label: string) {
  require(!analyzeProject(project).diagnostics.some(item => item.level === 'error'), `${label}: project analysis blocked`);
  const result = emitProjectLikeCodePanel(project);
  require(result.files.length === 1 && !result.files[0].content.includes('(x)'), `${label}: split/blocked Code panel`);
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) if (!['function_entry', 'function_define'].includes(String(node.data.kindId)))
    require(result.sourceMap[node.id]?.length, `${label}: missing visible source owner ${node.id}`);
  writeFileSync(join(directory, label + '.code-panel.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}
function block(project: ProjectSnapshot, label: string) {
  const saved = reload(project, label);
  require(analyzeProject(saved).diagnostics.some(item => item.level === 'error'), `${label}: invalid unit contract admitted`);
  let blocked = false; try { emitProjectLikeCodePanel(saved); } catch { blocked = true; }
  require(blocked, `${label}: invalid unit graph emitted`);
  mutations.push({ id: label, authoredStateRetained: true, blocking: true });
}
async function binding(language: Language, id: string, source: string) {
  if (language !== 'cpp' && language !== 'rust' && language !== 'gdscript') return;
  const report = await analyzeNativeLocalSourceBodies(source, language, { controlBodies: true, inferredLocals: true });
  require(!report.headerDiagnostics.length && !report.records.some(record => record.diagnostic), `${language}/${id}: source binding rejection`);
  sites.set(`${language}/${id}`, report.records.flatMap(record => nativeScalarSourceCallSites(record.statements ?? [])));
  owners.set(`${language}/${id}`, report.records.map(record => record.owner));
}
for (const [rawLanguage, rows] of Object.entries(fixtures)) {
  if (rawLanguage === 'verse') { observations.push({ language: 'verse', graphAdmission: 'blocked', nativeAcceptance: 'unverified', prerequisite: rows[0].prerequisite }); continue; }
  const language = rawLanguage as Language;
  for (const fixture of rows) {
    const label = `${language}-${fixture.id}`, fileName = `Units.${extensions[language]}`;
    input(language, fixture.id + '-original', fixture.source, fixture.nativeValid === true);
    try {
      const service = createSourceImportWorkerService(), config = { language, source: fixture.source, fileName, mapStart: false, entryPolicy: 'library' as const };
      const response = await service({ ...config, id: 1, kind: 'review', regionIndex: 0 });
      if (!fixture.mapped) {
        require(!response.ok || !(response.result as WorkerGraphReview).snapshot, `${label}: unmapped/native-invalid source admitted`);
        observations.push({ language, id: fixture.id, nativeValid: fixture.nativeValid, graphAdmission: 'blocked' }); continue;
      }
      require(response.ok, `${label}: worker source review rejected`);
      if (!response.ok) throw new Error(response.error);
      const review = response.result as WorkerGraphReview;
      require(review.snapshot && !review.diagnostics.length, `${label}: ${review.diagnostics.join('; ')}`);
      const forged = structuredClone(review.snapshot); forged.projectDetails.description += 'forged';
      const denied = await service({ ...config, id: 2, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(forged) });
      require(!denied.ok, `${label}: changed sealed graph accepted`);
      const accepted = await service({ ...config, id: 3, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) });
      require(accepted.ok, `${label}: actual sealed graph rejected`);
      if (!accepted.ok) throw new Error(accepted.error);
      const project = accepted.result as ProjectSnapshot, folder = join(directory, 'projects', label);
      saveProjectSnapshotToPath(folder, project);
      const saved = loadProjectSnapshotFromPath(folder);
      require(saved && JSON.stringify(saved.documents) === JSON.stringify(project.documents), `${label}: disk graph drift`);
      const result = emit(saved!, label), code = result.files[0].content;
      require(code === review.generated && normalized(code, language) === normalized(fixture.source, language), `${label}: full worker/disk/source Code-panel drift`);
      input(language, fixture.id + '-generated', code);
      if (fixture.id === 'scalar-c-style-cast' || fixture.id === 'scalar-functional-and-alias-casts') {
        const cast = Object.values(saved!.documents).flatMap(doc => doc.nodes).find(node => node.data.properties?.nativeTargetType === 'bool')!;
        const edited = transactNativeScalarExpressionProperty(saved!, cast.id, 'nativeConversionStyle', 'static-cast');
        const output = emit({ ...saved!, ...edited }, `${label}-edited`).files[0].content;
        require(output.includes('return static_cast<bool>(input);'), `${label}: authored cast syntax edit did not emit`);
        input(language, fixture.id + '-edited', output);
      }
      await binding(language, fixture.id + '-original', fixture.source);
      await binding(language, fixture.id + '-generated', code);
      const nodes = Object.values(saved!.documents).flatMap(doc => doc.nodes);
      const calls = nodes.filter(node => node.data.kindId === 'vvs.project.call_function');
      const unit = calls.filter(call => call.data.properties?.callPlacement === 'unit-operand');
      const tails = calls.filter(call => call.data.properties?.nativeInvocationStyle === 'rust-unit-tail');
      const conversions = nodes.filter(node => node.data.kindId === 'native_void_conversion');
      require(unit.length === (fixture.unitReturns ?? 0) && tails.length === (fixture.unitTails ?? 0), `${label}: invocation position count differs`);
      require(conversions.length === (fixture.voidConversions ?? 0), `${label}: void conversion owner count differs`);
      if (fixture.resultFacts === 'unknown') require(calls.every(call => call.data.properties?.callPlacement === 'expression' && call.data.outputs.filter(port => port.type !== 'execution').every(port => port.type === 'data_any'))
        && !nodes.some(node => node.data.inputs.concat(node.data.outputs).some(port => port.type === 'unit_invocation')), `${label}: dynamic result fabricated unit domain`);
      for (const call of unit) {
        require(call.data.properties?.nativeInvocationVersion === 1 && JSON.stringify(call.data.outputs.map(port => [port.id, port.type])) === JSON.stringify([['unit_out', 'unit_invocation']]), `${label}: unit pin contract differs`);
        const doc = Object.values(saved!.documents).find(doc => doc.nodes.some(node => node.id === call.id))!, edges = doc.edges.filter(edge => edge.source === call.id);
        require(edges.length === 1 && edges[0].sourceHandle === 'unit_out' && edges[0].targetHandle === 'unit_call' && edges[0].data?.pinType === 'unit_invocation', `${label}: unit operand has wrong ownership`);
        const ret = doc.nodes.find(node => node.id === edges[0].target)!;
        require(ret.data.kindId === 'flow_return' && ret.data.properties?.nativeInvocationVersion === 1 && ret.data.properties?.nativeReturnStyle === 'explicit'
          && result.sourceMap[call.id]?.length && result.sourceMap[ret.id]?.length, `${label}: distinct Call/Return owners absent`);
      }
      for (const fn of saved!.functions) {
        const tabId = fn.overloads[0].graphTabId ?? fn.id, doc = saved!.documents[tabId];
        const preview = transpileGraph({ ...saved!, moduleName: saved!.projectDetails.moduleName, extendsType: saved!.projectDetails.extendsType,
          projectEvents: saved!.events, nodes: doc.nodes, edges: doc.edges, tabId, targetLanguage: language });
        writeFileSync(join(directory, `${label}-body-${fn.name}.code-panel.json`), JSON.stringify(preview, null, 2) + '\n');
        const body = preview.files[0].content;
        require(['cpp', 'rust', 'gdscript', 'python', 'javascript'].includes(language)
          && compareOwnedCodePanelFunction(code, body, language as 'cpp' | 'rust' | 'gdscript' | 'python' | 'javascript', fn.name), `${label}: actual owned body preview differs`);
      }
      const noSource = structuredClone(saved!);
      for (const node of Object.values(noSource.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
      require(emitProjectLikeCodePanel(reload(noSource, label)).files[0].content === code, `${label}: source cache supplied output`);
      const same = await reviewSourceReimport(saved!, fixture.source, fileName);
      require(!same.diagnostics.length && JSON.stringify(acceptSourceReimport(same, saved!, fixture.source)) === JSON.stringify(saved), `${label}: unchanged reimport modified authored project`);
      if (fixture.id === 'composed' && (language === 'cpp' || language === 'rust' || language === 'gdscript')) {
        const call = unit[0], retDoc = Object.values(saved!.documents).find(doc => doc.nodes.some(node => node.id === call.id))!;
        const ret = retDoc.nodes.find(node => node.id === retDoc.edges.find(edge => edge.source === call.id)!.target)!;
        const compatible = saved!.functions.find(fn => fn.name === (call.data.properties?.functionName === 'touchOther' ? 'touch' : 'touchOther'))!, scalar = saved!.functions.find(fn => fn.name === 'step')!;
        const edited = { ...saved!, ...transactFunctionCall(saved!, call.id, { functionId: compatible.id }) }, editedCode = emit(edited, label + '-compatible-target').files[0].content;
        require(editedCode !== code, `${label}: target edit had no authored effect`);
        input(language, fixture.id + '-edited-target', editedCode); await binding(language, fixture.id + '-edited-target', editedCode);
        const invalid = { ...saved!, ...transactFunctionCall(saved!, call.id, { functionId: scalar.id }) }; block(invalid, label + '-scalar-target');
        const recovered = { ...invalid, ...transactFunctionCall(reload(invalid, label), call.id, { functionId: call.data.graphBinding!.symbolId }) };
        require(emit(recovered, label + '-target-recovered').files[0].content === code, `${label}: target recovery drift`);
        const bare = { ...saved!, ...transactNativeUnitReturn(saved!, ret.id, { operand: 'bare' }) }; block(bare, label + '-bare-return');
        const restored = { ...bare, ...transactNativeUnitReturn(reload(bare, label), ret.id, { operand: 'unit-call' }) };
        require(emit(restored, label + '-operand-recovered').files[0].content === code, `${label}: Return operand recovery drift`);
        for (const kind of ['missing-version', 'unknown-version', 'inline', 'shared', 'orphan', 'scalar-wire'] as const) {
          const draft = structuredClone(saved!), doc = Object.values(draft.documents).find(doc => doc.nodes.some(node => node.id === call.id))!, node = doc.nodes.find(node => node.id === call.id)!;
          if (kind === 'missing-version') delete node.data.properties!.nativeInvocationVersion;
          else if (kind === 'unknown-version') node.data.properties!.nativeInvocationVersion = 99;
          else if (kind === 'inline') doc.nodes.find(node => node.id === ret.id)!.data.inlineValues = { unit_call: '' };
          else if (kind === 'shared') doc.edges.push({ ...doc.edges.find(edge => edge.source === call.id)!, id: call.id + '-shared' });
          else if (kind === 'orphan') doc.edges = doc.edges.filter(edge => edge.source !== call.id);
          else doc.edges.find(edge => edge.source === call.id)!.data = { pinType: 'data_any' };
          block(draft, label + '-' + kind);
        }
        if (language === 'rust') {
          const tail = tails[0], statement = { ...saved!, ...transactFunctionCall(saved!, tail.id, { invocationStyle: 'statement' }) };
          const statementCode = emit(statement, label + '-semicolon-edit').files[0].content;
          require(statementCode !== code && statementCode.includes('touch(step(value));'), `${label}: authored semicolon edit absent`);
          input(language, fixture.id + '-edited-semicolon', statementCode); await binding(language, fixture.id + '-edited-semicolon', statementCode);
          const tailAgain = { ...statement, ...transactFunctionCall(reload(statement, label), tail.id, { invocationStyle: 'rust-unit-tail' }) };
          require(emit(tailAgain, label + '-tail-recovered').files[0].content === code, `${label}: unit tail recovery drift`);
        }
      }
      observations.push({ language, id: fixture.id, graphAdmission: 'accepted', originalSha256: hash(fixture.source), generatedSha256: hash(code), unitReturns: unit.length, unitTails: tails.length,
        sealedWorker: true, diskLoaded: true, bodyAndWholeCodePanel: true, noSourceCache: true, unchangedReimport: true });
    } catch (error) { failures.push(`${label}: ${error instanceof Error ? error.message : String(error)}`); }
  }
}
writeFileSync(join(directory, 'native-fixtures.json'), JSON.stringify(Object.fromEntries(['cpp', 'rust', 'gdscript'].map(language => [language, inputs.filter(item => item.language === language).map(({ id, source, valid }) => ({ id, source, valid }))])), null, 2) + '\n');
writeFileSync(join(directory, 'dynamic-fixtures.json'), JSON.stringify(inputs.filter(item => item.language === 'javascript' || item.language === 'python'), null, 2) + '\n');
const run = async (args: string[]) => { const job = Bun.spawn(args, { cwd: root, stdout: 'inherit', stderr: 'inherit' }); return await job.exited; };
const nativeSelection = selected?.filter(id => /^(cpp|rust|gdscript)\//.test(id));
const nativeExit = await run(['python', '-X', 'utf8', 'tools/validate_unit_invocations.py', ...(nativeSelection !== undefined ? [`--retry-native=${nativeSelection.join(',')}`] : [])]);
const native = JSON.parse(readFileSync(join(directory, 'results.json'), 'utf8'));
if (nativeExit) failures.push('Pinned native unit invocation matrix failed');
const dynamicSelection = selected?.filter(id => /^(javascript|python)\//.test(id));
const dynamicExit = await run(['py', '-3.11', 'tools/validate_direct_dynamic_calls.py', '--output-directory=scratch/unit-invocations', ...(dynamicSelection !== undefined ? [`--retry-native=${dynamicSelection.join(',')}`] : [])]);
const dynamic = JSON.parse(readFileSync(join(directory, 'dynamic-results.json'), 'utf8'));
if (dynamicExit) failures.push('Pinned dynamic readiness compilation failed');
const offset = (source: string, range: { begin: { offset: number }; end: { offset: number; tokLen: number } }) => ({ start: Buffer.from(source).subarray(0, range.begin.offset).toString('utf8').length, end: Buffer.from(source).subarray(0, range.end.offset + range.end.tokLen).toString('utf8').length });
for (const item of inputs.filter(item => item.valid && (item.language === 'cpp' || item.language === 'rust' || item.language === 'gdscript'))) {
  const sourceSites = sites.get(`${item.language}/${item.id}`); if (!sourceSites) continue;
  try {
    const fact = native.invocationFacts.find((value: { language: string; id: string }) => value.language === item.language && value.id === item.id);
    require(fact, `${item.language}/${item.id}: compiler invocation facts absent`);
    if (item.language === 'cpp') {
      require(fact.calls.length === sourceSites.length, `${item.id}: Clang call count differs`);
      for (const site of sourceSites) {
        const observed = fact.calls.find((call: { range: Parameters<typeof offset>[1] }) => { const at = offset(item.source, call.range); return at.start === site.call.start && at.end === site.call.end; });
        const decl = fact.declarations.find((declaration: { id: string }) => declaration.id === observed?.target.id);
        require(observed && decl && observed.target.name === site.call.callee.name && observed.nativeType.qualType === site.call.callee.nativeReturnType
          && offset(item.source, decl.range).start === site.call.callee.start && offset(item.source, decl.range).end === site.call.callee.end
          && observed.arguments.length === site.call.args.length && observed.arguments.every((argument: { range: Parameters<typeof offset>[1]; nativeType: { qualType: string } }, index: number) => {
            const at = offset(item.source, argument.range); return at.start === site.call.args[index].start && at.end === site.call.args[index].end && argument.nativeType.qualType === site.call.callee.parameters[index].nativeType;
          }), `${item.id}: Clang actual declaration/arguments/result differs`);
        if (site.placement === 'unit-operand') require(fact.returns.some((ret: { rootKind: string; groupDepth: number; operandType: { qualType: string }; rootRange: Parameters<typeof offset>[1]; calls: { target: { id: string } }[] }) => ret.rootKind === 'CallExpr'
          && ret.groupDepth === (site.groupDepth ?? 0) && ret.operandType.qualType === 'void'
          && offset(item.source, ret.rootRange).start === site.call.start && offset(item.source, ret.rootRange).end === site.call.end
          && ret.calls[0]?.target.id === observed.target.id), `${item.id}: actual Clang ReturnStmt does not own resolved void CallExpr`);
      }
      if (item.id.startsWith('void-conversion-return-')) require(fact.returns.some((ret: { rootKind: string; castKind: string; operandType: { qualType: string }; calls: { nativeType: { qualType: string }; target: { name: string } }[] }) =>
        ret.rootKind === 'CStyleCastExpr' && ret.castKind === 'ToVoid' && ret.operandType.qualType === 'void' && ret.calls.length === 1
        && ret.calls[0].target.name === 'step' && ret.calls[0].nativeType.qualType === 'int'), `${item.id}: Clang did not witness the explicit conversion and its scalar Call`);
    } else if (item.language === 'rust') {
      const nativeOwners = owners.get(`${item.language}/${item.id}`)!;
      require(JSON.stringify(fact.functions.map((fn: { name: string }) => fn.name).sort()) === JSON.stringify(nativeOwners.map(owner => owner.name).sort()), `${item.id}: typed MIR actual function ownership differs`);
      const actual = fact.functions.flatMap((fn: { name: string; calls: { target: string; nativeReturnType: string; arguments: { nativeType: string }[] }[] }) => fn.calls.map(call => JSON.stringify([fn.name, call.target, call.nativeReturnType, call.arguments.map(arg => arg.nativeType)]))).sort();
      const expected = sourceSites.map(site => { const owner = nativeOwners.find(owner => site.call.start >= owner.start && site.call.end <= owner.end)!;
        return JSON.stringify([owner.name, site.call.callee.name, site.call.callee.nativeReturnType === 'void' ? '()' : site.call.callee.nativeReturnType, site.call.callee.parameters.map(parameter => parameter.nativeType)]); }).sort();
      require(JSON.stringify(actual) === JSON.stringify(expected), `${item.id}: typed MIR unit callee/arguments differ`);
    } else for (const site of sourceSites) {
      const method = fact.methods.find((method: { name: string }) => method.name === site.call.callee.name), types: Record<string, number> = { void: 0, bool: 1, int: 2 };
      require(method && method.return.type === types[site.call.callee.nativeReturnType] && method.args.length === site.call.callee.parameters.length
        && method.args.every((argument: { name: string; type: number }, index: number) => argument.name === site.call.callee.parameters[index].name && argument.type === types[site.call.callee.parameters[index].nativeType]), `${item.id}: Godot actual unit/scalar method signature differs`);
      if (site.placement === 'unit-operand') require(method.return.type === 0, `${item.id}: Godot explicit unit Return callee is not declared void`);
    }
  } catch (error) { failures.push(`${item.language}/${item.id}: ${String(error)}`); }
}
const csharpInputs = inputs.filter(item => item.language === 'csharp'), priorCsharp = existsSync(join(directory, 'csharp-results.json')) ? JSON.parse(readFileSync(join(directory, 'csharp-results.json'), 'utf8')) : undefined;
const oracleHash = hash(readFileSync(join(root, 'packages/source-import/test/native-csharp/Program.cs'))), pinsHash = hash(readFileSync(join(root, 'packages/source-import/test/native-csharp/pins.json')));
const csharpFresh = csharpInputs.filter(item => selected === undefined || selected.includes(`csharp/${item.id}`));
const csharpRetained = csharpInputs.filter(item => !csharpFresh.includes(item)).map(item => {
  const fact = priorCsharp?.observations.find((value: { id: string }) => value.id === item.id), fingerprint = priorCsharp?.inputs.find((value: { id: string }) => value.id === item.id);
  require(priorCsharp?.oracleHash === oracleHash && priorCsharp?.pinsHash === pinsHash && fingerprint?.sourceSha256 === hash(item.source) && fact?.ok === item.valid, `${item.id}: retained Roslyn readiness differs`); return fact;
});
const csharp = csharpFresh.length ? runPinnedCSharpOracle({ cases: csharpFresh.map(item => ({ id: item.id, files: [{ path: 'Units.cs', source: item.source }, { path: 'TrustedWitness.cs', source: 'public class TrustedWitness { public static int TypeProbe() { var observed = 1; return observed; } }' }] })) }, { cacheFile: join(root, 'scratch/direct-calls/csharp-harness-cache.json') }) : { native: priorCsharp?.native, observations: [] as Record<string, unknown>[] };
csharp.observations.push(...csharpRetained);
for (const item of csharpInputs) if (csharp.observations.find(fact => fact.id === item.id)?.ok !== item.valid) failures.push(`csharp/${item.id}: independent native validity differs`);
writeFileSync(join(directory, 'csharp-results.json'), JSON.stringify({ ...csharp, oracleHash, pinsHash, inputs: csharpInputs.map(item => ({ id: item.id, sourceSha256: hash(item.source) })), freshChecked: csharpFresh.length, retainedChecked: csharpRetained.length }, null, 2) + '\n');
const goInputs = inputs.filter(item => item.language === 'go'), goResults: object[] = [];
if (goInputs.length) {
  const goVersion = Bun.spawnSync(['go', 'version']).stdout.toString().trim(), harness = join(root, 'scratch/go-fixture-validator.exe');
  require(goVersion === 'go version go1.26.4 windows/amd64', 'Pinned Go checker version differs');
  const sourceHash = hash(readFileSync(join(root, 'packages/source-import/test/native-go/main.go'))), prior = existsSync(join(directory, 'go-results.json')) ? JSON.parse(readFileSync(join(directory, 'go-results.json'), 'utf8')) : undefined;
  const established = JSON.parse(readFileSync(join(root, 'scratch/direct-calls/go-results.json'), 'utf8'));
  require(existsSync(harness) && established.goVersion === goVersion && established.harnessSourceSha256 === sourceHash && established.harnessSha256 === hash(readFileSync(harness)), 'Existing pinned Go trusted harness differs');
  for (const item of goInputs) {
    const retained = prior?.cases.find((fact: { id: string }) => fact.id === item.id);
    if (selected !== undefined && !selected.includes(`go/${item.id}`)) {
      require(retained?.sourceSha256 === hash(item.source) && prior.goVersion === goVersion && prior.harnessSha256 === established.harnessSha256 && retained.valid === item.valid, `${item.id}: retained Go contrast differs`); goResults.push(retained); continue;
    }
    const checked = Bun.spawnSync([harness], { stdin: Buffer.from(JSON.stringify([[item.source, item.source]])) });
    if ((checked.exitCode === 0) !== item.valid) failures.push(`go/${item.id}: native resultless Return contrast differs`);
    goResults.push({ id: item.id, sourceSha256: hash(item.source), valid: item.valid, exitCode: checked.exitCode, diagnostics: checked.stderr.toString() });
  }
  writeFileSync(join(directory, 'go-results.json'), JSON.stringify({ goVersion, harnessSourceSha256: sourceHash, harnessSha256: established.harnessSha256, cases: goResults }, null, 2) + '\n');
}
writeFileSync(join(root, 'docs/design/native_unit_invocation_evidence.json'), JSON.stringify({ scope: 'IR27 native unit invocation positions dependency group; wider eight-language goal incomplete', goalCompletion: 'incomplete', observations, mutations, inputCount: inputs.length, native, dynamic, csharp, go: goResults, failures,
  limits: ['Typed MIR supplies call facts; authored structural source comparison proves tail and grouping spelling.', 'Rust grouped naked tails and C++ conversions of operands beyond direct scalar Calls require further graph contracts.', 'Verse host/version/validator prerequisite remains unresolved.', 'Wider dispatch, overloads, effects, cleanup, suspension, types/classes and projects/dependencies remain full-goal requirements.'] }, null, 2) + '\n');
console.log(`Unit invocation batch: ${observations.length} readiness/import outcomes, ${inputs.length} independent native inputs, ${mutations.length} saved mutations; ${failures.length} failures; no fixture programs executed.`);
require(!failures.length, failures.join('\n'));
