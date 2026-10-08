"""Actual native control worker, source-map, inspector, creation and reimport UI.

Used by both focused artifact wrappers with --native-controls-only (all three
targets). Repair only failed targets with --native-control-languages=cpp,rust,
gdscript, choosing a comma-separated subset. Native fixture programs are never
executed; this drives only the VVS browser editor.
"""
import hashlib
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect


_TIMEOUT = 30000
_READ_PROJECT = "id => JSON.parse(localStorage.getItem('vvs_project_' + id))"
_STABLE_VIEWPORT = """() => new Promise(resolve => {
    let stable = 0, prior = '', frames = 0;
    const tick = () => {
        const current = document.querySelector('.react-flow__viewport')?.style.transform || '';
        stable = current === prior ? stable + 1 : 0;
        prior = current;
        if (stable >= 6 || ++frames > 300) resolve(); else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
})"""


def _fit(page):
    page.get_by_role('button', name='View', exact=True).click()
    page.get_by_role('button', name='Zoom to fit all', exact=True).click()
    page.evaluate(_STABLE_VIEWPORT)


def _node(page, node_id):
    return page.locator('.react-flow__node[data-id="' + node_id + '"]')


def _select(page, node_id):
    _fit(page)
    _node(page, node_id).click()
    page.mouse.move(0, 0)  # Clear unrelated hover highlights; selection stays.


def _open_body(page, fn):
    graphs = page.get_by_role('button', name='Open graphs list', exact=True)
    graphs.click()
    graphs.locator('..').locator('..').get_by_role('button', name=re.compile('^' + re.escape(fn['name']) + '(?: active)?$')).click()
    _fit(page)


def _save_when(page, project_id, predicate, *arguments):
    page.keyboard.press('Control+s')
    page.wait_for_function("args => { const p = JSON.parse(localStorage.getItem('vvs_project_' + args[0])); return p && (" + predicate + ")(p, ...args.slice(1)); }",
                           arg=[project_id, *arguments], timeout=_TIMEOUT)
    return page.evaluate(_READ_PROJECT, project_id)


def _copy(page):
    return page.get_by_role('button', name='Copy code', exact=True)


def _blocked(page):
    return page.get_by_role('alert').filter(has_text='Code generation blocked')


def _highlight(page, text):
    # Read actual CodeMirror decorations rendered from Code-panel source ranges.
    page.wait_for_function("""expected => Array.from(document.querySelectorAll('.cm-content [style]'))
        .filter(element => element.style.boxShadow.includes('inset'))
        .some(element => element.textContent.includes(expected))""", arg=text, timeout=_TIMEOUT)


def _reverse_select_condition(page, node_id, text, operator, other_node_id):
    _highlight(page, text)
    _select(page, other_node_id)
    expect(page.locator('.react-flow__node.selected[data-id="' + node_id + '"]')).not_to_be_visible()
    page.locator('.cm-line').filter(has_text=text).first.scroll_into_view_if_needed()
    point = page.evaluate("""args => {
        const [text, operator] = args;
        const line = Array.from(document.querySelectorAll('.cm-line')).find(element => element.textContent.includes(text));
        if (!line) throw new Error('Mapped condition line is not rendered');
        const index = line.textContent.indexOf(text) + text.indexOf(operator);
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let consumed = 0;
        while (walker.nextNode()) {
            const node = walker.currentNode, size = node.textContent.length;
            if (index >= consumed && index < consumed + size) {
                const range = document.createRange();
                range.setStart(node, index - consumed);
                range.setEnd(node, Math.min(size, index - consumed + operator.length));
                const rect = range.getBoundingClientRect();
                if (!rect.width || !rect.height) throw new Error('Mapped condition glyph is not visible');
                return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
            }
            consumed += size;
        }
        throw new Error('Condition operator glyph is missing');
    }""", [text, operator])
    page.mouse.dblclick(point['x'], point['y'])
    expect(page.locator('.react-flow__node.selected[data-id="' + node_id + '"]')).to_be_visible(timeout=_TIMEOUT)


def _operator(page, value):
    page.get_by_label('Operator', exact=True).click()
    page.get_by_role('option', name=value, exact=True).click()


def _compare(page, file_name, source):
    page.get_by_role('button', name='File', exact=True).click()
    page.get_by_role('button', name='Re-import source…', exact=True).click()
    review = page.locator('dialog')
    review.get_by_label('Imported file', exact=True).fill(file_name)
    review.get_by_label('Updated source', exact=True).fill(source)
    review.get_by_role('button', name='Compare source and graph').click()
    return review


def _spawn(page, name):
    pane = page.locator('.react-flow__pane')
    point = pane.evaluate("""pane => {
        const rect = pane.getBoundingClientRect();
        for (let y = 90; y < rect.height - 60; y += 60)
            for (let x = 90; x < rect.width - 60; x += 60)
                if (document.elementFromPoint(rect.left + x, rect.top + y) === pane) return { x, y };
        throw new Error('No uncovered native canvas pane point');
    }""")
    pane.click(button='right', position=point)
    page.get_by_placeholder('Search nodes...').fill(name)
    page.get_by_role('button', name=name, exact=True).click()


def _wire(page, source_id, source_handle, target_id, target_handle):
    _fit(page)
    source = _node(page, source_id).locator('.react-flow__handle.source[data-handleid="' + source_handle + '"]')
    target = _node(page, target_id).locator('.react-flow__handle.target[data-handleid="' + target_handle + '"]')
    expect(source).to_be_visible(timeout=_TIMEOUT)
    expect(target).to_be_visible(timeout=_TIMEOUT)
    source.drag_to(target)


def _assert_control_structure(before, after, tab):
    original, edited = before['documents'][tab], after['documents'][tab]
    assert [node['id'] for node in edited['nodes']] == [node['id'] for node in original['nodes']], 'Inspector edits must preserve actual node IDs'
    assert edited['edges'] == original['edges'], 'Inspector edits must retain authored wires'
    original_returns = [(node['id'], node['data']['properties'].get('nativeReturnStyle')) for node in original['nodes'] if node['data']['kindId'] == 'flow_return']
    edited_returns = [(node['id'], node['data']['properties'].get('nativeReturnStyle')) for node in edited['nodes'] if node['data']['kindId'] == 'flow_return']
    assert edited_returns == original_returns, 'Inspector edits must preserve actual Return styles'


def _inspector_edits(page, language, project_id, fn, branch, scope, set_stage):
    baseline = _save_when(page, project_id, '(p, tab) => p.activeGraphTab === tab', fn['id'])
    set_stage('else-branch-inspector-invalid-persistence-recovery')
    _select(page, branch['id'])
    page.get_by_label('Else branch', exact=True).uncheck()
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    changed = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeHasAlternative === false)', fn['id'], branch['id'])
    _assert_control_structure(baseline, changed, fn['id'])
    page.reload(wait_until='networkidle')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    _open_body(page, fn)
    _select(page, branch['id'])
    expect(page.get_by_label('Else branch', exact=True)).not_to_be_checked()
    _assert_control_structure(baseline, page.evaluate(_READ_PROJECT, project_id), fn['id'])
    page.get_by_label('Else branch', exact=True).check()
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
    recovered = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeHasAlternative === true)', fn['id'], branch['id'])
    _assert_control_structure(baseline, recovered, fn['id'])

    if language == 'cpp':
        set_stage('cpp-empty-scope-inspector-invalid-persistence-recovery')
        _select(page, scope['id'])
        page.get_by_label('Scope style', exact=True).click()
        page.get_by_role('option', name='embedded', exact=True).click()
        expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
        changed = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeScopeStyle === "embedded")', fn['id'], scope['id'])
        _assert_control_structure(baseline, changed, fn['id'])
        page.reload(wait_until='networkidle')
        expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
        _open_body(page, fn)
        _select(page, scope['id'])
        expect(page.get_by_label('Scope style', exact=True)).to_contain_text('embedded')
        _assert_control_structure(baseline, page.evaluate(_READ_PROJECT, project_id), fn['id'])
        page.get_by_label('Scope style', exact=True).click()
        page.get_by_role('option', name='block', exact=True).click()
        expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
        recovered = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeScopeStyle === "block")', fn['id'], scope['id'])
        _assert_control_structure(baseline, recovered, fn['id'])
    elif language == 'rust':
        set_stage('rust-nonfinal-tail-inspector-invalid-persistence-recovery')
        _select(page, scope['id'])
        _select(page, branch['id'])
        page.get_by_label('Branch style', exact=True).click()
        page.get_by_role('option', name='rust-tail', exact=True).click()
        expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
        changed = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeControlStyle === "rust-tail")', fn['id'], branch['id'])
        _assert_control_structure(baseline, changed, fn['id'])
        _select(page, scope['id'])
        expect(page.get_by_label('Tail expression', exact=True)).not_to_be_visible()
        page.reload(wait_until='networkidle')
        expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
        _open_body(page, fn)
        _select(page, branch['id'])
        expect(page.get_by_label('Branch style', exact=True)).to_contain_text('rust-tail')
        _assert_control_structure(baseline, page.evaluate(_READ_PROJECT, project_id), fn['id'])
        page.get_by_label('Branch style', exact=True).click()
        page.get_by_role('option', name='statement', exact=True).click()
        expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
        recovered = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeControlStyle === "statement")', fn['id'], branch['id'])
        _assert_control_structure(baseline, recovered, fn['id'])


def _rust_scope_tail_edit(page, project_id, fn, scope, set_stage):
    set_stage('rust-standalone-scope-tail-invalid-persistence-recovery')
    baseline = _save_when(page, project_id, '(p, tab) => p.activeGraphTab === tab', fn['id'])
    _select(page, scope['id'])
    expect(page.get_by_label('Tail expression', exact=True)).not_to_be_checked()
    page.get_by_label('Tail expression', exact=True).check()
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    changed = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeScopeTail === true)', fn['id'], scope['id'])
    _assert_control_structure(baseline, changed, fn['id'])
    page.reload(wait_until='networkidle')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    _open_body(page, fn)
    _select(page, scope['id'])
    expect(page.get_by_label('Tail expression', exact=True)).to_be_checked()
    _assert_control_structure(baseline, page.evaluate(_READ_PROJECT, project_id), fn['id'])
    page.get_by_label('Tail expression', exact=True).uncheck()
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
    recovered = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeScopeTail === false)', fn['id'], scope['id'])
    _assert_control_structure(baseline, recovered, fn['id'])


def _creation_lifecycle(page, language, project_id, fn, set_stage):
    set_stage('owned-branch-draft-undo-redo')
    _open_body(page, fn)
    before = _save_when(page, project_id, '(p, tab) => p.activeGraphTab === tab', fn['id'])
    document = before['documents'][fn['id']]
    before_ids = [node['id'] for node in document['nodes']]
    entry = next(node for node in document['nodes'] if node['data']['kindId'] == 'function_entry')
    first = next(edge['target'] for edge in document['edges'] if edge['source'] == entry['id'] and edge['sourceHandle'] == 'exec_out')
    flag_pin = next(parameter['id'] for parameter in fn['overloads'][0]['parameters'] if parameter['label'] == 'flag')
    _spawn(page, 'Branch')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    added_count = 5 if language == 'gdscript' else 3
    draft = _save_when(page, project_id, '(p, tab, count) => p.documents[tab].nodes.length === count', fn['id'], len(before_ids) + added_count)
    added = [node for node in draft['documents'][fn['id']]['nodes'] if node['id'] not in before_ids]
    branch = next(node for node in added if node['data']['kindId'] == 'flow_branch')
    scopes = [node for node in added if node['data']['kindId'] == 'native_scope']
    assert len(scopes) == 2, 'A native Branch must create exactly two owned Scope arms'
    assert branch['data']['properties']['nativeControlLanguage'] == language
    assert branch['data']['properties']['nativeOwnerId'] == fn['id']
    assert not branch['data'].get('inlineValues'), 'Native condition must remain a visible required input'
    for scope in scopes:
        assert scope['data']['properties']['nativeOwnerId'] == fn['id']
        assert scope['data']['properties']['nativeScopeStyle'] == ('suite' if language == 'gdscript' else 'block')
        assert any(edge['source'] == branch['id'] and edge['sourceHandle'] in ['true_exec', 'false_exec'] and edge['target'] == scope['id']
                   for edge in draft['documents'][fn['id']]['edges'])
        if language == 'gdscript':
            child_id = next(edge['target'] for edge in draft['documents'][fn['id']]['edges'] if edge['source'] == scope['id'] and edge['sourceHandle'] == 'body_exec')
            assert next(node for node in added if node['id'] == child_id)['data']['kindId'] == 'source_pass'
    added_ids = [node['id'] for node in added]
    page.keyboard.press('Control+z')
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
    _save_when(page, project_id, '(p, tab, ids) => ids.every(id => !p.documents[tab].nodes.some(n => n.id === id))', fn['id'], added_ids)
    page.keyboard.press('Control+Shift+z')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    _save_when(page, project_id, '(p, tab, ids) => ids.every(id => p.documents[tab].nodes.some(n => n.id === id))', fn['id'], added_ids)

    # Supply actual visible parameter/flow wires. No source or saved graph injection.
    set_stage('owned-branch-visible-wiring-inspector')
    _wire(page, entry['id'], flag_pin, branch['id'], 'condition')
    _wire(page, branch['id'], 'exec_out', first, 'exec_in')
    _wire(page, entry['id'], 'exec_out', branch['id'], 'exec_in')
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
    _select(page, branch['id'])
    expect(page.get_by_label('Else branch', exact=True)).to_be_checked()
    if language == 'rust':
        expect(page.get_by_label('Branch style', exact=True)).to_contain_text('statement')
    else:
        expect(page.get_by_label('Branch style', exact=True)).not_to_be_visible()
    _select(page, scopes[0]['id'])
    expect(page.get_by_label('Tail expression', exact=True)).not_to_be_visible()
    if language == 'cpp':
        expect(page.get_by_label('Scope style', exact=True)).to_contain_text('block')
    else:
        expect(page.get_by_label('Scope style', exact=True)).not_to_be_visible()
    _save_when(page, project_id, '(p, tab, branch) => p.documents[tab].edges.some(e => e.target === branch && e.targetHandle === "condition")', fn['id'], branch['id'])
    _inspector_edits(page, language, project_id, fn, branch, scopes[0], set_stage)

    if language in ['cpp', 'rust']:
        set_stage('standalone-native-scope-creation-deletion-undo-redo')
        # Native standalone braces are available in these targets. GDScript
        # suites remain owned arms and must not appear as standalone blocks.
        baseline = _save_when(page, project_id, '(p, tab) => !!p.documents[tab]', fn['id'])
        baseline_ids = [node['id'] for node in baseline['documents'][fn['id']]['nodes']]
        _spawn(page, 'Native Scope')
        expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
        created = _save_when(page, project_id, '(p, tab, count) => p.documents[tab].nodes.length === count', fn['id'], len(baseline_ids) + 1)
        standalone = next(node for node in created['documents'][fn['id']]['nodes'] if node['id'] not in baseline_ids)
        assert standalone['data']['kindId'] == 'native_scope'
        assert standalone['data']['properties']['nativeOwnerId'] == fn['id']
        assert standalone['data']['properties']['nativeScopeStyle'] == 'block'
        page.keyboard.press('Control+z')
        expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
        _save_when(page, project_id, '(p, tab, id) => !p.documents[tab].nodes.some(n => n.id === id)', fn['id'], standalone['id'])
        page.keyboard.press('Control+Shift+z')
        expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
        _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id)', fn['id'], standalone['id'])
        _wire(page, branch['id'], 'exec_out', standalone['id'], 'exec_in')
        _wire(page, standalone['id'], 'exec_out', first, 'exec_in')
        expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
        _select(page, standalone['id'])
        _highlight(page, '{')
        if language == 'rust':
            _select(page, branch['id'])
            _rust_scope_tail_edit(page, project_id, fn, standalone, set_stage)
            _select(page, standalone['id'])
        set_stage('standalone-native-scope-deletion-undo-redo')
        page.keyboard.press('Delete')
        expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
        page.keyboard.press('Control+z')
        expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
        page.keyboard.press('Control+Shift+z')
        expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
        page.keyboard.press('Control+z')
        expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)

    # Deleting the Branch or one required Scope keeps authored damage observable.
    set_stage('owned-branch-scope-deletion-undo-redo')
    _select(page, branch['id'])
    page.keyboard.press('Delete')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    page.keyboard.press('Control+z')
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
    page.keyboard.press('Control+Shift+z')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    page.keyboard.press('Control+z')
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
    _select(page, scopes[0]['id'])
    page.keyboard.press('Delete')
    set_stage('deleted-scope-persistence-no-hydration-repair')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    page.keyboard.press('Control+z')
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
    page.keyboard.press('Control+Shift+z')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    page.keyboard.press('Control+z')
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
    _select(page, scopes[0]['id'])
    page.keyboard.press('Delete')
    missing = _save_when(page, project_id, '(p, tab, scope) => !p.documents[tab].nodes.some(n => n.id === scope)', fn['id'], scopes[0]['id'])
    retained_ids = [node['id'] for node in missing['documents'][fn['id']]['nodes']]
    page.reload(wait_until='networkidle')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    expect(_copy(page)).to_be_disabled()
    reloaded = _save_when(page, project_id, '(p, tab, scope) => !p.documents[tab].nodes.some(n => n.id === scope)', fn['id'], scopes[0]['id'])
    assert [node['id'] for node in reloaded['documents'][fn['id']]['nodes']] == retained_ids, 'Reload must not recreate a deleted native Scope'


def verify_native_control_imports(browser, base_url):
    project_root = Path(__file__).resolve().parents[3]
    cases = json.loads((project_root / 'packages/source-import/test/native-control-admission-cases.json').read_text(encoding='utf-8'))
    selected = next((argument.split('=', 1)[1].split(',') for argument in sys.argv if argument.startswith('--native-control-languages=')), ['cpp', 'rust', 'gdscript'])
    if not selected or len(set(selected)) != len(selected) or any(language not in ['cpp', 'rust', 'gdscript'] for language in selected):
        raise ValueError('Choose unique cpp,rust,gdscript values for --native-control-languages; an empty selection cannot certify a browser stage')
    profile = 'pages' if urlparse(base_url).path.rstrip('/') == '/VVS-Web' else 'production'
    harness_sha256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    failures = []
    for language in selected:
        by_id = {fixture['id']: fixture for fixture in cases[language]}
        # Exact shared hand-written source used by the compiler/Code-panel batch.
        # Production comments retain their existing visible-mapping gate.
        source = by_id['browser-module']['source']
        file_name = 'controls.' + {'cpp': 'cpp', 'rust': 'rs', 'gdscript': 'gd'}[language]
        context = browser.new_context(viewport={'width': 1600, 'height': 1000}, reduced_motion='reduce')
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        stage = 'worker-source-import'
        status = 'failed'
        failure_detail = None
        def set_stage(value):
            nonlocal stage
            stage = value
        try:
            page.goto(base_url + '/', wait_until='networkidle')
            page.get_by_role('button', name='Import source…').first.click()
            dialog = page.locator('dialog')
            dialog.get_by_label('Language', exact=False).select_option(language)
            dialog.locator('input[type=file]:not([multiple])').set_input_files({'name': file_name, 'mimeType': 'text/plain', 'buffer': source.encode('utf-8')})
            dialog.get_by_role('button', name='Analyze source').click()
            candidate = dialog.get_by_role('button', name='Mapping candidate', exact=False)
            expect(candidate).to_be_visible(timeout=_TIMEOUT)
            candidate.click()
            expect(dialog.get_by_label('Compilation unit')).to_have_value('library')
            dialog.get_by_role('button', name='Build and validate preview').click()
            accept = dialog.get_by_role('button', name='Accept as new project')
            expect(accept).to_be_enabled(timeout=_TIMEOUT)
            expect(dialog.locator('pre').last).to_contain_text('input < 0')
            accept.click()
            page.wait_for_url('**/editor?**', wait_until='networkidle')
            page.get_by_role('dialog').filter(has=page.locator('#graph-help-title')).get_by_role('button', name='Close', exact=True).click()
            code = page.locator('.cm-content').first
            expect(code).to_contain_text('input < 0', timeout=_TIMEOUT)
            expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
            set_stage('nested-sibling-scope-ownership')
            saved = page.evaluate("language => Object.keys(localStorage).filter(key => key.startsWith('vvs_project_')).map(key => JSON.parse(localStorage.getItem(key))).find(p => p.targetLanguage === language)", language)
            project_id = saved['projectId']
            assert [fn['name'] for fn in saved['functions']] == ['select', 'nested', 'unit']
            assert saved['documents']['main-graph']['metadata']['sourceFileName'] == file_name
            assert all(node['data']['properties'].get('sourceOrigin') for doc in saved['documents'].values() for node in doc['nodes'])
            fn = next(fn for fn in saved['functions'] if fn['name'] == 'select')
            body = saved['documents'][fn['id']]
            declarations = [node for node in body['nodes'] if node['data']['kindId'] == 'var_define' and node['data']['properties']['name'] == 'step']
            assert len(declarations) == 2
            assert len({node['data']['properties']['scopeOwnerId'] for node in declarations}) == 2
            for node in declarations:
                index = next(variable for variable in saved['variables'] if variable['id'] == node['data']['properties']['symbolId'])
                assert index['scopedNodeId'] == node['data']['properties']['scopeOwnerId']
            nested_fn = next(fn for fn in saved['functions'] if fn['name'] == 'nested')
            nested_body = saved['documents'][nested_fn['id']]
            assert len([node for node in nested_body['nodes'] if node['data']['kindId'] == 'flow_branch']) == 2
            assert any(edge['sourceHandle'] == 'body_exec' and next(node for node in nested_body['nodes'] if node['id'] == edge['target'])['data']['kindId'] == 'flow_branch' for edge in nested_body['edges'])
            _open_body(page, fn)
            comparison = next(node for node in body['nodes'] if node['data'].get('properties', {}).get('operator') == '<')
            entry = next(node for node in body['nodes'] if node['data']['kindId'] == 'function_entry')
            set_stage('two-way-code-panel-source-selection')
            _select(page, comparison['id'])
            _highlight(page, 'input < 0')
            _reverse_select_condition(page, comparison['id'], 'input < 0', '<', entry['id'])
            set_stage('invalid-condition-persistence-recovery')
            _operator(page, '+')
            expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
            expect(_copy(page)).to_be_disabled()
            _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.operator === "+")', fn['id'], comparison['id'])
            page.reload(wait_until='networkidle')
            expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
            _open_body(page, fn)
            _select(page, comparison['id'])
            _operator(page, '>=')
            expect(_blocked(page)).not_to_be_visible(timeout=_TIMEOUT)
            expect(code).to_contain_text('input >= 0', timeout=_TIMEOUT)

            declaration = declarations[-1]
            set_stage('scoped-native-local-inspector-rename-persistence')
            _select(page, declaration['id'])
            _highlight(page, 'step')
            page.locator('summary').filter(has_text=re.compile('^Native local declaration$')).click()
            name = page.get_by_label('Native local name', exact=True)
            name.fill('otherStep')
            name.press('Tab')
            expect(code).to_contain_text('otherStep', timeout=_TIMEOUT)
            expect(code).to_contain_text('value = otherStep', timeout=_TIMEOUT)
            expect(code).to_contain_text('step', timeout=_TIMEOUT)
            scope_id = declaration['data']['properties']['scopeOwnerId']
            _select(page, scope_id)
            _highlight(page, 'otherStep')
            saved_edit = _save_when(page, project_id, '(p, id, scope) => p.variables.some(v => v.id === id && v.name === "otherStep" && v.scopedNodeId === scope)', declaration['data']['properties']['symbolId'], scope_id)
            unchanged_sibling = next(node for node in saved_edit['documents'][fn['id']]['nodes'] if node['id'] == next(node['id'] for node in declarations if node['id'] != declaration['id']))
            assert unchanged_sibling['data']['properties']['name'] == 'step'
            page.reload(wait_until='networkidle')
            expect(code).to_contain_text('input >= 0', timeout=_TIMEOUT)
            expect(code).to_contain_text('otherStep', timeout=_TIMEOUT)
            expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)

            set_stage('unchanged-source-retention')
            review = _compare(page, file_name, source)
            apply = review.get_by_role('button', name='Apply reviewed re-import')
            expect(apply).to_be_enabled(timeout=_TIMEOUT)
            expect(review.get_by_label('Resolve this file')).not_to_be_visible()
            apply.click()
            expect(code).to_contain_text('input >= 0', timeout=_TIMEOUT)
            expect(code).to_contain_text('otherStep', timeout=_TIMEOUT)
            incoming = source.replace('input < 0', 'input <= 0')
            for choice, expected in [('keep-graph', 'input >= 0'), ('use-source', 'input <= 0')]:
                set_stage('source-conflict-' + choice)
                review = _compare(page, file_name, incoming)
                expect(review.get_by_label('Resolve this file')).to_be_visible(timeout=_TIMEOUT)
                expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_disabled()
                review.get_by_label('Resolve this file').select_option(choice)
                review.get_by_role('button', name='Apply reviewed re-import').click()
                expect(code).to_contain_text(expected, timeout=_TIMEOUT)
                if choice == 'keep-graph': expect(code).to_contain_text('otherStep', timeout=_TIMEOUT)
                else: expect(code).not_to_contain_text('otherStep', timeout=_TIMEOUT)
            current = _save_when(page, project_id, '(p, source) => Object.values(p.documents).flatMap(d => d.nodes).some(n => n.data.properties?.sourceImport?.source === source)', incoming)
            page.reload(wait_until='networkidle')
            expect(code).to_contain_text('input <= 0', timeout=_TIMEOUT)
            expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)
            unit = next(fn for fn in current['functions'] if fn['name'] == 'unit')
            _creation_lifecycle(page, language, project_id, unit, set_stage)
            assert not errors, errors
            status = 'passed'
            set_stage('complete')
            print(language + ': native controls worker/import, nested/sibling ownership, two-way Code-panel selection, invalid condition persisted reload/recovery, scoped rename, unchanged-source retention, both conflicts and actual Branch/Scope creation/deletion Undo/Redo plus missing-Scope reload passed', flush=True)
        except Exception as error:
            screenshot = project_root / ('scratch/native-control-failure-' + language + '.png')
            try:
                screenshot.parent.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(screenshot))
                evidence = str(screenshot)
            except Exception:
                evidence = 'screenshot unavailable'
            detail = str(error).splitlines()[0][:180] if str(error) else 'check failed'
            failure = language + ': ' + stage + ': ' + type(error).__name__ + ': ' + detail + ' (' + evidence + ')'
            failure_detail = {'exception': type(error).__name__, 'message': detail, 'screenshot': evidence}
            failures.append(failure)
            print(failure, file=sys.stderr, flush=True)
        finally:
            # Each target owns its result file, so a focused retry preserves the
            # actual other-language pass facts and their original harness hash.
            result_path = project_root / ('scratch/native-control-browser-result-' + profile + '-' + language + '.json')
            result_path.parent.mkdir(parents=True, exist_ok=True)
            result_path.write_text(json.dumps({
                'language': language, 'profile': profile, 'baseUrl': base_url,
                'status': status, 'stage': stage,
                'sourceSha256': hashlib.sha256(source.encode('utf-8')).hexdigest(),
                'harnessSha256': harness_sha256,
                'completedAt': datetime.now(timezone.utc).isoformat(),
                **({'failure': failure_detail} if failure_detail else {}),
            }, indent=2) + '\n', encoding='utf-8')
            context.close()
    if failures:
        raise AssertionError('Native control browser failures across selected languages:\n' + '\n'.join(failures))
