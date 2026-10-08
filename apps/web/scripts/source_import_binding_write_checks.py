"""Composed Boolean binding/parameter write acceptance in the actual editor.

Both artifact wrappers select this workflow with --binding-writes-only. Select
unique failed targets with --binding-write-languages=cpp,rust,gdscript,csharp;
the default covers all four. Handwritten originals are shared with the native
check-only batch. No target programs execute and saved graphs are read only.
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
    _copy, _blocked, _highlight, _reverse_select_condition, _operator, _compare,
)


_LANGUAGES = ['cpp', 'rust', 'gdscript', 'csharp']
_EXTENSIONS = {'cpp': 'cpp', 'rust': 'rs', 'gdscript': 'gd', 'csharp': 'cs'}


def _properties(node):
    return node['data'].get('properties', {})


def _binding(node):
    return node['data'].get('graphBinding', {})


def _find_node(saved, tab, node_id):
    return next(node for node in saved['documents'][tab]['nodes'] if node['id'] == node_id)


def _open_function(page, saved, fn):
    tab_id = fn['overloads'][0].get('graphTabId') or fn['id']
    # C# and native adapters currently choose different display names. Use the
    # actual persisted tab label rather than inventing a Function/name prefix.
    _open_body(page, next(tab for tab in saved['openTabs'] if tab['id'] == tab_id))


def _definition(saved, fn):
    matches = [(tab, node) for tab, doc in saved['documents'].items() for node in doc['nodes']
               if node['data']['kindId'] == 'function_implement' and _binding(node).get('symbolId') == fn['id']]
    assert len(matches) == 1, 'The method must have one visible implementation owner'
    return matches[0]


def _topology(saved):
    # Type edits legitimately update pin types/edge metadata; authored endpoints
    # and all visible owners must remain unchanged, including other functions.
    return {tab: {
        'nodes': [node['id'] for node in doc['nodes']],
        'edges': [(edge['id'], edge['source'], edge.get('sourceHandle'), edge['target'], edge.get('targetHandle')) for edge in doc['edges']],
        'returns': [(node['id'], _properties(node).get('nativeReturnStyle')) for node in doc['nodes'] if node['data']['kindId'] == 'flow_return'],
    } for tab, doc in saved['documents'].items()}


def _assert_preserved(before, after):
    assert _topology(after) == _topology(before), 'Inspector edits must retain node IDs, authored wire endpoints and Return styles'


def _assert_local_owner(saved, tab, declaration_id):
    declaration = _find_node(saved, tab, declaration_id)
    properties = _properties(declaration)
    variable = next(variable for variable in saved['variables'] if variable['id'] == properties['symbolId'])
    assert variable['name'] == properties['name'] and variable['type'] == properties['type']
    assert bool(variable.get('flags', {}).get('readonly')) == bool(properties['isConst'])
    assert next(pin for pin in declaration['data']['inputs'] if pin['id'] == 'value')['type'] == variable['type']
    for node in saved['documents'][tab]['nodes']:
        if node['data']['kindId'] not in ['variable_get', 'variable_set'] or _binding(node).get('symbolId') != variable['id']:
            continue
        assert _binding(node)['kind'] == 'variable_ref' and _properties(node)['variableName'] == variable['name']
        ports = node['data']['outputs'] if node['data']['kindId'] == 'variable_get' else node['data']['inputs']
        assert next(pin for pin in ports if pin['id'] == 'val')['type'] == variable['type']


def _fresh_select(page, target_id, other_id):
    # A repeated click on the same node may collapse the progressive inspector.
    # Select a different actual owner first instead of bypassing the rendered UI.
    assert target_id != other_id
    _select(page, other_id)
    _select(page, target_id)


def _details(page, title, field):
    if not field.is_visible():
        page.locator('summary').filter(has_text=re.compile('^' + re.escape(title) + '$')).click()
    expect(field).to_be_visible(timeout=_TIMEOUT)


def _choice(page, label, value):
    page.get_by_label(label, exact=True).click()
    page.get_by_role('option', name=value, exact=True).click()


def _valid(page):
    expect(_blocked(page)).not_to_be_visible(timeout=_TIMEOUT)
    expect(_copy(page)).to_be_enabled(timeout=_TIMEOUT)


def _invalid_reload(page, project_id, baseline, predicate, *arguments):
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    expect(_copy(page)).to_be_disabled()
    saved = _save_when(page, project_id, predicate, *arguments)
    _assert_preserved(baseline, saved)
    page.reload(wait_until='networkidle')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    expect(_copy(page)).to_be_disabled()
    reloaded = page.evaluate(_READ_PROJECT, project_id)
    _assert_preserved(saved, reloaded)
    authored = lambda snapshot: {tab: [(node['id'], {key: node['data'].get(key) for key in ['properties', 'inputs', 'outputs', 'graphBinding', 'inlineValues']})
                                     for node in doc['nodes']] for tab, doc in snapshot['documents'].items()}
    assert authored(reloaded) == authored(saved), 'Reload must retain the authored invalid option, ports and binding instead of repairing them'
    assert reloaded['functions'] == saved['functions'] and reloaded['variables'] == saved['variables'], 'Reload must retain invalid signature/local index mirrors'
    return reloaded


def _assert_parameter_owners(saved, fn, language, require_both=True):
    home, definition = _definition(saved, fn)
    overload = next(overload for overload in fn['overloads'] if overload['id'] == _binding(definition)['overloadId'])
    tab = overload.get('graphTabId') or fn['id']
    entries = [node for node in saved['documents'][tab]['nodes'] if node['data']['kindId'] == 'function_entry']
    assert len(entries) == 1
    entry = entries[0]
    assert _binding(entry)['symbolId'] == fn['id'] and _binding(entry)['overloadId'] == overload['id']
    native = _properties(definition)['nativeParameters']
    assert [(slot['id'], slot['name']) for slot in native] == [(slot['id'], slot['label']) for slot in overload['parameters']]
    setters = [node for node in saved['documents'][tab]['nodes'] if node['data']['kindId'] == 'parameter_set']
    assert setters, 'Parameter write workflows must retain their visible setters'
    if require_both:
        assert {'input', 'flag'}.issubset({_properties(node)['parameterName'] for node in setters})
    for node in setters:
        binding, properties = _binding(node), _properties(node)
        assert binding['kind'] == 'parameter_ref' and binding['symbolId'] == fn['id'] and binding['overloadId'] == overload['id']
        slot = next(slot for slot in overload['parameters'] if slot['id'] == binding['parameterId'])
        parameter = next(parameter for parameter in native if parameter['id'] == slot['id'])
        assert (properties['functionId'], properties['overloadId'], properties['parameterId'], properties['parameterName']) == (fn['id'], overload['id'], slot['id'], slot['label'])
        assert next(pin for pin in node['data']['inputs'] if pin['id'] == 'val')['type'] == slot['type']
        assert next(pin for pin in entry['data']['outputs'] if pin['id'] == slot['id'])['type'] == slot['type']
        assert not node['data'].get('inlineValues'), 'Parameter writes must retain actual RHS nodes and wires'
        assert len([edge for edge in saved['documents'][tab]['edges'] if edge['target'] == node['id'] and edge.get('targetHandle') == 'val']) == 1
        if language != 'csharp':
            assert properties['nativeParameterLanguage'] == language
            assert properties['nativeType'] == parameter['nativeType'] and properties['nativeMutable'] == parameter['mutable']
    return home, definition, tab, entry, native, setters


def _signature(page, saved, home, definition):
    tab = next(tab for tab in saved['openTabs'] if tab['id'] == home)
    _open_body(page, tab)
    other = next(node for node in saved['documents'][home]['nodes'] if node['id'] != definition['id'])
    _fresh_select(page, definition['id'], other['id'])
    field = page.get_by_label('Native type for input', exact=True)
    _details(page, 'Native signature', field)
    return field


def _signature_edits(page, language, project_id, baseline, fn, set_stage):
    home, definition, tab, entry, native, setters = _assert_parameter_owners(baseline, fn, language)
    input_parameter = next(parameter for parameter in native if parameter['name'] == 'input')
    original_type = input_parameter['nativeType']
    set_stage('signature-type-invalid-save-reload-recovery')
    _signature(page, baseline, home, definition).select_option('bool')
    changed = _invalid_reload(page, project_id, baseline,
        '(p, home, id, slot) => p.documents[home].nodes.some(n => n.id === id && n.data.properties.nativeParameters.some(v => v.id === slot && v.nativeType === "bool"))',
        home, definition['id'], input_parameter['id'])
    changed_fn = next(value for value in changed['functions'] if value['id'] == fn['id'])
    _assert_parameter_owners(changed, changed_fn, language)
    assert next(slot for slot in changed_fn['overloads'][0]['parameters'] if slot['id'] == input_parameter['id'])['type'] == 'data_boolean'
    field = _signature(page, changed, home, definition)
    expect(field).to_have_value('bool')
    field.select_option(original_type)
    _valid(page)
    recovered = _save_when(page, project_id,
        '(p, home, id, slot, type) => p.documents[home].nodes.some(n => n.id === id && n.data.properties.nativeParameters.some(v => v.id === slot && v.nativeType === type))',
        home, definition['id'], input_parameter['id'], original_type)
    _assert_preserved(baseline, recovered)
    if language in ['cpp', 'rust']:
        set_stage('parameter-readonly-invalid-save-reload-recovery')
        # Fresh selection is necessary after changing an already selected owner.
        _signature(page, recovered, home, definition)
        mutable = page.get_by_label('Mutable parameter input', exact=True)
        expect(mutable).to_be_checked()
        mutable.uncheck()
        changed = _invalid_reload(page, project_id, baseline,
            '(p, home, id, slot) => p.documents[home].nodes.some(n => n.id === id && n.data.properties.nativeParameters.some(v => v.id === slot && v.mutable === false))',
            home, definition['id'], input_parameter['id'])
        changed_fn = next(value for value in changed['functions'] if value['id'] == fn['id'])
        _assert_parameter_owners(changed, changed_fn, language)
        assert all(_properties(node)['nativeMutable'] is False for node in changed['documents'][tab]['nodes']
                   if node['data']['kindId'] == 'parameter_set' and _binding(node)['parameterId'] == input_parameter['id'])
        _signature(page, changed, home, definition)
        expect(mutable).not_to_be_checked()
        mutable.check()
        _valid(page)
        _save_when(page, project_id,
            '(p, home, id, slot) => p.documents[home].nodes.some(n => n.id === id && n.data.properties.nativeParameters.some(v => v.id === slot && v.mutable === true))',
            home, definition['id'], input_parameter['id'])
    else:
        expect(page.get_by_label('Mutable parameter input', exact=True)).not_to_be_visible()
    _open_function(page, baseline, fn)


def _native_local(page, declaration, entry):
    _fresh_select(page, declaration['id'], entry['id'])
    field = page.get_by_label('Native local mode', exact=True)
    _details(page, 'Native local declaration', field)
    return field


def _local_edits(page, language, project_id, baseline, fn, declaration, entry, set_stage):
    tab = fn['overloads'][0].get('graphTabId') or fn['id']
    symbol_id = _properties(declaration)['symbolId']
    if language == 'csharp':
        set_stage('csharp-typed-var-const-local-inspector')
        _fresh_select(page, declaration['id'], entry['id'])
        _choice(page, 'Native local declaration', 'csharp-var')
        _valid(page)
        expect(page.locator('.cm-content').first).to_contain_text('var enabled = true', timeout=_TIMEOUT)
        _save_when(page, project_id,
            '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeLocalStyle === "csharp-var" && n.data.properties.nativeType === "var")', tab, declaration['id'])
        _fresh_select(page, declaration['id'], entry['id'])
        _choice(page, 'Native local declaration', 'csharp-const')
        changed = _invalid_reload(page, project_id, baseline,
            '(p, tab, id, symbol) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeLocalStyle === "csharp-const" && n.data.properties.nativeType === "bool") && p.variables.some(v => v.id === symbol && v.flags?.readonly === true)',
            tab, declaration['id'], symbol_id)
        assert _properties(_find_node(changed, tab, declaration['id']))['isConst'] is True
        _open_function(page, baseline, fn)
        _fresh_select(page, declaration['id'], entry['id'])
        expect(page.get_by_label('Native local declaration', exact=True)).to_contain_text('csharp-const')
        _choice(page, 'Native local declaration', 'csharp-var')
        _valid(page)
        _fresh_select(page, declaration['id'], entry['id'])
        _choice(page, 'Native local declaration', 'csharp-typed')
        _valid(page)
        set_stage('csharp-local-type-invalid-save-reload-recovery')
        _fresh_select(page, declaration['id'], entry['id'])
        _choice(page, 'Native scalar type', 'int')
        changed = _invalid_reload(page, project_id, baseline,
            '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeType === "int")', tab, declaration['id'])
        _assert_local_owner(changed, tab, declaration['id'])
        _open_function(page, baseline, fn)
        _fresh_select(page, declaration['id'], entry['id'])
        expect(page.get_by_label('Native scalar type', exact=True)).to_contain_text('int')
        _choice(page, 'Native scalar type', 'bool')
        _valid(page)
    else:
        set_stage('boolean-local-typed-inferred-mode-inspector')
        mode = _native_local(page, declaration, entry)
        mode.select_option('inferred')
        _valid(page)
        expect(page.get_by_label('Inferred local type', exact=True)).to_have_text('bool')
        _save_when(page, project_id,
            '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && !!n.data.properties.nativeInferenceMode && n.data.properties.nativeType === "bool")', tab, declaration['id'])
        _native_local(page, declaration, entry).select_option('typed')
        _valid(page)
        set_stage('boolean-local-type-invalid-save-reload-recovery')
        _native_local(page, declaration, entry)
        integer = 'i32' if language == 'rust' else 'int'
        page.get_by_label('Native local type', exact=True).select_option(integer)
        changed = _invalid_reload(page, project_id, baseline,
            '(p, tab, id, type) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeAuthoredType === type && n.data.properties.nativeType === type)', tab, declaration['id'], integer)
        _assert_local_owner(changed, tab, declaration['id'])
        _open_function(page, baseline, fn)
        _native_local(page, declaration, entry)
        expect(page.get_by_label('Native local type', exact=True)).to_have_value(integer)
        page.get_by_label('Native local type', exact=True).select_option('bool')
        _valid(page)
        set_stage('boolean-local-readonly-invalid-save-reload-recovery')
        _native_local(page, declaration, entry)
        page.get_by_label('Mutable local', exact=True).uncheck()
        _invalid_reload(page, project_id, baseline,
            '(p, tab, id, symbol) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeMutable === false) && p.variables.some(v => v.id === symbol && v.flags?.readonly === true)',
            tab, declaration['id'], symbol_id)
        _open_function(page, baseline, fn)
        _native_local(page, declaration, entry)
        expect(page.get_by_label('Mutable local', exact=True)).not_to_be_checked()
        page.get_by_label('Mutable local', exact=True).check()
        _valid(page)
    recovered = _save_when(page, project_id,
        '(p, tab, id, symbol) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeType === "bool" && n.data.properties.isConst === false) && p.variables.some(v => v.id === symbol && !v.flags?.readonly)',
        tab, declaration['id'], symbol_id)
    _assert_preserved(baseline, recovered)
    _assert_local_owner(recovered, tab, declaration['id'])


def _slot_edit(page, language, project_id, baseline, fn, entry, parameter_set, native, set_stage):
    tab = fn['overloads'][0].get('graphTabId') or fn['id']
    input_parameter = next(parameter for parameter in native if parameter['name'] == 'input')
    flag_parameter = next(parameter for parameter in native if parameter['name'] == 'flag')
    set_stage('parameter-slot-ownership-invalid-save-reload-recovery')
    _fresh_select(page, parameter_set['id'], entry['id'])
    _choice(page, 'Parameter', 'flag')
    changed = _invalid_reload(page, project_id, baseline,
        '(p, tab, id, slot) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding.parameterId === slot && n.data.properties.parameterId === slot && n.data.properties.parameterName === "flag")',
        tab, parameter_set['id'], flag_parameter['id'])
    changed_fn = next(value for value in changed['functions'] if value['id'] == fn['id'])
    _assert_parameter_owners(changed, changed_fn, language, require_both=False)
    _open_function(page, baseline, fn)
    _fresh_select(page, parameter_set['id'], entry['id'])
    expect(page.get_by_label('Parameter', exact=True)).to_contain_text('flag')
    _choice(page, 'Parameter', 'input')
    _valid(page)
    recovered = _save_when(page, project_id,
        '(p, tab, id, slot) => p.documents[tab].nodes.some(n => n.id === id && n.data.graphBinding.parameterId === slot && n.data.properties.parameterId === slot && n.data.properties.parameterName === "input")',
        tab, parameter_set['id'], input_parameter['id'])
    _assert_preserved(baseline, recovered)
    _assert_parameter_owners(recovered, next(value for value in recovered['functions'] if value['id'] == fn['id']), language)


def _csharp_inferred_literal_edit(page, project_id, baseline, set_stage):
    fn = next(fn for fn in baseline['functions'] if fn['name'] == 'Change')
    tab = fn['overloads'][0].get('graphTabId') or fn['id']
    body = baseline['documents'][tab]
    entry = next(node for node in body['nodes'] if node['data']['kindId'] == 'function_entry')
    declarations = [node for node in body['nodes'] if node['data']['kindId'] == 'var_define']
    assert [_properties(node)['name'] for node in declarations] == ['first', 'second']
    assert all(_properties(node)['nativeLocalStyle'] == 'csharp-var' for node in declarations)
    first = declarations[0]
    initializer = next(edge for edge in body['edges'] if edge['target'] == first['id'] and edge.get('targetHandle') == 'value')
    literal = _find_node(baseline, tab, initializer['source'])
    assert literal['data']['kindId'] == 'expr_native_literal'
    assert _properties(literal)['nativeDomain'] == 'csharp-bool' and _properties(literal)['payload'] == 'true'
    ids = [node['id'] for node in declarations]
    symbols = [_properties(node)['symbolId'] for node in declarations]
    code = page.locator('.cm-content').first
    _open_function(page, baseline, fn)
    _valid(page)
    original_code = code.inner_text()

    def assert_chain(saved, pin):
        for declaration in declarations:
            _assert_local_owner(saved, tab, declaration['id'])
            current = _find_node(saved, tab, declaration['id'])
            assert _properties(current)['nativeLocalStyle'] == 'csharp-var' and _properties(current)['nativeType'] == 'var'
            variable = next(variable for variable in saved['variables'] if variable['id'] == _properties(current)['symbolId'])
            assert variable['type'] == pin and variable['typeRef'] == {'kind': 'builtin', 'id': pin}
        current_body = saved['documents'][tab]
        for edge in current_body['edges']:
            if edge.get('targetHandle') != 'value':
                continue
            source = _find_node(saved, tab, edge['source'])
            assert next(port for port in source['data']['outputs'] if port['id'] == edge['sourceHandle'])['type'] == pin
            assert edge['data']['pinType'] == pin

    set_stage('csharp-inferred-literal-domain-invalid-save-reload')
    _fresh_select(page, literal['id'], entry['id'])
    _choice(page, 'Literal kind', 'csharp-integer')
    _invalid_reload(page, project_id, baseline,
        '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeDomain === "csharp-integer" && n.data.properties.payload === "true")',
        tab, literal['id'])
    _open_function(page, baseline, fn)
    _fresh_select(page, literal['id'], entry['id'])
    expect(page.get_by_label('Literal kind', exact=True)).to_contain_text('csharp-integer')
    expect(page.get_by_label('Value', exact=True)).to_have_value('true')
    set_stage('csharp-inferred-literal-value-chain-mirrors')
    page.get_by_label('Value', exact=True).fill('1')
    _valid(page)
    expect(code).to_contain_text('var first = 1', timeout=_TIMEOUT)
    expect(code).to_contain_text('var second = first', timeout=_TIMEOUT)
    changed = _save_when(page, project_id,
        '(p, tab, literal, ids, symbols) => p.documents[tab].nodes.some(n => n.id === literal && n.data.properties.nativeDomain === "csharp-integer" && n.data.properties.payload === "1") && ids.every(id => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.type === "data_number")) && symbols.every(id => p.variables.some(v => v.id === id && v.type === "data_number"))',
        tab, literal['id'], ids, symbols)
    _assert_preserved(baseline, changed)
    assert_chain(changed, 'data_number')
    set_stage('csharp-inferred-literal-chain-atomic-undo-redo')
    _select(page, entry['id'])
    page.keyboard.press('Control+z')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    undone = _save_when(page, project_id,
        '(p, tab, literal, ids, symbols) => p.documents[tab].nodes.some(n => n.id === literal && n.data.properties.nativeDomain === "csharp-integer" && n.data.properties.payload === "true") && ids.every(id => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.type === "data_boolean")) && symbols.every(id => p.variables.some(v => v.id === id && v.type === "data_boolean"))',
        tab, literal['id'], ids, symbols)
    _assert_preserved(baseline, undone)
    page.keyboard.press('Control+Shift+z')
    _valid(page)
    redone = _save_when(page, project_id,
        '(p, tab, literal, symbols) => p.documents[tab].nodes.some(n => n.id === literal && n.data.properties.payload === "1") && symbols.every(id => p.variables.some(v => v.id === id && v.type === "data_number"))',
        tab, literal['id'], symbols)
    assert_chain(redone, 'data_number')
    set_stage('csharp-inferred-literal-restore-domain-invalid-save-reload')
    _fresh_select(page, literal['id'], entry['id'])
    _choice(page, 'Literal kind', 'csharp-bool')
    _invalid_reload(page, project_id, baseline,
        '(p, tab, id) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.nativeDomain === "csharp-bool" && n.data.properties.payload === "1")',
        tab, literal['id'])
    _open_function(page, baseline, fn)
    _fresh_select(page, literal['id'], entry['id'])
    expect(page.get_by_label('Literal kind', exact=True)).to_contain_text('csharp-bool')
    expect(page.get_by_label('Value', exact=True)).to_have_value('1')
    set_stage('csharp-inferred-literal-original-module-recovery')
    page.get_by_label('Value', exact=True).fill('true')
    _valid(page)
    restored = _save_when(page, project_id,
        '(p, tab, literal, ids, symbols) => p.documents[tab].nodes.some(n => n.id === literal && n.data.properties.nativeDomain === "csharp-bool" && n.data.properties.payload === "true") && ids.every(id => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.type === "data_boolean")) && symbols.every(id => p.variables.some(v => v.id === id && v.type === "data_boolean"))',
        tab, literal['id'], ids, symbols)
    _assert_preserved(baseline, restored)
    assert_chain(restored, 'data_boolean')
    expect(code).to_have_text(original_code, timeout=_TIMEOUT)


def _condition_and_assignment(page, language, project_id, baseline, fn, entry, condition, arithmetic, set_stage):
    tab = fn['overloads'][0].get('graphTabId') or fn['id']
    code = page.locator('.cm-content').first
    set_stage('two-way-condition-source-map-and-invalid-reload')
    _fresh_select(page, condition['id'], entry['id'])
    _highlight(page, 'input < 0')
    _reverse_select_condition(page, condition['id'], 'input < 0', '<', entry['id'])
    invalid_operator = '&&' if language == 'csharp' else '+'
    _operator(page, invalid_operator)
    _invalid_reload(page, project_id, baseline,
        '(p, tab, id, operator) => p.documents[tab].nodes.some(n => n.id === id && n.data.properties.operator === operator)', tab, condition['id'], invalid_operator)
    _open_function(page, baseline, fn)
    _fresh_select(page, condition['id'], entry['id'])
    expect(page.get_by_label('Operator', exact=True)).to_contain_text(invalid_operator)
    _operator(page, '>=')
    _valid(page)
    expect(code).to_contain_text('input >= 0', timeout=_TIMEOUT)
    set_stage('condition-edit-undo-redo')
    _select(page, entry['id'])  # Keyboard shortcuts must leave the select input.
    page.keyboard.press('Control+z')
    expect(_blocked(page)).to_be_visible(timeout=_TIMEOUT)
    page.keyboard.press('Control+Shift+z')
    _valid(page)
    expect(code).to_contain_text('input >= 0', timeout=_TIMEOUT)
    set_stage('parameter-assignment-value-edit-undo-redo')
    _fresh_select(page, arithmetic['id'], entry['id'])
    _highlight(page, 'input + 1')
    _operator(page, '-')
    _valid(page)
    expect(code).to_contain_text('input - 1', timeout=_TIMEOUT)
    _select(page, entry['id'])
    page.keyboard.press('Control+z')
    _valid(page)
    expect(code).to_contain_text('input + 1', timeout=_TIMEOUT)
    page.keyboard.press('Control+Shift+z')
    _valid(page)
    expect(code).to_contain_text('input - 1', timeout=_TIMEOUT)
    changed = _save_when(page, project_id,
        '(p, tab, condition, arithmetic) => p.documents[tab].nodes.some(n => n.id === condition && n.data.properties.operator === ">=") && p.documents[tab].nodes.some(n => n.id === arithmetic && n.data.properties.operator === "-")',
        tab, condition['id'], arithmetic['id'])
    _assert_preserved(baseline, changed)
    page.reload(wait_until='networkidle')
    _valid(page)
    expect(code).to_contain_text('input >= 0', timeout=_TIMEOUT)
    expect(code).to_contain_text('input - 1', timeout=_TIMEOUT)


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
    accept = dialog.get_by_role('button', name='Accept as new project')
    expect(accept).to_be_enabled(timeout=_TIMEOUT)
    expect(dialog.locator('pre').last).to_contain_text('input < 0')
    expect(dialog.get_by_label('Read-only imported graph')).to_be_visible()
    accept.click()
    page.wait_for_url('**/editor?**', wait_until='networkidle')
    welcome = page.get_by_role('dialog').filter(has=page.locator('#graph-help-title'))
    expect(welcome).to_be_visible(timeout=_TIMEOUT)
    welcome.get_by_role('button', name='Close', exact=True).click()
    code = page.locator('.cm-content').first
    _valid(page)
    expect(code).to_contain_text('input < 0', timeout=_TIMEOUT)
    saved = page.evaluate("language => Object.keys(localStorage).filter(key => key.startsWith('vvs_project_')).map(key => JSON.parse(localStorage.getItem(key))).find(p => p.targetLanguage === language)", language)
    project_id = saved['projectId']
    assert [fn['name'] for fn in saved['functions']] == fixture['functions']
    assert all(_properties(node).get('sourceOrigin') for doc in saved['documents'].values() for node in doc['nodes'])
    fn = next(fn for fn in saved['functions'] if fn['name'] == fixture['functions'][0])
    home, definition, tab, entry, native, setters = _assert_parameter_owners(saved, fn, language)
    assert any(_properties(node).get('sourceImport', {}).get('fileName') == file_name
               and _properties(node)['sourceImport']['source'] == source
               for node in saved['documents'][home]['nodes']), 'The visible unit must retain the exact imported source receipt'
    if language != 'csharp':
        assert saved['documents'][home]['metadata']['sourceFileName'] == file_name
    body = saved['documents'][tab]
    declaration = next(node for node in body['nodes'] if node['data']['kindId'] == 'var_define' and _properties(node).get('name') == 'enabled')
    assert _properties(declaration)['nativeType'] == 'bool'
    set_stage('nested-sibling-boolean-binding-and-parameter-write-ownership')
    siblings = [node for node in body['nodes'] if node['data']['kindId'] == 'var_define' and _properties(node).get('name') == 'step']
    assert len(siblings) == 2 and len({_properties(node)['scopeOwnerId'] for node in siblings}) == 2
    for sibling in siblings:
        variable = next(variable for variable in saved['variables'] if variable['id'] == _properties(sibling)['symbolId'])
        assert variable['type'] == 'data_boolean' and variable['scopedNodeId'] == _properties(sibling)['scopeOwnerId']
    assert len([node for node in body['nodes'] if node['data']['kindId'] == 'flow_branch']) >= 2
    if language != 'csharp':
        nested = False
        for scope in [node for node in body['nodes'] if node['data']['kindId'] == 'native_scope']:
            edge = next((edge for edge in body['edges'] if edge['source'] == scope['id'] and edge.get('sourceHandle') == 'body_exec'), None)
            visited = set()
            while edge and edge['target'] not in visited:
                node = _find_node(saved, tab, edge['target'])
                visited.add(node['id'])
                nested = nested or node['data']['kindId'] == 'flow_branch'
                edge = next((edge for edge in body['edges'] if edge['source'] == node['id'] and edge.get('sourceHandle') == 'exec_out'), None)
        assert nested, 'A composed native module must exercise a Branch inside an actual Scope body'
    parameter_set = next(node for node in setters if _properties(node)['parameterName'] == 'input'
                         and any(edge['target'] == node['id'] and edge.get('targetHandle') == 'val' and _properties(_find_node(saved, tab, edge['source'])).get('operator') == '+' for edge in body['edges']))
    value_edge = next(edge for edge in body['edges'] if edge['target'] == parameter_set['id'] and edge.get('targetHandle') == 'val')
    arithmetic = _find_node(saved, tab, value_edge['source'])
    condition = next(node for node in body['nodes'] if _properties(node).get('operator') == '<')
    _open_function(page, saved, fn)
    _fresh_select(page, parameter_set['id'], entry['id'])
    _highlight(page, 'input =')
    _fresh_select(page, siblings[-1]['id'], entry['id'])
    _highlight(page, 'step')
    _select(page, _properties(siblings[-1])['scopeOwnerId'])
    _highlight(page, 'step')
    baseline = _save_when(page, project_id, '(p, tab) => p.activeGraphTab === tab', tab)
    if language == 'csharp':
        _csharp_inferred_literal_edit(page, project_id, baseline, set_stage)
        _open_function(page, baseline, fn)
    _signature_edits(page, language, project_id, baseline, fn, set_stage)
    _local_edits(page, language, project_id, baseline, fn, declaration, entry, set_stage)
    _slot_edit(page, language, project_id, baseline, fn, entry, parameter_set, native, set_stage)
    _condition_and_assignment(page, language, project_id, baseline, fn, entry, condition, arithmetic, set_stage)
    edited_code = code.inner_text()
    set_stage('unchanged-source-retention')
    review = _compare(page, file_name, source)
    expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_enabled(timeout=_TIMEOUT)
    expect(review.get_by_label('Resolve this file')).not_to_be_visible()
    review.get_by_role('button', name='Apply reviewed re-import').click()
    expect(code).to_have_text(edited_code, timeout=_TIMEOUT)
    incoming = source.replace('input < 0', 'input <= 0')
    assert incoming != source, 'The handwritten module must include the chosen real comparison'
    for choice in ['keep-graph', 'use-source']:
        set_stage('source-conflict-' + choice)
        review = _compare(page, file_name, incoming)
        expect(review.get_by_label('Resolve this file')).to_be_visible(timeout=_TIMEOUT)
        expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_disabled()
        review.get_by_label('Resolve this file').select_option(choice)
        review.get_by_role('button', name='Apply reviewed re-import').click()
        if choice == 'keep-graph':
            expect(code).to_have_text(edited_code, timeout=_TIMEOUT)
        else:
            expect(code).to_contain_text('input <= 0', timeout=_TIMEOUT)
            expect(code).to_contain_text('input + 1', timeout=_TIMEOUT)
            expect(code).not_to_contain_text('input >= 0')
            expect(code).not_to_contain_text('input - 1')
    set_stage('accepted-source-receipt-and-final-reload')
    final = _save_when(page, project_id,
        '(p, source) => Object.values(p.documents).flatMap(d => d.nodes).some(n => n.data.properties?.sourceImport?.source === source)', incoming)
    final_fn = next(value for value in final['functions'] if value['name'] == fixture['functions'][0])
    _assert_parameter_owners(final, final_fn, language)
    page.reload(wait_until='networkidle')
    _valid(page)
    expect(code).to_contain_text('input <= 0', timeout=_TIMEOUT)
    expect(code).to_contain_text('input + 1', timeout=_TIMEOUT)


def verify_binding_write_imports(browser, base_url):
    project_root = Path(__file__).resolve().parents[3]
    selected = next((argument.split('=', 1)[1].split(',') for argument in sys.argv if argument.startswith('--binding-write-languages=')), _LANGUAGES)
    if not selected or len(set(selected)) != len(selected) or any(language not in _LANGUAGES for language in selected):
        raise ValueError('Choose unique cpp,rust,gdscript,csharp values for --binding-write-languages; an empty selection cannot certify a browser stage')
    profile = 'pages' if urlparse(base_url).path.rstrip('/') == '/VVS-Web' else 'production'
    harness_sha256 = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    failures = []
    for language in selected:
        context = browser.new_context(viewport={'width': 1600, 'height': 1000}, reduced_motion='reduce')
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        stage, status, source, fixture_path = 'shared-handwritten-fixture', 'failed', '', None
        failure_detail = None

        def set_stage(value):
            nonlocal stage
            stage = value

        try:
            fixture_path = project_root / ('packages/source-import/test/csharp-boolean-binding-cases.json' if language == 'csharp' else 'packages/source-import/test/native-parameter-write-cases.json')
            rows = json.loads(fixture_path.read_text(encoding='utf-8'))
            if isinstance(rows, dict):
                rows = rows[language]
            fixture = next(row for row in rows if row['id'] == 'browser-module')
            assert fixture['valid'] is True
            source = fixture['source']
            file_name = 'binding-writes.' + _EXTENSIONS[language]
            set_stage('worker-source-import')
            page.goto(base_url + '/', wait_until='networkidle')
            _workflow(page, language, source, fixture, file_name, set_stage)
            assert not errors, errors
            status = 'passed'
            set_stage('complete')
            print(language + ': composed Boolean bindings/parameter writes, actual slot owners, signature/local inspectors, invalid save/reload/recovery, source maps, value/condition Undo/Redo, unchanged-source retention and both conflict choices passed', flush=True)
        except Exception as error:
            failure_traceback = traceback.format_exc()
            screenshot = project_root / ('scratch/binding-write-failure-' + profile + '-' + language + '.png')
            try:
                screenshot.parent.mkdir(parents=True, exist_ok=True)
                page.screenshot(path=str(screenshot))
                evidence = str(screenshot)
            except Exception:
                evidence = 'screenshot unavailable'
            traceback_path = project_root / ('scratch/binding-write-failure-' + profile + '-' + language + '-traceback.log')
            try:
                traceback_path.parent.mkdir(parents=True, exist_ok=True)
                traceback_path.write_text(failure_traceback, encoding='utf-8')
                traceback_evidence = str(traceback_path)
            except Exception:
                traceback_evidence = 'traceback log unavailable'
            project_dump = project_root / ('scratch/binding-write-failure-' + profile + '-' + language + '-project.json')
            try:
                # Browser imports use the actual local project store, keyed by
                # the editor URL. Read its raw saved snapshot without repair.
                saved_project = page.evaluate("() => { const id = new URLSearchParams(location.search).get('id'); return id ? localStorage.getItem('vvs_project_' + id) : null; }")
                if not saved_project:
                    raise ValueError('No active saved browser project')
                project_dump.parent.mkdir(parents=True, exist_ok=True)
                project_dump.write_text(saved_project + '\n', encoding='utf-8')
                project_evidence = str(project_dump)
            except Exception:
                project_evidence = 'active saved project unavailable'
            detail = str(error).splitlines()[0][:180] if str(error) else 'check failed'
            failure_detail = {'exception': type(error).__name__, 'message': detail, 'screenshot': evidence, 'traceback': traceback_evidence, 'projectDump': project_evidence}
            failure = language + ': ' + stage + ': ' + type(error).__name__ + ': ' + detail + ' (' + evidence + ')'
            failures.append(failure)
            print(failure, file=sys.stderr, flush=True)
        finally:
            # Focused retries replace only their selected target/profile result.
            # Other target pass facts survive, with their original source/hash.
            result_path = project_root / ('scratch/binding-write-browser-result-' + profile + '-' + language + '.json')
            result_path.parent.mkdir(parents=True, exist_ok=True)
            result_path.write_text(json.dumps({
                'language': language, 'profile': profile, 'baseUrl': base_url,
                'status': status, 'stage': stage,
                'fixturePath': str(fixture_path) if fixture_path else None,
                'sourceSha256': hashlib.sha256(source.encode('utf-8')).hexdigest() if source else None,
                'harnessSha256': harness_sha256,
                'completedAt': datetime.now(timezone.utc).isoformat(),
                **({'failure': failure_detail} if failure_detail else {}),
            }, indent=2) + '\n', encoding='utf-8')
            context.close()
    if failures:
        raise AssertionError('Binding write browser failures across selected languages:\n' + '\n'.join(failures))
