# Native unit invocation positions — planned IR27 dependency batch

Next complete dependency group after [direct scalar calls and expression evaluation](native_direct_call_evaluation_batch.md). This plan does not claim implementation or compiler acceptance. Preserve the full eight-language objective and [batched delivery](../agentic_batch_workflow.md).

Implement C++/Rust unit invocation positions together with source parsing, strict saved graphs, versioned IR, both print paths, visible catalog/inspectors, transactions, native evidence and actual production/Pages lifecycle acceptance. A parser-only or emission-only checkpoint is not completion of this group.

| Language | Required readiness decision |
|---|---|
| C++ | Add actual `return touch(input);` with a resolved void callee, distinct visible Return/Call owners and Clang `ReturnStmt`/`CallExpr` evidence. Scalar results in a void Return stay rejected. |
| Rust | Add final unit Calls in function/Scope/Branch/else-if regions, explicit unit-call Returns, and unit block tails followed by enclosing statements or a scalar result. MIR supplies typed callee facts; source comparison proves semicolon spelling. |
| GDScript | Keep existing void statement calls. Freeze an independent pinned returning-void contrast before deciding new Return admission; no borrowed C++/Rust semantics. |
| C# | Keep actual void statements and reject void Return operands. Native-valid void expression-bodied methods require their own authored method-body shape. |
| Go | Keep resultless statements; independently reject resultless Return operands and retain ordinary scalar Call Returns. |
| JavaScript/Python | Results remain unknown. Actual value-return Calls remain value paths; no inferred unit/None or rewritten Return. |
| Verse/UE6 | Authoritative host/version/validator access remains unresolved; shared schema changes do not grant admission. |

## Graph and IR amendment

Use a dedicated `unit_invocation` ownership pin, `Call.unit_out → Return.unit_call`, distinct from every scalar and execution domain. Check exact compatibility before any `data_any` wildcard; forbid inline/default values, scalar consumers, duplicate consumers and hidden invocation ownership. Explicit Return operands keep separate Call and Return nodes/source spans.

Add `callPlacement: 'unit-operand'` for C++/Rust under a versioned native invocation contract. The Call has its actual scalar arguments, one invocation output and no execution ports. Strict reconstruction proves its unique Return consumer, caller, actual unit callee/Define/Entry and lexical argument context. Every new invocation pin/mode requires the exact supported version; missing or unknown versions block generation while remaining authored through persistence, without load-time defaults.

Rust naked unit tails use statement Calls with an authored tail-spelling option. Prove the final position in the actual containing region, omit the semicolon, and invent no Return. A region's unit completion is not a terminal function Return: `{ touch(input) }` may precede a later scalar result. Detect spelling independently of inherited scalar tail context; preserve enclosing continuation.

Advance IR26 to IR27 only with the complete amendment and consumer changes. Keep scalar `IrExpr` unchanged. Introduce `IrUnitInvocation` outside that union and mutually exclusive `IrReturn.unitInvocation` versus `value`/`values`; add authored unit-tail spelling to `IrCallFunction`. Shared invocation printing must tag actual Return/Call/argument owners in both sink and statement print paths without duplicate invocation output.

## Frozen implementation and acceptance scope

- Source: distinct unit-return operands and naked unit tail spelling in native source bodies, call-site positions and immutable source trees; retain scalar `UNIT_VALUE` guards.
- Graph/materialization: exact origins, actual two-pass native Defines, ownership ports and strict region/terminal reconstruction. Catalog/wiring/inline editors use the new pin domain consistently.
- Editing: compatible target/signature/placement/spelling changes update actual dependent mirrors atomically. Incompatible authored edges persist through invalid save/reload, Undo/Redo and explicit recovery; no load repair.
- Emission: lowering, packs, both print paths, owned body previews and whole-project Code-panel output; generation from visible graphs without source/provenance caches.
- Evidence: handwritten originals first, separate original/generated/edited compiler inputs, Clang actual unit Return operand ownership and typed Rust MIR calls, saved graph guards, sealed worker acceptance and one browser matrix per changed artifact covering source selection/history/persistence/both reimport choices.

Composed originals must include nested scalar arguments in unit invocations; C++ unit Returns in conditional arms; Rust nested/else-if/no-else unit tails, explicit Returns, semicolon contrasts and a unit region followed by a scalar result. Include a nonterminal Branch in a scalar caller, `fn update(input: i32, flag: bool) -> i32 { if flag { touch(input) } step(input) }`, proving the unit arm's spelling independently of inherited scalar context and preserving enclosing continuation. Negative/edited contrasts cover wrong arguments, scalar targets in unit positions, unit Calls as scalar arguments, shared/orphan invocation edges, absent/unknown versions and target/caller return changes.

Initial unit-operand admission is bounded to plain direct Calls. Freeze parenthesized unit Call operands and C++ `(void)step(input)` as independently classified native-valid unmapped contrasts until visible unit grouping/conversion contracts exist. Never strip those authored wrappers. They remain required full-goal scope after this group.

Plan one affected-file manifest and native input matrix, implement the full ready group, then use the combined runner once. Preserve the preceding scalar packet's exact native facts and unchanged green checks; repair only failed/new cases and changed artifact prerequisites. Wider dispatch, overloads, effects/cleanup, default/deferred values, types/classes, projects/dependencies and authoritative Verse admission remain required after this group.
