# Source binding lexical edit batch

The next shared edit contract reconstructs binding lookup from visible function execution, branch bodies, loop headers and group chains. Names and references must resolve to their authored symbol identities after a rename; source provenance and `scopedNodeId` are not lexical authority. No IR change is required.

| Language | Readiness and acceptance |
|---|---|
| JavaScript | Implement Unicode identifier/reserved-name guards, actual block duplicate checks, parameter/local/callable/conversion capture checks. Preserve legal nested shadowing. |
| Python | Implement ordinary identifier/reserved-name guards and function-wide assignment binding lookup, including repeated chain targets. Preserve the current ASCII source target admission domain; graph names may use valid Unicode identifiers. |
| C# | Retain native signature/local lexical contracts and escaped keyword semantics; do not apply JS block rules. Wider control scope remains planned. |
| Go | Retain native binding/type and short-declaration contracts. Wider scope and simultaneous short declarations remain planned. |
| C++ | Retain native local identifier/function-body contracts. Wider nested lexical bodies remain planned. |
| Rust | Retain native sequential shadowing semantics; duplicate names cannot be rejected using JS rules. Wider lexical bodies remain planned. |
| GDScript | Retain native identifier and initialized scalar contracts; wider block bodies remain planned. |
| Verse/UE6 | Authoritative host validation remains an unmet prerequisite; keep independent actionable roadmap work open. |

Implement the shared pure graph check and rename preparation before project history/index mutation, inspector error feedback, saved malformed-graph and Code-panel fixtures, and browser invalid-name recovery together. Python graph identifier tables are generated from pinned CPython 3.11 / Unicode 14.0.0, independently checked at every range boundary, and retain native NFKC lookup and raw keyword recognition. The Python source target parser's ASCII admission boundary remains separate. Run affected package/web/types/lint/build/Pages/browser and canonical output checks once. Independent Acorn and pinned CPython parse/compile fixtures must cover Unicode edits and capture contrasts without executing source programs. Record exact evidence and remaining scope at batch closure. This packet does not close membership/split/merge, comments, domain reconciliation or the full eight-language goal.

## Verified batch closure (October 8, 2026)

Package4462/web1432, API types, lint99, both builds, canonical goldens/extraction and two complete rejected-name/recovery/history/persistence/reimport workflows per artifact pass. Native197 exact retained inputs are rechecked; no new native compiler cases or program execution. Seventeen disk fixtures retain independent JS/Python syntax evidence; CPython identifier boundary checks cover the pinned full table. Actual JS program-entry and Python Library class fixtures exposed and fixed missing semantic gating for groups without native expressions. Python class Program admission remains gated rather than borrowing the JS contract.

The canonical current state records repair evidence and remaining full-scope items. Guards are activated by actual visible groups; nongroup local editing, arbitrary graph repairs, source Unicode admission and broader terminal/control forms remain open. Bare/implicit terminal shapes and Python class Program policy are now explicit next-packet inputs alongside comment ownership. No full-suite or full-language completion is claimed.
