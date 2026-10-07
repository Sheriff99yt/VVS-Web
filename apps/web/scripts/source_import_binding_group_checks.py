"""Ordered source plans must reject atomically until visible graph mappings exist."""
from pathlib import Path
import json
from playwright.sync_api import expect


def verify_binding_groups(browser, base_url):
    fixtures = json.loads((Path(__file__).resolve().parents[3] / 'packages/source-import/test/source-binding-group-cases.json').read_text(encoding='utf-8'))
    for language, examples in fixtures.items():
        context = browser.new_context()
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base_url + '/', wait_until='networkidle')
        page.get_by_role('button', name='Import source…').first.click()
        dialog = page.locator('dialog')
        dialog.get_by_label('Language', exact=False).select_option(language)
        source = examples[0]['source']
        before = page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('vvs_project_'))")
        dialog.locator('input[type=file]:not([multiple])').set_input_files({'name': 'bindings.' + ('py' if language == 'python' else 'js'), 'mimeType': 'text/plain', 'buffer': source.encode('utf-8')})
        dialog.get_by_role('button', name='Analyze source').click()
        candidate = dialog.get_by_role('button', name='Mapping candidate', exact=False)
        expect(candidate).to_be_visible(timeout=30000)
        candidate.click()
        dialog.get_by_label('Compilation unit').select_option('library')
        expect(dialog.get_by_label('Compilation unit')).to_have_value('library')
        dialog.get_by_role('button', name='Build and validate preview').click()
        expect(dialog.get_by_role('alert').filter(has_text='SOURCE_BINDING_GROUP_MAPPING_REQUIRED')).to_be_visible(timeout=30000)
        expect(dialog.get_by_label('Original source')).to_have_value(source)
        expect(dialog.get_by_role('button', name='Accept as new project')).not_to_be_visible()
        expect(dialog.get_by_label('Read-only imported graph')).not_to_be_visible()
        assert '/editor' not in page.url
        assert page.evaluate("Object.keys(localStorage).filter(k => k.startsWith('vvs_project_'))") == before
        assert not errors, errors
        context.close()
        print('Ordered binding rejection PASS: ' + language, flush=True)
