"""Exercise the real publisher with a stateful AWS CLI double; never calls AWS."""
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import types
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]

AWS = '''#!/usr/bin/env python3
import json, os, pathlib, sys
a = sys.argv[1:]
while a[0] in ['--region', '--profile']: a = a[2:]
root = pathlib.Path(os.environ['FAKE_STORE'])
with open(root / 'aws.log', 'a') as log: log.write(' '.join(a) + '\\n')
def arg(name): return a[a.index(name)+1]
def stored(key): return root / ('manifest.json' if key.startswith('channels/') else 'release.js')
if a[:2] == ['sts', 'get-caller-identity']: print('123456789012')
elif a[:2] == ['s3api', 'put-object']:
    assert arg('--if-none-match') == '*'
    target = root / 'release.js'
    if target.exists() or os.environ.get('DENY_UPLOAD') == 'true': sys.exit(1)
    target.write_bytes(pathlib.Path(arg('--body')).read_bytes())
elif a[:2] == ['s3api', 'get-object']:
    source = stored(arg('--key'))
    if arg('--key').startswith('channels/') and os.environ.get('MANIFEST_READ_ERROR'):
        sys.exit(f"An error occurred ({os.environ['MANIFEST_READ_ERROR']}) when calling the GetObject operation")
    if not source.exists(): sys.exit('An error occurred (NoSuchKey) when calling the GetObject operation')
    pathlib.Path(a[-1]).write_bytes(source.read_bytes())
elif a[:2] == ['s3', 'cp']:
    assert '/channels/' in a[3], 'Release must use conditional put, never cp'
    (root / 'manifest.json').write_bytes(pathlib.Path(a[2]).read_bytes())
elif a[:2] == ['s3', 'presign']: print('https://signed.example/runtime.js')
elif a[0] != 's3api': raise AssertionError(a)
'''

VERIFIER = '''#!/usr/bin/env python3
import json, os, pathlib, sys
pathlib.Path(os.environ['FAKE_STORE'], 'verifier.json').write_text(json.dumps(sys.argv[1:]))
sys.exit(int(os.environ.get('FAKE_VERIFY_STATUS', '0')))
'''
RELEASE_SHA = 'a' * 40


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.runtime = self.root / 'runtime.js'
        self.runtime.write_text('export const version = 1;')
        for name, body in {
            'aws': AWS,
            'verifier': VERIFIER,
            'git': '#!/bin/sh\nif [ "$1" = rev-parse ]; then echo test-sha; else printf "%s\\trefs/heads/main\\n" "$MAIN_SHA"; fi\n',
            'bun': '#!/bin/sh\necho "Unexpected rebuild of tested artifact" >&2\nexit 99\n',
        }.items():
            file = self.root / name
            file.write_text(body)
            file.chmod(0o755)
        self.env = {**os.environ, 'PATH': f'{self.root}:{os.environ["PATH"]}',
                    'FAKE_STORE': str(self.root), 'RUNTIME_FILE': str(self.runtime),
                    'VERSION': 'test-sha', 'MAIN_SHA': 'test-sha', 'REQUIRE_MAIN_HEAD': 'true',
                    'CHANNEL': 'staging', 'PRESIGN_RUNTIME_URL': 'false',
                    'FEETBAG_RUNTIME_BASE_URL': 'https://runtime.example',
                    'AWS_PROFILE': '', 'CLOUDFRONT_DISTRIBUTION_ID': '',
                    'RUNTIME_VERIFIER': str(self.root / 'verifier'), 'GITHUB_STEP_SUMMARY': '',
                    'PROMOTE_ONLY': 'false', 'SKIP_DELIVERY_VERIFICATION': 'false'}

    def publish(self):
        return subprocess.run(['bash', str(ROOT / 'scripts/deploy-runtime-aws.sh')],
                              cwd=ROOT, env=self.env, capture_output=True, text=True)

    def verifier_args(self):
        file = self.root / 'verifier.json'
        return json.loads(file.read_text()) if file.exists() else None

    def manifest(self):
        return json.loads((self.root / 'manifest.json').read_text())

    def test_publishes_exact_tested_bytes_and_allows_identical_retry(self):
        for _ in range(2):
            result = self.publish()
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / 'release.js').read_bytes(), self.runtime.read_bytes())
        manifest = json.loads((self.root / 'manifest.json').read_text())
        self.assertEqual(manifest['runtimeUrl'], 'https://runtime.example/releases/test-sha/index.js')

    def test_different_bytes_cannot_replace_release_or_promote(self):
        (self.root / 'release.js').write_text('existing immutable release')
        result = self.publish()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('different bytes', result.stderr)
        self.assertEqual((self.root / 'release.js').read_text(), 'existing immutable release')
        self.assertFalse((self.root / 'manifest.json').exists())

    def test_upload_failure_does_not_promote_missing_release(self):
        self.env['DENY_UPLOAD'] = 'true'
        self.assertNotEqual(self.publish().returncode, 0)
        self.assertFalse((self.root / 'manifest.json').exists())

    def test_stale_automatic_run_cannot_promote(self):
        self.env['MAIN_SHA'] = 'newer-sha'
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Skipping stale', result.stdout)
        self.assertFalse((self.root / 'manifest.json').exists())

    def test_explicit_manual_rollback_can_promote_checked_out_old_release(self):
        self.env.update(MAIN_SHA='newer-sha', REQUIRE_MAIN_HEAD='false')
        self.assertEqual(self.publish().returncode, 0)
        self.assertTrue((self.root / 'manifest.json').exists())

    def test_source_version_mismatch_is_rejected(self):
        self.env['VERSION'] = 'unrelated-sha'
        self.assertNotEqual(self.publish().returncode, 0)
        self.assertFalse((self.root / 'release.js').exists())

    def test_missing_public_origin_cannot_publish_an_unusable_manifest(self):
        self.env['FEETBAG_RUNTIME_BASE_URL'] = ''
        result = self.publish()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('HTTPS CloudFront origin', result.stderr)
        self.assertFalse((self.root / 'manifest.json').exists())
        self.assertFalse((self.root / 'release.js').exists())

    def test_verifies_promoted_channel_against_tested_bytes(self):
        self.env['GITHUB_STEP_SUMMARY'] = str(self.root / 'summary.md')
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        digest = hashlib.sha256(self.runtime.read_bytes()).hexdigest()
        self.assertEqual(self.verifier_args(), ['https://runtime.example', 'test-sha', 'staging', '--expected-sha256', digest, '--retries', '5', '--retry-delay', '6'])
        summary = (self.root / 'summary.md').read_text()
        for text in ['`staging`', '`test-sha`', digest, '| publish |', '| passed |']:
            self.assertIn(text, summary)
        self.assertIn(digest, result.stdout)

    def test_failed_verification_restores_previous_manifest(self):
        previous = '{"channel": "staging", "version": "old-sha", "runtimeUrl": "https://runtime.example/releases/old-sha/index.js"}\n'
        (self.root / 'manifest.json').write_text(previous)
        self.env.update(FAKE_VERIFY_STATUS='1', GITHUB_STEP_SUMMARY=str(self.root / 'summary.md'))
        result = self.publish()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('Restored the previous manifest', result.stderr)
        self.assertEqual((self.root / 'manifest.json').read_text(), previous)
        self.assertEqual(sum('s3 cp' in line for line in (self.root / 'aws.log').read_text().splitlines()), 2)
        self.assertIn('FAILED; restored previous manifest', (self.root / 'summary.md').read_text())
        self.assertEqual((self.root / 'release.js').read_bytes(), self.runtime.read_bytes())

    def test_failed_verification_without_previous_manifest_is_reported(self):
        self.env['FAKE_VERIFY_STATUS'] = '1'
        result = self.publish()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('no previous manifest', result.stderr)
        self.assertEqual(self.manifest()['version'], 'test-sha')

    def test_unreadable_current_manifest_blocks_promotion(self):
        (self.root / 'manifest.json').write_text('{"version": "old-sha"}')
        self.env['MANIFEST_READ_ERROR'] = 'AccessDenied'
        result = self.publish()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('restore point', result.stderr)
        self.assertEqual(self.manifest()['version'], 'old-sha')
        self.assertIsNone(self.verifier_args())

    def test_promote_only_reuses_published_bytes_without_build_or_upload(self):
        (self.root / 'release.js').write_text('published release')
        self.env.update(PROMOTE_ONLY='true', VERSION=RELEASE_SHA, CHANNEL='prod', MAIN_SHA='newer-sha',
                        GITHUB_STEP_SUMMARY=str(self.root / 'summary.md'))
        del self.env['RUNTIME_FILE']
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.manifest(), {'channel': 'prod', 'version': RELEASE_SHA,
                                           'runtimeUrl': f'https://runtime.example/releases/{RELEASE_SHA}/index.js'})
        digest = hashlib.sha256(b'published release').hexdigest()
        self.assertEqual(self.verifier_args()[:5], ['https://runtime.example', RELEASE_SHA, 'prod', '--expected-sha256', digest])
        calls = (self.root / 'aws.log').read_text()
        self.assertNotIn('put-object', calls)
        self.assertNotIn('create-bucket', calls)
        self.assertEqual((self.root / 'release.js').read_text(), 'published release')
        self.assertIn('| promote-only | passed |', (self.root / 'summary.md').read_text())

    def test_promote_only_missing_release_leaves_channel_untouched(self):
        (self.root / 'manifest.json').write_text('{"version": "old-sha"}')
        self.env.update(PROMOTE_ONLY='true', VERSION=RELEASE_SHA)
        result = self.publish()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('missing or unreadable', result.stderr)
        self.assertEqual(self.manifest()['version'], 'old-sha')
        self.assertFalse((self.root / 'release.js').exists())
        self.assertIsNone(self.verifier_args())

    def test_promote_only_requires_a_full_release_sha(self):
        self.env.update(PROMOTE_ONLY='true', VERSION='main')
        result = self.publish()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('full git SHA', result.stderr)
        self.assertFalse((self.root / 'aws.log').exists())

    def test_presigned_and_explicitly_skipped_publication_do_not_verify(self):
        for overrides, notice in [({'PRESIGN_RUNTIME_URL': 'true'}, 'presigned'),
                                  ({'SKIP_DELIVERY_VERIFICATION': 'true'}, 'SKIP_DELIVERY_VERIFICATION')]:
            with self.subTest(notice):
                self.env.update({'PRESIGN_RUNTIME_URL': 'false', 'SKIP_DELIVERY_VERIFICATION': 'false', **overrides})
                result = self.publish()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f'verification skipped: {notice}', result.stdout)
                self.assertIsNone(self.verifier_args())


class ProxyTests(unittest.TestCase):
    def setUp(self):
        class MissingKey(Exception):
            pass
        self.missing = MissingKey
        self.s3 = types.SimpleNamespace(exceptions=types.SimpleNamespace(NoSuchKey=MissingKey))
        self.s3.get_object = lambda **_: {'Body': io.BytesIO(b'export {};'), 'ContentType': 'text/javascript; charset=utf-8'}
        with patch.dict(sys.modules, {'boto3': types.SimpleNamespace(client=lambda _: self.s3)}), patch.dict(os.environ, {'FEETBAG_RUNTIME_BUCKET': 'test', 'FEETBAG_ACCESS_TOKEN': ''}):
            spec = importlib.util.spec_from_file_location('proxy', ROOT / 'aws/runtime-proxy/lambda_function.py')
            self.proxy = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(self.proxy)

    def test_only_successful_runtime_responses_are_immutable(self):
        response = self.proxy.handler({'rawPath': '/releases/sha/index.js'}, None)
        self.assertEqual(response['statusCode'], 200)
        self.assertIn('immutable', response['headers']['cache-control'])
        self.assertNotIn('access-control-allow-origin', response['headers'])
        self.s3.get_object = lambda **_: {'Body': io.BytesIO(b'{}'), 'ContentType': 'application/json'}
        response = self.proxy.handler({'rawPath': '/channels/staging.json'}, None)
        self.assertEqual(response['headers']['cache-control'], 'no-store')

    def test_unauthorized_and_missing_objects_are_not_cached(self):
        self.proxy.ACCESS_TOKEN = 'secret'
        response = self.proxy.handler({'rawPath': '/releases/sha/index.js'}, None)
        self.assertEqual(response['statusCode'], 401)
        self.assertEqual(response['headers']['cache-control'], 'no-store')
        self.proxy.ACCESS_TOKEN = ''
        def missing(**_): raise self.missing()
        self.s3.get_object = missing
        for path in ['/releases/missing/index.js', '/not-allowed']:
            response = self.proxy.handler({'rawPath': path}, None)
            self.assertEqual(response['statusCode'], 404)
            self.assertEqual(response['headers']['cache-control'], 'no-store')


if __name__ == '__main__':
    unittest.main()
