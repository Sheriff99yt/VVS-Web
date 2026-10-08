"""Actual reviewed JS/Python group import, edit/history, persistence and reimport."""
from playwright.sync_api import expect
import re
import json
from pathlib import Path


def verify_binding_groups(browser, base_url):
    sources = {
        'javascript': 'function chain(a) { /* reviewed\nbinding notes */ let first = Number(a), /* second target */ second = first + 1; first += second; if (first === 0) { return; } if (first < 0) { return first; } }',
        'python': 'def chain(a):\n    pass\n    first = second = float(a)\n    if first == 0.0:\n        pass\n        return\n    if first < 0.0:\n        return first + second\n',
    }
    for language, source in sources.items():
        context = browser.new_context()
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base_url + '/', wait_until='networkidle')
        page.get_by_role('button', name='Import source…').first.click()
        dialog = page.locator('dialog')
        dialog.get_by_label('Language', exact=False).select_option(language)
        file_name = 'bindings.' + ('py' if language == 'python' else 'js')
        dialog.locator('input[type=file]:not([multiple])').set_input_files({'name': file_name, 'mimeType': 'text/plain', 'buffer': source.encode('utf-8')})
        dialog.get_by_role('button', name='Analyze source').click()
        candidate = dialog.get_by_role('button', name='Mapping candidate', exact=False)
        expect(candidate).to_be_visible(timeout=30000)
        candidate.click()
        dialog.get_by_label('Compilation unit').select_option('library')
        dialog.get_by_role('button', name='Build and validate preview').click()
        accept = dialog.get_by_role('button', name='Accept as new project')
        expect(accept).to_be_enabled(timeout=30000)
        expect(dialog.get_by_label('Read-only imported graph')).to_be_visible()
        accept.click()
        page.wait_for_url('**/editor?**', wait_until='networkidle')
        welcome = page.get_by_role('dialog').filter(has=page.locator('#graph-help-title'))
        expect(welcome).to_be_visible(timeout=30000)
        welcome.get_by_role('button', name='Close', exact=True).click()
        code = page.locator('.cm-content').first
        expect(code).to_contain_text('first', timeout=30000)
        if language == 'javascript':
            expect(code).to_contain_text('// binding notes', timeout=30000)
            expect(code).to_contain_text('// second target', timeout=30000)
        saved = page.evaluate("language => Object.keys(localStorage).filter(k => k.startsWith('vvs_project_')).map(k => JSON.parse(localStorage.getItem(k))).find(p => p.targetLanguage === language && Object.values(p.documents).some(d => d.nodes.some(n => n.data.kindId === 'source_binding_group')))", language)
        project_id = saved['projectId']
        fn = saved['functions'][0]
        home = saved['documents']['main-graph']
        definition = next(node for node in home['nodes'] if node['data'].get('properties', {}).get('symbolId') == fn['id'])

        def fit():
            page.get_by_role('button', name='View', exact=True).click()
            page.get_by_role('button', name='Zoom to fit all', exact=True).click()
            page.evaluate("() => new Promise(resolve => { let stable=0, prior='', frames=0; const tick=()=>{ const next=document.querySelector('.react-flow__viewport')?.style.transform || ''; stable=next===prior?stable+1:0; prior=next; if(stable>=6 || ++frames>300) resolve(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })")

        fit()
        page.locator('.react-flow__node[data-id="' + definition['id'] + '"]').dblclick()
        body = saved['documents'][fn['id']]
        returns = [node for node in body['nodes'] if node['data'].get('kindId') == 'flow_return']
        assert len(returns) == 2
        bare = next(node for node in returns if node['data'].get('properties', {}).get('sourceReturnForm') == 'bare')
        assert all(pin['type'] == 'execution' for pin in bare['data']['inputs'])
        owner = next(node for node in body['nodes'] if node['data']['kindId'] == 'source_binding_group')
        child = next(node for node in body['nodes'] if node['data']['kindId'] == 'var_define' and node['data']['properties'].get('sourceBindingOwner'))
        fit()
        page.locator('.react-flow__node[data-id="' + owner['id'] + '"]').click()
        page.locator('summary').filter(has_text='Binding group').click()
        blocked = page.get_by_role('alert').filter(has_text='Code generation blocked')
        if language == 'javascript':
            mode = page.get_by_label('Group declaration kind', exact=False)
            mode.select_option('const')
            expect(blocked).to_be_visible(timeout=30000)
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled()
            page.keyboard.press('Control+s')
            page.wait_for_function("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).variables.every(v => v.flags?.readonly)", arg=project_id)
            page.reload(wait_until='networkidle')
            expect(blocked).to_be_visible(timeout=30000)
            fit()
            page.locator('.react-flow__node[data-id="' + owner['id'] + '"]').click()
            page.locator('summary').filter(has_text='Binding group').click()
            mode.select_option('let')
            expect(blocked).not_to_be_visible(timeout=30000)
            page.keyboard.press('Control+z')
            expect(blocked).to_be_visible(timeout=30000)
            page.keyboard.press('Control+Shift+z')
            expect(blocked).not_to_be_visible(timeout=30000)
        else:
            expect(page.get_by_label('Group declaration kind', exact=False)).not_to_be_visible()
            expect(code).to_contain_text('first = second = float(a)', timeout=30000)
            assert all(all(pin['type'] == 'execution' for pin in node['data']['inputs']) for node in body['nodes'] if node['data']['properties'].get('sourceBindingOwner'))
        fit()
        page.locator('.react-flow__node[data-id="' + child['id'] + '"]').click()
        name = page.get_by_label('Binding name', exact=True)
        expect(name).to_be_visible(timeout=30000)
        # Rejected edits must leave generated text/index/history untouched, then recover.
        for invalid in ['not a name', 'second', 'a', 'float' if language == 'python' else 'Number']:
            name.fill(invalid)
            name.press('Tab')
            expect(page.get_by_role('alert').filter(has_text='binding')).to_be_visible(timeout=30000)
            expect(code).not_to_contain_text('not a name')
            expect(code).to_contain_text('first', timeout=30000)
            expect(blocked).not_to_be_visible()
        name.fill('editedFirst')
        name.press('Tab')
        expect(code).to_contain_text('editedFirst', timeout=30000)
        page.keyboard.press('Control+z')
        expect(code).not_to_contain_text('editedFirst', timeout=30000)
        page.keyboard.press('Control+Shift+z')
        expect(code).to_contain_text('editedFirst', timeout=30000)
        page.keyboard.press('Control+s')
        page.wait_for_function("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).variables.some(v => v.name === 'editedFirst')", arg=project_id)
        page.reload(wait_until='networkidle')
        expect(code).to_contain_text('editedFirst', timeout=30000)
        current = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
        assert any(node['data']['kindId'] == 'source_binding_group' for doc in current['documents'].values() for node in doc['nodes'])
        if language == 'python':
            assert all(all(pin['type'] == 'execution' for pin in node['data']['inputs']) for doc in current['documents'].values() for node in doc['nodes'] if node['data']['properties'].get('sourceBindingOwner'))

        def compare(text):
            page.get_by_role('button', name='File', exact=True).click()
            page.get_by_role('button', name='Re-import source…', exact=True).click()
            review = page.locator('dialog')
            review.get_by_label('Imported file', exact=True).fill(file_name)
            review.get_by_label('Updated source', exact=True).fill(text)
            review.get_by_role('button', name='Compare source and graph').click()
            return review

        review = compare(source)
        expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_enabled(timeout=30000)
        expect(review.get_by_label('Resolve this file')).not_to_be_visible()
        review.get_by_role('button', name='Apply reviewed re-import').click()
        expect(code).to_contain_text('editedFirst', timeout=30000)
        incoming = source.replace('first', 'incomingFirst')
        for choice, expected in [('keep-graph', 'editedFirst'), ('use-source', 'incomingFirst')]:
            review = compare(incoming)
            expect(review.get_by_label('Resolve this file')).to_be_visible(timeout=30000)
            expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_disabled()
            review.get_by_label('Resolve this file').select_option(choice)
            review.get_by_role('button', name='Apply reviewed re-import').click()
            expect(code).to_contain_text(expected, timeout=30000)
        page.keyboard.press('Control+s')
        page.wait_for_function("args => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents).some(d => d.nodes.some(n => n.data.properties?.sourceImport?.source === args[1]))", arg=[project_id, incoming])
        page.reload(wait_until='networkidle')
        expect(code).to_contain_text('incomingFirst', timeout=30000)
        assert not errors, errors
        context.close()
        print('Binding group lifecycle PASS: ' + language, flush=True)
    verify_explicit_pass(browser, base_url)
    verify_return_forms(browser, base_url)


def verify_class_pass(browser, base_url):
    verify_explicit_pass(browser, base_url, classes_only=True)
    verify_python_creation(browser, base_url)
    verify_gdscript_creation(browser, base_url)


def verify_explicit_pass(browser, base_url, classes_only=False):
    for language, source, file_name, expected_passes in [
        ('python', 'def empty():\n    pass\n', 'pass.py', 1),
        ('python', 'class Empty:\n    pass\n', 'emptyclass.py', 1),
        ('python', 'class Ordered:\n    pass\n    def first(self):\n        pass\n        return\n    pass\n    def second(self):\n        pass\n        return 2\n    pass\n', 'members.py', 5),
        ('gdscript', 'func empty() -> void:\n    pass\n', 'pass.gd', 1),
        ('gdscript', 'func walk(a: int) -> int:\n    pass\n    var total: int = a + 1\n    pass\n    total = total + a\n    pass\n    return total\n', 'sequence.gd', 3),
        ('gdscript', 'func natural(a: int) -> void:\n    pass\n    var total: int = a\n    total = total + 1\n    pass\n', 'natural.gd', 2),
        ('gdscript', 'func done() -> void:\n    pass\n    pass\n    return\n', 'bare.gd', 2),
    ]:
        if classes_only and file_name not in ['emptyclass.py', 'members.py']:
            continue
        context = browser.new_context()
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base_url + '/', wait_until='networkidle')
        page.get_by_role('button', name='Import source…').first.click()
        dialog = page.locator('dialog')
        dialog.get_by_label('Language', exact=False).select_option(language)
        dialog.locator('input[type=file]:not([multiple])').set_input_files({'name': file_name, 'mimeType': 'text/plain', 'buffer': source.encode('utf-8')})
        dialog.get_by_role('button', name='Analyze source').click()
        candidate = dialog.get_by_role('button', name='Mapping candidate', exact=False)
        expect(candidate).to_be_visible(timeout=30000)
        candidate.click()
        dialog.get_by_label('Compilation unit').select_option('library')
        dialog.get_by_role('button', name='Build and validate preview').click()
        accept = dialog.get_by_role('button', name='Accept as new project')
        expect(accept).to_be_enabled(timeout=30000)
        accept.click()
        page.wait_for_url('**/editor?**', wait_until='networkidle')
        page.get_by_role('dialog').filter(has=page.locator('#graph-help-title')).get_by_role('button', name='Close', exact=True).click()
        code = page.locator('.cm-content').first
        expect(code).to_contain_text('pass', timeout=30000)
        project = page.evaluate("lang => Object.keys(localStorage).filter(k => k.startsWith('vvs_project_')).map(k => JSON.parse(localStorage.getItem(k))).find(p => p.targetLanguage === lang && Object.values(p.documents).some(d => d.nodes.some(n => n.data.kindId === 'source_pass')))", language)
        project_id = project['projectId']
        passes = [node for doc in project['documents'].values() for node in doc['nodes'] if node['data'].get('kindId') == 'source_pass']
        assert len(passes) == expected_passes
        assert passes[0]['data']['properties']['sourcePassLanguage'] == language
        if file_name in ('emptyclass.py', 'members.py'):
            # Verify the current imported document contract; examples are updated in place.
            assert all(doc.get('metadata', {}).get('pythonSuiteVersion') == 1 for doc in project['documents'].values())
            if file_name == 'members.py':
                valid_saved = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
                page.evaluate("""id => {
                    const key = 'vvs_project_' + id, invalid = JSON.parse(localStorage.getItem(key));
                    const body = invalid.documents[invalid.functions[0].overloads[0].graphTabId];
                    const entry = body.nodes.find(node => node.data.kindId === 'function_entry');
                    body.nodes = [entry, {id:'empty-body-route',type:'vvs_reroute_node',position:{x:320,y:80},data:{label:'',category:'Routing',pinType:'execution',inputs:[{id:'in',label:'',type:'execution'}],outputs:[{id:'out',label:'',type:'execution'}],inlineValues:{}}}];
                    body.edges = [{id:'empty-body-route-edge',source:entry.id,sourceHandle:'exec_out',target:'empty-body-route',targetHandle:'in',data:{pinType:'execution'}}];
                    for (const node of Object.values(invalid.documents).flatMap(doc => doc.nodes)) {delete node.data.properties?.sourceOrigin; delete node.data.properties?.sourceImport;}
                    localStorage.setItem(key, JSON.stringify(invalid));
                }""", project_id)
                page.reload(wait_until='networkidle')
                expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
                page.keyboard.press('Control+s')
                page.wait_for_function("id => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + id)).documents).some(doc => doc.nodes.some(node => node.id === 'empty-body-route') && doc.nodes.length === 2)", arg=project_id)
                page.reload(wait_until='networkidle')
                expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
                page.evaluate("snapshot => localStorage.setItem('vvs_project_' + snapshot.projectId, JSON.stringify(snapshot))", valid_saved)
                page.reload(wait_until='networkidle')
                expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
                expect(code).to_contain_text('pass', timeout=30000)
                for optional_mode in ['route', 'gated']:
                    page.evaluate("""args => {
                        const invalid = structuredClone(args.snapshot), key = 'vvs_project_' + invalid.projectId;
                        const body = invalid.documents[invalid.functions[0].overloads[0].graphTabId];
                        const entry = body.nodes.find(node => node.data.kindId === 'function_entry');
                        const execIn = {id:'exec_in',label:'',type:'execution'}, execOut = {id:'exec_out',label:'',type:'execution'};
                        const branch = {id:'optional-owner',type:'vvs_standard_node',position:{x:320,y:80},data:{kindId:'flow_branch',label:'Branch',category:'Flow Control',inputs:[execIn,{id:'condition',label:'Condition',type:'data_boolean'}],outputs:[{...execOut,id:'true_exec'},{...execOut,id:'false_exec'},execOut],inlineValues:{condition:true},properties:{}}};
                        const pass = {id:'optional-true-pass',type:'vvs_standard_node',position:{x:580,y:0},data:{kindId:'source_pass',label:'Pass',category:'Flow Control',inputs:[execIn],outputs:[execOut],inlineValues:{},properties:{sourcePassLanguage:'python'}}};
                        const optional = args.mode === 'route'
                            ? {id:'optional-body',type:'vvs_reroute_node',position:{x:580,y:160},data:{label:'',category:'Routing',inputs:[{...execIn,id:'in'}],outputs:[{...execOut,id:'out'}],inlineValues:{}}}
                            : {id:'optional-body',type:'vvs_standard_node',position:{x:580,y:160},data:{kindId:'vvs.project.import_module',label:'Import unused',category:'Project',inputs:[execIn],outputs:[execOut],inlineValues:{},properties:{modulePath:'unused',targetLanguages:'javascript'}}};
                        body.nodes = [entry,branch,pass,optional];
                        body.edges = [{id:'optional-root',source:entry.id,sourceHandle:'exec_out',target:branch.id,targetHandle:'exec_in',data:{pinType:'execution'}},{id:'optional-true',source:branch.id,sourceHandle:'true_exec',target:pass.id,targetHandle:'exec_in',data:{pinType:'execution'}},{id:'optional-false',source:branch.id,sourceHandle:'false_exec',target:optional.id,targetHandle:args.mode === 'route' ? 'in' : 'exec_in',data:{pinType:'execution'}}];
                        localStorage.setItem(key,JSON.stringify(invalid));
                    }""", {'snapshot': valid_saved, 'mode': optional_mode})
                    page.reload(wait_until='networkidle')
                    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
                    page.keyboard.press('Control+s')
                    page.wait_for_function("id => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + id)).documents).some(doc => doc.nodes.some(n => n.id === 'optional-body') && doc.edges.some(e => e.id === 'optional-false'))", arg=project_id)
                    page.reload(wait_until='networkidle')
                    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
                    page.evaluate("""id => {
                        const key='vvs_project_'+id, saved=JSON.parse(localStorage.getItem(key));
                        const body=Object.values(saved.documents).find(doc=>doc.nodes.some(n=>n.id==='optional-body'));
                        const optional=body.nodes.find(n=>n.id==='optional-body');
                        optional.type='vvs_standard_node';optional.data={kindId:'source_pass',label:'Pass',category:'Flow Control',inputs:[{id:'exec_in',label:'',type:'execution'}],outputs:[{id:'exec_out',label:'',type:'execution'}],inlineValues:{},properties:{sourcePassLanguage:'python'}};
                        body.edges.find(e=>e.id==='optional-false').targetHandle='exec_in';
                        localStorage.setItem(key,JSON.stringify(saved));
                    }""", project_id)
                    page.reload(wait_until='networkidle')
                    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
                    expect(code).to_contain_text('else:', timeout=30000)
                page.evaluate("snapshot => localStorage.setItem('vvs_project_' + snapshot.projectId, JSON.stringify(snapshot))", valid_saved)
                page.reload(wait_until='networkidle')
                expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
        if file_name == 'emptyclass.py':
            page.get_by_role('button', name='View', exact=True).click()
            page.get_by_role('button', name='Zoom to fit all', exact=True).click()
            page.evaluate("() => new Promise(resolve => { let stable=0, prior='', frames=0; const tick=()=>{ const next=document.querySelector('.react-flow__viewport')?.style.transform || ''; stable=next===prior?stable+1:0; prior=next; if(stable>=6 || ++frames>300) resolve(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })")
            page.locator('.react-flow__node[data-id="' + passes[0]['id'] + '"]').click()
            page.locator('summary').filter(has_text=re.compile('^Pass$')).click()
            expect(page.get_by_label('Pass placement')).to_have_value('class')
            expect(page.get_by_label('Pass class')).to_have_value(project['classes'][0]['id'])
            page.get_by_label('Pass placement').select_option('body')
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
            page.locator('.react-flow__node[data-id="' + passes[0]['id'] + '"]').click()
            page.keyboard.press('Control+z')
            expect(code).to_contain_text('pass', timeout=30000)
            page.keyboard.press('Control+Shift+z')
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
            page.keyboard.press('Control+s')
            page.wait_for_function("id => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + id)).documents).flatMap(d => d.nodes).some(n => n.data.kindId === 'source_pass' && !n.data.properties.sourcePassPlacement)", arg=project_id)
            page.reload(wait_until='networkidle')
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
            page.locator('.react-flow__node[data-id="' + passes[0]['id'] + '"]').click()
            page.locator('summary').filter(has_text=re.compile('^Pass$')).click()
            expect(page.get_by_label('Pass placement')).to_have_value('body')
            page.get_by_label('Pass placement').select_option('class')
            expect(code).to_contain_text('pass', timeout=30000)
            page.locator('.react-flow__node[data-id="' + passes[0]['id'] + '"]').click()
            page.keyboard.press('Delete')
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
            expect(page.get_by_role('alert').filter(has_text='PYTHON_CLASS_BODY_REQUIRED')).to_be_visible()
            page.keyboard.press('Control+z')
            expect(code).to_contain_text('pass', timeout=30000)
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
            page.keyboard.press('Control+Shift+z')
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
            page.keyboard.press('Control+z')
            expect(code).to_contain_text('pass', timeout=30000)
        page.keyboard.press('Control+s')
        page.reload(wait_until='networkidle')
        expect(code).to_contain_text('pass', timeout=30000)
        page.get_by_role('button', name='File', exact=True).click()
        page.get_by_role('button', name='Re-import source…', exact=True).click()
        review = page.locator('dialog')
        review.get_by_label('Imported file', exact=True).fill(file_name)
        review.get_by_label('Updated source', exact=True).fill(source)
        review.get_by_role('button', name='Compare source and graph').click()
        apply = review.get_by_role('button', name='Apply reviewed re-import')
        expect(apply).to_be_enabled(timeout=30000)
        apply.click()
        expect(code).to_contain_text('pass', timeout=30000)
        page.keyboard.press('Control+s')
        page.wait_for_function("expected => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + expected.id)).documents).flatMap(d => d.nodes).filter(n => n.data.kindId === 'source_pass').length === expected.count", arg={'id': project_id, 'count': expected_passes})
        if file_name == 'members.py':
            page.get_by_role('button', name='View', exact=True).click()
            page.get_by_role('button', name='Zoom to fit all', exact=True).click()
            page.evaluate("() => new Promise(resolve => { let stable=0, prior='', frames=0; const tick=()=>{ const next=document.querySelector('.react-flow__viewport')?.style.transform || ''; stable=next===prior?stable+1:0; prior=next; if(stable>=6 || ++frames>300) resolve(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })")
            page.locator('.react-flow__node[data-id="' + passes[0]['id'] + '"]').click()
            page.keyboard.press('Delete')
            definition = next(node for node in project['documents']['main-graph']['nodes'] if node['data'].get('kindId') == 'class_define')
            method = next(node for node in project['documents']['main-graph']['nodes'] if node['data'].get('kindId') == 'function_implement')
            page.locator('.react-flow__node[data-id="' + definition['id'] + '"] .react-flow__handle[data-handleid="exec_out"]').drag_to(page.locator('.react-flow__node[data-id="' + method['id'] + '"] .react-flow__handle[data-handleid="exec_in"]'))
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
            incoming = source.replace('Ordered', 'IncomingOrdered')
            for choice, expected_name in [('keep-graph', 'class Ordered'), ('use-source', 'class IncomingOrdered')]:
                page.get_by_role('button', name='File', exact=True).click()
                page.get_by_role('button', name='Re-import source…', exact=True).click()
                review = page.locator('dialog')
                review.get_by_label('Imported file', exact=True).fill(file_name)
                review.get_by_label('Updated source', exact=True).fill(incoming)
                review.get_by_role('button', name='Compare source and graph').click()
                expect(review.get_by_label('Resolve this file')).to_be_visible(timeout=30000)
                expect(review.get_by_role('button', name='Apply reviewed re-import')).to_be_disabled()
                review.get_by_label('Resolve this file').select_option(choice)
                review.get_by_role('button', name='Apply reviewed re-import').click()
                expect(code).to_contain_text(expected_name, timeout=30000)
            page.keyboard.press('Control+s')
            page.reload(wait_until='networkidle')
            expect(code).to_contain_text('class IncomingOrdered', timeout=30000)
        if file_name == 'members.py':
            # Actual menu creation is one history transaction, including visible suite defaults.
            baseline = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
            fn = baseline['functions'][0]
            method = next(node for node in baseline['documents']['main-graph']['nodes'] if node['data'].get('kindId') == 'function_implement' and node['data'].get('properties', {}).get('symbolId') == fn['id'])
            def fit_created():
                page.get_by_role('button', name='View', exact=True).click()
                page.get_by_role('button', name='Zoom to fit all', exact=True).click()
                page.evaluate("() => new Promise(resolve => { let stable=0, prior='', frames=0; const tick=()=>{ const next=document.querySelector('.react-flow__viewport')?.style.transform || ''; stable=next===prior?stable+1:0; prior=next; if(stable>=6 || ++frames>300) resolve(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })")
            fit_created()
            page.locator('.react-flow__node[data-id="' + method['id'] + '"]').dblclick()
            before_ids = [node['id'] for node in baseline['documents'][fn['id']]['nodes']]
            pane = page.locator('.react-flow__pane')
            empty_position = pane.evaluate("""pane => { const rect = pane.getBoundingClientRect(); for (let y=90; y<rect.height-60; y+=70) for (let x=90; x<rect.width-60; x+=70) if (document.elementFromPoint(rect.left+x, rect.top+y) === pane) return {x,y}; throw new Error('No uncovered canvas pane point'); }""")
            pane.click(button='right', position=empty_position)
            page.get_by_placeholder('Search nodes...').fill('Branch')
            page.get_by_role('button', name='Branch', exact=True).click()
            page.keyboard.press('Control+s')
            page.wait_for_function("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.length === args[2] + 2", arg=[project_id, fn['id'], len(before_ids)])
            created = page.evaluate("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]]", [project_id, fn['id']])
            added = [node for node in created['nodes'] if node['id'] not in before_ids]
            branch = next(node for node in added if node['data']['kindId'] == 'flow_branch')
            body_pass = next(node for node in added if node['data']['kindId'] == 'source_pass')
            assert branch['data']['properties']['sourceSuiteLanguage'] == 'python'
            assert any(edge['source'] == branch['id'] and edge['sourceHandle'] == 'true_exec' and edge['target'] == body_pass['id'] for edge in created['edges'])
            page.keyboard.press('Control+z')
            page.keyboard.press('Control+s')
            page.wait_for_function("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.length === args[2]", arg=[project_id, fn['id'], len(before_ids)])
            page.keyboard.press('Control+Shift+z')
            page.keyboard.press('Control+s')
            page.wait_for_function("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.length === args[2] + 2", arg=[project_id, fn['id'], len(before_ids)])
            fit_created()
            page.locator('.react-flow__node[data-id="' + body_pass['id'] + '"]').click()
            page.keyboard.press('Delete')
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
            expect(page.get_by_role('alert').filter(has_text='SOURCE_SUITE_REQUIRED')).to_be_visible()
            page.keyboard.press('Control+s')
            page.wait_for_function("args => !JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.some(node => node.id === args[2])", arg=[project_id, fn['id'], body_pass['id']])
            page.reload(wait_until='networkidle')
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
            page.evaluate("snapshot => localStorage.setItem('vvs_project_' + snapshot.projectId, JSON.stringify(snapshot))", {**baseline, 'documents': {**baseline['documents'], fn['id']: created}})
            page.reload(wait_until='networkidle')
            expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
        assert not errors, errors
        context.close()
        print('Explicit Pass lifecycle PASS: ' + language + '/' + file_name, flush=True)


def verify_return_forms(browser, base_url):
    for language, source, file_name in [
        ('javascript', 'function done() { return; }', 'endings.js'),
        ('python', 'def done():\n    return\n', 'endings.py'),
    ]:
        context = browser.new_context()
        page = context.new_page()
        errors = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.goto(base_url + '/', wait_until='networkidle')
        page.get_by_role('button', name='Import source…').first.click()
        dialog = page.locator('dialog')
        dialog.get_by_label('Language', exact=False).select_option(language)
        dialog.locator('input[type=file]:not([multiple])').set_input_files({'name': file_name, 'mimeType': 'text/plain', 'buffer': source.encode('utf-8')})
        dialog.get_by_role('button', name='Analyze source').click()
        candidate = dialog.get_by_role('button', name='Mapping candidate', exact=False)
        expect(candidate).to_be_visible(timeout=30000)
        candidate.click()
        dialog.get_by_label('Compilation unit').select_option('library')
        dialog.get_by_role('button', name='Build and validate preview').click()
        accept = dialog.get_by_role('button', name='Accept as new project')
        expect(accept).to_be_enabled(timeout=30000)
        accept.click()
        page.wait_for_url('**/editor?**', wait_until='networkidle')
        page.get_by_role('dialog').filter(has=page.locator('#graph-help-title')).get_by_role('button', name='Close', exact=True).click()
        code = page.locator('.cm-content').first
        expect(code).to_contain_text('return', timeout=30000)
        project = page.evaluate("lang => Object.keys(localStorage).filter(k => k.startsWith('vvs_project_')).map(k => JSON.parse(localStorage.getItem(k))).find(p => p.targetLanguage === lang && Object.values(p.documents).some(d => d.nodes.some(n => n.data.properties?.sourceReturnForm === 'bare')))", language)
        project_id = project['projectId']
        fn = project['functions'][0]
        define = next(node for node in project['documents']['main-graph']['nodes'] if node['data'].get('properties', {}).get('symbolId') == fn['id'])
        ret = next(node for node in project['documents'][fn['id']]['nodes'] if node['data'].get('kindId') == 'flow_return')

        def fit():
            page.get_by_role('button', name='View', exact=True).click()
            page.get_by_role('button', name='Zoom to fit all', exact=True).click()
            page.evaluate("() => new Promise(resolve => { let stable=0, prior='', frames=0; const tick=()=>{ const next=document.querySelector('.react-flow__viewport')?.style.transform || ''; stable=next===prior?stable+1:0; prior=next; if(stable>=6 || ++frames>300) resolve(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })")

        def select_return():
            fit()
            page.locator('.react-flow__node[data-id="' + ret['id'] + '"]').click()
            page.locator('summary').filter(has_text=re.compile('^Return$')).click()

        fit()
        page.locator('.react-flow__node[data-id="' + define['id'] + '"]').dblclick()
        select_return()
        mode = page.get_by_label('Return form', exact=False)
        blocked = page.get_by_role('alert').filter(has_text='Code generation blocked')
        mode.select_option('value')
        expect(blocked).to_be_visible(timeout=30000)
        expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled()
        page.keyboard.press('Control+s')
        page.wait_for_function("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.some(n => n.id === args[2] && n.data.properties.sourceReturnForm === 'value' && Object.keys(n.data.inlineValues).length === 0)", arg=[project_id, fn['id'], ret['id']])
        page.reload(wait_until='networkidle')
        expect(blocked).to_be_visible(timeout=30000)
        select_return()
        mode.select_option('bare')
        expect(blocked).not_to_be_visible(timeout=30000)
        page.keyboard.press('Control+z')
        expect(blocked).to_be_visible(timeout=30000)
        page.keyboard.press('Control+Shift+z')
        expect(blocked).not_to_be_visible(timeout=30000)
        mode.select_option('value')
        field = page.get_by_role('textbox', name=re.compile('^Value for '))
        field.fill('edited')
        expect(code).to_contain_text('edited', timeout=30000)
        expect(blocked).not_to_be_visible(timeout=30000)
        mode.select_option('bare')
        expect(page.get_by_role('alert').filter(has_text='Clear the return value')).to_be_visible(timeout=30000)
        expect(mode).to_have_value('value')
        expect(code).to_contain_text('edited')
        page.get_by_role('button', name='Clear return value', exact=True).click()
        expect(blocked).to_be_visible(timeout=30000)
        mode.select_option('bare')
        expect(blocked).not_to_be_visible(timeout=30000)
        mode.select_option('value')
        field.fill('edited')
        page.keyboard.press('Control+s')
        page.wait_for_function("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.some(n => n.id === args[2] && Object.values(n.data.inlineValues).includes('edited'))", arg=[project_id, fn['id'], ret['id']])
        page.reload(wait_until='networkidle')
        expect(code).to_contain_text('edited', timeout=30000)
        incoming = 'function done() { return 8; }' if language == 'javascript' else 'def done():\n    return 8\n'
        for choice, expected in [('keep-graph', 'edited'), ('use-source', 'return 8')]:
            page.get_by_role('button', name='File', exact=True).click()
            page.get_by_role('button', name='Re-import source…', exact=True).click()
            review = page.locator('dialog')
            review.get_by_label('Imported file', exact=True).fill(file_name)
            review.get_by_label('Updated source', exact=True).fill(incoming)
            review.get_by_role('button', name='Compare source and graph').click()
            expect(review.get_by_label('Resolve this file')).to_be_visible(timeout=30000)
            review.get_by_label('Resolve this file').select_option(choice)
            review.get_by_role('button', name='Apply reviewed re-import').click()
            expect(code).to_contain_text(expected, timeout=30000)
        assert not errors, errors
        context.close()
        print('Return form lifecycle PASS: ' + language, flush=True)


def verify_python_creation(browser, base_url):
    context = browser.new_context()
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base_url + '/', wait_until='networkidle')
    page.get_by_role('button', name=re.compile(r'^New blank(?: project)?$')).first.click()
    page.wait_for_url('**/editor?**', wait_until='networkidle')
    page.get_by_role('dialog').filter(has=page.locator('#graph-help-title')).get_by_role('button', name='Close', exact=True).click()
    code = page.locator('.cm-content').first
    expect(code).to_contain_text('class Untitled', timeout=30000)
    expect(code).to_contain_text('pass', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("() => Object.keys(localStorage).some(key => key.startsWith('vvs_project_') && JSON.parse(localStorage.getItem(key)).projectDetails.moduleName === 'Untitled')")
    baseline = page.evaluate("() => Object.keys(localStorage).filter(key => key.startsWith('vvs_project_')).map(key => JSON.parse(localStorage.getItem(key))).find(project => project.projectDetails.moduleName === 'Untitled')")
    project_id = baseline['projectId']
    home_id = next(iter(baseline['documents']))
    first_pass = next(node for node in baseline['documents'][home_id]['nodes'] if node['data']['kindId'] == 'source_pass')
    page.get_by_role('button', name='New class', exact=True).click()
    page.get_by_placeholder('Class name', exact=True).fill('Added')
    page.get_by_placeholder('Class name', exact=True).press('Enter')
    expect(code).to_contain_text('class Added', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+z')
    expect(code).not_to_contain_text('class Added', timeout=30000)
    page.keyboard.press('Control+Shift+z')
    expect(code).to_contain_text('class Added', timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).classes.some(cls => cls.name === 'Added')", arg=project_id)
    current = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
    assert sum(node['data']['kindId'] == 'source_pass' for doc in current['documents'].values() for node in doc['nodes']) == 3
    page.reload(wait_until='networkidle')
    expect(code).to_contain_text('class Added', timeout=30000)
    page.get_by_role('button', name='New function', exact=True).click()
    page.get_by_placeholder('Function name', exact=True).fill('created_method')
    page.get_by_placeholder('Function name', exact=True).press('Enter')
    page.get_by_role('button', name='Missing Define', exact=True).click()
    expect(code).to_contain_text('def created_method(', timeout=30000)
    page.keyboard.press('Control+z')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    expect(page.get_by_role('button', name='Missing Define', exact=True)).to_be_visible(timeout=30000)
    page.keyboard.press('Control+Shift+z')
    expect(code).to_contain_text('def created_method(', timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("id => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + id)).documents).some(doc => doc.nodes.some(node => node.data.properties?.sourceFunctionDefinitionVersion === 1))", arg=project_id)
    current = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
    fn = next(fn for fn in current['functions'] if fn['name'] == 'created_method')
    body_id = fn['overloads'][0].get('graphTabId', fn['id'])
    body_pass = next(node for node in current['documents'][body_id]['nodes'] if node['data']['kindId'] == 'source_pass')
    # Change language through actual graph settings while the owned body is active.
    page.evaluate("() => window.dispatchEvent(new CustomEvent('vvs:open-settings', {detail:{section:'project'}}))")
    settings = page.get_by_role('dialog').filter(has=page.locator('#settings-title'))
    language_field = settings.locator('label').filter(has_text='Generated language').locator('..')
    language_field.get_by_role('button', name='Python', exact=True).click()
    settings.get_by_role('option', name='JavaScript', exact=True).click()
    settings.get_by_role('button', name='Close settings', exact=True).click()
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    host_id = next(tab_id for tab_id, doc in current['documents'].items() if any(node['data']['kindId'] == 'function_implement' and node['data']['properties'].get('symbolId') == fn['id'] for node in doc['nodes']))
    page.wait_for_function("args => { const docs=JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents; return docs[args[1]].metadata.targetLanguage==='javascript' && docs[args[2]].metadata.targetLanguage==='javascript'; }", arg=[project_id, host_id, body_id])
    retargeted = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
    authored_nodes = lambda doc: [{key: value for key, value in node.items() if key not in ('selected', 'dragging')} for node in doc['nodes']]
    assert authored_nodes(retargeted['documents'][body_id]) == authored_nodes(current['documents'][body_id])
    page.keyboard.press('Control+z')
    expect(code).to_contain_text('def created_method(', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+Shift+z')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].metadata.targetLanguage==='javascript'", arg=[project_id, body_id])
    page.reload(wait_until='networkidle')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.evaluate("() => window.dispatchEvent(new CustomEvent('vvs:open-settings', {detail:{section:'project'}}))")
    settings.get_by_role('button', name='Reset to defaults', exact=True).click()
    settings.get_by_role('button', name='Close settings', exact=True).click()
    expect(code).to_contain_text('def created_method(', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("args => { const docs=JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents; return !docs[args[1]].metadata.targetLanguage && !docs[args[2]].metadata.targetLanguage; }", arg=[project_id, host_id, body_id])
    # Project defaults are one history transaction, including inherited body contexts.
    page.evaluate("() => window.dispatchEvent(new CustomEvent('vvs:open-settings', {detail:{section:'project'}}))")
    default_language = settings.locator('label').filter(has_text=re.compile(r'^Default language$')).locator('..')
    default_language.get_by_role('button', name='Python', exact=True).click()
    settings.get_by_role('option', name='JavaScript', exact=True).click()
    settings.get_by_role('button', name='Close settings', exact=True).click()
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("args => { const p=JSON.parse(localStorage.getItem('vvs_project_' + args[0])); return p.targetLanguage==='javascript' && !p.documents[args[1]].metadata.targetLanguage; }", arg=[project_id, body_id])
    page.keyboard.press('Control+z')
    expect(code).to_contain_text('def created_method(', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+Shift+z')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).targetLanguage==='javascript'", arg=project_id)
    page.reload(wait_until='networkidle')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.evaluate("() => window.dispatchEvent(new CustomEvent('vvs:open-settings', {detail:{section:'project'}}))")
    default_language.get_by_role('button', name='JavaScript', exact=True).click()
    settings.get_by_role('option', name='Python', exact=True).click()
    settings.get_by_role('button', name='Close settings', exact=True).click()
    expect(code).to_contain_text('def created_method(', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).targetLanguage==='python'", arg=project_id)
    prior_extension = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).targetFileExtensions.python ?? null", project_id)
    page.evaluate("() => window.dispatchEvent(new CustomEvent('vvs:open-settings', {detail:{section:'project'}}))")
    extension_field = settings.locator('label').filter(has_text=re.compile(r'^Default file extension$')).locator('..')
    extension_field.get_by_role('button', name='.' + (prior_extension or 'py'), exact=True).click()
    settings.get_by_role('option', name='.pyi', exact=True).click()
    settings.get_by_role('button', name='Close settings', exact=True).click()
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).targetFileExtensions.python==='pyi'", arg=project_id)
    page.keyboard.press('Control+z')
    page.keyboard.press('Control+s')
    page.wait_for_function("args => (JSON.parse(localStorage.getItem('vvs_project_' + args[0])).targetFileExtensions.python ?? null)===args[1]", arg=[project_id, prior_extension])
    page.keyboard.press('Control+Shift+z')
    page.keyboard.press('Control+s')
    page.wait_for_function("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).targetFileExtensions.python==='pyi'", arg=project_id)
    page.keyboard.press('Control+z')
    expect(code).to_contain_text('def created_method(', timeout=30000)
    # Actual hosted agent API obeys its existing UI write gate and shared transaction.
    page.get_by_role('button', name='Agent', exact=True).click()
    page.get_by_role('checkbox', name=re.compile('Allow agent writes')).check()
    page.get_by_role('button', name='Close agent', exact=True).click()
    page.evaluate("() => window.vvs.agent.callTool('set_codegen_settings', {scope:'project',target_language:'rust'})")
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+z')
    expect(code).to_contain_text('def created_method(', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+Shift+z')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("id => JSON.parse(localStorage.getItem('vvs_project_' + id)).targetLanguage==='rust'", arg=project_id)
    page.reload(wait_until='networkidle')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.evaluate("() => window.vvs.agent.callTool('set_codegen_settings', {scope:'project',target_language:'python'})")
    expect(code).to_contain_text('def created_method(', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.evaluate("args => window.vvs.agent.callTool('set_codegen_settings', {scope:'graph',tab_id:args,target_language:'rust'})", body_id)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("args => { const docs=JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents; return docs[args[1]].metadata.targetLanguage==='rust' && docs[args[2]].metadata.targetLanguage==='rust'; }", arg=[project_id, host_id, body_id])
    page.evaluate("args => window.vvs.agent.callTool('set_codegen_settings', {scope:'graph',tab_id:args,target_language:'python'})", body_id)
    expect(code).to_contain_text('def created_method(', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].metadata.targetLanguage==='python'", arg=[project_id, body_id])
    current = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
    removed = {**current, 'documents': {key: value for key, value in current['documents'].items() if key != body_id}}
    page.evaluate("snapshot => localStorage.setItem('vvs_project_' + snapshot.projectId, JSON.stringify(snapshot))", removed)
    page.reload(wait_until='networkidle')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("args => { const body = JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]]; return !body || body.nodes.length === 0; }", arg=[project_id, body_id])
    assert not page.evaluate("args => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents).some(doc => doc.nodes.some(node => node.id === args[1]))", [project_id, body_pass['id']])
    page.evaluate("snapshot => localStorage.setItem('vvs_project_' + snapshot.projectId, JSON.stringify(snapshot))", current)
    page.reload(wait_until='networkidle')
    expect(code).to_contain_text('def created_method(', timeout=30000)
    # Return to the actual host before deleting its Start body.
    # Saved current tab is the function body; select the project output graph through the existing tree.
    page.evaluate("snapshot => { snapshot.activeGraphTab = Object.keys(snapshot.documents).find(id => snapshot.documents[id].nodes.some(node => node.data.kindId === 'class_define')); localStorage.setItem('vvs_project_' + snapshot.projectId, JSON.stringify(snapshot)); }", current)
    page.reload(wait_until='networkidle')
    page.get_by_role('button', name='View', exact=True).click()
    page.get_by_role('button', name='Zoom to fit all', exact=True).click()
    page.evaluate("() => new Promise(resolve => { let stable=0, prior='', frames=0; const tick=()=>{ const next=document.querySelector('.react-flow__viewport')?.style.transform || ''; stable=next===prior?stable+1:0; prior=next; if(stable>=6 || ++frames>300) resolve(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); })")
    page.locator('.react-flow__node[data-id="' + first_pass['id'] + '"]').click()
    page.keyboard.press('Delete')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("args => !JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.some(node => node.id === args[2])", arg=[project_id, home_id, first_pass['id']])
    page.reload(wait_until='networkidle')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    assert not page.evaluate("args => JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.some(node => node.id === args[2])", [project_id, home_id, first_pass['id']])
    page.evaluate("snapshot => localStorage.setItem('vvs_project_' + snapshot.projectId, JSON.stringify(snapshot))", current)
    page.reload(wait_until='networkidle')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    assert not errors, errors
    context.close()
    print('Current Python creation lifecycle PASS: blank/Start/class/Define/body/history/deletion/reload', flush=True)

def verify_gdscript_creation(browser, base_url):
    context = browser.new_context()
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.goto(base_url + '/', wait_until='networkidle')
    page.get_by_role('button', name=re.compile(r'^New blank(?: project)?$')).first.click()
    page.wait_for_url('**/editor?**', wait_until='networkidle')
    page.get_by_role('dialog').filter(has=page.locator('#graph-help-title')).get_by_role('button', name='Close', exact=True).click()
    page.keyboard.press('Control+s')
    page.wait_for_function("() => Object.keys(localStorage).some(k => k.startsWith('vvs_project_'))")
    baseline = page.evaluate("() => Object.keys(localStorage).filter(k => k.startsWith('vvs_project_')).map(k => JSON.parse(localStorage.getItem(k)))[0]")
    project_id = baseline['projectId']
    fixture = json.loads((Path(__file__).resolve().parents[3] / 'scratch/native-source-graphs/gdscript-context-inner-handler.vvs.json').read_text(encoding='utf-8'))
    fixture['projectId'] = project_id
    editor_url = page.url
    page.goto(base_url + '/', wait_until='networkidle')
    page.evaluate("p => { localStorage.setItem('vvs_project_' + p.projectId, JSON.stringify(p)); sessionStorage.removeItem('vvs_draft_' + p.projectId); }", fixture)
    page.goto(editor_url, wait_until='networkidle')
    code = page.locator('.cm-content').first
    expect(code).to_contain_text('class Probe:', timeout=30000)
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_enabled(timeout=30000)
    home_id = fixture['activeGraphTab']
    owner = next(n for n in fixture['documents'][home_id]['nodes'] if n['data']['kindId'] == 'class_define')
    page.locator('.react-flow__node[data-id="' + owner['id'] + '"]').click()
    page.locator('#gdscriptClassContext').click()
    page.get_by_role('option', name='script', exact=True).click()
    expect(code).to_contain_text('class_name Probe', timeout=30000)
    expect(code).to_contain_text('func on_start() -> void:\n    pass', timeout=30000)
    page.locator('.react-flow__node[data-id="' + owner['id'] + '"]').click()
    page.keyboard.press('Control+z')
    expect(code).to_contain_text('class Probe:', timeout=30000)
    page.keyboard.press('Control+Shift+z')
    expect(code).to_contain_text('class_name Probe', timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("id => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + id)).documents).flatMap(d => d.nodes).some(n => n.data.properties?.gdscriptClassContext === 'script')", arg=project_id)
    page.reload(wait_until='networkidle')
    expect(code).to_contain_text('class_name Probe', timeout=30000)
    page.get_by_role('button', name='New function', exact=True).click()
    page.get_by_placeholder('Function name', exact=True).fill('created_gd_method')
    page.get_by_placeholder('Function name', exact=True).press('Enter')
    page.get_by_role('button', name='Missing Define', exact=True).click()
    expect(code).to_contain_text('func created_gd_method(', timeout=30000)
    expect(page.locator('.react-flow__node').filter(has_text='Pass').first).to_be_visible(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("id => Object.values(JSON.parse(localStorage.getItem('vvs_project_' + id)).documents).some(d => d.nodes.some(n => n.data.properties?.sourceFunctionDefinitionVersion === 1))", arg=project_id)
    current = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
    fn = next(f for f in current['functions'] if f['name'] == 'created_gd_method')
    body_id = fn['overloads'][0].get('graphTabId', fn['id'])
    body_pass = next(n for n in current['documents'][body_id]['nodes'] if n['data']['kindId'] == 'source_pass')
    page.locator('.react-flow__node[data-id="' + body_pass['id'] + '"]').click()
    page.keyboard.press('Delete')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    page.keyboard.press('Control+s')
    page.wait_for_function("args => !JSON.parse(localStorage.getItem('vvs_project_' + args[0])).documents[args[1]].nodes.some(n => n.data.kindId === 'source_pass')", arg=[project_id, body_id])
    page.reload(wait_until='networkidle')
    expect(page.get_by_role('button', name='Copy code', exact=True)).to_be_disabled(timeout=30000)
    saved = page.evaluate("id => JSON.parse(localStorage.getItem('vvs_project_' + id))", project_id)
    assert not any(n['data']['kindId'] == 'source_pass' for n in saved['documents'][body_id]['nodes'])
    assert not errors, errors
    print('GDScript class context edit/history/reload, native function creation and deleted-body reload pass', flush=True)
    context.close()
