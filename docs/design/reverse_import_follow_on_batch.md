# Reverse-import follow-on batch

The batch follows [IR27 unit invocation support](native_unit_invocation_batch.md). Carry each ready case through source analysis, visible saved graph ownership, canonical Code-panel output, persistence, and reimport. Keep the checkpoints below in dependency order and use the [shared validation workflow](../agentic_batch_workflow.md).

| Checkpoint | Acceptance |
|---|---|
| Return wrappers and value conversions | Preserve authored grouping and give value-discard conversions a visible owner. Prove source and generated native acceptance independently and compare exact Code-panel spelling. |
| Declarations, project context, and callable binding | Resolve declaration identities, receivers, overloads, and argument slots in the owning file and project. Preserve same-name references, imports, and explicit signatures through edits and reimport. |
| Loops and control transfers | Preserve the owner of every loop, exit, and continuation, including nested loops and statements that follow them. Check target-specific lexical and control rules. |
| Effects, cleanup, and suspension | Prove effect order and cleanup or suspension obligations before admitting their graph shapes. Check composed source and native evidence at each affected exit path. |

## Language readiness

| Language | Return wrapper checkpoint | Dependencies for broader admission |
|---|---|---|
| C++ | Grouped void-call Returns and `(void)` around direct scalar Calls import and emit. The existing scalar conversion node preserves C-style, `static_cast`, and single-keyword functional casts, including authored built-in spellings such as `unsigned` and `long int`. | Wider cast and overload resolution, receiver and declaration identity, loop ownership, destructor and cleanup ordering. |
| Rust | Nested grouping on explicit unit-call Returns and Boolean-to-integer `as` conversions are verified. Integer-to-Boolean casts reject in both the source adapter and rustc. | Wider cast/type inference, grouped naked tails, method and trait selection, project dependencies, labeled transfers, drop and suspension effects. |
| GDScript | Grouped void-call Returns and explicit `int(bool)` / `bool(int)` conversions import and emit. | Implicit conversion admission, resolved receiver and script environment ownership, iteration and suspension. |
| C# | Keep the existing rejection of void Return operands and preserve established scalar cases. | Roslyn type, overload, ref/out, and receiver evidence for new cases, then loop and disposal/suspension ownership. |
| Go | Keep resultless Return operands gated and preserve established scalar Call Returns. | Native package/type identity, defined-type conversions, argument and range ownership, defer and effect order. |
| JavaScript | Keep ordinary Call Returns on the dynamic value path. | Authored coercion, receiver/binding and module resolution, loop control, async and cleanup ordering. |
| Python | Keep ordinary Call Returns on the dynamic value path. | Lexical/class ownership, callable arguments and module identity, iteration and context-manager or async effects. |
| Verse | Authoritative host and validator access remains a prerequisite for new admission. | Establish the target's syntax, typing, build, and effect evidence before authoring graph contracts. |

## Development feedback

- Reuse the existing unit-invocation fixtures for parser ownership, disk Code-panel checks, and native compiler inputs. Use the composed browser fixture to edit grouping and reload the project through the inspector.
- A semantic-only comparison erased the parentheses this checkpoint was preserving. Compare direct Call Return grouping in the structural source comparison so both import and reimport detect spelling drift.
- Use the recorded fixture and compiler-input hashes to retry changed native inputs. Build each changed artifact once after its prerequisites pass. Record repeated browser interactions as a shared helper when multiple workflows need the same adjustment.
- The catalog test exposed a different creation path from source import. Editor normalization seeded `0` on the new conversion pin even after the canvas spawn path stopped supplying it. A focused normalization regression now catches that before a rebuild. The replacement browser test reuses the existing helper that frames the two wire endpoints.
- The scalar cast fixture covers parameter, local, grouped binary and constant operands in one module. Source ownership, native original/generated/edited checks, Code-panel output and the inspector browser case share it. The native runner reused 53 matching compiler inputs for this change and compiled three new inputs.
- The functional-cast and built-in type-spelling changes share the existing conversion node and fixture runner. The same matrix verifies the Rust and GDScript comparison cases. Eight new native inputs ran together and 56 unchanged scalar inputs were reused.

## Declaration and call binding checkpoint

The shared supplied-argument resolver returns declaration slot indices in source evaluation order. Python retains named, omitted-default and rest behavior. C# uses the resolver for its reviewed same-class static calls, including reordered named arguments and in-position named arguments followed by positional arguments. Graph inference checks the type of the selected declaration slot, and the printer retains each explicit label. Duplicate names and positional arguments after an out-of-order named argument block admission.

Use the same C# composed fixture for native checks and browser acceptance. Keep compatible positional retargeting and incompatible named retargeting as distinct cases. The named case must retain all labels and wires while generation is blocked and recover after restoring the declaration. The Roslyn harness matches parenthesized argument expressions by span when Roslyn anchors the operation below the argument syntax node.

| Language | Remaining call binding prerequisite |
|---|---|
| C# | Preserve overload identity with actual Define/Entry ownership, then add receiver, optional default and ref/out contracts with separate Roslyn evidence. |
| C++ | Prove overload sets and declaration order across files before broadening the same-module direct-call reader. |
| Rust | Resolve receiver and associated method ownership with native type facts. |
| GDScript | Prove method resolution independently when a local shadows a method name. |
| Go | Preserve declaration and receiver identity across package files. |
| JavaScript and Python | Prove receiver and module binding across files, including aliases and shadowed names. |
| Verse | Establish authoritative host and validator evidence. |
