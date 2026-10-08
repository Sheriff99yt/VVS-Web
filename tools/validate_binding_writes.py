"""Independent pinned parameter-write originals/Code-panel contrasts; no execution."""
import json
import sys
from validate_native_scalars import main
from validate_native_readiness import ROOT, require, digest, invoke, declarations, local_references


def assignment_targets(tree):
    found = []
    if tree.get('kind') == 'BinaryOperator' and tree.get('opcode') == '=':
        targets = local_references(tree['inner'][0])
        require(len(targets) == 1, 'Scalar Clang assignment needs exactly one declared target')
        found.extend(targets)
    for child in tree.get('inner', []):
        found.extend(assignment_targets(child))
    return found


if __name__ == '__main__':
    retry = next((arg.split('=', 1)[1].split(',') if arg.split('=', 1)[1] else []
                  for arg in sys.argv if arg.startswith('--retry-native=')), None)
    output = ROOT / 'scratch/binding-writes/results.json'
    previous = json.loads(output.read_text(encoding='utf-8')) if output.exists() else {}
    # Complete the independent batch even when a native expectation fails. Keep
    # all first-check facts so repairs compile only the failed inputs.
    native_error = None
    try:
        main(str(ROOT / 'scratch/binding-writes/native-fixtures.json'), 'binding-writes', retry)
    except RuntimeError as error:
        native_error = error
    report = json.loads(output.read_text(encoding='utf-8'))
    ownership = []
    for case in report['cases']:
        if case['language'] != 'cpp' or case['id'] not in ['shadow-original', 'browser-module-original', 'unicode-binding-analysis-original']:
            continue
        command = case['command'][:-1] + ['-Xclang', '-ast-dump=json', case['command'][-1]]
        path = ROOT / ('scratch/binding-writes/cpp-' + case['id'] + '.cpp')
        require(digest(path.read_bytes()) == case['sourceSha256'], 'Clang actual ownership input differs')
        if retry is not None and 'cpp/' + case['id'] not in retry:
            retained = next((item for item in previous.get('clangOwnership', []) if item['id'] == case['id']), None)
            require(retained and retained['sourceSha256'] == case['sourceSha256'] and retained['command'] == command
                    and retained['exitCode'] == 0, 'Retained Clang parameter ownership differs')
            ownership.append(retained)
            continue
        code, stdout, stderr = invoke(command)
        require(code == 0, 'Clang parameter declaration/reference observation failed: ' + stderr)
        tree = json.loads(stdout)
        ownership.append({'id': case['id'], 'sourceSha256': case['sourceSha256'], 'command': command,
                          'exitCode': code, 'declarations': declarations(tree), 'references': local_references(tree),
                          'assignmentTargets': assignment_targets(tree)})
    report['clangOwnership'] = ownership
    report['freshChecked'] = len(report['cases']) if retry is None else len(retry)
    report['retainedChecked'] = 0 if retry is None else len(report['cases']) - len(retry)
    report['profiles'] = {
        'cpp': 'Clang19.1.5 C++17 Windows MSVC LLP64, syntax/type checking; exact Clang assignment/declaration/reference observations',
        'rust': 'rustc1.99 edition2021 Windows MSVC pointer64, metadata-only compilation and typed/readonly contrasts',
        'gdscript': 'Godot4.5.2 isolated check-only native acceptance/rejection; no fixture execution',
    }
    report['scope'] = 'Independent native scalar parameter-write originals/generated/edited and native-valid unsupported/invalid contrasts; compile/metadata/check-only, no fixture execution'
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8', newline='\n')
    if native_error:
        raise native_error
