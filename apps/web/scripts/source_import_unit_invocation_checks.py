"""Actual C++/Rust/GDScript unit invocation lifecycle in both artifact wrappers.

--unit-invocations-only --unit-invocation-languages=cpp,rust,gdscript. All mutations use
rendered controls, real node clicks and real pin drags; saved state is read only.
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
    _TIMEOUT, _READ_PROJECT, _select, _open_body, _save_when, _copy, _blocked,
    _operator, _compare, _node, _fit, _STABLE_VIEWPORT,
)
from source_import_binding_write_checks import (
    _properties, _binding, _find_node, _open_function, _definition,
    _assert_preserved, _fresh_select, _details, _choice, _valid, _invalid_reload,
)
from source_import_direct_call_checks import _body, _authored, _assert_target_edit, _nested_source_selection

_KIND = 'vvs.project.call_function'


def _unit_owner(saved, tab, call):
    assert _properties(call)['callPlacement'] == 'unit-operand'
    assert _properties(call)['nativeInvocationVersion'] == 1
    assert [(pin['id'], pin['type']) for pin in call['data']['outputs']] == [('unit_out', 'unit_invocation')]
    assert not any(pin['type'] == 'execution' for pin in call['data']['inputs'])
    doc = saved['documents'][tab]
    edges = [edge for edge in doc['edges'] if edge['source'] == call['id']]
    assert len(edges) == 1 and edges[0]['sourceHandle'] == 'unit_out' and edges[0]['targetHandle'] == 'unit_call'
    assert edges[0]['data']['pinType'] == 'unit_invocation'
    ret = _find_node(saved, tab, edges[0]['target'])
    assert ret['data']['kindId'] == 'flow_return' and _properties(ret)['nativeReturnStyle'] == 'explicit'
    assert _properties(ret)['nativeInvocationVersion'] == 1
    assert not ret['data'].get('inlineValues') and not ret['data'].get('graphBinding')
    target = next(fn for fn in saved['functions'] if fn['id'] == _binding(call)['symbolId'])
    _, definition = _definition(saved, target)
    assert _properties(definition)['nativeReturnType'] in ['void', '()']
    assert _properties(call)['functionName'] == target['name']
    return ret


def _select_call(page, saved, caller, call_id, entry_id):
    _open_function(page, saved, caller)
    _fresh_select(page, call_id, entry_id)
    expect(page.get_by_label('Function target', exact=True)).to_be_visible(timeout=_TIMEOUT)
    expect(page.get_by_label('Call placement', exact=True)).to_be_visible(timeout=_TIMEOUT)


def _return_selection(page, saved, caller, ret, entry_id):
    _open_function(page, saved, caller)
    _fresh_select(page, ret['id'], entry_id)
    expect(page.get_by_label('Return operand', exact=True)).to_be_visible(timeout=_TIMEOUT)
    # The ownership input has a visible distinct shape and no scalar editor.
    handle = page.locator('.react-flow__node[data-id="' + ret['id'] + '"] .react-flow__handle.target[data-handleid="unit_call"]')
    expect(handle).to_have_attribute('data-pintype', 'unit_invocation')
    assert handle.evaluate("element => getComputedStyle(element).clipPath") != 'none'
    expect(page.get_by_label('Value for Invocation', exact=True)).not_to_be_visible()


def _history_target(page, project_id, baseline, caller, tab, call, entry_id):
    compatible = next(fn for fn in baseline['functions'] if fn['name'] == ('touch' if _properties(call)['functionName'] == 'touchOther' else 'touchOther'))
    _select_call(page, baseline, caller, call['id'], entry_id)
    before_code = page.locator('.cm-content').first.inner_text()
    _choice(page, 'Function target', compatible['name'])
    _valid(page)
    changed = _save_when(page, project_id, '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)', tab, call['id'], compatible['id'])
    _assert_target_edit(baseline, changed, tab, call['id'])
    _unit_owner(changed, tab, _find_node(changed, tab, call['id']))
    expect(page.locator('.cm-content').first).not_to_have_text(before_code, use_inner_text=True, timeout=_TIMEOUT)
    after_code = page.locator('.cm-content').first.inner_text()
    _select(page, entry_id)
    page.keyboard.press('Control+z')
    _valid(page)
    undone = _save_when(page, project_id, '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)', tab, call['id'], _binding(call)['symbolId'])
    _select_call(page, undone, caller, call['id'], entry_id)
    expect(page.locator('.cm-content').first).to_have_text(before_code, use_inner_text=True, timeout=_TIMEOUT)
    _select(page, entry_id)
    page.keyboard.press('Control+Shift+z')
    _valid(page)
    redone = _save_when(page, project_id, '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)', tab, call['id'], compatible['id'])
    assert _authored(redone) == _authored(changed)
    _select_call(page, redone, caller, call['id'], entry_id)
    expect(page.locator('.cm-content').first).to_have_text(after_code, use_inner_text=True, timeout=_TIMEOUT)
    _choice(page, 'Function target', _properties(call)['functionName'])
    _valid(page)
    return _save_when(page, project_id, '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)', tab, call['id'], _binding(call)['symbolId'])


def _invalid_edits(page, language, project_id, baseline, caller, tab, call, ret, entry_id):
    _select_call(page, baseline, caller, call['id'], entry_id)
    _call_placement(page, 'statement')
    draft = _invalid_reload(page, project_id, baseline, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.callPlacement === "statement")', tab, call['id'])
    _select_call(page, draft, caller, call['id'], entry_id)
    _call_placement(page, 'unit-operand')
    _valid(page)
    baseline = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.callPlacement === "unit-operand")', tab, call['id'])
    _return_selection(page, baseline, caller, ret, entry_id)
    _choice(page, 'Return operand', 'Bare Return')
    draft = _invalid_reload(page, project_id, baseline, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && !n.data.inputs.some(pin => pin.id === "unit_call"))', tab, ret['id'])
    _open_function(page, draft, caller)
    _fresh_select(page, ret['id'], entry_id)
    _choice(page, 'Return operand', 'Resultless Call')
    _valid(page)
    baseline = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.inputs.some(pin => pin.id === "unit_call"))', tab, ret['id'])
    _select_call(page, baseline, caller, call['id'], entry_id)
    _choice(page, 'Function target', 'step')
    scalar = next(fn for fn in baseline['functions'] if fn['name'] == 'step')
    draft = _invalid_reload(page, project_id, baseline, '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)', tab, call['id'], scalar['id'])
    _select_call(page, draft, caller, call['id'], entry_id)
    _choice(page, 'Function target', _properties(call)['functionName'])
    _valid(page)
    baseline = _save_when(page, project_id, '(p, tab, id, target) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding?.symbolId === target)', tab, call['id'], _binding(call)['symbolId'])
    _unit_owner(baseline, tab, _find_node(baseline, tab, call['id']))
    # Actual caller signature edits preserve the invocation edge through invalid reload.
    home, definition = _definition(baseline, caller)
    old_type = _properties(definition)['nativeReturnType']
    def select_signature(saved):
        _open_body(page, next(value for value in saved['openTabs'] if value['id'] == home))
        other = next(node for node in saved['documents'][home]['nodes'] if node['id'] != definition['id'])
        _fresh_select(page, definition['id'], other['id'])
        field = page.get_by_label('Native return type', exact=True)
        _details(page, 'Native signature', field)
        return field
    select_signature(baseline).select_option('i32' if language == 'rust' else 'int')
    draft = _invalid_reload(page, project_id, baseline, '(p, tab, id, type) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeReturnType === type)', home, definition['id'], 'i32' if language == 'rust' else 'int')
    select_signature(draft).select_option(old_type)
    _valid(page)
    baseline = _save_when(page, project_id, '(p, tab, id, type) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeReturnType === type)', home, definition['id'], old_type)
    return baseline


def _call_placement(page, value):
    page.get_by_label('Call placement', exact=True).click()
    page.get_by_role('listbox').get_by_text(value, exact=True).click()


def _grouping_edit(page, project_id, saved, caller, tab, ret_id, entry_id):
    _open_function(page, saved, caller)
    _fresh_select(page, ret_id, entry_id)
    grouping = page.get_by_label('Parenthesis pairs', exact=True)
    before = page.locator('.cm-content').first.inner_text()
    grouping.select_option('2')
    field = '(p, tab, id, depth) => p.documents[tab].nodes.some(n => n.id === id && (n.data.properties.nativeUnitReturnGroupDepth ?? 0) === depth)'
    grouped = _save_when(page, project_id, field, tab, ret_id, 2)
    expect(page.locator('.cm-content').first).to_contain_text('return ((', use_inner_text=True, timeout=_TIMEOUT)
    page.reload(wait_until='networkidle')
    _open_function(page, grouped, caller)
    _fresh_select(page, ret_id, entry_id)
    expect(grouping).to_have_value('2', timeout=_TIMEOUT)
    grouping.select_option('0')
    restored = _save_when(page, project_id, field, tab, ret_id, 0)
    expect(page.locator('.cm-content').first).to_have_text(before, use_inner_text=True, timeout=_TIMEOUT)
    return restored


def _tail_edit(page, project_id, saved, caller, tab, entry_id):
    tail = next(node for node in saved['documents'][tab]['nodes'] if _properties(node).get('nativeInvocationStyle') == 'rust-unit-tail')
    _select_call(page, saved, caller, tail['id'], entry_id)
    before = page.locator('.cm-content').first.inner_text()
    _choice(page, 'Unit call spelling', 'Statement (semicolon)')
    _valid(page)
    changed = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && !n.data.properties.nativeInvocationStyle)', tab, tail['id'])
    _assert_preserved(saved, changed)
    expect(page.locator('.cm-content').first).not_to_have_text(before, use_inner_text=True, timeout=_TIMEOUT)
    page.reload(wait_until='networkidle')
    _valid(page)
    _select_call(page, changed, caller, tail['id'], entry_id)
    _choice(page, 'Unit call spelling', 'Unit tail (no semicolon)')
    _valid(page)
    restored = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeInvocationStyle === "rust-unit-tail")', tab, tail['id'])
    _select_call(page, restored, caller, tail['id'], entry_id)
    expect(page.locator('.cm-content').first).to_have_text(before, use_inner_text=True, timeout=_TIMEOUT)
    return restored


def _reimport(page, project_id, saved, source, file_name):
    helper = next(fn for fn in saved['functions'] if fn['name'] == 'step')
    tab, body = _body(saved, helper)
    entry = next(node for node in body['nodes'] if node['data']['kindId'] == 'function_entry')
    arithmetic = next(node for node in body['nodes'] if _properties(node).get('nativeForm') == 'binary' and _properties(node).get('operator') == '+')
    _open_function(page, saved, helper)
    _fresh_select(page, arithmetic['id'], entry['id'])
    _operator(page, '-')
    _valid(page)
    edited = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.operator === "-")', tab, arithmetic['id'])
    code = page.locator('.cm-content').first.inner_text()
    review = _compare(page, file_name, source)
    expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_enabled(timeout=_TIMEOUT)
    review.get_by_role('button', name='Apply reviewed re-import').click()
    _open_function(page, edited, helper)
    _fresh_select(page, arithmetic['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(code, use_inner_text=True, timeout=_TIMEOUT)
    incoming = source.replace(' + 1', ' + 2', 1)
    assert incoming != source
    for choice in ['keep-graph', 'use-source']:
        review = _compare(page, file_name, incoming)
        expect(review.get_by_label('Resolve this file')).to_be_visible(timeout=_TIMEOUT)
        expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_disabled()
        review.get_by_label('Resolve this file').select_option(choice)
        review.get_by_role('button', name='Apply reviewed re-import').click()
        _valid(page)
        if choice == 'keep-graph':
            _open_function(page, edited, helper)
            _fresh_select(page, arithmetic['id'], entry['id'])
            expect(page.locator('.cm-content').first).to_have_text(code, use_inner_text=True, timeout=_TIMEOUT)
        else:
            expect(page.locator('.cm-content').first).to_contain_text(re.compile(r'\+\s*\(*\s*2\b'), use_inner_text=True, timeout=_TIMEOUT)
    final = _save_when(page, project_id, '(p, source) => Object.values(p.documents).flatMap(d => d.nodes).some(n => n.data.properties?.sourceImport?.source === source)', incoming)
    return final


def _wire_replacement(page, source_id, source_handle, target_id, target_handle):
    _fit(page)
    source, target = _node(page, source_id), _node(page, target_id)
    source.click()
    target.click(modifiers=['Control'])
    page.get_by_role('button', name='View', exact=True).click()
    page.get_by_role('button', name='Frame selection', exact=False).click()
    page.evaluate(_STABLE_VIEWPORT)
    source.locator(f'.react-flow__handle.source[data-handleid="{source_handle}"]').drag_to(
        target.locator(f'.react-flow__handle.target[data-handleid="{target_handle}"]'))


def _replace_node(page, old_id, title, near_corner=False):
    bounds = _node(page, old_id).bounding_box()
    assert bounds, 'The original node must be visible before replacing it'
    page.keyboard.press('Delete')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    pane = page.locator('.react-flow__pane')
    point = pane.evaluate('''(pane, {bounds, nearCorner}) => {
        const x = bounds.x + (nearCorner ? 4 : bounds.width / 2);
        const y = bounds.y + (nearCorner ? 4 : bounds.height / 2);
        const rect = pane.getBoundingClientRect();
        for (let offset = 0; offset <= 160; offset += 8) {
            for (const [dx, dy] of [[0, offset], [0, -offset], [offset, 0], [-offset, 0]]) {
                if (document.elementFromPoint(x + dx, y + dy) === pane)
                    return { x: x + dx - rect.left, y: y + dy - rect.top };
            }
        }
        throw new Error('No uncovered canvas near the deleted node');
    }''', {'bounds': bounds, 'nearCorner': near_corner})
    pane.click(button='right', position=point)
    page.get_by_placeholder('Search nodes...').fill(title)
    page.get_by_role('button', name=title, exact=True).click()


def _creation(page, project_id, saved):
    """Replace a visible Call via catalog and reconnect its actual argument/Return pins."""
    caller = next(fn for fn in saved['functions'] if fn['name'] == 'update')
    tab, doc = _body(saved, caller)
    entry = next(node for node in doc['nodes'] if node['data']['kindId'] == 'function_entry')
    call = next(node for node in doc['nodes'] if _properties(node).get('callPlacement') == 'unit-operand')
    ret = _unit_owner(saved, tab, call)
    argument = next(edge for edge in doc['edges'] if edge['target'] == call['id'])
    _select_call(page, saved, caller, call['id'], entry['id'])
    before = page.locator('.cm-content').first.inner_text()
    _replace_node(page, call['id'], 'Call ' + _properties(call)['functionName'])
    changed = _save_when(page, project_id, '(p, tab, ids) => p.documents[tab].nodes.some(n => n.data.kindId === "vvs.project.call_function" && !ids.includes(n.id))', tab, [node['id'] for node in doc['nodes']])
    fresh = next(node for node in changed['documents'][tab]['nodes'] if node['data']['kindId'] == _KIND and node['id'] not in [node['id'] for node in doc['nodes']])
    _select_call(page, changed, caller, fresh['id'], entry['id'])
    _call_placement(page, 'unit-operand')
    changed = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.callPlacement === "unit-operand")', tab, fresh['id'])
    fresh = _find_node(changed, tab, fresh['id'])
    input_pin = next(pin for pin in fresh['data']['inputs'] if pin['type'] != 'execution')
    _wire_replacement(page, argument['source'], argument['sourceHandle'], fresh['id'], input_pin['id'])
    _wire_replacement(page, fresh['id'], 'unit_out', ret['id'], 'unit_call')
    _valid(page)
    final = _save_when(page, project_id, '(p, tab, id) => p.documents[tab].edges.some(e => e.source === id && e.sourceHandle === "unit_out" && e.targetHandle === "unit_call")', tab, fresh['id'])
    _unit_owner(final, tab, _find_node(final, tab, fresh['id']))
    assert not _properties(_find_node(final, tab, fresh['id'])).get('sourceOrigin'), 'New Call must generate from its visible graph rather than inherited source cache'
    _select_call(page, final, caller, fresh['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_have_text(before, use_inner_text=True, timeout=_TIMEOUT)
    page.reload(wait_until='networkidle')
    _valid(page)
    reloaded = page.evaluate(_READ_PROJECT, project_id)
    assert _authored(reloaded) == _authored(final)
    _unit_owner(reloaded, tab, _find_node(reloaded, tab, fresh['id']))


def _import_library(page, language, source, file_name, first_visit=True):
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
    if first_visit:
        welcome = page.get_by_role('dialog').filter(has=page.locator('#graph-help-title'))
        expect(welcome).to_be_visible(timeout=_TIMEOUT)
        welcome.get_by_role('button', name='Close', exact=True).click()
    _valid(page)
    project_id = page.evaluate("() => new URLSearchParams(location.search).get('id')")
    return page.evaluate(_READ_PROJECT, project_id)


def _void_conversion(page, source):
    saved = _import_library(page, 'cpp', source, 'void-conversion.cpp', first_visit=False)
    caller = next(fn for fn in saved['functions'] if fn['name'] == 'update')
    tab, doc = _body(saved, caller)
    entry = next(node for node in doc['nodes'] if node['data']['kindId'] == 'function_entry')
    conversion = next(node for node in doc['nodes'] if node['data']['kindId'] == 'native_void_conversion')
    scalar = next(edge for edge in doc['edges'] if edge['target'] == conversion['id'])
    owner = next(edge for edge in doc['edges'] if edge['source'] == conversion['id'])
    _open_function(page, saved, caller)
    _fresh_select(page, conversion['id'], entry['id'])
    expect(page.locator('.cm-content').first).to_contain_text('return (void)step(input);', use_inner_text=True, timeout=_TIMEOUT)
    _replace_node(page, conversion['id'], 'Convert number to void', near_corner=True)
    project_id = saved['projectId']
    changed = _save_when(page, project_id, '(p, tab, old) => p.documents[tab].nodes.some(n => n.data.kindId === "native_void_conversion" && n.id !== old)', tab, conversion['id'])
    fresh = next(node for node in changed['documents'][tab]['nodes'] if node['data']['kindId'] == 'native_void_conversion')
    _wire_replacement(page, scalar['source'], scalar['sourceHandle'], fresh['id'], 'value')
    _wire_replacement(page, fresh['id'], 'unit_out', owner['target'], owner['targetHandle'])
    _valid(page)
    _save_when(page, project_id, '(p, tab, id) => p.documents[tab].edges.some(e => e.source === id && e.sourceHandle === "unit_out")', tab, fresh['id'])
    page.reload(wait_until='networkidle')
    _valid(page)
    expect(page.locator('.cm-content').first).to_contain_text('return (void)step(input);', use_inner_text=True, timeout=_TIMEOUT)


def _scalar_cast(page, source):
    saved = _import_library(page, 'cpp', source, 'scalar-cast.cpp', first_visit=False)
    caller = next(fn for fn in saved['functions'] if fn['name'] == 'test')
    tab, doc = _body(saved, caller)
    entry = next(node for node in doc['nodes'] if node['data']['kindId'] == 'function_entry')
    cast = next(node for node in doc['nodes'] if _properties(node).get('nativeConversionStyle') == 'c-style')
    _open_function(page, saved, caller)
    _fresh_select(page, cast['id'], entry['id'])
    _choice(page, 'Cast syntax', 'functional')
    changed = _save_when(page, saved['projectId'], '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeConversionStyle === "functional")', tab, cast['id'])
    _assert_preserved(saved, changed)
    page.reload(wait_until='networkidle')
    _valid(page)
    _open_function(page, changed, caller)
    expect(page.locator('.cm-content').first).to_contain_text('return bool(input);', use_inner_text=True, timeout=_TIMEOUT)


def _workflow(page, language, source, fixture, file_name, stage):
    saved = _import_library(page, language, source, file_name)
    project_id = saved['projectId']
    assert [fn['name'] for fn in saved['functions']] == fixture['functions']
    units = [(tab, node) for tab, doc in saved['documents'].items() for node in doc['nodes'] if _properties(node).get('callPlacement') == 'unit-operand']
    tails = [node for doc in saved['documents'].values() for node in doc['nodes'] if _properties(node).get('nativeInvocationStyle') == 'rust-unit-tail']
    assert len(units) == fixture['unitReturns'] and len(tails) == fixture['unitTails']
    for tab, node in units:
        _unit_owner(saved, tab, node)
    caller = next(fn for fn in saved['functions'] if fn['name'] == 'update')
    tab, doc = _body(saved, caller)
    entry = next(node for node in doc['nodes'] if node['data']['kindId'] == 'function_entry')
    call = next(node for node in doc['nodes'] if _properties(node).get('callPlacement') == 'unit-operand' and _properties(node).get('functionName') == 'touch') if language == 'cpp' else next(node for node in doc['nodes'] if _properties(node).get('callPlacement') == 'unit-operand')
    ret = _unit_owner(saved, tab, call)
    inner = next(node for node in doc['nodes'] if node['data']['kindId'] == _KIND and any(edge['source'] == node['id'] and edge['target'] == call['id'] for edge in doc['edges']))
    stage('distinct-return-call-argument-source-selection')
    _open_function(page, saved, caller)
    _nested_source_selection(page, source, saved, tab, call, inner, entry['id'])
    _return_selection(page, saved, caller, ret, entry['id'])
    page.wait_for_function("() => Array.from(document.querySelectorAll('.cm-content [style]')).filter(e => e.style.boxShadow.includes('inset')).some(e => e.textContent.includes('return'))", timeout=_TIMEOUT)
    stage('unit-target-atomic-undo-redo')
    saved = _history_target(page, project_id, saved, caller, tab, call, entry['id'])
    stage('unit-placement-return-operand-target-caller-invalid-reload-recovery')
    saved = _invalid_edits(page, language, project_id, saved, caller, tab, call, ret, entry['id'])
    stage('return-grouping-edit-and-reload')
    saved = _grouping_edit(page, project_id, saved, caller, tab, ret['id'], entry['id'])
    if language == 'rust':
        stage('unit-region-tail-semicolon-edit-and-enclosing-scalar-continuation')
        saved = _tail_edit(page, project_id, saved, caller, tab, entry['id'])
        scalar = next(fn for fn in saved['functions'] if fn['name'] == 'scalar_branch')
        scalar_tab, scalar_doc = _body(saved, scalar)
        tail = next(node for node in scalar_doc['nodes'] if _properties(node).get('nativeInvocationStyle') == 'rust-unit-tail')
        assert any(node['data']['kindId'] == 'flow_return' and _properties(node).get('nativeReturnStyle') == 'rust-tail' for node in scalar_doc['nodes'])
        _open_function(page, saved, scalar)
        scalar_entry = next(node for node in scalar_doc['nodes'] if node['data']['kindId'] == 'function_entry')
        _fresh_select(page, tail['id'], scalar_entry['id'])
        expect(page.locator('.cm-content').first).to_contain_text('step(input)', use_inner_text=True, timeout=_TIMEOUT)
    stage('unit-source-conflicts-both-choices')
    saved = _reimport(page, project_id, saved, source, file_name)
    stage('owned-call-catalog-creation-and-unit-wiring')
    _creation(page, project_id, saved)


def verify_unit_invocation_imports(browser, base_url):
    root = Path(__file__).resolve().parents[3]
    selected = next((arg.split('=', 1)[1].split(',') for arg in sys.argv if arg.startswith('--unit-invocation-languages=')), ['cpp', 'rust', 'gdscript'])
    if not selected or len(set(selected)) != len(selected) or any(value not in ['cpp', 'rust', 'gdscript'] for value in selected):
        raise ValueError('Select unique cpp,rust,gdscript targets for --unit-invocation-languages; empty cannot certify acceptance')
    fixture_path = root / 'packages/source-import/test/native-unit-invocation-cases.json'
    fixtures = json.loads(fixture_path.read_text(encoding='utf-8'))
    profile = 'pages' if urlparse(base_url).path.rstrip('/') == '/VVS-Web' else 'production'
    failures = []
    for language in selected:
        context = browser.new_context(viewport={'width': 1600, 'height': 1000}, reduced_motion='reduce')
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        stage, status, source, detail = 'fixture', 'failed', '', None
        def set_stage(value):
            nonlocal stage
            stage = value
        try:
            fixture = next(row for row in fixtures[language] if row['id'] == 'composed')
            assert fixture['mapped'] and fixture['nativeValid']
            source = fixture['source']
            page.goto(base_url + '/', wait_until='networkidle')
            set_stage('sealed-worker-library-import')
            _workflow(page, language, source, fixture, 'unit-invocations.' + {'cpp': 'cpp', 'rust': 'rs', 'gdscript': 'gd'}[language], set_stage)
            if language == 'cpp':
                set_stage('visible-void-conversion-create-wire-reload')
                cast = next(row for row in fixtures[language] if row['id'] == 'void-conversion-return')
                page.goto(base_url + '/', wait_until='networkidle')
                _void_conversion(page, cast['source'])
                set_stage('scalar-cast-spelling-edit-reload')
                scalar = next(row for row in fixtures[language] if row['id'] == 'scalar-c-style-cast')
                page.goto(base_url + '/', wait_until='networkidle')
                _scalar_cast(page, scalar['source'])
            assert not errors, errors
            status, stage = 'passed', 'complete'
            print(language + ': actual unit Return/Call/argument owners, distinct pins, history, invalid reload/recovery, Return grouping, tail spelling, both conflict choices and catalog creation/wiring passed', flush=True)
        except Exception as error:
            prefix = root / ('scratch/unit-invocation-failure-' + profile + '-' + language)
            prefix.parent.mkdir(parents=True, exist_ok=True)
            trace = Path(str(prefix) + '-traceback.log')
            trace.write_text(traceback.format_exc(), encoding='utf-8')
            screenshot = Path(str(prefix) + '.png')
            try:
                page.screenshot(path=str(screenshot))
            except Exception:
                pass
            project = Path(str(prefix) + '-project.json')
            try:
                raw = page.evaluate("() => { const id = new URLSearchParams(location.search).get('id'); return id ? localStorage.getItem('vvs_project_' + id) : null; }")
                if raw:
                    project.write_text(raw + '\n', encoding='utf-8')
            except Exception:
                pass
            detail = {'exception': type(error).__name__, 'message': str(error), 'traceback': str(trace), 'screenshot': str(screenshot), 'projectDump': str(project), 'pageErrors': errors}
            failures.append(language + ': ' + stage + ': ' + str(error).splitlines()[0])
            print(failures[-1], file=sys.stderr, flush=True)
        finally:
            result = root / ('scratch/unit-invocation-browser-result-' + profile + '-' + language + '.json')
            result.parent.mkdir(parents=True, exist_ok=True)
            result.write_text(json.dumps({'language': language, 'profile': profile, 'baseUrl': base_url, 'status': status, 'stage': stage,
                'fixturePath': str(fixture_path), 'sourceSha256': hashlib.sha256(source.encode('utf-8')).hexdigest(),
                'harnessSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(), 'completedAt': datetime.now(timezone.utc).isoformat(),
                'coverage': ['sealed-worker', 'separate-source-owners', 'unit-pin-no-inline', 'target-undo-redo', 'placement-operand-signature-invalid-reload', 'return-grouping-edit-reload', 'rust-unit-tail-continuation', 'both-reimport-conflict-choices', 'owned-catalog-creation-and-wire'],
                **({'failure': detail} if detail else {})}, indent=2) + '\n', encoding='utf-8')
            context.close()
    if failures:
        raise AssertionError('Unit invocation browser failures across selected targets:\n' + '\n'.join(failures))
