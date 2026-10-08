"""Pinned compiler-owned direct call facts. Curated fixture functions never run.

Clang AST and rustc MIR are produced by the same syntax/type check command;
Godot's trusted inspector loads Script resources without creating instances or
calling source methods. Method metadata proves signatures, not runtime effects.
"""
import json
import re
import sys
from pathlib import Path
from validate_native_scalars import main
from validate_native_readiness import ROOT, TOOLS, digest, require, invoke, declarations


def clang_calls(tree):
    facts = []
    if tree.get('kind') == 'CallExpr':
        def target(node):
            if node.get('kind') == 'DeclRefExpr' and node.get('referencedDecl', {}).get('kind') == 'FunctionDecl':
                return node
            return next((found for child in node.get('inner', []) if (found := target(child))), None)
        children = tree.get('inner', [])
        callee = target(children[0]) if children else None
        require(callee is not None, 'Clang direct call requires an actual FunctionDecl target')
        facts.append({'range': tree.get('range'), 'nativeType': tree.get('type'),
                      'calleeRange': callee.get('range'), 'target': callee['referencedDecl'],
                      'arguments': [{'range': child.get('range'), 'nativeType': child.get('type'),
                                     'conversion': child.get('castKind'),
                                     'sourceType': child.get('inner', [{}])[0].get('type') if child.get('kind') == 'ImplicitCastExpr' else child.get('type')}
                                    for child in children[1:]]})
    for child in tree.get('inner', []):
        facts.extend(clang_calls(child))
    return facts


def rust_facts(source):
    functions = []
    for match in re.finditer(r'^fn ([A-Za-z_]\w*)\(([^\n]*)\) -> ([^\n]+) \{\n', source, re.M):
        end = source.find('\n}', match.end())
        require(end >= 0, 'Truncated trusted rustc MIR function')
        body = source[match.end():end]
        parameters = [{'id': item[0], 'nativeType': item[1]} for item in re.findall(r'(_\d+): ([^,]+)', match[2])]
        slots = {'_0': match[3].strip(), **{item['id']: item['nativeType'] for item in parameters}}
        slots.update(dict(re.findall(r'let (?:mut )?(_\d+): ([^;]+);', body)))
        calls = []
        for call in re.finditer(r'(_\d+) = ([A-Za-z_]\w*)\(([^\n]*)\) ->', body):
            args = []
            for argument in call[3].split(', ') if call[3] else []:
                value = re.fullmatch(r'(copy|move) (_\d+)', argument)
                constant = re.fullmatch(r'const (.+)', argument)
                require(value is not None or constant is not None, 'Unreviewed trusted MIR call operand: ' + argument)
                args.append({'operand': argument, 'nativeType': slots.get(value[2]) if value else
                             'bool' if constant[1] in ['true', 'false'] else
                             next(iter(re.findall(r'_([iu](?:8|16|32|64|128|size))$', constant[1])), None)})
            calls.append({'target': call[2], 'nativeReturnType': slots.get(call[1]), 'arguments': args})
        functions.append({'name': match[1], 'nativeReturnType': match[3].strip(), 'parameters': parameters, 'calls': calls})
    return functions


GODOT_INSPECTOR = '''extends SceneTree
func _initialize():
    var paths = JSON.parse_string(FileAccess.get_file_as_string(OS.get_cmdline_user_args()[0]))
    var facts = []
    for path in paths:
        var script = load(path)
        if script == null:
            quit(1)
            return
        facts.append({"path": path, "methods": script.get_script_method_list()})
    print("VVS_SCRIPT_SIGNATURES=" + JSON.stringify(facts))
    quit()
'''


if __name__ == '__main__':
    retry = next((arg.split('=', 1)[1].split(',') if arg.split('=', 1)[1] else [] for arg in sys.argv if arg.startswith('--retry-native=')), None)
    directory = ROOT / 'scratch/direct-calls'
    previous = json.loads((directory / 'results.json').read_text(encoding='utf-8')) if (directory / 'results.json').exists() else {}
    compiler_error = None
    try:
        main(str(directory / 'native-fixtures.json'), 'direct-calls', retry, clang_ast=True, rust_mir=True)
    except RuntimeError as error:
        compiler_error = error
    output = directory / 'results.json'
    report = json.loads(output.read_text(encoding='utf-8'))
    facts = []
    for case in report['cases']:
        if case['exitCode'] != 0 or not case['expectedValid']:
            continue
        if case['language'] == 'cpp':
            path = directory / ('cpp-' + case['id'] + '.stdout')
            if retry is not None and 'cpp/' + case['id'] not in retry:
                retained = next((item for item in previous.get('callFacts', []) if item['language'] == 'cpp' and item['id'] == case['id']), None)
                require(retained and retained['sourceSha256'] == case['sourceSha256'] and retained['nativeArtifactSha256'] == digest(path.read_bytes()), 'Retained Clang call artifact differs')
            tree = json.loads(path.read_text(encoding='utf-8'))
            facts.append({'language': 'cpp', 'id': case['id'], 'sourceSha256': case['sourceSha256'],
                          'nativeArtifactSha256': digest(path.read_bytes()), 'declarations': declarations(tree), 'calls': clang_calls(tree)})
        elif case['language'] == 'rust':
            path = directory / ('rust-' + case['id'] + '.mir')
            if retry is not None and 'rust/' + case['id'] not in retry:
                retained = next((item for item in previous.get('callFacts', []) if item['language'] == 'rust' and item['id'] == case['id']), None)
                require(retained and retained['sourceSha256'] == case['sourceSha256'] and retained['nativeArtifactSha256'] == digest(path.read_bytes()), 'Retained rustc call artifact differs')
            facts.append({'language': 'rust', 'id': case['id'], 'sourceSha256': case['sourceSha256'],
                          'nativeArtifactSha256': digest(path.read_bytes()), 'functions': rust_facts(path.read_text(encoding='utf-8'))})
    # Preserve completed native facts if the independent Script metadata stage
    # fails. A focused Godot repair can retain verified Clang/MIR artifacts.
    # Keep already verified, unchanged Godot facts available across that retry.
    unchanged_godot = [item for item in previous.get('callFacts', []) if retry is not None and item['language'] == 'gdscript'
                       and 'gdscript/' + item['id'] not in retry
                       and any(case['language'] == 'gdscript' and case['id'] == item['id'] and case['exitCode'] == 0
                               and case['expectedValid'] and case['sourceSha256'] == item['sourceSha256'] for case in report['cases'])]
    report['callFacts'] = facts + unchanged_godot
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8', newline='\n')
    inspector = directory / 'godot/TrustedInspect.gd'
    inspector.write_text(GODOT_INSPECTOR, encoding='utf-8', newline='\n')
    valid_godot = [case for case in report['cases'] if case['language'] == 'gdscript' and case['exitCode'] == 0 and case['expectedValid']]
    paths = directory / 'godot-inspection-paths.json'
    fresh_godot = [case for case in valid_godot if retry is None or 'gdscript/' + case['id'] in retry]
    paths.write_text(json.dumps([str(directory / ('gdscript-' + case['id'] + '.gd')) for case in fresh_godot]), encoding='utf-8', newline='\n')
    observed = []
    if fresh_godot:
        command = [TOOLS / 'godot/Godot_v4.5.2-stable_win64_console.exe', '--headless', '--path', inspector.parent, '--script', inspector, '--', paths]
        code, stdout, stderr = invoke(command)
        (directory / 'godot-methods.stdout').write_text(stdout, encoding='utf-8', newline='\n')
        (directory / 'godot-methods.stderr').write_text(stderr, encoding='utf-8', newline='\n')
        require(code == 0, 'Trusted Godot Script metadata inspection failed: ' + stderr)
        marker = next((line.removeprefix('VVS_SCRIPT_SIGNATURES=') for line in stdout.splitlines() if line.startswith('VVS_SCRIPT_SIGNATURES=')), None)
        require(marker is not None, 'Trusted Godot signature observations missing')
        observed = json.loads(marker)
    for case in valid_godot:
        if case in fresh_godot:
            data = next(item for item in observed if Path(item['path']).stem == 'gdscript-' + case['id'])
            facts.append({'language': 'gdscript', 'id': case['id'], 'sourceSha256': case['sourceSha256'],
                          'inspectorSha256': digest(inspector.read_bytes()), 'methods': data['methods']})
        else:
            retained = next((item for item in previous.get('callFacts', []) if item['language'] == 'gdscript' and item['id'] == case['id']), None)
            require(retained and retained['sourceSha256'] == case['sourceSha256'] and retained['inspectorSha256'] == digest(inspector.read_bytes()), 'Retained Godot method metadata differs')
            facts.append(retained)
    report.update({'callFacts': facts, 'freshChecked': len(report['cases']) if retry is None else len(retry),
                   'retainedChecked': 0 if retry is None else len(report['cases']) - len(retry),
                   'scope': 'Pinned Clang syntax/type plus resolved AST calls; Rust type/MIR targets; Godot check-only plus actual Script method metadata. No fixture instances or target calls execute.',
                   'profiles': {'cpp': 'Clang19.1.5 C++17 Windows MSVC LLP64 AST declaration/call ranges and types',
                                'rust': 'rustc1.99 edition2021 Windows MSVC pointer64 MIR compiler targets/types, no universal evaluation-order claim',
                                'gdscript': 'Godot4.5.2 check-only plus Script method metadata; wider resolved dispatch/effects remain unobserved'}})
    output.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8', newline='\n')
    if compiler_error:
        raise compiler_error
