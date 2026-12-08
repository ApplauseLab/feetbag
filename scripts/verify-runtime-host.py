#!/usr/bin/env python3
"""Read-only smoke check: python3 scripts/verify-runtime-host.py BASE_URL SHA [CHANNEL ...]."""
import hashlib
import json
import sys
import urllib.error
import urllib.request

base, version, *channels = sys.argv[1:]
channels = channels or ['staging', 'prod']
base = base.rstrip('/')
origin = 'https://feetbag-host-check.example'


def get(url, method='GET', extra=None):
    return urllib.request.urlopen(urllib.request.Request(
        url, method=method, headers={'Origin': origin, **(extra or {})}), timeout=30)


def cors(response):
    assert response.headers.get('access-control-allow-origin') in ('*', origin), 'Missing CORS'


hashes = []
for channel in channels:
    manifest_url = f'{base}/channels/{channel}.json'
    with get(manifest_url) as response:
        cors(response)
        assert response.headers.get('cache-control') == 'no-store', 'Manifest must not be cached'
        manifest = json.load(response)
    assert manifest['channel'] == channel
    assert manifest['version'] == version, manifest
    runtime_url = f'{base}/releases/{version}/index.js'
    assert manifest['runtimeUrl'] == runtime_url, 'Runtime must use the new origin'
    with get(runtime_url) as response:
        cors(response)
        assert 'immutable' in response.headers.get('cache-control', '')
        assert response.headers.get('content-type', '').startswith('text/javascript')
        hashes.append(hashlib.sha256(response.read()).hexdigest())
    with get(runtime_url, method='HEAD') as response:
        assert response.status == 200
        cors(response)
    with get(manifest_url, method='OPTIONS', extra={'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'content-type'}) as response:
        cors(response)
        assert 'GET' in response.headers.get('access-control-allow-methods', '')
    print(f'{channel}: manifest, runtime, CORS, HEAD, preflight and cache headers PASS')

assert len(set(hashes)) == 1, 'Channels differ in runtime bytes'
try:
    get(f'{base}/releases/nonexistent-host-check/index.js')
except urllib.error.HTTPError as error:
    assert error.code in (403, 404)
    assert 'immutable' not in error.headers.get('cache-control', '')
else:
    raise AssertionError('Missing runtime returned success')
print(f'Version: {version}; SHA256: {hashes[0]}; missing release correctly rejected')
