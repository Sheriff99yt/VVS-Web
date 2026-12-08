/** Consolidated worker/Code-panel/native direct-call evidence, no target execution. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { analyzeProject, canonicalNativeScalarSignatureType, normalizeProjectSnapshot, transactFunctionCall, type ProjectSnapshot } from '@vvs/graph-types';
import { configureCSharpTestRuntime } from '../../../packages/source-import/test/csharpRuntime';
import { configureNativeInventoryRuntime } from '../../../packages/source-import/test/nativeInventoryRuntime';
import { configureGoTestRuntime } from '../../../packages/source-import/test/goRuntime';
import { analyzeCSharpIntegralBindings } from '../../../packages/source-import/src/csharpBindings';
import { analyzeNativeLocalSourceBodies, nativeScalarSourceCallSites } from '../../../packages/source-import/src/nativeLocalSourceBodies';
import { normalizedCSharpSyntax } from '../../../packages/source-import/src/csharpSyntax';
import { normalizedNativeScalarSyntax } from '../../../packages/source-import/src/nativeScalarSyntax';
import { normalizedPythonSyntax } from '../../../packages/source-import/src/python';
import { normalizedGoSyntax } from '../../../packages/source-import/src/go';
import { normalizedImportSyntax, reviewSourceReimport, acceptSourceReimport } from '../../../packages/source-import/src/validation';
import { runPinnedCSharpOracle } from '../../../packages/source-import/scripts/csharpNativeOracle';
import { createSourceImportWorkerService } from '../src/lib/sourceImportWorkerService';
import type { WorkerGraphReview } from '../src/lib/sourceImportWorkerProtocol';
import { emitProjectLikeCodePanel } from '../src/lib/emitProjectCode';
import { transpileGraph } from '@vvs/transpiler';
import dynamicCases from '../../../packages/source-import/test/direct-call-evaluation-cases.json';
import nativeCases from '../../../packages/source-import/test/native-direct-call-cases.json';
import csharpCases from '../../../packages/source-import/test/csharp-direct-call-cases.json';

configureCSharpTestRuntime(); configureNativeInventoryRuntime(); configureGoTestRuntime();
type Language = 'javascript' | 'python' | 'go' | 'csharp' | 'cpp' | 'rust' | 'gdscript';
const root = join(import.meta.dir, '../../..'), directory = join(root, 'scratch/direct-calls');
mkdirSync(directory, { recursive: true });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const require = (value: unknown, message: string): void => { if (!value) throw new Error(message); };
const retryValue = process.argv.find(arg => arg.startsWith('--retry-native='))?.slice('--retry-native='.length);
const selected = retryValue === undefined ? undefined : retryValue ? retryValue.split(',') : [];
const inputCases: { language: Language; id: string; source: string; valid: boolean }[] = [];
const observations: object[] = [], mutations: object[] = [], failures: string[] = [];
const csharpBindings = new Map<string, Awaited<ReturnType<typeof analyzeCSharpIntegralBindings>>>();
const nativeBindings = new Map<string, ReturnType<typeof nativeScalarSourceCallSites>>();
const nativeOwners = new Map<string, readonly { name: string; start: number; end: number; nativeReturnType: string }[]>();
const ext = { javascript: 'js', python: 'py', go: 'go', csharp: 'cs', cpp: 'cpp', rust: 'rs', gdscript: 'gd' };
function normalized(source: string, language: Language) {
  return language === 'csharp' ? normalizedCSharpSyntax(source) : language === 'go' ? normalizedGoSyntax(source)
    : language === 'python' ? normalizedPythonSyntax(source) : language === 'javascript' ? normalizedImportSyntax(source) : normalizedNativeScalarSyntax(source, language);
}
function addInput(language: Language, id: string, source: string, valid = true) {
  require(!inputCases.some(item => item.language === language && item.id === id), `Duplicate input ${language}/${id}`);
  inputCases.push({ language, id, source, valid });
}
function reload(project: ProjectSnapshot, label: string) {
  const saved = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)));
  require(saved && JSON.stringify(saved.documents) === JSON.stringify(project.documents), `${label}: reload changed authored graph`);
  return saved!;
}
function emit(project: ProjectSnapshot, label: string) {
  const errors = analyzeProject(project).diagnostics.filter(item => item.level === 'error');
  require(!errors.length, `${label}: ${JSON.stringify(errors)}`);
  const result = emitProjectLikeCodePanel(project);
  require(result.files.length === 1 && !result.files[0].content.includes('(x)'), `${label}: blocked/split output`);
  for (const doc of Object.values(project.documents)) for (const node of doc.nodes) if (!['function_entry', 'function_define'].includes(String(node.data.kindId)))
    require(result.sourceMap[node.id]?.length, `${label}: missing actual Code-panel source owner ${node.id}`);
  writeFileSync(join(directory, label + '.code-panel.json'), JSON.stringify(result, null, 2) + '\n');
  return result;
}
function assertBlocked(project: ProjectSnapshot, label: string) {
  const saved = reload(project, label);
  require(analyzeProject(saved).diagnostics.some(item => item.level === 'error'), `${label}: invalid saved call admitted`);
  let blocked = false; try { emitProjectLikeCodePanel(saved); } catch { blocked = true; }
  require(blocked, `${label}: invalid saved call emitted`);
  mutations.push({ id: label, persisted: true, blocking: true });
}
const fixtures: Record<Language, { id: string; source: string; functions?: string[]; valid?: boolean; nativeValid?: boolean; mapped?: boolean; supported?: boolean }[]> = {
  ...dynamicCases, ...nativeCases, csharp: csharpCases,
};
for (const language of Object.keys(fixtures) as Language[]) for (const fixture of fixtures[language]) {
  const stem = `${language}-${fixture.id}`, fileName = `Calls.${ext[language]}`, valid = fixture.nativeValid ?? fixture.valid ?? true;
  addInput(language, fixture.id + '-original', fixture.source, valid);
  try {
    if (language === 'csharp' && valid && fixture.mapped !== false && fixture.supported !== false) csharpBindings.set(fixture.id + '-original', await analyzeCSharpIntegralBindings(fixture.source));
    if (['cpp', 'rust', 'gdscript'].includes(language) && fixture.mapped !== false) {
      const report = await analyzeNativeLocalSourceBodies(fixture.source, language as 'cpp' | 'rust' | 'gdscript', { controlBodies: true, inferredLocals: true });
      require(!report.headerDiagnostics.length && !report.records.some(record => record.diagnostic), `${stem}: source ownership diagnostics ${JSON.stringify(report.records.filter(record => record.diagnostic))}`);
      nativeBindings.set(`${language}/${fixture.id}-original`, report.records.flatMap(record => nativeScalarSourceCallSites(record.statements ?? [])));
      nativeOwners.set(`${language}/${fixture.id}-original`, report.records.map(record => record.owner));
    }
    const service = createSourceImportWorkerService(), config = { language, source: fixture.source, fileName, mapStart: false, entryPolicy: 'library' as const };
    const response = await service({ ...config, id: 1, kind: 'review', regionIndex: 0 });
    if (!valid || fixture.mapped === false || fixture.supported === false) {
      require(!response.ok || !(response.result as WorkerGraphReview).snapshot, `${stem}: native-invalid/unmapped input admitted`);
      observations.push({ language, id: fixture.id, nativeValid: valid, graphAdmission: 'blocked' }); continue;
    }
    require(response.ok, `${stem}: worker rejected source`);
    if (!response.ok) throw new Error(response.error);
    const review = response.result as WorkerGraphReview;
    require(review.snapshot && !review.diagnostics.length, `${stem}: ${review.diagnostics.join('; ')}`);
    const accepted = await service({ ...config, id: 2, kind: 'accept', receipt: review.receipt, snapshotJson: JSON.stringify(review.snapshot) });
    require(accepted.ok, `${stem}: worker sealed acceptance failed`);
    if (!accepted.ok) throw new Error(accepted.error);
    const project = reload(accepted.result as ProjectSnapshot, stem), result = emit(project, stem), source = result.files[0].content;
    require(source === review.generated && normalized(source, language) === normalized(fixture.source, language), `${stem}: worker/Code-panel/source drift`);
    require(JSON.stringify(project.functions.map(fn => fn.name)) === JSON.stringify(fixture.functions), `${stem}: function identity/order drift`);
    const calls = Object.values(project.documents).flatMap(doc => doc.nodes.filter(node => node.data.kindId === 'vvs.project.call_function').map(node => ({ doc, node })));
    for (const { doc, node } of calls) {
      require(['expression', 'statement'].includes(String(node.data.properties?.callPlacement)), `${stem}: missing call placement`);
      if (node.data.properties?.callPlacement === 'expression') require(![...node.data.inputs, ...node.data.outputs].some(port => port.type === 'execution')
        && doc.edges.filter(edge => edge.source === node.id).length === 1, `${stem}: expression occurrence hoisted/shared`);
      const origin = node.data.properties?.sourceOrigin as { start: number; end: number; sourceSha256: string };
      require(origin && origin.start >= 0 && origin.end > origin.start && origin.end <= fixture.source.length && origin.sourceSha256 === hash(fixture.source), `${stem}: missing exact source occurrence`);
    }
    const noProvenance = structuredClone(project);
    for (const doc of Object.values(noProvenance.documents)) for (const node of doc.nodes) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    require(emitProjectLikeCodePanel(reload(noProvenance, stem)).files[0].content === source, `${stem}: cached original source emitted`);
    addInput(language, fixture.id + '-generated', source);
    if (language === 'go') {
      const fn = project.functions.find(fn => fn.name === 'compose')!, tab = fn.overloads[0].graphTabId ?? fn.id, body = project.documents[tab];
      const fragment = transpileGraph({ ...project, projectEvents: project.events, nodes: body.nodes, edges: body.edges, tabId: tab, targetLanguage: 'go', moduleName: project.projectDetails.moduleName }).files[0].content;
      require(fragment.startsWith('func compose(input int, flag bool) bool {'), `${stem}: body Code-panel native parameter header drift`);
      const start = source.indexOf('func compose(');
      require(start > 0 && normalized(source.slice(0, start) + fragment, 'go') === normalized(source, 'go'), `${stem}: body/full Code-panel structure drift`);
      addInput('go', fixture.id + '-body-preview', source.slice(0, start) + fragment);
    }
    if (language === 'csharp') csharpBindings.set(fixture.id + '-generated', await analyzeCSharpIntegralBindings(source));
    if (['cpp', 'rust', 'gdscript'].includes(language)) {
      const report = await analyzeNativeLocalSourceBodies(source, language as 'cpp' | 'rust' | 'gdscript', { controlBodies: true, inferredLocals: true });
      require(!report.headerDiagnostics.length && !report.records.some(record => record.diagnostic), `${stem}: generated binding analysis blocked`);
      nativeBindings.set(`${language}/${fixture.id}-generated`, report.records.flatMap(record => nativeScalarSourceCallSites(record.statements ?? [])));
      nativeOwners.set(`${language}/${fixture.id}-generated`, report.records.map(record => record.owner));
    }
    const same = await reviewSourceReimport(project, fixture.source, fileName);
    require(!same.diagnostics.length && JSON.stringify(acceptSourceReimport(same, project, fixture.source)) === JSON.stringify(project), `${stem}: unchanged reimport rewrote authored project`);
    if (calls.length) {
      const expression = calls.find(item => item.node.data.properties?.callPlacement === 'expression');
      if (expression) {
        const draft = { ...project, ...transactFunctionCall(project, expression.node.id, { placement: 'statement' }) };
        require(JSON.stringify(Object.values(draft.documents).flatMap(doc => doc.edges)) === JSON.stringify(Object.values(project.documents).flatMap(doc => doc.edges)), `${stem}: placement edit discarded authored wires`);
        assertBlocked(draft, stem + '-eager-draft');
        const recovered = { ...draft, ...transactFunctionCall(reload(draft, stem), expression.node.id, { placement: 'expression' }) };
        require(emit(recovered, stem + '-recovered').files[0].content === source, `${stem}: mode recovery changed actual output`);
        const shared = structuredClone(project), sharedDoc = Object.values(shared.documents).find(doc => doc.nodes.some(node => node.id === expression.node.id))!;
        const edge = sharedDoc.edges.find(edge => edge.source === expression.node.id)!;
        sharedDoc.edges.push({ ...edge, id: edge.id + '-shared' }); assertBlocked(shared, stem + '-shared-occurrence');
        const forged = structuredClone(project), forgedCall = Object.values(forged.documents).flatMap(doc => doc.nodes).find(node => node.id === expression.node.id)!;
        forgedCall.data.graphBinding!.symbolId = 'missing-target'; forgedCall.data.properties!.functionId = 'missing-target'; assertBlocked(forged, stem + '-forged-target');
      }
    }
    observations.push({ language, id: fixture.id, originalSha256: hash(fixture.source), generatedSha256: hash(source), functions: fixture.functions, calls: calls.length,
      expressionOccurrences: calls.filter(item => item.node.data.properties?.callPlacement === 'expression').length, statementCalls: calls.filter(item => item.node.data.properties?.callPlacement === 'statement').length });
  } catch (error) { failures.push(`${stem}: ${error instanceof Error ? error.message : String(error)}`); }
}
const nativeInputs = Object.fromEntries(['cpp', 'rust', 'gdscript'].map(language => [language, inputCases.filter(item => item.language === language).map(({ id, source, valid }) => ({ id, source, valid }))]));
writeFileSync(join(directory, 'native-fixtures.json'), JSON.stringify(nativeInputs, null, 2) + '\n');
writeFileSync(join(directory, 'dynamic-fixtures.json'), JSON.stringify(inputCases.filter(item => ['javascript', 'python'].includes(item.language)), null, 2) + '\n');
const run = async (command: string[]) => { const job = Bun.spawn(command, { cwd: root, stdout: 'inherit', stderr: 'inherit' }); return await job.exited; };
const nativeSelected = selected?.filter(key => ['cpp', 'rust', 'gdscript'].some(lang => key.startsWith(lang + '/')));
const nativeExit = await run(['python', '-X', 'utf8', 'tools/validate_direct_calls.py', ...(nativeSelected !== undefined ? [`--retry-native=${nativeSelected.join(',')}`] : [])]);
const native = JSON.parse(readFileSync(join(directory, 'results.json'), 'utf8'));
if (nativeExit) failures.push('Pinned native3 compiler/metadata observations failed');
const dynamicSelected = selected?.filter(key => ['javascript', 'python'].some(lang => key.startsWith(lang + '/')));
const dynamicExit = await run(['py', '-3.11', 'tools/validate_direct_dynamic_calls.py', ...(dynamicSelected !== undefined ? [`--retry-native=${dynamicSelected.join(',')}`] : [])]);
const dynamic = JSON.parse(readFileSync(join(directory, 'dynamic-results.json'), 'utf8'));
if (dynamicExit) failures.push('Pinned JS/Python compile observations failed');

const csharpInput = inputCases.filter(item => item.language === 'csharp');
const previousCsharp = existsSync(join(directory, 'csharp-results.json')) ? JSON.parse(readFileSync(join(directory, 'csharp-results.json'), 'utf8')) : undefined;
const csharpPins = hash(readFileSync(join(root, 'packages/source-import/test/native-csharp/pins.json'), 'utf8'));
const csharpOracle = hash(readFileSync(join(root, 'packages/source-import/test/native-csharp/Program.cs'), 'utf8'));
const retainedCsharp: Record<string, unknown>[] = [];
for (const item of csharpInput.filter(item => selected !== undefined && !selected.includes(`csharp/${item.id}`))) {
  const retained = previousCsharp?.observations.find((observation: { id: string }) => observation.id === item.id);
  const input = previousCsharp?.inputs.find((input: { id: string }) => input.id === item.id);
  require(previousCsharp?.pins === csharpPins && previousCsharp?.oracle === csharpOracle && input?.sourceSha256 === hash(item.source) && input?.valid === item.valid && retained, `Retained C# call input/profile changed: ${item.id}`);
  retainedCsharp.push(retained);
}
const freshCsharp = csharpInput.filter(item => selected === undefined || selected.includes(`csharp/${item.id}`));
const csharp = freshCsharp.length ? runPinnedCSharpOracle({ cases: freshCsharp.map(item => ({ id: item.id, files: [{ path: 'Calls.cs', source: item.source }, { path: 'TrustedWitness.cs', source: 'public class TrustedWitness { public static int TypeProbe() { var observed = 1; return observed; } }' }] })) }, { cacheFile: join(directory, 'csharp-harness-cache.json') }) : { native: previousCsharp?.native, observations: [] };
csharp.observations.push(...retainedCsharp);
writeFileSync(join(directory, 'csharp-results.json'), JSON.stringify({ ...csharp, pins: csharpPins, oracle: csharpOracle, inputs: csharpInput.map(item => ({ id: item.id, sourceSha256: hash(item.source), valid: item.valid })), freshChecked: freshCsharp.length, retainedChecked: retainedCsharp.length }, null, 2) + '\n');
for (const item of csharpInput) {
  const fact = csharp.observations.find(observation => observation.id === item.id)!;
  if (fact.ok !== item.valid) { failures.push(`csharp/${item.id}: native validity differs`); continue; }
  const binding = csharpBindings.get(item.id);
  if (!binding || !item.valid) continue;
  const actual = (fact.sourceInvocations as { path: string; start: number; end: number; calleeStart: number; calleeEnd: number; target: string; declarationStart: number; declarationEnd: number; nativeReturnType: string; parameters: { nativeType: string }[]; arguments: { start: number; end: number; nativeType: string; convertedType: string; parameterOrdinal: number }[] }[]).filter(call => call.path === 'Calls.cs');
  try {
    require(actual.length === binding.calls.length, `${item.id}: Roslyn call occurrence count drift`);
    for (const call of binding.calls) {
      const observed = actual.find(value => value.start === call.start && value.end === call.end);
      require(observed && observed.target === call.name.replace(/^@/, '') && observed.calleeStart === call.callee.start && observed.calleeEnd === call.callee.end
        && observed.declarationStart === call.callee.declaration.start && observed.declarationEnd === call.callee.declaration.end && observed.nativeReturnType === call.resultType
        && JSON.stringify(observed.parameters.map(parameter => parameter.nativeType)) === JSON.stringify(call.parameterTypes), `${item.id}: Roslyn actual callee/result differs ${call.start}`);
      require(observed!.arguments.length === call.arguments.length && call.arguments.every((argument, index) => {
        const value = observed!.arguments[index]; return value.start === argument.start && value.end === argument.end && value.nativeType === argument.expressionType && value.convertedType === argument.parameterType && value.parameterOrdinal === argument.parameterIndex;
      }), `${item.id}: Roslyn actual supplied argument types/spans differ`);
    }
  } catch (error) { failures.push(String(error)); }
}
const canon = (type: string) => type === 'void' ? 'void' : canonicalNativeScalarSignatureType(type.replace(/\bconst\s+/g, '').trim(), 'cpp');
const offset = (source: string, range: { begin: { offset: number }; end: { offset: number; tokLen: number } }) => ({ start: Buffer.from(source).subarray(0, range.begin.offset).toString('utf8').length, end: Buffer.from(source).subarray(0, range.end.offset + range.end.tokLen).toString('utf8').length });
for (const item of inputCases.filter(item => ['cpp', 'rust', 'gdscript'].includes(item.language) && item.valid)) {
  const sites = nativeBindings.get(`${item.language}/${item.id}`);
  if (!sites) continue;
  try {
    const fact = native.callFacts.find((fact: { language: string; id: string }) => fact.language === item.language && fact.id === item.id);
    require(fact, `${item.language}/${item.id}: native actual call facts unavailable`);
    if (item.language === 'cpp') {
      require(fact.calls.length === sites.length, `${item.id}: Clang occurrence count differs`);
      for (const site of sites) {
        const call = fact.calls.find((call: { range: Parameters<typeof offset>[1] }) => { const at = offset(item.source, call.range); return at.start === site.call.start && at.end === site.call.end; });
        const declaration = fact.declarations.find((declaration: { id: string }) => declaration.id === call?.target.id);
        require(call && declaration && call.target.name === site.call.callee.name && canon(call.nativeType.qualType) === site.call.callee.nativeReturnType
          && offset(item.source, call.calleeRange).start === site.call.calleeSpan.start && offset(item.source, call.calleeRange).end === site.call.calleeSpan.end
          && Buffer.from(item.source).subarray(0, declaration.location.offset).toString('utf8').length === site.call.callee.nameSpan.start
          && offset(item.source, declaration.range).start === site.call.callee.start && offset(item.source, declaration.range).end === site.call.callee.end
          && call.arguments.length === site.call.args.length && call.arguments.every((argument: { range: Parameters<typeof offset>[1]; nativeType: { qualType: string }; sourceType: { qualType: string } }, index: number) => {
            const at = offset(item.source, argument.range), source = site.call.args[index], expected = site.call.callee.parameters[index].nativeType;
            return at.start === source.start && at.end === source.end && canon(argument.nativeType.qualType) === expected && canon(argument.sourceType.qualType) === expected;
          }), `${item.id}: Clang declaration/argument/result identity differs`);
      }
    } else if (item.language === 'rust') {
      const owners = nativeOwners.get(`${item.language}/${item.id}`)!;
      require(JSON.stringify(fact.functions.map((fn: { name: string }) => fn.name).sort()) === JSON.stringify(owners.map(owner => owner.name).sort()), `${item.id}: rustc MIR function ownership differs`);
      for (const owner of owners) require(fact.functions.find((fn: { name: string }) => fn.name === owner.name)?.nativeReturnType === owner.nativeReturnType, `${item.id}: rustc MIR function result differs ${owner.name}`);
      const actual = fact.functions.flatMap((fn: { name: string; calls: { target: string; nativeReturnType: string; arguments: { nativeType: string }[] }[] }) => fn.calls.map(call => JSON.stringify([fn.name, call.target, call.nativeReturnType, call.arguments.map(argument => argument.nativeType)]))).sort();
      const expected = sites.map(site => {
        const owner = owners.find(owner => site.call.start >= owner.start && site.call.end <= owner.end);
        require(owner, `${item.id}: source call has no exact enclosing native function`);
        return JSON.stringify([owner!.name, site.call.callee.name, site.call.callee.nativeReturnType, site.call.callee.parameters.map(parameter => parameter.nativeType)]);
      }).sort();
      require(JSON.stringify(actual) === JSON.stringify(expected), `${item.id}: rustc MIR typed invocation occurrences differ`);
      for (const site of sites) {
        const definition = fact.functions.find((fn: { name: string }) => fn.name === site.call.callee.name);
        require(definition && JSON.stringify(definition.parameters.map((parameter: { nativeType: string }) => parameter.nativeType)) === JSON.stringify(site.call.callee.parameters.map(parameter => parameter.nativeType)), `${item.id}: rustc MIR actual callee parameter types differ`);
      }
    } else for (const site of sites) {
      const method = fact.methods.find((method: { name: string }) => method.name === site.call.callee.name), types: Record<string, number> = { void: 0, bool: 1, int: 2 };
      require(method && method.return.type === types[site.call.callee.nativeReturnType] && method.args.length === site.call.callee.parameters.length
        && method.args.every((argument: { name: string; type: number }, index: number) => argument.name === site.call.callee.parameters[index].name && argument.type === types[site.call.callee.parameters[index].nativeType]), `${item.id}: Godot actual Script signature differs`);
    }
  } catch (error) { failures.push(String(error)); }
}
const goInputs = inputCases.filter(item => item.language === 'go');
const goHarness = join(root, 'scratch/go-fixture-validator.exe');
if (goInputs.length) {
  const goVersion = Bun.spawnSync(['go', 'version']).stdout.toString().trim();
  require(goVersion === 'go version go1.26.4 windows/amd64', 'Pinned Go parser/type checker version differs');
  const harnessSourceSha256 = hash(readFileSync(join(root, 'packages/source-import/test/native-go/main.go'), 'utf8'));
  const previous = existsSync(join(directory, 'go-results.json')) ? JSON.parse(readFileSync(join(directory, 'go-results.json'), 'utf8')) : undefined;
  const fingerprints = goInputs.map(item => ({ id: item.id, sha256: hash(item.source) }));
  const reuseHarness = previous?.goVersion === goVersion && previous.harnessSourceSha256 === harnessSourceSha256 && existsSync(goHarness)
    && previous.harnessSha256 === createHash('sha256').update(readFileSync(goHarness)).digest('hex');
  const fresh = goInputs.filter(item => selected === undefined || selected.includes(`go/${item.id}`));
  const retained = fingerprints.filter(item => !fresh.some(input => input.id === item.id)).map(item => {
    const fact = (previous?.cases ?? previous?.inputs?.map((input: object) => ({ ...input, exitCode: previous.exitCode })))?.find((input: { id: string }) => input.id === item.id);
    require(reuseHarness && fact?.sha256 === item.sha256 && fact?.exitCode === 0, `Retained Go reference input/native checker differs: ${item.id}`);
    return fact;
  });
  let checkedExit = 0;
  if (fresh.length) {
    if (!reuseHarness) require(await run(['go', 'build', '-o', goHarness, 'packages/source-import/test/native-go/main.go']) === 0, 'Trusted Go native parser/type checker build failed');
    const checked = Bun.spawnSync([goHarness], { stdin: Buffer.from(JSON.stringify(fresh.map(item => [item.source, item.source]))) });
    checkedExit = checked.exitCode;
    if (checkedExit) failures.push('Native Go expression reference parser/types failed: ' + checked.stderr.toString());
  }
  const cases = [...retained, ...fresh.map(item => ({ id: item.id, sha256: hash(item.source), exitCode: checkedExit }))];
  writeFileSync(join(directory, 'go-results.json'), JSON.stringify({ goVersion, harnessSourceSha256, harnessSha256: createHash('sha256').update(readFileSync(goHarness)).digest('hex'), inputs: fingerprints, cases, exitCode: checkedExit, freshChecked: fresh.length, retainedChecked: retained.length }, null, 2) + '\n');
}
const evidence = { scope: 'Direct scalar calls/expression occurrence ownership dependency batch; full eight-language scope incomplete', goalCompletion: 'incomplete',
  observations, mutations, inputCount: inputCases.length, native, dynamic, csharp, goInputs: goInputs.map(item => ({ id: item.id, sha256: hash(item.source) })), failures,
  remaining: ['wider types/default effects/dynamic dispatch/closures/conversions/cleanup/suspension/projects/dependencies', 'authoritative Verse/UE6 validator access and native contracts', 'Godot metadata is bounded signature evidence, not general resolved engine dispatch/effect proof', 'Rust naked unit invocation tails and C++/Rust explicit unit Call Return operands require the complete IR27 dependency group', 'Godot compiler-valid same-spelling local/method shadow contrast lacks authoritative resolved invocation identity', 'C# legal parenthesized Boolean call/cast grammar ambiguity needs coordinated parser/binding/planning', 'native whole-module comments, Boolean compounds/casts/conversions and wider loop/class/environment-parent contracts'] };
writeFileSync(join(root, 'docs/design/direct_call_evaluation_evidence.json'), JSON.stringify(evidence, null, 2) + '\n');
console.log(`Direct-call batch: ${observations.length} reviewed outcomes, ${inputCases.length} independent native inputs, ${mutations.length} saved mutations; ${failures.length} failures; no target programs executed.`);
require(!failures.length, failures.join('\n'));
