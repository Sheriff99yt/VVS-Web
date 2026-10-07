# Source function endings batch

## Contract before implementation

Preserve authored bare `return` as an execution-only Return node. JavaScript and Python return values remain distinct from C#/Go/C++/Rust/GDScript unit contracts: do not infer `void`, invent `undefined`/`None`, or remove valued returns from mixed paths. Preserve natural function endings through the visible body chain, without a synthetic terminal node. An empty JavaScript body belongs to its existing Function Define.

Source-owned bare Return stores `sourceReturnForm: bare` and `sourceReturnLanguage` on the visible node. Binding refreshes preserve its execution-only inputs. Analysis rejects changed language/form, value pins, inline values, outputs and incoming value edges; direct lowering must run this guard without depending on source provenance. Existing ordinary return editor behavior remains unchanged.

| Language | Readiness and acceptance |
|---|---|
| JavaScript | Implement bare returns, mixed valued/bare/fallthrough paths and empty/nonterminal function bodies; independent Acorn ES2022 AST equality. |
| Python | Implement bare returns and nonempty nonterminal bodies; pinned CPython 3.11 AST equality and compile-only checks. `pass` remains a visible-statement prerequisite. |
| C# | Retain existing explicit void return and empty void body contracts; no dynamic return inference. |
| Go | Retain native void result/return graph contract; nonvoid return constraints stay native. |
| C++ | Retain unit return contract and compiler constraints; do not borrow JS fallthrough behavior. |
| Rust | Retain explicit unit and tail-expression contracts; no borrowed dynamic return behavior. |
| GDScript | Retain native scalar return/body guards; visible `pass` and wider void-body admission remain prerequisites. |
| Verse/UE6 | Authoritative host/validator remains unresolved; no inferred native admission. |

## Complete dependency batch

Update source mapping, materialization, binding refresh and graph validation together. Add sealed source acceptance, saved snapshots, return-node mutation guards, Code-panel ownership and provenance-independent persistence/reimport checks. Extend existing JS/Python production and Pages group workflows with bare and implicit endings. Validate package/web/API/lint, canonical goldens/Code-panel extraction, builds and those focused browser workflows once. Python native AST/compile checks run within the package tests; no fixture program execution.

## Open scope

Python `pass`, exact return-result type/union inference, wider effects and exception completion, unreachable-code preservation, graph return-form toggling, ordinary nongroup lexical editing, and wider native body admission remain roadmap work. This batch does not complete reverse import or certify broader historical browser suites.

## Verified evidence

Validation passes: 4,498 package tests (139 files, 28,643 assertions), 1,459 web tests (97 files, 10,063 assertions), public source API types, lint (99 existing warnings), canonical goldens/Code-panel extraction, production and Pages builds, and two focused lifecycle workflows per artifact. Independent Acorn ES2022 and pinned CPython 3.11 AST/compile checks cover the handwritten endings without executing fixture programs. Browser-only retries repaired a comment-node filter and restored the normal production artifact, retaining the passing Pages export and unchanged package/native/output evidence. Feedback now records 100 examples: 76 supported, 24 unresolved (12 feature gaps, 10 guards, 2 context dependencies); foundational coverage remains 25 implemented subsets / 135 unimplemented rows. Broader historical browser-import, docs-artifacts and full native browser failures remain unresolved; focused success does not certify those suites.
