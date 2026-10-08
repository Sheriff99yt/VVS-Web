"""Pinned source/imported Code-panel contrasts; never execute fixture programs."""
import json
import sys
from validate_native_scalars import main
from validate_native_readiness import ROOT, require


if __name__ == '__main__':
    retry = next((arg.split('=', 1)[1].split(',') if arg.split('=', 1)[1] else []
                  for arg in sys.argv if arg.startswith('--retry-native=')), None)
    # Original source inputs have already passed their independent native gate.
    # The common oracle verifies source bytes, full commands and current binary
    # hashes with an empty retry set; it invokes no compilers for these cases.
    base_path = ROOT / 'scratch/native-control-source/results.json'
    original_report_bytes = base_path.read_bytes()
    retained = json.loads(original_report_bytes.decode('utf-8'))
    try:
        main(str(ROOT / 'packages/source-import/test/native-control-source-cases.json'),
             'native-control-source', [])
        verified = json.loads(base_path.read_text(encoding='utf-8'))
        require(verified['cases'] == retained['cases'] and
                verified['toolchainHashes'] == retained['toolchainHashes'] and
                verified['failures'] == retained['failures'],
                'Original native control source facts changed during retention verification')
    finally:
        # The generic oracle writes its scalar report heading even for an empty
        # retry. Preserve the preceding source gate's exact facts and scope.
        base_path.write_bytes(original_report_bytes)
    require(not retained['failures'], 'Original native control source evidence has failures')
    main(str(ROOT / 'scratch/native-control-admission/fixtures.json'),
         'native-control-admission', retry)
    output = ROOT / 'scratch/native-control-admission/results.json'
    report = json.loads(output.read_text(encoding='utf-8'))
    require(report['toolchainHashes'] == retained['toolchainHashes'], 'Source/generated native toolchain pins differ')
    report['scope'] = 'Handwritten new native sources and actual imported disk-loaded Code-panel/generated/edited syntax-type contrasts; no target execution, runtime/effect or browser certification'
    report['profiles'] = {
        'cpp': 'Clang19.1.5 C++17 Windows MSVC LLP64 isolated syntax/type checks',
        'rust': 'rustc1.99 edition2021 Windows MSVC library metadata-only',
        'gdscript': 'Godot4.5.2 isolated headless script check-only',
    }
    report['freshChecked'] = len(report['cases']) if retry is None else len(retry)
    report['retainedAdmissionCases'] = 0 if retry is None else len(report['cases']) - len(retry)
    report['retainedOriginalSources'] = {
        'report': str(base_path.relative_to(ROOT)).replace('\\', '/'),
        'verification': 'Common oracle empty-retry verifies exact current source bytes, expectations, command paths/profiles and toolchain hashes; no recompilation',
        'checked': len(retained['cases']),
        'toolchainHashes': retained['toolchainHashes'],
        'cases': retained['cases'],
    }
    report['retainedAuthoredEmission'] = {
        'report': 'docs/design/native_control_emit_evidence.json',
        'scope': 'Preceding authored graph/IR26 facts remain separate; this source-admission harness does not rerun or broaden their certification',
    }
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8', newline='\n')
