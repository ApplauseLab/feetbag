#!/usr/bin/env python3
"""Read-only delivery check of hosted channel manifests and their immutable runtime.

python3 scripts/verify-runtime-host.py BASE_URL SHA [CHANNEL ...] [--expected-sha256 HEX]
python3 scripts/verify-runtime-host.py BASE_URL SHA --release-only [--expected-sha256 HEX]
"""
import argparse
import hashlib
import http.client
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
    except (OSError, http.client.HTTPException) as error:
        raise Failure(f'{method} {url} failed: {getattr(error, "reason", error)!r}') from None


def read(response, url):
    # Timeouts, resets and truncated bodies surface while reading, after urlopen returned.
    try:
        return response.read()
    except (OSError, http.client.HTTPException) as error:
        raise Failure(f'Reading {url} failed: {error!r}') from None


def cors(response, url):
    check(response.headers.get('access-control-allow-origin') in ('*', ORIGIN), f'Missing CORS header on {url}')


def verify_release(base, version, expected):
    runtime_url = f'{base}/releases/{version}/index.js'
    with get(runtime_url) as response:
        cors(response, runtime_url)
        check('immutable' in response.headers.get('cache-control', ''), f'Runtime must use immutable caching: {runtime_url}')
        check(response.headers.get('content-type', '').startswith('text/javascript'), f'Runtime must use a text/javascript content type: {runtime_url}')
        digest = hashlib.sha256(read(response, runtime_url)).hexdigest()
    check(not expected or digest == expected, f'Runtime SHA-256 at {runtime_url} is {digest}, expected {expected}')
    with get(runtime_url, method='HEAD') as response:
        check(response.status == 200, f'HEAD {runtime_url} returned HTTP {response.status}')
        cors(response, runtime_url)
    return runtime_url, digest


def verify_channel(base, version, channel, expected):
    manifest_url = f'{base}/channels/{channel}.json'
    with get(manifest_url) as response:
        cors(response, manifest_url)
        check(response.headers.get('cache-control') == 'no-store', f'Manifest must be served with Cache-Control: no-store: {manifest_url}')
        try:
            manifest = json.loads(read(response, manifest_url))
        except ValueError:
            raise Failure(f'Manifest is not JSON: {manifest_url}') from None
    check(isinstance(manifest, dict), f'Manifest is not a JSON object: {manifest_url}')
    check(manifest.get('channel') == channel, f'Manifest channel is {manifest.get("channel")!r}, expected {channel!r}')
    check(manifest.get('version') == version, f'{channel} manifest version is {manifest.get("version")!r}, expected {version!r}')
    runtime_url = f'{base}/releases/{version}/index.js'
    check(manifest.get('runtimeUrl') == runtime_url, f'{channel} manifest runtimeUrl is {manifest.get("runtimeUrl")!r}, expected {runtime_url!r}')
    _, digest = verify_release(base, version, expected)
    with get(manifest_url, method='OPTIONS', extra={'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'content-type'}) as response:
        cors(response, manifest_url)
        check('GET' in response.headers.get('access-control-allow-methods', ''), f'Preflight does not allow GET: {manifest_url}')
    print(f'{channel}: manifest, runtime, CORS, HEAD, preflight and cache headers PASS')
    return digest


def verify_missing_release(base):
    missing_url = f'{base}/releases/nonexistent-host-check/index.js'
    try:
        with urllib.request.urlopen(urllib.request.Request(missing_url, headers={'Origin': ORIGIN}), timeout=30):
            pass
    except urllib.error.HTTPError as error:
        check(error.code in (403, 404), f'Missing release returned HTTP {error.code}, expected 403 or 404')
        check('immutable' not in error.headers.get('cache-control', ''), 'Missing release response must not be cached as immutable')
    except (OSError, http.client.HTTPException) as error:
        raise Failure(f'GET {missing_url} failed: {getattr(error, "reason", error)!r}') from None
    else:
        raise Failure('Missing release returned success')


def verify(base, version, channels, expected, release_only):
    if release_only:
        runtime_url, digest = verify_release(base, version, expected)
        print(f'release: {runtime_url} content type, immutable caching, CORS and HEAD PASS')
    else:
        hashes = [verify_channel(base, version, channel, expected) for channel in channels]
        check(len(set(hashes)) == 1, 'Channels differ in runtime bytes')
        digest = hashes[0]
    verify_missing_release(base)
    print(f'Version: {version}; SHA256: {digest}; missing release correctly rejected')


def count(value):
    number = int(value)
    if number < 0:
        raise argparse.ArgumentTypeError(f'must be >= 0, got {value}')
    return number


def seconds(value):
    number = float(value)
    if not 0 <= number <= 600:
        raise argparse.ArgumentTypeError(f'must be between 0 and 600, got {value}')
    return number


def main():
    parser = argparse.ArgumentParser(description='Read-only check of a hosted Feetbag runtime.')
    parser.add_argument('base_url')
    parser.add_argument('version')
    parser.add_argument('channels', nargs='*', help='channels to check (default: staging prod)')
    parser.add_argument('--release-only', action='store_true', help='check only releases/VERSION/index.js, no manifests')
    parser.add_argument('--expected-sha256', default='', help='SHA-256 the served runtime bytes must match')
    parser.add_argument('--retries', type=count, default=0, help='extra attempts to allow for propagation')
    parser.add_argument('--retry-delay', type=seconds, default=5, help='seconds between attempts')
    args = parser.parse_args()
    if args.release_only and args.channels:
        parser.error('--release-only does not take channels')
    channels = args.channels or ['staging', 'prod']
    attempt = 0
    # Only two ways out: the checks completed, or a non-zero exit.
    while True:
        try:
            verify(args.base_url.rstrip('/'), args.version, channels, args.expected_sha256.lower(), args.release_only)
            return
        except Failure as failure:
            if attempt >= args.retries:
                sys.exit(f'FAIL: {failure}')
            attempt += 1
            print(f'Attempt {attempt} failed: {failure}; retrying in {args.retry_delay:g}s', file=sys.stderr)
            time.sleep(args.retry_delay)


if __name__ == '__main__':
    main()
