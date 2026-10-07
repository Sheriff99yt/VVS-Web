import { expect, test } from 'bun:test';
import saved from '../../source-import/test/source-pass-graphs.fixture.json';
import { migratePythonClassBodyOwnership } from './pythonClassBodyMigration';
import { normalizeProjectSnapshot } from './snapshot';
import { analyzeProject } from './analyze';

function legacy(id: 'py-class' | 'py-class-empty' | 'py-class-members') {
  const project = normalizeProjectSnapshot(structuredClone(saved[id]))!;
  for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) {
    delete node.data.properties?.sourceClassOwnershipVersion;
    delete node.data.properties?.sourceClassLanguage;
    delete node.data.properties?.sourceBodyLanguage;
  }
  return project;
}

for (const id of ['py-class', 'py-class-empty', 'py-class-members'] as const) test(`legacy class ownership upgrades without editing visible graph ${id}`, () => {
  const project = legacy(id), before = structuredClone(project);
  const upgraded = migratePythonClassBodyOwnership(project);
  expect(project).toEqual(before);
  expect(analyzeProject(upgraded).diagnostics.filter(item => item.level === 'error')).toEqual([]);
  const home = upgraded.documents['main-graph'];
  expect(home.nodes.find(node => node.data.kindId === 'class_define')!.data.properties).toMatchObject({ sourceClassOwnershipVersion: 1, sourceClassLanguage: 'python' });
  for (const node of home.nodes.filter(node => node.data.kindId === 'function_implement')) expect(node.data.properties?.sourceBodyLanguage).toBe('python');
  for (const node of Object.values(upgraded.documents).flatMap(doc => doc.nodes)) {
    delete node.data.properties?.sourceClassOwnershipVersion;
    delete node.data.properties?.sourceClassLanguage;
    delete node.data.properties?.sourceBodyLanguage;
  }
  expect(upgraded).toEqual(before);
});

test('upgrade and provenance-free saved reload never restore deleted class/body statements', () => {
  for (const beforeUpgrade of [true, false]) {
    let project = legacy('py-class');
    if (!beforeUpgrade) project = normalizeProjectSnapshot(project)!;
    const fn = project.functions[0];
    project.documents[fn.id].nodes = project.documents[fn.id].nodes.filter(node => node.data.kindId === 'function_entry');
    project.documents[fn.id].edges = [];
    project = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
    const counts = Object.values(project.documents).map(doc => [doc.nodes.length, doc.edges.length]);
    for (const node of Object.values(project.documents).flatMap(doc => doc.nodes)) { delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport; }
    const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
    expect(Object.values(reloaded.documents).map(doc => [doc.nodes.length, doc.edges.length])).toEqual(counts);
    expect(analyzeProject(reloaded).diagnostics.some(item => item.code === 'PYTHON_BODY_REQUIRED')).toBe(true);
    expect(migratePythonClassBodyOwnership(reloaded)).toBe(reloaded);
  }
  const project = legacy('py-class-empty'), home = project.documents['main-graph'];
  home.nodes = home.nodes.filter(node => node.data.kindId === 'class_define'); home.edges = [];
  const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
  expect(reloaded.documents['main-graph'].nodes).toHaveLength(1);
  expect(analyzeProject(reloaded).diagnostics.some(item => item.code === 'PYTHON_CLASS_BODY_REQUIRED')).toBe(true);
});

test('versioned ownership downgrade and future/malformed versions stay blocking', () => {
  for (const mutation of ['class-guard', 'body-guard', 'version', 'wrong-kind'] as const) {
    const project = normalizeProjectSnapshot(legacy('py-class'))!;
    const home = project.documents['main-graph'], cls = home.nodes.find(node => node.data.kindId === 'class_define')!;
    if (mutation === 'class-guard') delete cls.data.properties?.sourceClassLanguage;
    if (mutation === 'body-guard') delete home.nodes.find(node => node.data.kindId === 'function_implement')!.data.properties?.sourceBodyLanguage;
    if (mutation === 'version') cls.data.properties!.sourceClassOwnershipVersion = 2;
    if (mutation === 'wrong-kind') home.nodes.find(node => node.data.kindId === 'function_implement')!.data.properties!.sourceClassOwnershipVersion = 1;
    const reloaded = normalizeProjectSnapshot(JSON.parse(JSON.stringify(project)))!;
    expect(reloaded.documents).toEqual(project.documents);
    expect(analyzeProject(reloaded).diagnostics.some(item => item.code === (mutation === 'body-guard' ? 'SOURCE_BODY_OWNER' : 'SOURCE_CLASS_BODY_VERSION'))).toBe(true);
  }
});

test('migration preserves invalid authored guards and rejects foreign/off-canvas eligibility', () => {
  const invalid = legacy('py-class');
  invalid.documents['main-graph'].nodes.find(node => node.data.kindId === 'class_define')!.data.properties!.sourceClassLanguage = 'gdscript';
  invalid.documents['main-graph'].nodes.find(node => node.data.kindId === 'function_implement')!.data.properties!.sourceBodyLanguage = 'gdscript';
  const upgraded = migratePythonClassBodyOwnership(invalid);
  expect(upgraded.documents['main-graph'].nodes.find(node => node.data.kindId === 'class_define')!.data.properties?.sourceClassLanguage).toBe('gdscript');
  expect(analyzeProject(upgraded).diagnostics.some(item => item.code === 'SOURCE_BODY_OWNER')).toBe(true);
  for (const mutation of ['global', 'wrong-home', 'missing-class', 'missing-definition', 'missing-provenance', 'foreign-provenance', 'future-provenance', 'foreign-target'] as const) {
    const project = legacy('py-class');
    const home = project.documents['main-graph'], cls = home.nodes.find(node => node.data.kindId === 'class_define')!;
    if (mutation === 'global') project.classes[0].isGlobalScope = true;
    if (mutation === 'wrong-home') { project.classes[0].containerId = 'other'; project.classes[0].graphTabId = 'other'; }
    if (mutation === 'missing-class') project.classes = [];
    if (mutation === 'missing-definition') home.nodes = home.nodes.filter(node => node.id !== cls.id);
    if (mutation === 'missing-provenance') delete cls.data.properties?.sourceImport;
    if (mutation === 'foreign-provenance') cls.data.properties!.sourceImport = { version: 1, language: 'gdscript' };
    if (mutation === 'future-provenance') cls.data.properties!.sourceImport = { version: 2, language: 'python' };
    if (mutation === 'foreign-target') home.metadata!.targetLanguage = 'javascript';
    const before = structuredClone(project);
    expect(migratePythonClassBodyOwnership(project)).toBe(project);
    expect(project).toEqual(before);
  }
});
