import { expect, test } from 'bun:test';
import { analyzeProject, normalizeProjectSnapshot, defineNodeSymbolId } from '@vvs/graph-types';
import { previewJavaScriptImport, previewPythonImport, previewGoImport } from '@vvs/source-import';
import { reviewSourceImportGraph, reviewCSharpImportGraph, reviewNativeScalarImportGraph, acceptSourceImportReview } from '@vvs/source-import/validation';
import { IMPORT_EXPANSION_CORPUS } from '../../../../packages/source-import/src/expansionCorpus';
import { GO_UNIT_FIXTURES } from '../../../../packages/source-import/src/goUnitCorpus';
import { CSHARP_SCOPE_GRAPH_CASES } from '../../../../packages/source-import/test/csharpScopeGraphCases';
import { nativeInferredGraphFixtures } from '../../../../packages/source-import/test/nativeInferredGraphFixtures';
import { configureNativeInventoryRuntime } from '../../../../packages/source-import/test/nativeInventoryRuntime';
import { configureGoTestRuntime } from '../../../../packages/source-import/test/goRuntime';
import { configureCSharpTestRuntime } from '../../../../packages/source-import/test/csharpRuntime';
import { emitProjectLikeCodePanel } from './emitProjectCode';
configureNativeInventoryRuntime(); configureGoTestRuntime(); configureCSharpTestRuntime();
for (const language of ['javascript', 'python', 'csharp', 'go', 'cpp', 'rust', 'gdscript'] as const) test(`inference ownership remains visible and saved ${language}`, async () => {
  const source = language === 'javascript' || language === 'python'
    ? IMPORT_EXPANSION_CORPUS.find(example => example.id === (language === 'javascript' ? 'js-inferred-binding-chain' : 'py-inferred-binding-chain'))!.source
    : language === 'csharp' ? CSHARP_SCOPE_GRAPH_CASES.find(example => example.id === 'nested-return')!.source
    : language === 'go' ? GO_UNIT_FIXTURES.find(source => source.includes('func inferred() int'))!
    : nativeInferredGraphFixtures[language][0].source;
  const fileName = 'audit.' + { javascript: 'js', python: 'py', csharp: 'cs', go: 'go', cpp: 'cpp', rust: 'rs', gdscript: 'gd' }[language];
  const review = language === 'csharp' ? await reviewCSharpImportGraph(source, fileName)
    : language === 'cpp' || language === 'rust' || language === 'gdscript' ? await reviewNativeScalarImportGraph(source, language, fileName)
    : await (async () => { const preview = await (language === 'go' ? previewGoImport : language === 'python' ? previewPythonImport : previewJavaScriptImport)(source); return reviewSourceImportGraph(preview, preview.regions.find(region => region.kind === 'candidate')!, fileName, false, 'library'); })();
  expect(review.diagnostics).toEqual([]);
  const accepted = await acceptSourceImportReview(review, source, fileName, false, 'library');
  const project = normalizeProjectSnapshot(JSON.parse(JSON.stringify(accepted)))!;
  expect(analyzeProject(project).ok).toBe(true);
  expect(emitProjectLikeCodePanel(project).files[0].content).toBe(review.generated);
  const locals = Object.entries(project.documents).flatMap(([tabId, doc]) => doc.nodes.filter(node => node.data.kindId === 'var_define').map(node => ({ tabId, node })));
  expect(locals.length).toBeGreaterThanOrEqual(2);
  const variable = project.variables.find(variable => variable.id === defineNodeSymbolId(locals[0].node))!;
  expect(variable.graphTabId).toBe(locals[0].tabId);
  expect(project.variables.length).toBe(locals.length);
  const missing = structuredClone(project);
  missing.documents[locals[0].tabId].nodes = missing.documents[locals[0].tabId].nodes.filter(node => node.id !== locals[0].node.id);
  expect(analyzeProject(missing).diagnostics.some(diagnostic => diagnostic.level === 'error' && diagnostic.code === 'DEFINE_NODE_MISSING' && diagnostic.symbolId === variable.id)).toBe(true);
  expect(emitProjectLikeCodePanel(normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!).files).toEqual(emitProjectLikeCodePanel(project).files);
});
