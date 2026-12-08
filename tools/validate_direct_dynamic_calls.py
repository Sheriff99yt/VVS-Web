"""Independent native JS/Python compilation, never target program execution."""
import ast
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import symtable
import sys

ROOT = Path(__file__).resolve().parents[1]
DIRECTORY = ROOT / next((arg.split('=', 1)[1] for arg in sys.argv if arg.startswith('--output-directory=')), 'scratch/direct-calls')
PINS = json.loads((ROOT / 'tools/direct_call_tool_pins.json').read_text(encoding='utf-8'))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def require(value, message):
    if not value:
        raise RuntimeError(message)


if __name__ == '__main__':
    require('.'.join(map(str, sys.version_info[:3])) == PINS['python']['version'] and digest(Path(sys.executable).read_bytes()) == PINS['python']['sha256'], 'Pinned CPython executable/version differs')
    node = Path(os.environ.get('VVS_DIRECT_NODE', shutil.which('node') or ''))
    require(node.is_file() and digest(node.read_bytes()) == PINS['node']['sha256'], 'Pinned Node executable differs')
    version = subprocess.run([str(node), '--version'], capture_output=True, text=True, check=True).stdout.strip()
    require(version == PINS['node']['version'], 'Pinned Node version differs')
    fixtures = json.loads((DIRECTORY / 'dynamic-fixtures.json').read_text(encoding='utf-8'))
    retry = next((arg.split('=', 1)[1].split(',') if arg.split('=', 1)[1] else [] for arg in sys.argv if arg.startswith('--retry-native=')), None)
    previous = json.loads((DIRECTORY / 'dynamic-results.json').read_text(encoding='utf-8')) if retry is not None else {}
    facts, failures = [], []
    for fixture in fixtures:
        key = fixture['language'] + '/' + fixture['id']
        source = fixture['source']
        path = DIRECTORY / (fixture['language'] + '-' + fixture['id'] + ('.js' if fixture['language'] == 'javascript' else '.py'))
        if retry is not None and key not in retry:
            retained = next((item for item in previous.get('cases', []) if item['language'] + '/' + item['id'] == key), None)
            require(retained and retained['sourceSha256'] == digest(source.encode('utf-8')) and retained['pins'] == PINS and path.exists() and path.read_bytes() == source.encode('utf-8'), 'Retained dynamic native facts differ: ' + key)
            facts.append(retained)
            if retained['errors']:
                failures.append(key)
            continue
        path.write_text(source, encoding='utf-8', newline='\n')
        errors, calls, scopes = [], [], []
        if fixture['language'] == 'javascript':
            result = subprocess.run([str(node), '--check', str(path)], capture_output=True, text=True, encoding='utf-8')
            if result.returncode:
                errors.append(result.stderr)
            native_profile = 'Node25.2.1 --check only; dynamic result/truth not inferred'
        else:
            try:
                # Compile native bytecode but never eval/exec or instantiate it.
                compile(source, str(path), 'exec', dont_inherit=True)
                tree = ast.parse(source, filename=str(path), feature_version=(3, 11))
                table = symtable.symtable(source, str(path), 'exec')
                for scope in table.get_children():
                    scopes.append({'name': scope.get_name(), 'parameters': scope.get_parameters(),
                                   'locals': scope.get_locals(), 'globals': scope.get_globals()})
                for method in tree.body:
                    if not isinstance(method, ast.FunctionDef):
                        continue
                    for call in sorted((item for item in ast.walk(method) if isinstance(item, ast.Call)), key=lambda item: (item.lineno, item.col_offset, -item.end_col_offset)):
                        calls.append({'owner': method.name, 'callee': ast.unparse(call.func), 'line': call.lineno, 'columnUtf8': call.col_offset,
                                      'endLine': call.end_lineno, 'endColumnUtf8': call.end_col_offset, 'suppliedPositional': len(call.args), 'suppliedNames': [item.arg for item in call.keywords]})
            except (SyntaxError, TypeError) as error:
                errors.append(str(error))
            native_profile = 'CPython3.11.9 compile/AST/symtable only; callable result/truth remains dynamic'
        facts.append({'language': fixture['language'], 'id': fixture['id'], 'sourceSha256': digest(path.read_bytes()),
                      'pins': PINS, 'profile': native_profile, 'calls': calls, 'scopes': scopes, 'errors': errors})
        if errors:
            failures.append(key)
    (DIRECTORY / 'dynamic-results.json').write_text(json.dumps({'cases': facts, 'failures': failures,
        'freshChecked': len(facts) if retry is None else len([fixture for fixture in fixtures if fixture['language'] + '/' + fixture['id'] in retry]),
        'retainedChecked': 0 if retry is None else len([fixture for fixture in fixtures if fixture['language'] + '/' + fixture['id'] not in retry])}, indent=2) + '\n', encoding='utf-8', newline='\n')
    require(not failures, 'Native dynamic compilation failures: ' + ', '.join(failures))
