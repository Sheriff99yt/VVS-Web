# GDScript class creation: independent native prerequisites

The current GDScript pack emits `class_name Probe` followed by an indented `func on_start`. An isolated Godot4.5.2 check-only probe rejects this with `Unexpected "Indent" in class body`. Generic creation therefore needs distinct script-root and inner-class contexts before it can be claimed native-valid. The five contrasts below are compiler syntax evidence, not implemented graph mappings or full GDScript completion.

Tool evidence: `4.5.2.stable.official.6ce3de25a`; console executable SHA256 `446e08f71624052572f96de9031850ba96382ce6752adde38bb955b0a49bed01`. Its bytes were matched against the pinned ZIP (SHA256 `3766090865330ab2a0ed33594520394b711c620b1378f9223904faeef60f2f14`). Every case used its own trusted `project.godot`, with `--headless --path <isolated case folder> --check-only --script <probe.gd>`. No script programs executed. Local raw report/inputs are in `scratch/gdscript-class-context-probe`; the probe is `scratch/probe_gdscript_class_contexts.py`.

| Exact LF-terminated source | Native result |
|---|---|
| `class_name Probe\n    func on_start() -> void:\n        pass\n` | Reject, exit1. Header and handler were rendered from the actual current pack templates. |
| `class_name Probe\nfunc on_start() -> void:\n    pass\n` | Accept, exit0. Root methods have no class-member indentation. |
| `class_name Probe\n` | Accept, exit0. An empty script root does not require an invented Pass. |
| `class Probe:\n    pass\n` | Accept, exit0. An inner class owns an actual visible suite. |
| `class Probe:\n    # empty\n` | Reject, exit1. A comment-only inner class is insufficient. |

The next dependency batch must expose native script/inner-class placement as an explicit authored context, enforce single script-root ownership, and emit correct class/header/member/body indentation without inferring a root from canvas order. New GDScript handlers/functions and ready controls need connected visible native Pass defaults once at creation; deletion remains blocking through save/reload, never repaired. Empty root scripts must remain valid without hidden statements. Inner classes need actual owned members or class-body Pass. Update current projects, examples and the outdated GDScript mapping examples together.

Acceptance covers increasingly complex root/inner-class examples, multiple class ownership, inheritance placement, actual Class Declare/On/Function Define line/span ownership, independent pinned check-only output, saved deletion/recovery and creation/history browser workflows. Native unsupported exception constructs stay blocked. Shared ownership/creation fixes must consider all eight languages in the same matrix; independent broader class/receiver/native control/project/dependency requirements and Verse host/compiler access remain open.
