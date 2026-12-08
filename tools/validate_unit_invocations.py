"""Pinned native unit invocation facts; fixture programs never execute.

Uses the existing Clang/rustc/Godot check-only matrix with a separate artifact
directory, retaining unchanged scalar-call artifacts. ReturnStmt ownership is
observed directly from Clang rather than inferred from adapter call positions.
"""
import json
import sys
from validate_native_scalars import main
from pathlib import Path
from validate_native_readiness import ROOT, TOOLS, digest, declarations, require, invoke
from validate_direct_calls import clang_calls, rust_facts, GODOT_INSPECTOR


def clang_returns(node):
    facts = []
    if node.get('kind') == 'ReturnStmt':
        children = node.get('inner', [])
        operand = children[0] if children else None
        root = operand
        grouping = 0
        while root and root.get('kind') == 'ParenExpr' and len(root.get('inner', [])) == 1:
            root = root['inner'][0]
            grouping += 1
        facts.append({'range': node.get('range'), 'operandKind': operand.get('kind') if operand else None,
                      'operandRange': operand.get('range') if operand else None,
                      'operandType': operand.get('type') if operand else None,
                      'groupDepth': grouping, 'rootKind': root.get('kind') if root else None, 'castKind': root.get('castKind') if root else None,
                      'rootRange': root.get('range') if root else None,
                      'calls': clang_calls(operand) if operand else []})
    for child in node.get('inner', []):
        facts.extend(clang_returns(child))
    return facts


if __name__ == '__main__':
    directory = ROOT / 'scratch/unit-invocations'
    retry = next((arg.split('=', 1)[1].split(',') if arg.split('=', 1)[1] else [] for arg in sys.argv if arg.startswith('--retry-native=')), None)
    previous = json.loads((directory / 'results.json').read_text(encoding='utf-8')) if (directory / 'results.json').exists() else {}
    error = None
    try:
        main(str(directory / 'native-fixtures.json'), 'unit-invocations', retry, clang_ast=True, rust_mir=True)
    except RuntimeError as caught:
        error = caught
    report = json.loads((directory / 'results.json').read_text(encoding='utf-8'))
    facts = []
    for case in report['cases']:
        if case['exitCode'] or not case['expectedValid'] or case['language'] == 'gdscript':
            continue
        language, identity = case['language'], case['id']
        artifact = directory / (language + '-' + identity + ('.stdout' if language == 'cpp' else '.mir'))
        fingerprint = digest(artifact.read_bytes())
        if retry is not None and language + '/' + identity not in retry:
            retained = next((item for item in previous.get('invocationFacts', []) if item['language'] == language and item['id'] == identity), None)
            require(retained and retained['sourceSha256'] == case['sourceSha256'] and retained['nativeArtifactSha256'] == fingerprint, 'Retained unit invocation artifact differs')
        if language == 'cpp':
            tree = json.loads(artifact.read_text(encoding='utf-8'))
            fact = {'declarations': declarations(tree), 'calls': clang_calls(tree), 'returns': clang_returns(tree)}
        else:
            fact = {'functions': rust_facts(artifact.read_text(encoding='utf-8'))}
        facts.append({'language': language, 'id': identity, 'sourceSha256': case['sourceSha256'], 'nativeArtifactSha256': fingerprint, **fact})
    # Observe actual declared method signatures once for independently accepted
    # GDScript scripts. Loading Script resources never instantiates fixtures or
    # calls their methods. This is bounded signature evidence, not a general
    # resolved-dispatch observation (same-spelling local/method shadow stays gated).
    inspector = directory / 'godot/TrustedInspect.gd'
    inspector.write_text(GODOT_INSPECTOR, encoding='utf-8', newline='\n')
    accepted_godot = [case for case in report['cases'] if case['language'] == 'gdscript' and case['exitCode'] == 0 and case['expectedValid']]
    fresh_godot = [case for case in accepted_godot if retry is None or 'gdscript/' + case['id'] in retry
                   or not any(fact['language'] == 'gdscript' and fact['id'] == case['id'] for fact in previous.get('invocationFacts', []))]
    paths = directory / 'godot-inspection-paths.json'
    paths.write_text(json.dumps([str(directory / ('gdscript-' + case['id'] + '.gd')) for case in fresh_godot]), encoding='utf-8', newline='\n')
    observed = []
    if fresh_godot:
        code, stdout, stderr = invoke([TOOLS / 'godot/Godot_v4.5.2-stable_win64_console.exe', '--headless', '--path', inspector.parent, '--script', inspector, '--', paths])
        (directory / 'godot-methods.stdout').write_text(stdout, encoding='utf-8', newline='\n')
        (directory / 'godot-methods.stderr').write_text(stderr, encoding='utf-8', newline='\n')
        require(code == 0, 'Trusted Godot unit method inspection failed: ' + stderr)
        marker = next((line.removeprefix('VVS_SCRIPT_SIGNATURES=') for line in stdout.splitlines() if line.startswith('VVS_SCRIPT_SIGNATURES=')), None)
        require(marker is not None, 'Actual Godot unit signatures missing')
        observed = json.loads(marker)
    for case in accepted_godot:
        if case in fresh_godot:
            methods = next(item['methods'] for item in observed if Path(item['path']).stem == 'gdscript-' + case['id'])
            fact = {'language': 'gdscript', 'id': case['id'], 'sourceSha256': case['sourceSha256'], 'inspectorSha256': digest(inspector.read_bytes()), 'methods': methods}
        else:
            fact = next(item for item in previous['invocationFacts'] if item['language'] == 'gdscript' and item['id'] == case['id'])
            require(fact['sourceSha256'] == case['sourceSha256'] and fact['inspectorSha256'] == digest(inspector.read_bytes()), 'Retained Godot unit signature observation differs')
        facts.append(fact)
    report.update({'invocationFacts': facts,
        'freshChecked': len(report['cases']) if retry is None else len(retry),
        'retainedChecked': 0 if retry is None else len(report['cases']) - len(retry),
        'godotFreshMetadata': len(fresh_godot),
        'godotRetainedMetadata': len(accepted_godot) - len(fresh_godot),
        'scope': 'Pinned native check-only originals/generated/edits; Clang actual ReturnStmt CallExpr void declaration/ranges/arguments, Rust typed unit MIR calls. MIR does not prove source semicolon spelling or general execution order. Godot check-only plus declared Script method signatures supports the scoped unshadowed direct unit-call contract, not general resolved dispatch. No fixture programs execute.'})
    (directory / 'results.json').write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8', newline='\n')
    if error:
        raise error
