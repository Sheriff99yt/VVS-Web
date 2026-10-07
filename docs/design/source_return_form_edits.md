# Authored return form editing

## Contract before implementation

JS/Python Return inspector exposes Bare return / Return value and an explicit Clear return value action. A shared pure graph transaction updates node properties and ports together. Switching to bare rejects authored inline values or value wires until the user clears them explicitly. Clear removes only the Return's input values/wires; upstream expressions and execution effects remain on the canvas. Switching to value adds one declared result pin without a default. This incomplete state persists and blocks generation until a wire or authored inline value supplies it. Empty strings, zero and false are actual authored values.

Project history records one graph transaction per action. Signature refresh preserves bare ports and lets incompatible value signatures remain blocking. Source language/form, execution/value port shape, value presence and hidden payload guards are independent of immutable import provenance. Definition and symbol fidelity guards stay unchanged; no cached source emission or inferred return-type conversion.

| Language | Readiness |
|---|---|
| JavaScript | Implement source/native ordinary and program-entry Return form lifecycle; validate actual Code-panel syntax with independent Acorn. |
| Python | Implement ordinary and method Return form lifecycle; pinned CPython AST/compile evidence, preserving Pass/natural endings. |
| C# / Go | Retain declared native value/unit signature-driven Return contracts. Dynamic per-node form switching requires separate native body contracts. |
| C++ / Rust / GDScript | Retain pinned scalar value/unit/tail ownership and current native inspector transactions. Do not borrow JS/Python return-result semantics. |
| Verse/UE6 | Authoritative host/validator remains unresolved; no inferred native admission. |

Implement pure transactions/guards, inspector, hook/history, graph mutation/Code-panel tests, persistence/conflicting reimport and production/Pages browser workflows together; run shared affected gates once and focus repairs. Other native compiler inputs stay unchanged. Full eight-language reverse-import scope, result inference, wider controls/types/effects/projects and remaining Pass/body/placeholder migrations remain open.

## Verified evidence

Verified affected batch: 4,512 package tests (141 files, 28,769 assertions), 1,466 web tests (99 files, 10,116 assertions), source API types, lint (99 existing warnings), canonical goldens/Code-panel extraction, production and Pages builds, and six focused lifecycle workflows per artifact. The added JS/Python Return workflows exercise inspector edits, rejected payload loss, explicit clear/recovery, undo/redo, invalid and valid saved reload, and both reimport choices. Independent Acorn ES2022 and pinned CPython 3.11 AST/compile checks verify actual edited Code-panel output without executing fixture programs. Native206 inputs are exactly retained after actual source/profile/toolchain checks; no changed native compiler inputs. Focused five pure transaction tests (52 assertions) additionally verify marker-owned wired values and clearing without deleting expression/effect nodes. Feedback100 remains 77 supported/23 unresolved; foundational25/135 and uncertified bidirectional120 remain unchanged. Broader historical browser-import, docs-artifacts and full native browser failures remain unresolved.

Return form support is one-result JS/Python graph editing. Wider result/signature/type inference and multiple-result transactions remain open; other native unit/tail contracts are unchanged.
