#!/usr/bin/env python3
"""Read-only delivery check of hosted channel manifests and their immutable runtime.

python3 scripts/verify-runtime-host.py BASE_URL SHA [CHANNEL ...] [--expected-sha256 HEX]
"""
import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request

ORIGIN = 'https://feetbag-host-check.example'


class Failure(Exception):
    pass


def check(condition, reason):
    if not condition:
        raise Failure(reason)


def get(url, method='GET', extra=None):
    request = urllib.request.Request(url, method=method, headers={'Origin': ORIGIN, **(extra or {})})
    try:
        return urllib.request.urlopen(request, timeout=30)
    except urllib.error.HTTPError as error:
        raise Failure(f'{method} {url} returned HTTP {error.code}') from None
    except (urllib.error.URLError, OSError) as error:
        raise Failure(f'{method} {url} failed: {getattr(error, "reason", error)}') from None


def cors(response, url):
    check(response.headers.get('access-control-allow-origin') in ('*', ORIGIN), f'Missing CORS header on {url}')


def verify_channel(base, version, channel, expected):
    manifest_url = f'{base}/channels/{channel}.json'
    with get(manifest_url) as response:
        cors(response, manifest_url)
        check(response.headers.get('cache-control') == 'no-store', f'Manifest must be served with Cache-Control: no-store: {manifest_url}')
        try:
            manifest = json.load(response)
        except ValueError:
            raise Failure(f'Manifest is not JSON: {manifest_url}') from None
    check(isinstance(manifest, dict), f'Manifest is not a JSON object: {manifest_url}')
    check(manifest.get('channel') == channel, f'Manifest channel is {manifest.get("channel")!r}, expected {channel!r}')
    check(manifest.get('version') == version, f'{channel} manifest version is {manifest.get("version")!r}, expected {version!r}')
    runtime_url = f'{base}/releases/{version}/index.js'
    check(manifest.get('runtimeUrl') == runtime_url, f'{channel} manifest runtimeUrl is {manifest.get("runtimeUrl")!r}, expected {runtime_url!r}')
    with get(runtime_url) as response:
        cors(response, runtime_url)
        check('immutable' in response.headers.get('cache-control', ''), f'Runtime must use immutable caching: {runtime_url}')
        check(response.headers.get('content-type', '').startswith('text/javascript'), f'Runtime must use a text/javascript content type: {runtime_url}')
        digest = hashlib.sha256(response.read()).hexdigest()
    check(not expected or digest == expected, f'{channel} runtime SHA-256 is {digest}, expected {expected}')
    with get(runtime_url, method='HEAD') as response:
        check(response.status == 200, f'HEAD {runtime_url} returned HTTP {response.status}')
        cors(response, runtime_url)
    with get(manifest_url, method='OPTIONS', extra={'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'content-type'}) as response:
        cors(response, manifest_url)
        check('GET' in response.headers.get('access-control-allow-methods', ''), f'Preflight does not allow GET: {manifest_url}')
    print(f'{channel}: manifest, runtime, CORS, HEAD, preflight and cache headers PASS')
    return digest


def verify(base, version, channels, expected):
    hashes = [verify_channel(base, version, channel, expected) for channel in channels]
    check(len(set(hashes)) == 1, 'Channels differ in runtime bytes')
    missing_url = f'{base}/releases/nonexistent-host-check/index.js'
    try:
        urllib.request.urlopen(urllib.request.Request(missing_url, headers={'Origin': ORIGIN}), timeout=30)
    except urllib.error.HTTPError as error:
        check(error.code in (403, 404), f'Missing release returned HTTP {error.code}, expected 403 or 404')
        check('immutable' not in error.headers.get('cache-control', ''), 'Missing release response must not be cached as immutable')
    except (urllib.error.URLError, OSError) as error:
        raise Failure(f'GET {missing_url} failed: {getattr(error, "reason", error)}') from None
    else:
        raise Failure('Missing release returned success')
    print(f'Version: {version}; SHA256: {hashes[0]}; missing release correctly rejected')


def main():
    parser = argparse.ArgumentParser(description='Read-only check of a hosted Feetbag runtime.')
    parser.add_argument('base_url')
    parser.add_argument('version')
    parser.add_argument('channels', nargs='*', default=['staging', 'prod'])
    parser.add_argument('--expected-sha256', default='', help='SHA-256 the served runtime bytes must match')
    parser.add_argument('--retries', type=int, default=0, help='extra attempts to allow for propagation')
    parser.add_argument('--retry-delay', type=float, default=5, help='seconds between attempts')
    args = parser.parse_args()
    expected = args.expected_sha256.lower()
    for attempt in range(args.retries + 1):
        try:
            return verify(args.base_url.rstrip('/'), args.version, args.channels, expected)
        except Failure as failure:
            if attempt == args.retries:
                sys.exit(f'FAIL: {failure}')
            print(f'Attempt {attempt + 1} failed: {failure}; retrying in {args.retry_delay:g}s', file=sys.stderr)
            time.sleep(args.retry_delay)


if __name__ == '__main__':
    main()
