"""Run the read-only delivery verifier against an in-process fixture host."""
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import subprocess
import sys
import threading
import unittest

ROOT = Path(__file__).resolve().parents[2]
VERSION = 'b' * 40
RUNTIME = b'export function mountFeedbackWidget() {}'


class Host(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def reply(self, body):
        host = self.server.host
        host['requests'] += 1
        headers = {'cache-control': 'no-store'}
        status, data = 404, b''
        if self.path == '/channels/staging.json' and host['manifest'] is not None:
            manifest = host['manifest']() if callable(host['manifest']) else host['manifest']
            status, data = 200, json.dumps(manifest).encode()
            headers = {'content-type': 'application/json', 'cache-control': host['manifest_cache']}
        elif self.path == f'/releases/{VERSION}/index.js':
            status, data = 200, host['runtime']
            headers = {'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'public, max-age=31536000, immutable'}
        if host['cors']:
            headers['access-control-allow-origin'] = '*'
        self.send_response(status)
        # A truncated body announces more bytes than it sends, then the connection closes.
        length = len(data) + (100 if status == 200 and host['truncate'] else 0)
        for name, value in {**headers, 'content-length': str(length)}.items():
            self.send_header(name, value)
        self.end_headers()
        if body:
            self.wfile.write(data)

    def do_GET(self):
        self.reply(True)

    def do_HEAD(self):
        self.reply(False)

    def do_OPTIONS(self):
        self.send_response(204)
        if self.server.host['cors']:
            self.send_header('access-control-allow-origin', '*')
        self.send_header('access-control-allow-methods', 'GET, HEAD, OPTIONS')
        self.end_headers()


class VerifierTests(unittest.TestCase):
    def setUp(self):
        self.server = ThreadingHTTPServer(('127.0.0.1', 0), Host)
        self.base = f'http://127.0.0.1:{self.server.server_port}'
        self.server.host = {'requests': 0, 'cors': True, 'truncate': False, 'manifest_cache': 'no-store', 'runtime': RUNTIME, 'manifest': {
            'channel': 'staging', 'version': VERSION, 'runtimeUrl': f'{self.base}/releases/{VERSION}/index.js'}}
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def verify(self, *extra, target=('staging',), expected=hashlib.sha256(RUNTIME).hexdigest()):
        return subprocess.run([sys.executable, '-B', str(ROOT / 'scripts/verify-runtime-host.py'), self.base + '/',
                               VERSION, *target, '--expected-sha256', expected, *extra],
                              capture_output=True, text=True, timeout=60)

    def assertFails(self, reason, target=('staging',)):
        result = self.verify(target=target)
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertNotIn('Traceback', result.stderr)
        self.assertEqual(result.stderr.strip().splitlines(), [f'FAIL: {reason}'])

    def test_healthy_host_passes_with_expected_digest(self):
        result = self.verify()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('staging: manifest, runtime, CORS, HEAD, preflight and cache headers PASS', result.stdout)
        self.assertIn('missing release correctly rejected', result.stdout)

    def test_served_bytes_must_match_the_tested_artifact(self):
        self.server.host['runtime'] = b'export const tampered = true;'
        actual = hashlib.sha256(b'export const tampered = true;').hexdigest()
        reason = f'Runtime SHA-256 at {self.base}/releases/{VERSION}/index.js is {actual}, expected {hashlib.sha256(RUNTIME).hexdigest()}'
        self.assertFails(reason)
        self.assertFails(reason, target=('--release-only',))

    def test_missing_cors_fails(self):
        self.server.host['cors'] = False
        self.assertFails(f'Missing CORS header on {self.base}/channels/staging.json')

    def test_cached_manifest_fails(self):
        self.server.host['manifest_cache'] = 'max-age=60'
        self.assertFails(f'Manifest must be served with Cache-Control: no-store: {self.base}/channels/staging.json')

    def test_wrong_manifest_version_fails(self):
        self.server.host['manifest'] = {**self.server.host['manifest'], 'version': 'old-sha'}
        self.assertFails(f"staging manifest version is 'old-sha', expected '{VERSION}'")

    def test_release_only_checks_the_release_before_any_manifest_exists(self):
        self.server.host['manifest'] = None
        result = self.verify(target=('--release-only',))
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('release: ', result.stdout)
        self.assertIn('missing release correctly rejected', result.stdout)
        self.assertFails(f'GET {self.base}/channels/staging.json returned HTTP 404')

    def test_release_only_rejects_channels(self):
        result = self.verify(target=('staging', '--release-only'))
        self.assertEqual(result.returncode, 2)
        self.assertIn('--release-only does not take channels', result.stderr)

    def test_truncated_body_is_a_retried_failure_not_a_traceback(self):
        self.server.host['truncate'] = True
        result = self.verify('--retries', '1', '--retry-delay', '0')
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertNotIn('Traceback', result.stderr)
        self.assertIn('Attempt 1 failed: Reading', result.stderr)
        self.assertIn('FAIL: Reading', result.stderr)
        self.assertIn('IncompleteRead', result.stderr)

    def test_invalid_retry_arguments_are_rejected(self):
        for args in [('--retries', '-1'), ('--retries', 'x'), ('--retry-delay', '-1'), ('--retry-delay', 'nan')]:
            with self.subTest(args):
                result = self.verify(*args)
                self.assertEqual(result.returncode, 2, result.stdout)
                self.assertIn(f'error: argument {args[0]}', result.stderr)
                self.assertNotIn('PASS', result.stdout)

    def test_retries_cover_brief_propagation(self):
        current = self.server.host['manifest']
        stale = {**current, 'version': 'old-sha'}
        self.server.host['manifest'] = lambda: stale if self.server.host['requests'] <= 1 else current
        result = self.verify('--retries', '2', '--retry-delay', '0')
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Attempt 1 failed', result.stderr)


if __name__ == '__main__':
    unittest.main()
