"""Original and actual disk-loaded native control Code-panel source, compile-only."""
import json
import sys
from validate_native_scalars import main
from validate_native_readiness import ROOT

if __name__ == '__main__':
    retry = next((arg.split('=', 1)[1].split(',') if arg.split('=', 1)[1] else [] for arg in sys.argv if arg.startswith('--retry-native=')), None)
    main(str(ROOT / 'scratch/native-control-emit/fixtures.json'), 'native-control-emit', retry)
    output = ROOT / 'scratch/native-control-emit/results.json'
    report = json.loads(output.read_text(encoding='utf-8'))
    report['scope'] = 'Original/native authored saved graph Code-panel/generated/local-rename syntax/type/control contrasts; no fixture execution, runtime/effect, worker/source-acceptance or browser certification'
    report['profiles'] = {'cpp': 'Clang19.1.5 C++17 Windows MSVC LLP64 isolated syntax/type checks', 'rust': 'rustc1.99 edition2021 Windows MSVC library metadata-only', 'gdscript': 'Godot4.5.2 isolated headless script check-only'}
    output.write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8', newline='\n')
