import browser from './csharp-branch-browser.fixture.json';
import { CSHARP_BRANCH_CASES } from './csharpBranchCases';
/** Native-prerequisite-backed mappings. Authored unreachable tails remain separate. */
export const CSHARP_BRANCH_GRAPH_CASES = CSHARP_BRANCH_CASES
  .filter(spec => spec.expected.ok && !['dead-read-after-return', 'dead-read-new-binding', 'terminal-nested-block', 'both-return-dead-tail'].some(id => spec.id.endsWith(id)))
  .map(spec => ({ id: spec.id, source: spec.files[0].source.split('\nclass NativeWitness')[0] }));
CSHARP_BRANCH_GRAPH_CASES.push({ id: 'composed-checked-return-joins', source: 'class Branches { public static int Test(byte Input) { int Value; if (Input > 2) { checked { int Inner = Input + 1; Value = Inner; } } else if (Input == 0) { return 0; } else { Value = Input; } return Value; } public static bool Valid(int Input) { if (Input < 0) return false; else return Input < 10; } public static void Done(int Input) { if (Input < 0) return; else Input++; } }' });
CSHARP_BRANCH_GRAPH_CASES.push({ id: 'visible-empty-arm', source: 'class Branches { public static void Test(int Input) { if (Input > 0) { } else { Input++; } if (Input < 0) { Input--; } else { } } }' });
CSHARP_BRANCH_GRAPH_CASES.push({ id: 'browser-branch-composition', source: browser.source });
