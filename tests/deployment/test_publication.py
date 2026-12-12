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
def nth_call_fails(kind):
    counter = root / f'{kind}.count'
    calls = int(counter.read_text()) + 1 if counter.exists() else 1
    counter.write_text(str(calls))
    return str(calls) in os.environ.get(f'FAKE_{kind.upper()}_FAIL_ON', '').split(',')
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
    if nth_call_fails('cp'): sys.exit('upload failed: simulated S3 error')
    (root / 'manifest.json').write_bytes(pathlib.Path(a[2]).read_bytes())
elif a[:2] == ['cloudfront', 'create-invalidation']:
    if nth_call_fails('invalidation'): sys.exit('An error occurred (AccessDenied) when calling the CreateInvalidation operation')
elif a[:2] == ['s3', 'presign']: print('https://signed.example/runtime.js')
elif a[0] != 's3api': raise AssertionError(a)
'''

# Each phase (--release-only before promotion, channel after) can fail or be
# interrupted independently.
VERIFIER = '''#!/usr/bin/env python3
import json, os, pathlib, signal, sys
phase = 'release' if '--release-only' in sys.argv else 'channel'
with open(pathlib.Path(os.environ['FAKE_STORE'], 'verifier.jsonl'), 'a') as log: log.write(json.dumps(sys.argv[1:]) + '\\n')
if os.environ.get('FAKE_VERIFY_SIGNAL_PHASE') == phase: os.kill(os.getppid(), signal.SIGTERM)
sys.exit(int(os.environ.get(f'FAKE_VERIFY_{phase.upper()}_STATUS', '0')))
'''
RELEASE_SHA = 'a' * 40
OLD_SHA = 'c' * 40
PREVIOUS = json.dumps({'channel': 'staging', 'version': OLD_SHA, 'runtimeUrl': f'https://runtime.example/releases/{OLD_SHA}/index.js'}) + '\n'


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.runtime = self.root / 'runtime.js'
        self.runtime.write_text('export const version = 1;')
        self.digest = hashlib.sha256(self.runtime.read_bytes()).hexdigest()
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
                    'RUNTIME_VERIFIER': str(self.root / 'verifier'),
                    'GITHUB_STEP_SUMMARY': str(self.root / 'summary.md'), 'GITHUB_OUTPUT': str(self.root / 'output.txt'),
                    'PROMOTE_ONLY': 'false', 'SKIP_DELIVERY_VERIFICATION': 'false'}

    def publish(self):
        return subprocess.run(['bash', str(ROOT / 'scripts/deploy-runtime-aws.sh')],
                              cwd=ROOT, env=self.env, capture_output=True, text=True)

    def read(self, name):
        file = self.root / name
        return file.read_text() if file.exists() else ''

    def verifier_calls(self):
        return [json.loads(line) for line in self.read('verifier.jsonl').splitlines()]

    def manifest(self):
        return json.loads(self.read('manifest.json'))

    def outputs(self):
        return dict(line.split('=', 1) for line in self.read('output.txt').splitlines())

    def manifest_writes(self):
        return sum(line.startswith('s3 cp') for line in self.read('aws.log').splitlines())

    def assertFailed(self, result, *messages, code=1):
        self.assertEqual(result.returncode, code, result.stdout + result.stderr)
        for message in messages:
            self.assertIn(message, result.stderr + self.read('summary.md'))

    def test_publishes_exact_tested_bytes_and_allows_identical_retry(self):
        for _ in range(2):
            result = self.publish()
            self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / 'release.js').read_bytes(), self.runtime.read_bytes())
        self.assertEqual(self.manifest()['runtimeUrl'], 'https://runtime.example/releases/test-sha/index.js')

    def test_different_bytes_cannot_replace_release_or_promote(self):
        (self.root / 'release.js').write_text('existing immutable release')
        result = self.publish()
        self.assertFailed(result, 'different bytes', 'FAILED: release exists with different bytes')
        self.assertEqual((self.root / 'release.js').read_text(), 'existing immutable release')
        self.assertFalse((self.root / 'manifest.json').exists())

    def test_upload_failure_does_not_promote_missing_release(self):
        self.env['DENY_UPLOAD'] = 'true'
        self.assertNotEqual(self.publish().returncode, 0)
        self.assertFalse((self.root / 'manifest.json').exists())

    def test_stale_automatic_run_cannot_promote_or_trigger_smoke(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env['MAIN_SHA'] = 'newer-sha'
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn('Skipping stale', result.stdout)
        self.assertEqual(self.read('manifest.json'), PREVIOUS)
        self.assertEqual(self.outputs(), {'promoted': 'false', 'previous_version': ''})

    def test_explicit_manual_rollback_can_promote_checked_out_old_release(self):
        self.env.update(MAIN_SHA='newer-sha', REQUIRE_MAIN_HEAD='false')
        self.assertEqual(self.publish().returncode, 0)
        self.assertTrue((self.root / 'manifest.json').exists())

    def test_source_version_mismatch_is_rejected(self):
        self.env['VERSION'] = 'unrelated-sha'
        self.assertFailed(self.publish(), 'FAILED: VERSION is not the checked-out commit')
        self.assertFalse((self.root / 'release.js').exists())

    def test_missing_public_origin_cannot_publish_an_unusable_manifest(self):
        self.env['FEETBAG_RUNTIME_BASE_URL'] = ''
        self.assertFailed(self.publish(), 'HTTPS CloudFront origin', 'FAILED: no HTTPS base URL')
        self.assertFalse((self.root / 'aws.log').exists())

    def test_invalid_channel_is_rejected_before_any_aws_call(self):
        for channel in ['../prod', 'Prod', '-x', 'a b']:
            with self.subTest(channel):
                self.env['CHANNEL'] = channel
                self.assertFailed(self.publish(), 'CHANNEL must match')
                self.assertFalse((self.root / 'aws.log').exists())

    def test_verifies_release_before_and_channel_after_promotion(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        tail = ['--expected-sha256', self.digest, '--retries', '5', '--retry-delay', '6']
        self.assertEqual(self.verifier_calls(), [['https://runtime.example', 'test-sha', '--release-only', *tail],
                                                 ['https://runtime.example', 'test-sha', 'staging', *tail]])
        summary = self.read('summary.md')
        for text in ['`staging`', '`test-sha`', self.digest, '| publish |', '| passed (release and channel) |']:
            self.assertIn(text, summary)
        self.assertIn(self.digest, result.stdout)
        self.assertEqual(self.outputs(), {'promoted': 'true', 'previous_version': OLD_SHA})

    def test_failed_release_check_leaves_channel_untouched(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env['FAKE_VERIFY_RELEASE_STATUS'] = '1'
        self.assertFailed(self.publish(), 'before promotion. Channel unchanged', 'FAILED: release check before promotion')
        self.assertEqual(self.read('manifest.json'), PREVIOUS)
        self.assertEqual(self.manifest_writes(), 0)
        self.assertEqual(len(self.verifier_calls()), 1)
        self.assertEqual(self.outputs()['promoted'], 'false')

    def test_failed_channel_check_restores_previous_manifest(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env['FAKE_VERIFY_CHANNEL_STATUS'] = '1'
        self.assertFailed(self.publish(), f'Restored the previous manifest ({OLD_SHA})',
                          f'FAILED (channel verification failed); restored previous manifest `{OLD_SHA}`')
        self.assertEqual(self.read('manifest.json'), PREVIOUS)
        self.assertEqual(self.manifest_writes(), 2)
        self.assertEqual((self.root / 'release.js').read_bytes(), self.runtime.read_bytes())
        self.assertEqual(self.outputs()['promoted'], 'false')

    def test_failed_channel_check_without_previous_manifest_is_reported(self):
        self.env['FAKE_VERIFY_CHANNEL_STATUS'] = '1'
        self.assertFailed(self.publish(), 'no previous manifest to restore', 'may still point at unverified release test-sha')
        self.assertEqual(self.manifest()['version'], 'test-sha')

    def test_failed_channel_check_on_same_version_does_not_claim_restoration(self):
        (self.root / 'manifest.json').write_text(json.dumps({'channel': 'staging', 'version': 'test-sha', 'runtimeUrl': 'x'}))
        self.env['FAKE_VERIFY_CHANNEL_STATUS'] = '1'
        result = self.publish()
        self.assertFailed(result, 'already pointed at test-sha', 'Promote a known-good SHA',
                          'previous manifest was this same version, channel remains on this unverified release')
        self.assertNotIn('Restored', result.stderr)
        self.assertEqual(self.manifest_writes(), 1)
        self.assertEqual(self.outputs(), {'promoted': 'false', 'previous_version': ''})

    def test_failed_invalidation_after_promotion_write_restores_without_channel_check(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env.update(CLOUDFRONT_DISTRIBUTION_ID='E123', FAKE_INVALIDATION_FAIL_ON='1')
        self.assertFailed(self.publish(), 'manifest written but CloudFront invalidation failed', f'restored previous manifest `{OLD_SHA}`')
        self.assertEqual(self.read('manifest.json'), PREVIOUS)
        self.assertEqual([call[2] for call in self.verifier_calls()], ['--release-only'])

    def test_failed_promotion_write_restores_previous_manifest(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env['FAKE_CP_FAIL_ON'] = '1'
        self.assertFailed(self.publish(), 'PROMOTION FAILED (manifest write failed). Restored the previous manifest')
        self.assertEqual(self.read('manifest.json'), PREVIOUS)

    def test_restore_with_failed_invalidation_is_reported_as_restored(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env.update(CLOUDFRONT_DISTRIBUTION_ID='E123', FAKE_INVALIDATION_FAIL_ON='2', FAKE_VERIFY_CHANNEL_STATUS='1')
        result = self.publish()
        self.assertFailed(result, 'but its CloudFront invalidation FAILED', 'restored previous manifest `' + OLD_SHA + '`, invalidation failed')
        self.assertNotIn('also FAILED', result.stderr)
        self.assertEqual(self.read('manifest.json'), PREVIOUS)

    def test_failed_restore_write_says_channel_is_unverified(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env.update(FAKE_CP_FAIL_ON='2', FAKE_VERIFY_CHANNEL_STATUS='1')
        self.assertFailed(self.publish(), 'restoring the previous manifest', 'also FAILED', 'restoring previous manifest FAILED')
        self.assertEqual(self.manifest()['version'], 'test-sha')

    def test_termination_during_channel_check_restores_previous_manifest(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env['FAKE_VERIFY_SIGNAL_PHASE'] = 'channel'
        self.assertFailed(self.publish(), 'PROMOTION FAILED (interrupted by SIGTERM). Restored the previous manifest', code=143)
        self.assertEqual(self.read('manifest.json'), PREVIOUS)
        self.assertEqual(self.outputs()['promoted'], 'false')

    def test_termination_before_promotion_leaves_channel_untouched(self):
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env['FAKE_VERIFY_SIGNAL_PHASE'] = 'release'
        self.assertFailed(self.publish(), 'Interrupted by SIGTERM before the channel manifest was written', code=143)
        self.assertEqual(self.manifest_writes(), 0)

    def test_unreadable_current_manifest_blocks_promotion(self):
        (self.root / 'manifest.json').write_text('{"version": "old-sha"}')
        self.env['MANIFEST_READ_ERROR'] = 'AccessDenied'
        self.assertFailed(self.publish(), 'restore point', 'FAILED: current manifest unreadable')
        self.assertEqual(self.manifest()['version'], 'old-sha')
        self.assertEqual(self.verifier_calls(), [])

    def test_promote_only_reuses_published_bytes_without_build_or_upload(self):
        (self.root / 'release.js').write_text('published release')
        (self.root / 'manifest.json').write_text(PREVIOUS)
        self.env.update(PROMOTE_ONLY='true', VERSION=RELEASE_SHA, CHANNEL='prod', MAIN_SHA='newer-sha')
        del self.env['RUNTIME_FILE']
        result = self.publish()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(self.manifest(), {'channel': 'prod', 'version': RELEASE_SHA,
                                           'runtimeUrl': f'https://runtime.example/releases/{RELEASE_SHA}/index.js'})
        digest = hashlib.sha256(b'published release').hexdigest()
        self.assertEqual([call[:5] for call in self.verifier_calls()],
                         [['https://runtime.example', RELEASE_SHA, '--release-only', '--expected-sha256', digest],
                          ['https://runtime.example', RELEASE_SHA, 'prod', '--expected-sha256', digest]])
        calls = self.read('aws.log')
        self.assertNotIn('put-object', calls)
        self.assertNotIn('create-bucket', calls)
        self.assertEqual((self.root / 'release.js').read_text(), 'published release')
        self.assertIn('| promote-only | passed (release and channel) |', self.read('summary.md'))
        self.assertEqual(self.outputs(), {'promoted': 'true', 'previous_version': OLD_SHA})

    def test_promote_only_missing_release_leaves_channel_untouched(self):
        (self.root / 'manifest.json').write_text('{"version": "old-sha"}')
        self.env.update(PROMOTE_ONLY='true', VERSION=RELEASE_SHA)
        self.assertFailed(self.publish(), 'missing or unreadable', 'FAILED: release missing or unreadable')
        self.assertEqual(self.manifest()['version'], 'old-sha')
        self.assertFalse((self.root / 'release.js').exists())
        self.assertEqual(self.verifier_calls(), [])

    def test_promote_only_requires_a_full_release_sha(self):
        self.env.update(PROMOTE_ONLY='true', VERSION='main')
        self.assertFailed(self.publish(), 'full git SHA')
        self.assertFalse((self.root / 'aws.log').exists())

    def test_presigned_and_explicitly_skipped_publication_do_not_verify(self):
        for overrides, notice in [({'PRESIGN_RUNTIME_URL': 'true'}, 'presigned'),
                                  ({'SKIP_DELIVERY_VERIFICATION': 'true'}, 'SKIP_DELIVERY_VERIFICATION')]:
            with self.subTest(notice):
                self.env.update({'PRESIGN_RUNTIME_URL': 'false', 'SKIP_DELIVERY_VERIFICATION': 'false', **overrides})
                result = self.publish()
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn(f'verification skipped: {notice}', result.stdout)
                self.assertEqual(self.verifier_calls(), [])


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
