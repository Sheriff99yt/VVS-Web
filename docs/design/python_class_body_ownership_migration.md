# Python class body ownership migration

This dependency packet closes the load-path gap for older Python class imports. It does not complete the generic empty-body migration described in [the Pass placement packet](pass_placement_and_body_guard_batch.md).

## Contract

An actual Class Declare on its indexed home graph can be upgraded when its existing `sourceImport` envelope identifies a version-1 Python import. The loader never reads or parses cached source to reconstruct statements. It stamps `sourceClassOwnershipVersion: 1` and the existing Python class/body guard properties on that class and its actual Function Define nodes. Function symbol indexes identify ownership; they do not create definitions or statements. Explicit malformed properties remain untouched and blocking.

New Python class plans carry the same ownership version. Once versioned, normalization does not repair removed guard properties. Analysis rejects a missing/malformed guard on the versioned class or its method definitions, independently of import provenance. This prevents an ownership downgrade from silently enabling generic empty-body placeholders.

Nodes, wires, positions, ports, expressions, cached source and author edits remain unchanged. Empty/deleted bodies stay empty and block code generation; migration never creates Pass. Repeated loads are idempotent, including after provenance removal. Foreign-language, global/module, missing-class and wrong-home definitions are ineligible. Unknown versions remain intact and blocking rather than being rewritten.

## Eight-language readiness

| Language | This dependency packet / remaining work |
|---|---|
| Python | Upgrade older imported class/method ownership; preserve deleted statements and require visible bodies. Generic function/event/class and structured-body creation/migration remains the next dependency packet. Legacy graphs stripped of import ownership before their first upgrade cannot be identified as imports and remain part of that generic migration. |
| GDScript | Preserve existing body Pass contracts; root-script/nested-class ownership requires independent native evidence. |
| JavaScript | Preserve native empty blocks and authored returns; no Python ownership migration. |
| C# | Preserve independent class/static/signature/body semantics. |
| Go | Preserve package/module/signature/result contracts. |
| C++ | Preserve class/member/module/type/result contracts. |
| Rust | Preserve impl/module/receiver/unit/tail/effect contracts. |
| Verse/UE6 | Authoritative host/compiler and native body contracts remain prerequisites. |

## Acceptance and follow-on batch

Verify actual legacy snapshots with all guards removed, valid output/span equality, deletion before and after upgrade, provenance-free saved reload, marker downgrade rejection, malformed/foreign ownership, multiple classes and member edits, repeated loads, source admission and both reimport choices. Use package/API/web tests, canonical Code-panel output, exact retained native inputs, goldens/extraction and focused production/Pages class lifecycle checks once for the completed dependency batch.

The complete generic packet still needs a persistent creation/load migration boundary, visible default statements created once, retarget ownership, function/event/structured-block paths and strict empty-body lowering together. It must never reinsert a deleted statement and must not infer another language's body semantics from Python.

## Verified evidence

The consolidated batch passed: package4552/web1482, API types, lint99 existing warnings, exact native221 reuse, canonical goldens/extraction, production/Pages builds and two expanded class workflows per artifact. Fresh CPython3.11 AST/compile-only source/generated comparisons passed through sealed fixture tests. Legacy local-storage downgrade/load/save ran on both artifacts; pure and Code-panel coverage includes deleted bodies, version/guard downgrade rejection, multi-class output/span equality and provenance-free reload. Broader historical browser failures and generic body migration remain unresolved; full scope stays active.

A final test-reference correction removes provenance from the actual upgraded multi-class nodes. Focused Code-panel verification passes 19 tests/109 assertions; no application change required repeated builds or native/browser checks.
