# Explicit statement sequence ownership batch

Preserve authored Pass statements across native scalar function sequences, including GDScript typed/inferred declarations, assignment, explicit value or bare Return and natural unit endings. Do not synthesize a terminal Return or replacement Pass. Existing IR23 Pass/Return/Local declarations suffice; no IR migration is needed for these function bodies.

| Language | Readiness and acceptance |
|---|---|
| JavaScript | Retain verified explicit/implicit endings; no native Pass spelling. |
| Python | Function-body Pass retained. Class-body Pass requires a class-member IR owner, ordered class statements and an empty-class plan independent of method plans. Implement in the following membership batch. |
| C# | Retain native body contracts; no Pass spelling. |
| Go | Retain native body contracts; no Pass spelling. |
| C++ | Retain mandatory typed local/terminal contracts; no Pass spelling. |
| Rust | Retain mandatory typed local/tail contracts; no Pass spelling. |
| GDScript | Ready: exec-only Pass in scalar sequences, unit bare Return and natural endings. Strict graph readers must prove actual flow, every local/expression and no hidden payload. Nonvoid results still require a value Return. |
| Verse/UE6 | No inferred Pass equivalence; authoritative validator/host and native body/effect contracts remain prerequisites. |

Implement source plans, atomic materialization and strict saved-graph ownership together. Include actual disk snapshots, source spans, provenance-free canonical Code-panel output, malformed payload/flow/result cases, independent pinned Godot originals/generated/type-invalid checks, save/reload and both reimport conflict choices. Consolidated package/API/web/lint/native/golden/extraction/build/Pages/browser gates once; retry only affected repairs and prerequisites.

Generic empty-function/event/class placeholder migration remains a separate required ownership change. Python class-body Pass must become a class member rather than a file directive or method statement. Retain blocking empty-body checks and never claim these native sequence checks certify legacy generic placeholders, wider control flow, project/dependency scope or complete reverse import.
