"""Actual worker/editor acceptance for seven direct scalar-call languages.

The production and Pages wrappers select this dependency batch with
--direct-calls-only. Failed targets can be selected with
--direct-call-languages=javascript,python,go,csharp,cpp,rust,gdscript.
Handwritten originals are shared with the native check-only packet. This
workflow reads saved graphs; all changes go through the rendered editor.
"""
import hashlib
import json
import re
import sys
import traceback
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import expect
from source_import_native_control_checks import (
    _TIMEOUT, _READ_PROJECT, _select, _open_body, _save_when,
    _copy, _blocked, _compare, _operator,
)
from source_import_binding_write_checks import (
    _properties, _binding, _find_node, _open_function, _definition,
    _assert_preserved, _fresh_select, _details, _choice, _valid,
    _invalid_reload,
)


_LANGUAGES = ['javascript', 'python', 'go', 'csharp', 'cpp', 'rust', 'gdscript']
_EXTENSIONS = {'javascript': 'js', 'python': 'py', 'go': 'go', 'csharp': 'cs',
               'cpp': 'cpp', 'rust': 'rs', 'gdscript': 'gd'}
_CALL_KIND = 'vvs.project.call_function'


def _body(saved, fn):
    tab = fn['overloads'][0].get('graphTabId') or fn['id']
    return tab, saved['documents'][tab]


def _call_owner(saved, tab, call):
    binding = _binding(call)
    assert binding['kind'] == 'call_function'
    fn = next(fn for fn in saved['functions'] if fn['id'] == binding['symbolId'])
    overload = next(overload for overload in fn['overloads'] if overload['id'] == binding['overloadId'])
    _, definition = _definition(saved, fn)
    assert _binding(definition)['overloadId'] == overload['id']
    assert call['data']['linkedGraphId'] == (overload.get('graphTabId') or fn['id'])
    assert _properties(call)['functionName'] == fn['name']
    assert _properties(call)['functionId'] == fn['id']
    assert _properties(call)['overloadId'] == overload['id']
    assert _properties(call)['callPlacement'] in ['expression', 'statement']
    supplied = [pin for pin in call['data']['inputs'] if pin['type'] != 'execution']
    if 'nativeArgumentCount' in _properties(call):
        assert [pin['id'] for pin in supplied] == ['arg-' + str(index) for index in range(_properties(call)['nativeArgumentCount'])]
    else:
        assert [pin['id'] for pin in supplied] == [slot['id'] for slot in overload['parameters']]
    assert not call['data'].get('inlineValues'), 'Composed calls must retain their actual argument expression owners'
    edges = saved['documents'][tab]['edges']
    assert all(len([edge for edge in edges if edge['target'] == call['id'] and edge.get('targetHandle') == pin['id']]) == 1 for pin in supplied)
    if _properties(call)['callPlacement'] == 'expression':
        assert not any(pin['type'] == 'execution' for pin in call['data']['inputs'] + call['data']['outputs'])
        assert len([edge for edge in edges if edge['source'] == call['id']]) == 1, 'A Call occurrence must have exactly one consuming operand'
    else:
        assert not any(edge['source'] == call['id'] and edge.get('sourceHandle') != 'exec_out' for edge in edges)
    return fn, overload


def _assert_target_edit(before, after, tab, call_id):
    """A target edit can remap argument slots, but cannot discard RHS wires."""
    for body_tab, original in before['documents'].items():
        edited = after['documents'][body_tab]
        assert [node['id'] for node in edited['nodes']] == [node['id'] for node in original['nodes']]
        assert [edge['id'] for edge in edited['edges']] == [edge['id'] for edge in original['edges']]
        for old, new in zip(original['edges'], edited['edges']):
            assert (new['source'], new.get('sourceHandle'), new['target']) == (old['source'], old.get('sourceHandle'), old['target'])
            if body_tab != tab or old['target'] != call_id:
                assert new.get('targetHandle') == old.get('targetHandle')
        assert [(node['id'], _properties(node).get('nativeReturnStyle')) for node in edited['nodes'] if node['data']['kindId'] == 'flow_return'] == [(node['id'], _properties(node).get('nativeReturnStyle')) for node in original['nodes'] if node['data']['kindId'] == 'flow_return']
    old_call, new_call = _find_node(before, tab, call_id), _find_node(after, tab, call_id)
    old_ports = [pin['id'] for pin in old_call['data']['inputs'] if pin['type'] != 'execution']
    new_ports = [pin['id'] for pin in new_call['data']['inputs'] if pin['type'] != 'execution']
    remap = dict(zip(old_ports, new_ports))
    for old, new in zip(before['documents'][tab]['edges'], after['documents'][tab]['edges']):
        if old['target'] == call_id:
            # Excess arguments remain authored when the new callee has fewer
            # slots. They must produce a diagnostic, not vanish during rebinding.
            assert new.get('targetHandle') == remap.get(old.get('targetHandle'), old.get('targetHandle'))


def _authored(saved):
    return {
        'functions': saved['functions'], 'variables': saved['variables'],
        'documents': {tab: {'nodes': [(node['id'], {key: node['data'].get(key) for key in ['properties', 'inputs', 'outputs', 'graphBinding', 'inlineValues', 'linkedGraphId', 'linkKind']}) for node in doc['nodes']], 'edges': doc['edges']}
                      for tab, doc in saved['documents'].items()},
    }


def _invalid_target_reload(page, project_id, baseline, tab, call_id, target_id):
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    expect(_copy(page)).to_be_disabled()
    saved = _save_when(page, project_id,
        '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)',
        tab, call_id, target_id)
    _assert_target_edit(baseline, saved, tab, call_id)
    page.reload(wait_until='networkidle')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    expect(_copy(page)).to_be_disabled()
    reloaded = page.evaluate(_READ_PROJECT, project_id)
    assert _authored(reloaded) == _authored(saved), 'Reload must retain the authored invalid target, exact slot mirrors and wires'
    return reloaded


def _call_selection(page, saved, tab, call_id, entry_id):
    fn = next(fn for fn in saved['functions'] if (fn['overloads'][0].get('graphTabId') or fn['id']) == tab)
    _open_function(page, saved, fn)
    _fresh_select(page, call_id, entry_id)
    expect(page.get_by_label('Function target', exact=True)).to_be_visible(timeout=_TIMEOUT)
    expect(page.get_by_label('Call placement', exact=True)).to_be_visible(timeout=_TIMEOUT)


def _nested_source_selection(page, source, saved, tab, outer, inner, entry_id):
    """Select separate nested source spans using actual CodeMirror glyphs."""
    outer_origin, inner_origin = _properties(outer)['sourceOrigin'], _properties(inner)['sourceOrigin']
    assert outer_origin['start'] < inner_origin['start'] < inner_origin['end'] < outer_origin['end']
    outer_text = source[outer_origin['start']:outer_origin['end']].strip()
    inner_text = source[inner_origin['start']:inner_origin['end']].strip()
    assert outer_text != inner_text and inner_text in outer_text
    same_text_calls = sorted([call for doc in saved['documents'].values() for call in doc['nodes']
                              if call['data']['kindId'] == _CALL_KIND and source[_properties(call)['sourceOrigin']['start']:_properties(call)['sourceOrigin']['end']].strip() == outer_text],
                             key=lambda call: _properties(call)['sourceOrigin']['start'])
    occurrence = next(index for index, call in enumerate(same_text_calls) if call['id'] == outer['id'])
    for call, text in [(outer, outer_text), (inner, inner_text)]:
        _fresh_select(page, call['id'], entry_id)
        page.wait_for_function(r"""expected => Array.from(document.querySelectorAll('.cm-content [style]'))
            .filter(element => element.style.boxShadow.includes('inset'))
            .some(element => element.textContent.replace(/\s/g, '') === expected.replace(/\s/g, ''))""",
            arg=text, timeout=_TIMEOUT)
    _select(page, entry_id)
    line = page.locator('.cm-line').filter(has_text=outer_text).nth(occurrence)
    line.scroll_into_view_if_needed()
    point = page.evaluate("""args => {
        const [outer, inner, name, occurrence] = args;
        const line = Array.from(document.querySelectorAll('.cm-line')).filter(element => element.textContent.includes(outer))[occurrence];
        if (!line) throw new Error('Nested Call source line is not rendered');
        const index = line.textContent.indexOf(outer) + outer.indexOf(inner);
        const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        let consumed = 0;
        while (walker.nextNode()) {
            const node = walker.currentNode, size = node.textContent.length;
            if (index >= consumed && index < consumed + size) {
                const range = document.createRange();
                range.setStart(node, index - consumed);
                range.setEnd(node, Math.min(size, index - consumed + name.length));
                const rect = range.getBoundingClientRect();
                if (!rect.width || !rect.height) throw new Error('Inner Call callee glyph is not visible');
                return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
            }
            consumed += size;
        }
        throw new Error('Inner Call callee glyph is missing');
    }""", [outer_text, inner_text, _properties(inner)['functionName'], occurrence])
    page.mouse.dblclick(point['x'], point['y'])
    expect(page.locator('.react-flow__node.selected[data-id="' + inner['id'] + '"]')).to_be_visible(timeout=_TIMEOUT)
    expect(page.locator('.react-flow__node.selected[data-id="' + outer['id'] + '"]')).not_to_be_visible()


def _placement_edit(page, project_id, baseline, tab, call, entry_id, set_stage):
    set_stage('expression-call-placement-invalid-save-reload-recovery')
    _call_selection(page, baseline, tab, call['id'], entry_id)
    _choice(page, 'Call placement', 'statement')
    changed = _invalid_reload(page, project_id, baseline,
        '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.callPlacement === "statement")',
        tab, call['id'])
    _call_selection(page, changed, tab, call['id'], entry_id)
    expect(page.get_by_label('Call placement', exact=True)).to_contain_text('statement')
    _choice(page, 'Call placement', 'expression')
    _valid(page)
    recovered = _save_when(page, project_id,
        '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.callPlacement === "expression")',
        tab, call['id'])
    _assert_preserved(baseline, recovered)
    return recovered


def _target_edits(page, language, project_id, baseline, tab, expression, entry_id, set_stage):
    document = baseline['documents'][tab]
    compatible = None
    if language in ['javascript', 'python']:
        compatible = (expression, 'gate')
    elif language == 'csharp':
        observe = [node for node in document['nodes'] if node['data']['kindId'] == _CALL_KIND and _properties(node)['callPlacement'] == 'statement' and _properties(node)['functionName'] == 'Observe']
        named_call = next(node for node in observe if _properties(node).get('nativeArgumentNames'))
        alternate = next(fn for fn in baseline['functions'] if fn['name'] == 'Choose')
        set_stage('named-argument-target-rebind-invalid-reload-recovery')
        _call_selection(page, baseline, tab, named_call['id'], entry_id)
        _choice(page, 'Function target', 'Choose')
        draft = _invalid_target_reload(page, project_id, baseline, tab, named_call['id'], alternate['id'])
        assert _properties(_find_node(draft, tab, named_call['id']))['nativeArgumentNames'] == ['flag', 'value']
        _call_selection(page, draft, tab, named_call['id'], entry_id)
        _choice(page, 'Function target', 'Observe')
        _valid(page)
        restored = _save_when(page, project_id,
            '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.functionName === "Observe")', tab, named_call['id'])
        _assert_preserved(baseline, restored)
        baseline = restored
        compatible = (next(node for node in observe if not _properties(node).get('nativeArgumentNames')), 'Choose')
    elif language in ['cpp', 'rust', 'gdscript']:
        compatible = (next(node for node in document['nodes'] if node['data']['kindId'] == _CALL_KIND and _properties(node)['callPlacement'] == 'statement' and _properties(node)['functionName'] == 'bump'), 'touch')
    # The frozen Go module has no second int -> int target. Its independently
    # typed gate(bool) target is used only for the invalid/recovery contrast.
    if compatible:
        call, target_name = compatible
        original_name = _properties(call)['functionName']
        target = next(fn for fn in baseline['functions'] if fn['name'] == target_name)
        set_stage('compatible-target-rebind-atomic-undo-redo')
        _call_selection(page, baseline, tab, call['id'], entry_id)
        original_code = page.locator('.cm-content').first.inner_text()
        _choice(page, 'Function target', target_name)
        _valid(page)
        changed = _save_when(page, project_id,
            '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)',
            tab, call['id'], target['id'])
        _assert_target_edit(baseline, changed, tab, call['id'])
        _call_owner(changed, tab, _find_node(changed, tab, call['id']))
        expect(page.locator('.cm-content').first).not_to_have_text(original_code, use_inner_text=True, timeout=_TIMEOUT)
        changed_code = page.locator('.cm-content').first.inner_text()
        _select(page, entry_id)
        page.keyboard.press('Control+z')
        _valid(page)
        undone = _save_when(page, project_id,
            '(p, tab, id, name) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.functionName === name)',
            tab, call['id'], original_name)
        _assert_preserved(baseline, undone)
        _call_selection(page, undone, tab, call['id'], entry_id)
        expect(page.locator('.cm-content').first).to_have_text(original_code, use_inner_text=True, timeout=_TIMEOUT)
        _select(page, entry_id)  # Leave the inspector before the history shortcut.
        page.keyboard.press('Control+Shift+z')
        _valid(page)
        redone = _save_when(page, project_id,
            '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)',
            tab, call['id'], target['id'])
        assert _authored(redone) == _authored(changed), 'Redo must restore one complete target transaction'
        _call_selection(page, redone, tab, call['id'], entry_id)
        expect(page.locator('.cm-content').first).to_have_text(changed_code, use_inner_text=True, timeout=_TIMEOUT)
        _choice(page, 'Function target', original_name)
        _valid(page)
        baseline = _save_when(page, project_id,
            '(p, tab, id, name) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.functionName === name)',
            tab, call['id'], original_name)
        _assert_preserved(undone, baseline)
    set_stage('incompatible-target-rebind-invalid-save-reload-recovery')
    target_name = 'compose' if language in ['javascript', 'python'] else 'Check' if language == 'csharp' else 'gate' if language == 'go' else 'ready'
    target = next(fn for fn in baseline['functions'] if fn['name'] == target_name)
    original_name = _properties(expression)['functionName']
    _call_selection(page, baseline, tab, expression['id'], entry_id)
    _choice(page, 'Function target', target_name)
    changed = _invalid_target_reload(page, project_id, baseline, tab, expression['id'], target['id'])
    _call_selection(page, changed, tab, expression['id'], entry_id)
    expect(page.get_by_label('Function target', exact=True)).to_contain_text(target_name)
    _choice(page, 'Function target', original_name)
    _valid(page)
    recovered = _save_when(page, project_id,
        '(p, tab, id, name) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.functionName === name)',
        tab, expression['id'], original_name)
    _assert_preserved(baseline, recovered)
    return recovered, bool(compatible)


def _signature_edit(page, language, project_id, baseline, helper, set_stage):
    if language not in ['csharp', 'cpp', 'rust', 'gdscript']:
        return baseline
    home, definition = _definition(baseline, helper)
    parameter = _properties(definition)['nativeParameters'][0]
    original_type = parameter['nativeType']
    tab, body = _body(baseline, helper)
    entry = next(node for node in body['nodes'] if node['data']['kindId'] == 'function_entry')

    def select_signature(saved):
        _open_body(page, next(value for value in saved['openTabs'] if value['id'] == home))
        other = next(node for node in saved['documents'][home]['nodes'] if node['id'] != definition['id'])
        _fresh_select(page, definition['id'], other['id'])
        field = page.get_by_label('Native type for ' + parameter['name'], exact=True)
        _details(page, 'Native signature', field)
        return field

    set_stage('callee-argument-type-invalid-save-reload-recovery')
    select_signature(baseline).select_option('bool')
    changed = _invalid_reload(page, project_id, baseline,
        '(p, home, id, slot) => p.documents[home].nodes.some(n => n.id === id && n.data.properties.nativeParameters.some(v => v.id === slot && v.nativeType === "bool"))',
        home, definition['id'], parameter['id'])
    changed_fn = next(fn for fn in changed['functions'] if fn['id'] == helper['id'])
    assert changed_fn['overloads'][0]['parameters'][0]['type'] == 'data_boolean'
    changed_entry = _find_node(changed, tab, entry['id'])
    assert next(pin for pin in changed_entry['data']['outputs'] if pin['id'] == parameter['id'])['type'] == 'data_boolean'
    for doc in changed['documents'].values():
        for node in doc['nodes']:
            if node['data']['kindId'] == _CALL_KIND and _binding(node)['symbolId'] == helper['id']:
                assert next(pin for pin in node['data']['inputs'] if pin['id'] == parameter['id'])['type'] == 'data_boolean'
    field = select_signature(changed)
    expect(field).to_have_value('bool')
    field.select_option(original_type)
    _valid(page)
    recovered = _save_when(page, project_id,
        '(p, home, id, slot, type) => p.documents[home].nodes.some(n => n.id === id && n.data.properties.nativeParameters.some(v => v.id === slot && v.nativeType === type))',
        home, definition['id'], parameter['id'], original_type)
    _assert_preserved(baseline, recovered)
    return recovered


def _reimport_edits(page, language, project_id, baseline, source, file_name, helper, set_stage):
    tab, body = _body(baseline, helper)
    entry = next(node for node in body['nodes'] if node['data']['kindId'] == 'function_entry')
    arithmetic = next(node for node in body['nodes'] if _properties(node).get('nativeForm') == 'binary' and _properties(node).get('operator') == '+')
    set_stage('call-callee-body-edit-atomic-undo-redo')
    _open_function(page, baseline, helper)
    _fresh_select(page, arithmetic['id'], entry['id'])
    original_code = page.locator('.cm-content').first.inner_text()
    _operator(page, '-')
    _valid(page)
    expect(page.locator('.cm-content').first).not_to_have_text(original_code, use_inner_text=True, timeout=_TIMEOUT)
    edited_code = page.locator('.cm-content').first.inner_text()
    _select(page, entry['id'])
    page.keyboard.press('Control+z')
    _valid(page)
    undone = _save_when(page, project_id,
        '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.operator === "+")',
        tab, arithmetic['id'])
    _assert_preserved(baseline, undone)
    _fresh_select(page, arithmetic['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(original_code, use_inner_text=True, timeout=_TIMEOUT)
    _select(page, entry['id'])
    page.keyboard.press('Control+Shift+z')
    _valid(page)
    edited = _save_when(page, project_id,
        '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.operator === "-")',
        tab, arithmetic['id'])
    _assert_preserved(baseline, edited)
    _fresh_select(page, arithmetic['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(edited_code, use_inner_text=True, timeout=_TIMEOUT)
    page.reload(wait_until='networkidle')
    _valid(page)
    _open_function(page, edited, helper)
    _fresh_select(page, arithmetic['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(edited_code, use_inner_text=True, timeout=_TIMEOUT)
    set_stage('unchanged-source-retains-call-callee-edit')
    review = _compare(page, file_name, source)
    expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_enabled(timeout=_TIMEOUT)
    expect(review.get_by_label('Resolve this file')).not_to_be_visible()
    review.get_by_role('button', name='Apply reviewed re-import').click()
    _open_function(page, edited, helper)
    _fresh_select(page, arithmetic['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(edited_code, use_inner_text=True, timeout=_TIMEOUT)
    incoming = source.replace(' + 1', ' + 2', 1)
    assert incoming != source, 'The frozen module must contain the helper arithmetic witness'
    for choice in ['keep-graph', 'use-source']:
        set_stage('call-source-conflict-' + choice)
        review = _compare(page, file_name, incoming)
        expect(review.get_by_label('Resolve this file')).to_be_visible(timeout=_TIMEOUT)
        expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_disabled()
        review.get_by_label('Resolve this file').select_option(choice)
        review.get_by_role('button', name='Apply reviewed re-import').click()
        _valid(page)
        if choice == 'keep-graph':
            _open_function(page, edited, helper)
            _fresh_select(page, arithmetic['id'], entry['id'])
            expect(page.locator('.cm-content').first).to_have_text(edited_code, use_inner_text=True, timeout=_TIMEOUT)
        else:
            expect(page.locator('.cm-content').first).to_contain_text(re.compile(r'\+\s*\(*\s*2\b'), use_inner_text=True, timeout=_TIMEOUT)
            assert page.locator('.cm-content').first.inner_text() != edited_code
    set_stage('call-source-receipt-final-reload')
    final = _save_when(page, project_id,
        '(p, source) => Object.values(p.documents).flatMap(d => d.nodes).some(n => n.data.properties?.sourceImport?.source === source)', incoming)
    for body_tab, doc in final['documents'].items():
        for call in doc['nodes']:
            if call['data']['kindId'] == _CALL_KIND:
                _call_owner(final, body_tab, call)
    page.reload(wait_until='networkidle')
    _valid(page)
    final_helper = next(fn for fn in final['functions'] if fn['name'] == helper['name'])
    _, final_body = _body(final, final_helper)
    final_entry = next(node for node in final_body['nodes'] if node['data']['kindId'] == 'function_entry')
    final_arithmetic = next(node for node in final_body['nodes'] if _properties(node).get('nativeForm') == 'binary' and _properties(node).get('operator') == '+')
    _open_function(page, final, final_helper)
    _fresh_select(page, final_arithmetic['id'], final_entry['id'])
    expect(page.locator('.cm-content').first).to_contain_text(re.compile(r'\+\s*\(*\s*2\b'), use_inner_text=True, timeout=_TIMEOUT)


def _workflow(page, language, source, fixture, file_name, set_stage):
    page.get_by_role('button', name='Import source…').first.click()
    dialog = page.locator('dialog')
    dialog.get_by_label('Language', exact=False).select_option(language)
    dialog.locator('input[type=file]:not([multiple])').set_input_files({'name': file_name, 'mimeType': 'text/plain', 'buffer': source.encode('utf-8')})
    dialog.get_by_role('button', name='Analyze source').click()
    candidate = dialog.get_by_role('button', name='Mapping candidate', exact=False)
    expect(candidate).to_be_visible(timeout=_TIMEOUT)
    candidate.click()
    dialog.get_by_label('Compilation unit').select_option('library')
    dialog.get_by_role('button', name='Build and validate preview').click()
    expect(dialog.get_by_label('Read-only imported graph')).to_be_visible(timeout=_TIMEOUT)
    accept = dialog.get_by_role('button', name='Accept as new project')
    expect(accept).to_be_enabled(timeout=_TIMEOUT)
    accept.click()
    page.wait_for_url('**/editor?**', wait_until='networkidle')
    welcome = page.get_by_role('dialog').filter(has=page.locator('#graph-help-title'))
    expect(welcome).to_be_visible(timeout=_TIMEOUT)
    welcome.get_by_role('button', name='Close', exact=True).click()
    _valid(page)
    saved = page.evaluate("language => Object.keys(localStorage).filter(key => key.startsWith('vvs_project_')).map(key => JSON.parse(localStorage.getItem(key))).find(p => p.targetLanguage === language)", language)
    project_id = saved['projectId']
    assert [fn['name'] for fn in saved['functions']] == fixture['functions']
    if language == 'csharp':
        named_call = next(node for doc in saved['documents'].values() for node in doc['nodes']
                          if node['data'].get('properties', {}).get('nativeArgumentNames') == ['flag', 'value'])
        assert [pin['label'] for pin in named_call['data']['inputs'] if pin['type'] != 'execution'] == ['flag', 'value']
    assert any(_properties(node).get('sourceImport', {}).get('fileName') == file_name and _properties(node)['sourceImport']['source'] == source for doc in saved['documents'].values() for node in doc['nodes']), 'The actual worker/library import must retain the original source receipt'
    assert all(_properties(node).get('sourceOrigin') for doc in saved['documents'].values() for node in doc['nodes'])
    caller_name = 'Compose' if language == 'csharp' else 'update' if language in ['cpp', 'rust', 'gdscript'] else 'compose'
    caller = next(fn for fn in saved['functions'] if fn['name'] == caller_name)
    tab, document = _body(saved, caller)
    entry = next(node for node in document['nodes'] if node['data']['kindId'] == 'function_entry')
    calls = [node for node in document['nodes'] if node['data']['kindId'] == _CALL_KIND]
    assert any(_properties(call)['callPlacement'] == 'statement' for call in calls)
    assert any(_properties(call)['callPlacement'] == 'expression' for call in calls)
    assert len({(_properties(call)['sourceOrigin']['start'], _properties(call)['sourceOrigin']['end']) for call in calls}) == len(calls)
    for body_tab, doc in saved['documents'].items():
        for call in doc['nodes']:
            if call['data']['kindId'] == _CALL_KIND:
                _call_owner(saved, body_tab, call)
    nested = [(outer, inner) for outer in calls for inner in calls if outer['id'] != inner['id']
              and _properties(outer)['callPlacement'] == 'expression'
              and _properties(outer)['sourceOrigin']['start'] < _properties(inner)['sourceOrigin']['start']
              and _properties(inner)['sourceOrigin']['end'] < _properties(outer)['sourceOrigin']['end']
              and any(edge['source'] == inner['id'] and edge['target'] == outer['id'] for edge in document['edges'])]
    outer, inner = nested[0]
    set_stage('distinct-nested-call-source-selection-and-reverse-selection')
    _open_function(page, saved, caller)
    _nested_source_selection(page, source, saved, tab, outer, inner, entry['id'])
    _call_selection(page, saved, tab, outer['id'], entry['id'])
    baseline = _save_when(page, project_id, '(p, tab) => p.activeGraphTab === tab', tab)
    original_code = page.locator('.cm-content').first.inner_text()
    baseline = _placement_edit(page, project_id, baseline, tab, outer, entry['id'], set_stage)
    _call_selection(page, baseline, tab, outer['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(original_code, use_inner_text=True, timeout=_TIMEOUT)
    baseline, compatible = _target_edits(page, language, project_id, baseline, tab, outer, entry['id'], set_stage)
    _call_selection(page, baseline, tab, outer['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(original_code, use_inner_text=True, timeout=_TIMEOUT)
    helper_name = 'Step' if language == 'csharp' else 'bump' if language in ['cpp', 'rust', 'gdscript'] else 'step'
    helper = next(fn for fn in baseline['functions'] if fn['name'] == helper_name)
    baseline = _signature_edit(page, language, project_id, baseline, helper, set_stage)
    _call_selection(page, baseline, tab, outer['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(original_code, use_inner_text=True, timeout=_TIMEOUT)
    _reimport_edits(page, language, project_id, baseline, source, file_name, helper, set_stage)
    return {'compatibleTargetRebind': compatible,
            **({'compatibleTargetReason': 'The frozen Go fixture has no second scalar callee with compatible argument/result types; its gate(bool) provides the independent invalid contrast.'} if not compatible else {}),
            'calleeSignatureTypeEdit': language in ['csharp', 'cpp', 'rust', 'gdscript']}


def verify_direct_call_imports(browser, base_url):
    project_root = Path(__file__).resolve().parents[3]
    selected = next((argument.split('=', 1)[1].split(',') for argument in sys.argv if argument.startswith('--direct-call-languages=')), _LANGUAGES)
    if not selected or len(set(selected)) != len(selected) or any(language not in _LANGUAGES for language in selected):
        raise ValueError('Choose unique javascript,python,go,csharp,cpp,rust,gdscript values for --direct-call-languages; an empty selection cannot certify a browser stage')
    profile = 'pages' if urlparse(base_url).path.rstrip('/') == '/VVS-Web' else 'production'
    harness_sha256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    failures = []
    for language in selected:
        context = browser.new_context(viewport={'width': 1600, 'height': 1000}, reduced_motion='reduce')
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        stage, status, source, fixture_path = 'shared-handwritten-fixture', 'failed', '', None
        failure_detail, coverage = None, {}

        def set_stage(value):
            nonlocal stage
            stage = value

        try:
            relative = 'packages/source-import/test/csharp-direct-call-cases.json' if language == 'csharp' else 'packages/source-import/test/native-direct-call-cases.json' if language in ['cpp', 'rust', 'gdscript'] else 'packages/source-import/test/direct-call-evaluation-cases.json'
            fixture_path = project_root / relative
            rows = json.loads(fixture_path.read_text(encoding='utf-8'))
            if isinstance(rows, dict):
                rows = rows[language]
            fixture_id = 'browser-module' if language == 'csharp' else 'composed' if language in ['cpp', 'rust', 'gdscript'] else 'retained-evaluation-reference' if language == 'go' else 'composed-occurrences'
            fixture = next(row for row in rows if row['id'] == fixture_id)
            assert fixture.get('valid', fixture.get('nativeValid', True)) is True and fixture.get('supported') is not False and fixture.get('mapped') is not False
            source = fixture['source']
            file_name = 'direct-calls.' + _EXTENSIONS[language]
            set_stage('worker-source-import')
            page.goto(base_url + '/', wait_until='networkidle')
            coverage = _workflow(page, language, source, fixture, file_name, set_stage)
            assert not errors, errors
            status = 'passed'
            set_stage('complete')
            print(language + ': direct Call worker/library receipts, exact callee/slot/result owners, nested source spans, target/placement edits, invalid save/reload/recovery, atomic Undo/Redo and reimport conflict choices passed', flush=True)
        except Exception as error:
            failure_traceback = traceback.format_exc()
            prefix = project_root / ('scratch/direct-call-failure-' + profile + '-' + language)
            prefix.parent.mkdir(parents=True, exist_ok=True)
            screenshot = Path(str(prefix) + '.png')
            try:
                page.screenshot(path=str(screenshot))
                screenshot_evidence = str(screenshot)
            except Exception:
                screenshot_evidence = 'screenshot unavailable'
            traceback_path = Path(str(prefix) + '-traceback.log')
            traceback_path.write_text(failure_traceback, encoding='utf-8')
            project_dump = Path(str(prefix) + '-project.json')
            try:
                raw = page.evaluate("() => { const id = new URLSearchParams(location.search).get('id'); return id ? localStorage.getItem('vvs_project_' + id) : null; }")
                if not raw:
                    raise ValueError('No active saved browser project')
                project_dump.write_text(raw + '\n', encoding='utf-8')
                project_evidence = str(project_dump)
            except Exception:
                project_evidence = 'active saved project unavailable'
            detail = str(error).splitlines()[0][:180] if str(error) else 'check failed'
            failure_detail = {'exception': type(error).__name__, 'message': detail, 'screenshot': screenshot_evidence, 'traceback': str(traceback_path), 'projectDump': project_evidence, 'pageErrors': errors}
            failure = language + ': ' + stage + ': ' + type(error).__name__ + ': ' + detail + ' (' + screenshot_evidence + ')'
            failures.append(failure)
            print(failure, file=sys.stderr, flush=True)
        finally:
            # Only selected target/profile results are replaced on focused retry.
            result_path = project_root / ('scratch/direct-call-browser-result-' + profile + '-' + language + '.json')
            result_path.parent.mkdir(parents=True, exist_ok=True)
            result_path.write_text(json.dumps({
                'language': language, 'profile': profile, 'baseUrl': base_url,
                'status': status, 'stage': stage,
                'fixturePath': str(fixture_path) if fixture_path else None,
                'sourceSha256': hashlib.sha256(source.encode('utf-8')).hexdigest() if source else None,
                'harnessSha256': harness_sha256,
                'completedAt': datetime.now(timezone.utc).isoformat(),
                **coverage, **({'failure': failure_detail} if failure_detail else {}),
            }, indent=2) + '\n', encoding='utf-8')
            context.close()
    if failures:
        raise AssertionError('Direct Call browser failures across selected languages:\n' + '\n'.join(failures))
