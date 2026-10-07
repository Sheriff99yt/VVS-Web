# Current Python document suites

This dependency batch updates current document creation and imported examples using [visible suite validation](source_owned_visible_suites.md). The user explicitly does not require legacy project/example compatibility: update examples to the current contract instead of repairing old graphs on load. No new load migration or compatibility fallback is introduced.

`metadata.pythonSuiteVersion: 1` identifies the current visible-suite contract. New Python function tabs create a connected visible Pass. Current imported fixture documents carry the version and retain their authored statements. Normalization preserves missing/deleted statements; unknown versions and empty required bodies block. Required branch/loop/case/try suites can use the shared creation initializer when explicitly creating a new document. Existing wires, including invalid routing, are never replaced.

Lowering checks actual function and On statement trees before placeholder emission. Raw document metadata must survive the active-tab override and trigger graph validation even after the only source-owned node is deleted. Optional unwired else/default/finally remain optional. Generic class/missing-definition ownership, fresh control-node creation, retargeting and unconditional unversioned placeholder removal remain required; existing projects/examples should be updated rather than retained as a supported legacy path.

| Language | Readiness |
|---|---|
| Python | Current function-tab creation, updated native fixture documents, strict versioned roots/lowered suites and persistent deletion blocking. |
| GDScript | Existing native suite contracts retained; generic/root-script/class authoring needs independent native contexts. |
| JavaScript, C#, Go, C++, Rust | Native empty braces and independent signature/type/body contracts retained; no Python defaults. |
| Verse/UE6 | Authoritative host/compiler/body prerequisites remain unresolved. |

Acceptance: immutable deterministic creation, deletion/reload without repair, unsupported versions, source-owned snapshots remaining unchanged, required/optional controls, new function tabs with actual Code-panel spans, independent pinned native inputs, source admission/reimport and production/Pages workflows. Run affected checks together and repair shared failures in batches. Full eight-language scope remains active.

Validation and remaining scope are recorded in [current state](../current_state.md).
