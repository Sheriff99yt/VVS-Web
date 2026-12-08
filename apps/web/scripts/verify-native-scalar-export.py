"""Focused native lifecycle acceptance against the /VVS-Web static artifact."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit
import sys
from playwright.sync_api import sync_playwright
from source_import_csharp_branch_checks import verify_csharp_branches
from source_import_native_scalar_checks import verify_native_scalar_imports
from source_import_binding_group_checks import verify_binding_groups, verify_class_pass, verify_gdscript_creation
from source_import_native_runtime_checks import verify_native_runtime_imports
from source_import_native_local_checks import verify_native_local_imports
from source_import_native_group_checks import verify_native_group_imports
from source_import_native_inference_checks import verify_native_inference_edits
from source_import_native_control_checks import verify_native_control_imports
from source_import_binding_write_checks import verify_binding_write_imports
from source_import_direct_call_checks import verify_direct_call_imports
from source_import_unit_invocation_checks import verify_unit_invocation_imports

root = Path(__file__).resolve().parents[1] / 'out'
class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass
    def do_GET(self):
        if not self.path.startswith('/VVS-Web/'):
            self.send_error(404)
            return
        self.path = self.path[len('/VVS-Web'):]
        parts = urlsplit(self.path)
        if (root / (parts.path.lstrip('/') + '.html')).is_file():
            self.path = parts.path + '.html' + ('?' + parts.query if parts.query else '')
        super().do_GET()

server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(root)))
thread = Thread(target=server.serve_forever, daemon=True)
thread.start()
try:
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        verify = verify_unit_invocation_imports if '--unit-invocations-only' in sys.argv else verify_direct_call_imports if '--direct-calls-only' in sys.argv else verify_binding_write_imports if '--binding-writes-only' in sys.argv else verify_native_control_imports if '--native-controls-only' in sys.argv else verify_csharp_branches if '--csharp-branches-only' in sys.argv else verify_gdscript_creation if '--gdscript-creation-only' in sys.argv else verify_class_pass if '--class-pass-only' in sys.argv else verify_binding_groups if '--binding-groups-only' in sys.argv else verify_native_inference_edits if '--inference-only' in sys.argv else verify_native_group_imports if '--groups-only' in sys.argv else verify_native_local_imports if '--locals-only' in sys.argv else verify_native_runtime_imports if '--runtime-only' in sys.argv else partial(verify_native_scalar_imports, include_runtime='--scalar-only' not in sys.argv)
        verify(browser, 'http://127.0.0.1:' + str(server.server_port) + '/VVS-Web')
        browser.close()
finally:
    server.shutdown()
    server.server_close()
    thread.join()
