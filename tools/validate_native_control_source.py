"""Independent handwritten native control sources; compile/check-only, no execution."""
import sys
import json
from validate_native_scalars import main
from validate_native_readiness import ROOT
if __name__ == '__main__':
    retry = next((arg.split('=', 1)[1].split(',') if arg.split('=', 1)[1] else [] for arg in sys.argv if arg.startswith('--retry-native=')), None)
    main(str(ROOT / 'packages/source-import/test/native-control-source-cases.json'), 'native-control-source', retry)
    output = ROOT / 'scratch/native-control-source/results.json'
    report = json.loads(output.read_text(encoding='utf-8'))
    report['scope'] = 'Native nested control source compile/check-only acceptance and rejection; not runtime/effect/graph certification'
    report['profiles']['cpp'] = 'Clang19.1.5 C++17 Windows MSVC LLP64 syntax/type checks; no warnings-as-errors initialization claim'
    report['profiles']['rust'] = 'rustc1.99 edition2021 Windows MSVC pointer64 compile/type/control contrasts'
    report['profiles']['gdscript'] = 'Godot4.5.2 isolated check-only native control sources; no runtime value observation'
    output.write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8', newline='\n')
