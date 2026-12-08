# Native unit invocation positions — IR27 dependency batch

This batch followed [direct scalar calls and expression evaluation](native_direct_call_evaluation_batch.md). See [current state](../current_state.md) and [native evidence](native_unit_invocation_evidence.json) for the verified scope. Preserve the full eight-language objective and [batched delivery](../agentic_batch_workflow.md).

The batch covers C++/Rust/GDScript unit invocation positions through source parsing, saved graphs, versioned IR, both print paths, catalog/inspectors, transactions, native evidence and production/Pages lifecycle acceptance.

| Language | Required readiness decision |
|---|---|
| C++ | Add actual `return touch(input);` with a resolved void callee, distinct visible Return/Call owners and Clang `ReturnStmt`/`CallExpr` evidence. Scalar results in a void Return stay rejected. |
| Rust | Add final unit Calls in function/Scope/Branch/else-if regions, explicit unit-call Returns, and unit block tails followed by enclosing statements or a scalar result. MIR supplies typed callee facts; source comparison proves semicolon spelling. |
| GDScript | Preserve void statement calls and admit direct void-call Return operands based on independent Godot check-only evidence. |
| C# | Keep actual void statements and reject void Return operands. Native-valid void expression-bodied methods require their own authored method-body shape. |
| Go | Keep resultless statements; independently reject resultless Return operands and retain ordinary scalar Call Returns. |
| JavaScript/Python | Results remain unknown. Actual value-return Calls remain value paths; no inferred unit/None or rewritten Return. |
| Verse/UE6 | Authoritative host/version/validator access remains unresolved; shared schema changes do not grant admission. |

## RFC: graph and IR27 amendment

The following contract is the implementation RFC. The saved invocation contract version is `nativeInvocationVersion: 1`. Call operands use `callPlacement: 'unit-operand'`, `nativeCallLanguage`, and the dedicated ownership edge below; their Return uses the existing explicit native Return style/language plus the same invocation version. Rust naked statement tails use `nativeInvocationStyle: 'rust-unit-tail'` and the same version. These fields are authored graph semantics, not cached source hints.

Use a dedicated `unit_invocation` ownership pin, `Call.unit_out → Return.unit_call`, distinct from every scalar and execution domain. Check exact compatibility before any `data_any` wildcard; forbid inline/default values, scalar consumers, duplicate consumers and hidden invocation ownership. Explicit Return operands keep separate Call and Return nodes/source spans.

Use `callPlacement: 'unit-operand'` for C++/Rust/GDScript under a versioned native invocation contract. The Call has its actual scalar arguments, one invocation output and no execution ports. Strict reconstruction proves its unique Return consumer, caller, actual unit callee/Define/Entry and lexical argument context. Every new invocation pin/mode requires the exact supported version; missing or unknown versions block generation while remaining authored through persistence, without load-time defaults.

Rust naked unit tails use statement Calls with an authored tail-spelling option. Prove the final position in the actual containing region, omit the semicolon, and invent no Return. A region's unit completion is not a terminal function Return: `{ touch(input) }` may precede a later scalar result. Detect spelling independently of inherited scalar tail context; preserve enclosing continuation.

Advance IR26 to IR27 only with the complete amendment and consumer changes. Keep scalar `IrExpr` unchanged. Introduce `IrUnitInvocation` outside that union and mutually exclusive `IrReturn.unitInvocation` versus `value`/`values`; add authored unit-tail spelling to `IrCallFunction`. Shared invocation printing must tag actual Return/Call/argument owners in both sink and statement print paths without duplicate invocation output.

Migration plan: regenerate derived IR from the current visible graphs under IR27; update exact IR-version assertions and affected fixtures together. Existing scalar/statement graph contracts continue to reconstruct their ordinary current IR without invented invocation markers. New ownership pins/modes/tail markers without version1 remain authored and blocked; normalization never hydrates missing markers, wires, Return nodes or tail spelling. No legacy project/example migration or compatibility repair is introduced. Both printers, fidelity/span consumers and canonical output tests move with the schema before the group is accepted.

## Frozen implementation and acceptance scope

- Source: distinct unit-return operands and naked unit tail spelling in native source bodies, call-site positions and immutable source trees; retain scalar `UNIT_VALUE` guards.
- Graph/materialization: exact origins, actual two-pass native Defines, ownership ports and strict region/terminal reconstruction. Catalog/wiring/inline editors use the new pin domain consistently.
- Editing: compatible target/signature/placement/spelling changes update actual dependent mirrors atomically. Incompatible authored edges persist through invalid save/reload, Undo/Redo and explicit recovery; no load repair.
- Emission: lowering, packs, both print paths, owned body previews and whole-project Code-panel output; generation from visible graphs without source/provenance caches.
- Evidence: handwritten originals first, separate original/generated/edited compiler inputs, Clang actual unit Return operand ownership and typed Rust MIR calls, saved graph guards, sealed worker acceptance and one browser matrix per changed artifact covering source selection/history/persistence/both reimport choices.

Composed originals must include nested scalar arguments in unit invocations; C++ unit Returns in conditional arms; Rust nested/else-if/no-else unit tails, explicit Returns, semicolon contrasts and a unit region followed by a scalar result. Include a nonterminal Branch in a scalar caller, `fn update(input: i32, flag: bool) -> i32 { if flag { touch(input) } step(input) }`, proving the unit arm's spelling independently of inherited scalar context and preserving enclosing continuation. Negative/edited contrasts cover wrong arguments, scalar targets in unit positions, unit Calls as scalar arguments, shared/orphan invocation edges, absent/unknown versions and target/caller return changes.

Initial unit-operand admission established plain direct Calls. The [follow-on batch](reverse_import_follow_on_batch.md) preserves explicit Return grouping in the Return inspector and represents C++ `(void)step(input)` with a separate conversion node. Rust grouped naked tails and C++ conversions of operands beyond direct scalar Calls remain open.

Plan one affected-file manifest and native input matrix, implement the full ready group, then use the combined runner once. Preserve the preceding scalar packet's exact native facts and unchanged green checks; repair only failed/new cases and changed artifact prerequisites. Wider dispatch, overloads, effects/cleanup, default/deferred values, types/classes, projects/dependencies and authoritative Verse admission remain required after this group.

The [affected-file manifest](native_unit_invocation_checks.json) selects source, saved graph, wiring/catalog, IR/printer/Rosetta and web integration contracts. The consolidated gates are `source-import-types,packages,web,lint,unit-invocation-native,goldens,code-panel,build,unit-invocation-browser,pages-build,unit-invocation-pages-browser`. Current provenance-free disk Rosetta projects cover separate unit Return/Call owners, nested scalar arguments and a Rust nonterminal unit Branch followed by its scalar result. Native checks cover every frozen readiness contrast and ready original/generated/edited input; actual browser workflows cover both artifact profiles together after their builds. Repairs use exact failed/new test names and `--retry-unit-invocations=language/id,...`, with separate `--unit-invocation-production-languages=` / `--unit-invocation-pages-languages=` target selections to retain passing profile evidence.
