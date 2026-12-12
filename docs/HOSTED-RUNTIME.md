# Self-hosted Runtime

Feetbag supports two integration modes:

- Live loader: `@applauselab/feetbag` loads the current hosted runtime for a channel.
- Pinned runtime: `@applauselab/feetbag/runtime` bundles the runtime into the host app build.

## Bring Your Own Host

Feetbag provides no hosted runtime service. Configure your own HTTPS manifest:

```text
https://feedback.example.com/channels/staging.json
```

Pass this URL as `manifestUrl`. To select production, use `/channels/prod.json`.
There is no default URL or `channel` loader option. Each manifest points at an immutable runtime bundle:

```json
{
  "channel": "staging",
  "version": "<git-sha>",
  "runtimeUrl": "https://feedback.example.com/releases/<git-sha>/index.js"
}
```

You may add `"protocol": 1` (a number) so loaders that recognize it refuse an
incompatible runtime before downloading it; the deploy script does not write it,
and the runtime's own `feetbagRuntimeProtocol` export remains the authoritative
check. Breaking runtime changes go to a new manifest URL, never an existing
channel ([ADR 0002](adr/0002-loader-runtime-protocol.md)).

Updating `channels/staging.json` rolls every live-loader host app forward on the next page load. Repointing it to an older release rolls the widget back without redeploying host apps.

Any HTTPS static host can serve `dist/runtime/index.js` and the manifest. Serve
JavaScript with a JavaScript content type and cross-origin access for your apps.
Use absolute runtime URLs in manifests, `no-store` for manifests, and immutable
cache headers for versioned releases. Publish the release before its manifest.
The following AWS setup is one reference implementation.

## Delivery and Privacy Model

Browsers fetch public runtime code through **CloudFront → private S3 REST origin**.
Origin Access Control signs origin requests. S3 public access remains blocked;
the bucket policy grants only this distribution access to channel manifests and
runtime release bundles. No Lambda executes on the new delivery path.

CloudFront owns CORS (`Access-Control-Allow-Origin: *`, no credentials). The
default behavior disables caching, so channel promotions and rollbacks are
visible on the next load. `/releases/*` uses up to one year of caching, Brotli/
gzip compression, and the objects' immutable cache headers. Error caching is
configured to zero (S3 origins still impose CloudFront's one-second minimum).

The private bucket does **not** make the delivered code private. Feedback data,
screenshots, and recordings stay in browser storage and local ZIP exports; this
infrastructure serves code only. Private distribution would require a separate
signed-URL/cookie or authenticated host-backend design.

The loader also supports `runtimeLoadMode: "fetch"` with `manifestRequestInit` and `runtimeRequestInit` for authenticated fetches. In that mode it imports the fetched runtime through a local blob URL, which allows headers that native dynamic `import()` cannot send.

## Deployment

### Infrastructure (one-time, then update as needed)

`aws/runtime-cdn.yaml` provisions a dedicated distribution, OAC, cache/CORS
policies, and the bucket read policy. It accepts an **existing bucket in the
stack region**. It owns the entire bucket policy: review/merge any existing
policy before adopting this template for another bucket. It does not create or
replace the bucket, enable public access, or enable S3 website hosting.

```sh
aws --profile YOUR_PROFILE --region eu-central-1 cloudformation deploy \
  --stack-name feetbag-runtime-cdn \
  --template-file aws/runtime-cdn.yaml \
  --parameter-overrides RuntimeBucket=YOUR_EXISTING_BUCKET

aws --profile YOUR_PROFILE --region eu-central-1 cloudformation describe-stacks \
  --stack-name feetbag-runtime-cdn --query 'Stacks[0].Outputs'
```

Use the `RuntimeBaseUrl` output as `FEETBAG_RUNTIME_BASE_URL`. Set the repository
variable `PRESIGN_RUNTIME_URL=false`. No invalidation is required with disabled
channel caching; leave `CLOUDFRONT_DISTRIBUTION_ID` unset unless changing cache
policies. The distribution uses its AWS HTTPS hostname initially. A later custom
hostname needs an ACM certificate in `us-east-1`, a distribution alias, and DNS.

### Runtime and channels

The AWS deploy script builds the runtime (or accepts an already tested `RUNTIME_FILE`), creates a private S3 bucket if needed, conditionally creates `releases/<git-sha>/index.js`, writes `channels/<channel>.json`, and then verifies delivery. S3 conditional creation prevents replacement even under concurrent publication. An identical retry is allowed; different bytes for the same SHA fail before channel promotion. `VERSION` must match the checked-out commit. Local builds require committed runtime sources.

#### Delivery verification and automatic restoration

Before overwriting the channel manifest, the script saves the current manifest
as a restore point. If it cannot read it for any reason other than a missing
key, the channel is left unchanged and the run fails. After writing the new
manifest, it runs `scripts/verify-runtime-host.py` against
`FEETBAG_RUNTIME_BASE_URL` for that channel with `--expected-sha256` set to the
SHA-256 of the exact file it published (or, in promote-only mode, downloaded).
This proves that the public origin serves the tested bytes, not merely that S3
accepted them. The verifier also checks manifest content, CORS, HEAD, preflight,
cache headers and missing-release responses, retrying briefly for propagation.

If verification fails, the script writes the saved manifest back and exits
non-zero with `Restored the previous manifest`. A failed run therefore leaves:

- the new immutable release object (never deleted; harmless while unreferenced);
- the channel pointing at its previous release, or, when the channel had no
  previous manifest, still at the unverified release (reported explicitly);
- a non-zero exit and a summary row stating the outcome.

Restoration runs inside the same invocation, so in Actions it stays within the
per-channel mutex. Presigned deployments have no public base URL and skip
verification with a notice. Each run prints a Markdown summary (channel,
version, artifact SHA-256, mode, verification outcome) and appends it to
`$GITHUB_STEP_SUMMARY` when set.

#### Promote-only: production promotion and rollback

`PROMOTE_ONLY=true VERSION=<full-git-sha> CHANNEL=<channel>` repoints a channel
at an already published release without building or checking out that commit.
It downloads `releases/<VERSION>/index.js` (failing before touching the channel
if it is missing), uses its SHA-256 as the expected digest, then writes and
verifies the manifest exactly as above. It never uploads, so release objects
are never overwritten or deleted. `REQUIRE_MAIN_HEAD` does not apply.

```sh
AWS_PROFILE=YOUR_PROFILE FEETBAG_RUNTIME_BUCKET=YOUR_BUCKET FEETBAG_RUNTIME_BASE_URL=https://YOUR-DISTRIBUTION.cloudfront.net ./scripts/deploy-runtime-aws.sh
```

Environment variables:

- `CHANNEL`, default `staging`.
- `VERSION`, default current git SHA.
- `RUNTIME_FILE`, optional prebuilt runtime. The caller must test this exact artifact; the script does not rebuild it.
- `REQUIRE_MAIN_HEAD=true`, skips channel promotion if the source commit is no longer `origin/main`. Automatic Actions deployments enable this; manual dispatches do not.
- `PROMOTE_ONLY=true`, promote an existing release (requires a full 40-character `VERSION`); see above.
- `AWS_REGION`, default `eu-central-1`.
- `FEETBAG_RUNTIME_BUCKET`, default `applauselab-feetbag-runtime-<account>-<region>`.
- `FEETBAG_RUNTIME_BASE_URL`, required HTTPS origin unless presigning. Invalid/missing origins fail before publishing.
- `PRESIGN_RUNTIME_URL=true` writes a presigned runtime URL into the channel manifest.
- `PRESIGN_EXPIRES_IN`, default `43200` seconds.
- `CLOUDFRONT_DISTRIBUTION_ID`, optional manifest invalidation target.
- `SKIP_DELIVERY_VERIFICATION=true`, skips verification (and the workflow smoke test). Use only to bootstrap before the CloudFront origin serves the bucket.
- `RUNTIME_VERIFIER`, verifier command (word-split), default `python3 scripts/verify-runtime-host.py`. Tests substitute a fake.

For a quick private staging deployment without CloudFront, run:

```sh
AWS_PROFILE=YOUR_PROFILE FEETBAG_RUNTIME_BUCKET=YOUR_BUCKET PRESIGN_RUNTIME_URL=true ./scripts/deploy-runtime-aws.sh
```

The script prints a signed manifest URL. Host apps can pass that URL as `manifestUrl`. This is private and browser-usable, but it expires. For stable no-redeploy usage, put a small host-app backend or CloudFront signer in front of the manifest so the URL can be refreshed without shipping a new host bundle.

The GitHub Actions workflow `Deploy Feetbag Runtime To AWS` uses the same script and expects `AWS_DEPLOY_ROLE_ARN` to be configured as a repository secret. It runs unit/integration tests, typecheck, and Chromium e2e before obtaining AWS credentials. The e2e server builds the runtime; publication uses those exact bytes. CI and deployment pin Bun 1.4.0 for repeatable builds.

After a successful script run, the workflow runs a real-browser smoke test
through the hosted manifest: `tests/smoke/hosted-runtime.smoke.ts` serves the
locally built `dist/index.js` loader to a synthetic HTTPS page and mounts it
with `manifestUrl` in both `import` and `fetch` modes, expecting the trigger and
no `onLoadError`. Run it against any host with:

```sh
bun run build
FEETBAG_SMOKE_MANIFEST_URL=https://feedback.example.com/channels/staging.json \
  bunx playwright test --config tests/smoke/playwright.config.ts
```

The smoke test runs after verification; a smoke failure fails the workflow but
does not restore the manifest (the verifier already proved the served bytes).

Configure `AWS_REGION` and `FEETBAG_RUNTIME_BASE_URL` (and optionally
`FEETBAG_RUNTIME_BUCKET` and `SKIP_DELIVERY_VERIFICATION`) as repository variables. Deployment skips repositories
without a base URL, so forks do not attempt to publish.
Restrict the AWS OIDC role's audience to `sts.amazonaws.com` and its subject to
`repo:YOUR_ORG/YOUR_REPO:ref:refs/heads/main`, rather than a repository wildcard.
This limits manual deployment to `main` as well; rollback from a different ref
requires an explicitly authorized release path. Protect `main` and review
workflow changes before merging them.

Pushes to main publish and verify `staging`. Promote a verified release to
production without rebuilding:

```sh
gh workflow run deploy-runtime-aws.yml --ref main -f channel=prod -f version=<git-sha>
```

With `version` set, the workflow skips build and tests (the artifact was tested
when it was published), runs the script with `PROMOTE_ONLY=true`, verifies the
served bytes against the published release, and runs the smoke test. Without
`version`, a manual dispatch rebuilds and republishes the checked-out commit.

To check both channels serve the same release manually (read-only):

```sh
python3 scripts/verify-runtime-host.py https://feedback.example.com <git-sha> staging prod \
  [--expected-sha256 <hex>] [--retries 5 --retry-delay 6]
```

Deployments serialize per channel without cancelling an active publisher. Because Actions does not guarantee queue order, automatic runs check the current main SHA immediately before channel promotion. A stale run may create its immutable release, but cannot move the channel backwards.

For deliberate rollback, dispatch promote-only with the older release SHA, e.g. `-f channel=staging -f version=<older-sha>`. It uses the channel mutex, bypasses the main-head guard, and reuses the published bytes, so it does not depend on reproducing a historical build. A later push to main moves `staging` forward again.

Publication, verification (against an in-process fixture host) and proxy behavior are tested without AWS access by `python3 -B -m unittest discover -s tests/deployment -v` (also included in `bun run test`). Proxy errors and manifests use `no-store`; only successful JavaScript responses use immutable caching. Proxy source changes require a separate Lambda code deployment, not just runtime publication.

## Legacy Lambda Compatibility

Already installed integrations may still use a Lambda Function URL proxy.
The compatibility implementation is retained until those integrations migrate.
New installations should use the static-host setup above.

It serves:

- `/channels/staging.json`
- `/channels/prod.json`
- `/releases/<version>/index.js`

When both endpoints read the same channel objects, consumers can migrate by
setting an explicit CloudFront `manifestUrl` and allowing that origin in CSP.
Deploy and verify each consumer before retiring the compatibility proxy. Removing
proxy source from this repository does not migrate deployed apps or remove AWS resources.

For rollback, repoint the channel to a verified older release. To roll back the
delivery migration itself, restore `FEETBAG_RUNTIME_BASE_URL` to the Lambda URL
and rerun channel promotion; retain the distribution while new loaders use it.
Do not delete release objects or overwrite immutable keys.

## CSP

Host apps using the live loader must allow the chosen runtime origin:

- `connect-src` for the manifest and runtime fetches.
- `script-src` for direct browser ESM imports.
- `script-src blob:` when using `runtimeLoadMode: "fetch"`.
- `blob:` where the app already restricts media or download URLs, because Feetbag previews and exports local blobs.
