import { describe, expect, test, beforeEach, afterEach } from 'bun:test';
import { createEmptyProjectSnapshot, type ProjectSnapshot } from '@vvs/graph-types';
import {
  createAgentBridge,
  installWindowAgentBridge,
  setAgentBridgeHost,
  uninstallWindowAgentBridge,
} from './windowBridge';
import { AGENT_TOOL_NAMES } from './toolDefs';

describe('window.vvs.agent bridge', () => {
  let snapshot: ProjectSnapshot;

  beforeEach(() => {
    const windowLike = { vvs: undefined as { agent?: unknown; tools?: unknown } | undefined };
    Object.defineProperty(globalThis, 'window', { value: windowLike, configurable: true });
    snapshot = createEmptyProjectSnapshot();
    setAgentBridgeHost({
      getSnapshot: () => snapshot,
      applySnapshot: (next) => {
        snapshot = next;
      },
      getAllowWrites: () => true,
    });
  });

  afterEach(() => {
    uninstallWindowAgentBridge();
    setAgentBridgeHost(null);
  });

  test('lists the in-page tools', () => {
    const tools = createAgentBridge().listTools();
    expect(tools.map((t) => t.name)).toEqual([...AGENT_TOOL_NAMES]);
  });

  test('installs window.vvs.agent and window.vvs.tools', () => {
    const api = installWindowAgentBridge();
    expect(window.vvs?.agent).toBe(api);
    expect(window.vvs?.tools).toBe(api);
    expect(window.vvs?.agent?.listTools().map((t) => t.name)).toEqual([...AGENT_TOOL_NAMES]);
  });

  test('codegen settings dispatch one complete snapshot with every affected tab to the history host', async () => {
    const applied: Array<{ next: ProjectSnapshot; label: string; tabs?: string[] }> = [];
    setAgentBridgeHost({ getSnapshot: () => snapshot, getAllowWrites: () => true, applySnapshot: (next, label, extras) => applied.push({ next, label, tabs: extras?.dirtyTabIds }) });
    await createAgentBridge().callTool('set_codegen_settings', { scope: 'project', target_language: 'rust' });
    expect(applied).toHaveLength(1);
    expect(applied[0].label).toBe('Agent set_codegen_settings');
    expect(applied[0].next.targetLanguage).toBe('rust');
    expect(applied[0].tabs).toContain(snapshot.activeGraphTab);
    expect(snapshot.targetLanguage).toBe('python');
  });
});
