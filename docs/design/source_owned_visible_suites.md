# Source-owned visible suites

This is a required validation dependency of [generic body migration](pass_placement_and_body_guard_batch.md), following [legacy class ownership](python_class_body_ownership_migration.md). The actual saved `py-empty` fixture, with its sole Pass replaced by an execution reroute with no destination, currently passes analysis and emits a fabricated Pass. An execution wire does not prove a statement exists.

For source-owned Python/GDScript Function Define bodies, validate the first reachable statement through routing and the lowered statement tree before emission. Empty/comment-only required suites block; required true/loop/case/try/catch bodies cannot receive synthesized Pass. Optional unwired else/default/finally remain optional. Wired suites ending in routing without a statement block. Valid reroutes to authored statements preserve output/spans. Authored Pass, bare Return and natural endings retain their independent native contracts.

Keep graph analysis pure and lowering validation independent. Do not add a registry dependency to graph-types. The IR guard checks actual statements and recursive suite structure; the graph guard gives actionable saved-state diagnostics. Neither guard reconstructs source or adds nodes. Generic creation/load/retarget migration must reuse these checks.

| Language | Readiness and retained obligations |
|---|---|
| Python | Source-owned module/class method suites, routing, required nested suites; independent CPython3.11 parse/compile only. Generic defaults and strict unmarked legacy emission remain required. |
| GDScript | Existing native function body/Pass suites; pinned Godot evidence for unchanged native inputs. Try/class/receiver contexts are not borrowed from Python. |
| JavaScript | Native empty blocks remain valid; ending/result/signature contracts retained. |
| C# | Native braces/static/type/body contracts retained. |
| Go | Native braces/package/module/result contracts retained. |
| C++ | Native braces/class/module/type/result contracts retained. |
| Rust | Native empty unit blocks/tail/result/effect contracts retained. |
| Verse/UE6 | Authoritative host/compiler/body contracts remain prerequisites; no borrowed Pass spelling. |

Acceptance: terminal/connected reroutes, provenance-free saved reload, nested required/optional mutations, Code-panel blocking/recovery, direct lowered-tree checks, valid source/span equality and independent native compile-only evidence. Run API/packages/web/lint/native/goldens/extraction/builds and focused production/Pages class workflows together. Retain exact unchanged native inputs and use focused repair checks after failures.

The full generic migration remains incomplete: visible defaults created once, persistent load/create/retarget boundary, function/event/class/structured-body authoring and all unmarked placeholder paths must still be implemented together. This packet closes a source-owned validation hole and supplies reusable checks.

## Verified evidence

Final package4561/web1485, native221 exact reuse, both builds and two focused production/Pages class workflows per artifact pass. Initial API/lint99/goldens/extraction pass and are retained. Fresh CPython3.11 compile-only checks cover valid and comment-only invalid suites alongside original/generated sealed source fixtures. The first combined run exposed the Python assignment-chain distinction: its targets own the assignment and its IR body is empty. A shared correction resolved 31 package/32 web rejections in one affected-stage retry. Browser checks persist/reload a provenance-free routing-only method as blocked and restore the valid snapshot; existing reimport choices remain verified. Native routing beyond the verified Python general graph path remains an independent contract, as do all generic placeholder migration requirements and broader historical suite failures.
