"""Native nested graph domain contrasts; compile/check-only, no execution."""
import json
import sys
from validate_native_scalars import main
from validate_native_readiness import ROOT, require, digest, invoke, declarations, local_references

if __name__ == '__main__':
    retry = next((arg.split('=', 1)[1].split(',') if arg.split('=', 1)[1] else [] for arg in sys.argv if arg.startswith('--retry-native=')), None)
    output = ROOT / 'scratch/native-control-graphs/results.json'
    old = json.loads(output.read_text(encoding='utf-8')) if output.exists() else {}
    main(str(ROOT / 'packages/graph-types/test/native-control-graph-cases.json'), 'native-control-graphs', retry)
    report = json.loads(output.read_text(encoding='utf-8'))
    ownership = []
    for case in report['cases']:
        if case['language'] != 'cpp' or case['id'] not in ['shadow-initializer', 'parameter-initializer']:
            continue
        command = case['command'][:-1] + ['-Xclang', '-ast-dump=json', case['command'][-1]]
        source_path = ROOT / ('scratch/native-control-graphs/cpp-' + case['id'] + '.cpp')
        require(digest(source_path.read_bytes()) == case['sourceSha256'], 'Clang ownership input differs')
        if retry is not None and 'cpp/' + case['id'] not in retry:
            prior = next((item for item in old.get('clangOwnership', []) if item['id'] == case['id']), None)
            require(prior and prior['sourceSha256'] == case['sourceSha256'] and prior['command'] == command and prior['exitCode'] == 0, 'Retained Clang ownership differs')
            ownership.append(prior)
            continue
        code, stdout, stderr = invoke(command)
        require(code == 0, 'Clang declaration-point ownership check failed: ' + stderr)
        tree = json.loads(stdout)
        ownership.append({'id': case['id'], 'sourceSha256': case['sourceSha256'], 'command': command, 'exitCode': code, 'declarations': declarations(tree), 'references': local_references(tree)})
    report['clangOwnership'] = ownership
    report['scope'] = 'Independent compile/check-only nested graph domain contrasts; no emitted-output, runtime, effect or graph-admission certification'
    report['profiles']['cpp'] = 'Clang19.1.5 C++17 Windows MSVC LLP64 syntax/type checks; native acceptance is not initialization safety or implicit conversion mapping'
    report['profiles']['rust'] = 'rustc1.99 edition2021 Windows MSVC pointer64 compile/type/control contrasts'
    report['profiles']['gdscript'] = 'Godot4.5.2 isolated check-only nested control sources; no runtime observations'
    output.write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8', newline='\n')
