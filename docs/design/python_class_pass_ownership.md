# Python class Pass ownership RFC

## Contract and migration

Class-body Pass is an authored class member at its actual ordered chain position, not a file directive or a function statement. Reuse source_pass with explicit sourcePassPlacement=class and ownerClassId. Class scope currently targets Python only. Function/body Pass remains unchanged. Class/member payload and exec-chain ownership are validated from saved graphs without cached source. Imported Python classes carry sourceClassLanguage=python; their methods carry sourceBodyLanguage=python so removing the only statement blocks rather than substituting a hidden Pass.

Extend IrMemberDecl with IrPass and advance transient IR23 to IR24. Saved project schema stays unchanged; regenerate IR from visible graphs. Existing function Pass snapshots and emit contracts retain their behavior. A class Pass prints through the existing Pass template at member indentation and owns its own sourceMap span. Empty classes build from an explicit class source plan independent of methods. Pass interleaved with methods retains order. Class attributes/decorators/default signature contexts and other class statements need separate contracts.

## Eight-language readiness

| Language | Acceptance |
|---|---|
| Python | Ready class Pass and empty plain class: source plans, ordered owned members, IR/emit, saved/AST/Code-panel/reimport/browser evidence in one batch. |
| GDScript | Retain verified native function sequences; nested-class statement ownership remains independent. |
| JavaScript | Retain endings; no native Pass equivalence. |
| C# | Retain native contracts; no native Pass equivalence. |
| Go | Retain native contracts; no native Pass equivalence. |
| C++ | Retain native contracts; no native Pass equivalence. |
| Rust | Retain native contracts; no native Pass equivalence. |
| Verse/UE6 | Authoritative validator/host and independent class/body/effect contracts remain open. |

## Batch acceptance

Disk graphs: single/multiple class Pass, Pass before/between/after methods, composed method groups/control. Independent CPython3.11 AST and compile-only comparisons; malformed placement/owner/wiring/payload and sole-body deletion guards; provenance-free Code-panel spans, saved reload and both reimport choices. Consolidate packages/API/web/lint/goldens/extraction/build/Pages/focused browser gates, retaining exact unchanged native221 inputs. No uploaded source execution.

## Placeholder migration remains required

Generic empty functions/events and empty structured branches still synthesize pack placeholders. Inventory and migrate these via visible body nodes and saved-project authoring contracts in a later shared batch, including all existing fixtures and entry/function creation paths. This packet prevents replacement Pass for imported class/member bodies; it does not certify those generic paths or complete reverse import.

## Repair findings

Browser deletion exposed two history commits (wires, then nodes), so one Undo restored a disconnected Pass. GraphEdit now exposes the existing atomic graph commit through the workspace host, and Delete commits its next nodes/wires together, retaining inference/project history reconciliation. Browser acceptance checks deletion blocking, single Undo, Redo and recovery. Comment-only declaration nodes do not count as Python class bodies. The focused class-pass-browser/class-pass-pages-browser stages cover these two class workflows without repeating unrelated import workflows; historical broader failures stay separate.
