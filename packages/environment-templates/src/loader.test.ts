import { describe, expect, test } from 'bun:test';
import {
  loadEnvironmentManifest,
  listBuiltinEnvironments,
  isEnvironmentManifest,
} from './loader';
import { resolveApiSurface, substituteCallExpr, renderHostFileTemplate } from './resolveApiSurface';
import { expandEnvironmentSymbols } from './expandEnvironmentSymbols';
import { createProjectFromEnvironment } from './createProjectFromEnvironment';

describe('environment-templates loader', () => {
  test('lists built-in environments', () => {
    const envs = listBuiltinEnvironments();
    expect(envs).toHaveLength(17);
    expect(envs.some((e) => e.id === 'env.python.console-app')).toBe(true);
    expect(envs.some((e) => e.id === 'env.javascript.browser-app')).toBe(true);
    expect(envs.some((e) => e.id === 'env.javascript.spa-app')).toBe(true);
    expect(envs.some((e) => e.id === 'env.cpp.game-loop')).toBe(true);
  });

  test('loads python console manifest', () => {
    const manifest = loadEnvironmentManifest('env.python.console-app');
    expect(manifest).toBeDefined();
    expect(manifest!.displayName).toBe('Python Console App');
    expect(manifest!.hostFiles.some((f) => f.path === 'main.py')).toBe(true);
    expect(isEnvironmentManifest(manifest)).toBe(true);
  });
});

describe('resolveApiSurface', () => {
  test('resolves python extends and natives', () => {
    const manifest = loadEnvironmentManifest('env.python.console-app')!;
    const surface = resolveApiSurface(manifest, 'python');
    expect(surface.extendsType).toBe('object');
    expect(surface.natives.some((m) => m.id === 'native.print')).toBe(true);
    expect(surface.events.some((e) => e.id === 'event.on_ready')).toBe(true);
  });

  test('resolves gdscript extends and natives for Godot game template', () => {
    const manifest = loadEnvironmentManifest('env.gdscript.godot-game')!;
    const surface = resolveApiSurface(manifest, 'gdscript');
    expect(surface.extendsType).toBe('Node');
    expect(surface.natives.some((n) => n.id === 'native.print')).toBe(true);
  });

  test('filters unsupported natives for verse alert', () => {
    const manifest = loadEnvironmentManifest('env.javascript.browser-app')!;
    const jsSurface = resolveApiSurface(manifest, 'javascript');
    const pySurface = resolveApiSurface(manifest, 'python');
    expect(jsSurface.natives.some((m) => m.id === 'native.alert')).toBe(true);
    expect(pySurface.natives.some((m) => m.id === 'native.alert')).toBe(false);
  });

  test('substituteCallExpr replaces placeholders', () => {
    expect(substituteCallExpr('print({msg})', { msg: '"hello"' })).toBe('print("hello")');
  });

  test('renderHostFileTemplate substitutes module name', () => {
    const manifest = loadEnvironmentManifest('env.python.console-app')!;
    const main = renderHostFileTemplate(manifest.hostFiles[0]!.template, 'Calculator');
    expect(main).toContain('from Calculator import Calculator');
    expect(main).toContain('Calculator().on_start()');
  });
});

describe('expandEnvironmentSymbols', () => {
  test('produces native and event spawn templates', () => {
    const manifest = loadEnvironmentManifest('env.python.console-app')!;
    const categories = expandEnvironmentSymbols({
      environmentId: manifest.id,
      manifest,
      targetLanguage: 'python',
      currentGraphId: 'main',
    });
    expect(categories.length).toBeGreaterThan(0);
    const allItems = categories.flatMap((c) => c.items);
    expect(allItems.some((i) => i.graphBinding?.kind === 'env_native')).toBe(true);
    expect(allItems.some((i) => i.graphBinding?.kind === 'env_event')).toBe(true);
  });
});

describe('createProjectFromEnvironment', () => {
  test('creates snapshot with environment linkage', () => {
    const snapshot = createProjectFromEnvironment('env.python.console-app');
    expect(snapshot).not.toBeNull();
    expect(snapshot!.environmentId).toBe('env.python.console-app');
    expect(snapshot!.environmentVersion).toBe('1.0.0');
    expect(snapshot!.projectDetails.moduleName).toBe('App');
    expect(snapshot!.projectDetails.extendsType).toBe('object');
    expect(snapshot!.installedLibrary[0]?.environmentVersion).toBe('1.0.0');
    expect(snapshot!.documents.main).toBeUndefined();
    expect(snapshot!.documents['main-graph']).toBeDefined();
    expect(
      snapshot!.documents['main-graph']?.nodes.some((n) => n.data.kindId === 'class_define')
    ).toBe(true);
    expect(snapshot!.integration?.hostFiles['main.py']?.strategy).toBe('emit');
    expect(snapshot!.integration?.hostFiles['main.py']?.appliedTemplate).toContain('from App import App');
  });
});

describe('rust console environment', () => {
  test('loads rust console manifest with host files and std I/O natives', () => {
    const manifest = loadEnvironmentManifest('env.rust.console-app');
    expect(manifest).toBeDefined();
    expect(manifest!.displayName).toBe('Rust Console App');
    expect(manifest!.defaultTarget).toBe('rust');
    expect(manifest!.category).toBe('console');
    expect(manifest!.hostFiles.some((f) => f.path === 'src/main.rs')).toBe(true);
    expect(manifest!.hostFiles.some((f) => f.path === 'Cargo.toml')).toBe(true);
    expect(manifest!.hostFiles.some((f) => f.path === '.devcontainer/devcontainer.json')).toBe(true);
    expect(manifest!.devcontainer?.path).toBe('.devcontainer/devcontainer.json');
    expect(isEnvironmentManifest(manifest)).toBe(true);

    const print = manifest!.apiSurface.methods.find((m) => m.id === 'native.print');
    expect(print?.targets.rust?.callExpr).toContain('println!');
    const read = manifest!.apiSurface.methods.find((m) => m.id === 'native.read_line');
    expect(read?.targets.rust?.callExpr).toContain('stdin');
  });

  test('expands rust console natives and events', () => {
    const manifest = loadEnvironmentManifest('env.rust.console-app')!;
    const categories = expandEnvironmentSymbols({
      environmentId: manifest.id,
      manifest,
      targetLanguage: 'rust',
      currentGraphId: 'main',
    });
    const allItems = categories.flatMap((c) => c.items);
    expect(allItems.some((i) => i.graphBinding?.kind === 'env_native')).toBe(true);
    expect(allItems.some((i) => i.graphBinding?.kind === 'env_event')).toBe(true);
  });

  test('createProjectFromEnvironment rust console', () => {
    const snapshot = createProjectFromEnvironment('env.rust.console-app');
    expect(snapshot).not.toBeNull();
    expect(snapshot!.environmentId).toBe('env.rust.console-app');
    expect(snapshot!.targetLanguage).toBe('rust');
    expect(snapshot!.projectDetails.moduleName).toBe('App');
  });
});

describe('new curated environment packs', () => {
  test.each([
    ['env.python.cli-tool', 'python', 'console', 'main.py'],
    ['env.python.api-service', 'python', 'api', 'main.py'],
    ['env.javascript.spa-app', 'javascript', 'web', 'index.html'],
    ['env.javascript.node-script', 'javascript', 'console', 'main.js'],
    ['env.cpp.console-app', 'cpp', 'console', 'main.cpp'],
    ['env.cpp.game-loop', 'cpp', 'game', 'main.cpp'],
    ['env.csharp.console-app', 'csharp', 'console', 'Program.cs'],
    ['env.go.console-app', 'go', 'console', 'main.go'],
    ['env.javascript.data-script', 'javascript', 'data', 'main.js'],
    ['env.javascript.http-service', 'javascript', 'api', 'main.js'],
    ['env.csharp.data-script', 'csharp', 'data', 'Program.cs'],
    ['env.go.http-service', 'go', 'api', 'main.go'],
  ] as const)('%s loads, validates, and expands', (id, target, category, entryPath) => {
    const manifest = loadEnvironmentManifest(id);
    expect(manifest).toBeDefined();
    expect(manifest!.defaultTarget).toBe(target);
    expect(manifest!.category).toBe(category);
    expect(manifest!.hostFiles.some((f) => f.path === entryPath)).toBe(true);
    expect(isEnvironmentManifest(manifest)).toBe(true);

    const snapshot = createProjectFromEnvironment(id);
    expect(snapshot?.environmentId).toBe(id);
    expect(snapshot?.targetLanguage).toBe(target);
    expect(Object.values(snapshot!.documents).flatMap(doc => doc.nodes).some(node => node.data.properties?.sourcePassLanguage === 'python')).toBe(target === 'python');

    const categories = expandEnvironmentSymbols({
      environmentId: id,
      manifest: manifest!,
      targetLanguage: target,
      currentGraphId: 'main',
    });
    expect(categories.length).toBeGreaterThan(0);
  });
});

describe('go console environment', () => {
  test('loads go console manifest with host files and std I/O natives', () => {
    const manifest = loadEnvironmentManifest('env.go.console-app');
    expect(manifest).toBeDefined();
    expect(manifest!.displayName).toBe('Go Console App');
    expect(manifest!.defaultTarget).toBe('go');
    expect(manifest!.category).toBe('console');
    expect(manifest!.hostFiles.some((f) => f.path === 'main.go')).toBe(true);
    expect(manifest!.hostFiles.some((f) => f.path === 'go.mod')).toBe(true);
    expect(isEnvironmentManifest(manifest)).toBe(true);

    const print = manifest!.apiSurface.methods.find((m) => m.id === 'native.print');
    expect(print?.targets.go?.callExpr).toContain('fmt.Println');
    const read = manifest!.apiSurface.methods.find((m) => m.id === 'native.read_line');
    expect(read?.targets.go?.callExpr).toContain('bufio');
    expect(read?.targets.go?.callExpr).toContain('Stdin');
  });

  test('createProjectFromEnvironment go console', () => {
    const snapshot = createProjectFromEnvironment('env.go.console-app');
    expect(snapshot).not.toBeNull();
    expect(snapshot!.environmentId).toBe('env.go.console-app');
    expect(snapshot!.targetLanguage).toBe('go');
    expect(snapshot!.projectDetails.moduleName).toBe('App');
    expect(snapshot!.integration?.hostFiles['main.go']?.strategy).toBe('emit');
    expect(snapshot!.integration?.hostFiles['main.go']?.appliedTemplate).toContain('package main');
    expect(snapshot!.integration?.hostFiles['go.mod']?.appliedTemplate).toContain('module app');
  });
});
