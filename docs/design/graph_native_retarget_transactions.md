# Explicit graph native retarget transactions

This batch changes graph settings on an actual host and its existing Function Define overload bodies together, with one project Undo/Redo entry. Selecting a uniquely owned function body targets its host context. File-extension-only edits stay local; resetting language clears host/body overrides together. Unrelated graphs and their explicit overrides remain unchanged.

The pure `patchGraphCodegenContext` transaction follows actual canvas Function Defines and indexed overload IDs. It preserves nodes, edges, source file names and native guards. It never creates missing bodies, repairs foreign entries, translates native syntax or picks an arbitrary owner for a multiply claimed body. Existing ownership/fidelity diagnostics remain blocking. Persistence keeps incompatible native constructs visible for correction; returning to their original context recovers canonical output.

| Languages | Acceptance and independent remaining prerequisites |
|---|---|
| JavaScript, Python, C#, Go, C++, Rust, GDScript, Verse/UE6 | Shared eight-by-eight metadata/ownership retarget matrix, both host/body selections, normalized saved reload, unrelated overrides and absent/foreign/conflicting bodies. This proves context changes, not native cross-language translation. |
| Python | Canonical Code-panel output/spans, CPython3.11 compile-only recovery, actual settings Undo/Redo and blocked saved reload/reset on both production and Pages. |
| GDScript | Generic class/handler creation needs independent root/inner-class contexts and visible body defaults. Five pinned compile-only contrasts confirmed that the current generic `class_name` plus indented members is invalid; see [the prerequisite packet](gdscript_class_context_prerequisites.md). |
| Verse/UE6 | Native host/compiler verification remains an unresolved external prerequisite. Shared metadata transactions do not certify Verse code. |

Planned gates are packages, web, lint, source API types, goldens/canonical extraction, exact retained native source inputs, production/Pages builds and the expanded current-creation workflow through the class Pass browser stages. Only affected repairs repeat. Native inputs and emit implementations do not change in this batch; fresh generated Python output is compiled without execution.

Next dependent scope remains project-default retarget transactions (including agent settings), native GDScript creation/class contexts and broader native control/mapping contracts. Raw project default setters are not covered by this graph-settings transaction. All reverse-import semantic, project/dependency and reimport scope remains active; no legacy compatibility is required.

Final affected evidence: 4,675 package tests (159 files,31,798 assertions), 1,499 web tests (101 files,10,411 assertions), source API types, lint (99 existing warnings), disk-loaded goldens/canonical extraction, both builds and three expanded class/current-creation workflows per artifact passed. Native source validation retained all229 exact matching inputs, with zero fresh compiler inputs in that gate. The separate GDScript prerequisite probe checked five fresh syntax contrasts; generated recovered Python Code-panel output passed CPython3.11 compile-only checking. Neither check executed fixture programs. Existing historical package VM tests are separate from these native checks.

The initial web failure exposed a missing public ownership-validator export; its repair reran source API/web and dependent consumers. A further web fixture repair compared normalized saved nodes, including existing canonical `linkKind` enrichment, instead of comparing normalized nodes with raw creation data. Final web/native/build/browser consumers passed. Green package/lint/golden/extraction gates were retained; no emit implementation or compiler-input changes required their repetition. This batch does not certify wider native mappings or historical broader failures.
