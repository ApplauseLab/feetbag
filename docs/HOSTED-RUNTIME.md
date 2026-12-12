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

Verification runs `scripts/verify-runtime-host.py` against
`FEETBAG_RUNTIME_BASE_URL` in two phases, both with `--expected-sha256` set to
the SHA-256 of the exact file the script published (or, in promote-only mode,
downloaded). This proves the public origin serves the tested bytes, not merely
that S3 accepted them. Each phase retries briefly for propagation.

1. **Release, before promotion** (`--release-only`): bytes, `text/javascript`
   content type, immutable caching, CORS, HEAD, and a 403/404 for a missing
   release, at `releases/<VERSION>/index.js`. On failure the run stops and the
   channel is untouched.
2. **Channel, after promotion**: manifest content, `no-store`, CORS and
   preflight, and the release again through the manifest.

Before writing the new manifest, the script saves the current one as a restore
point. If it cannot read it for any reason other than `NoSuchKey`, the channel
is left unchanged and the run fails. If the promotion write fails, its
CloudFront invalidation fails, the channel phase fails, or the run receives
`SIGINT`/`SIGTERM` after the write, the script writes the saved manifest back
and exits non-zero. Every outcome is stated on stderr and in the summary:

- `Restored the previous manifest (<sha>)`: the channel is back on the release
  that was live before; the new immutable release object remains (never deleted;
  harmless while unreferenced).
- Restored, but the restore's invalidation failed: the manifest object is
  restored; cached copies may serve the new version until they expire.
- No previous manifest, or the previous manifest already pointed at the same
  `VERSION` (a re-run or same-SHA promotion): nothing is restored and the
  channel **remains on this unverified release**. Promote a known-good SHA.
- Restoring failed: the channel may still point at the unverified release.

Restoration runs inside the same invocation, so in Actions it stays within the
per-channel mutex. It ignores further `SIGINT`/`SIGTERM` until it finishes, but a
`SIGKILL` (for example after Actions' cancellation grace period) cannot be
handled. The restore write is unconditional: it would overwrite a manual change
made to the same manifest outside the mutex during the run, so run manual
promotions through the workflow. Presigned deployments have no public base URL
and skip verification with a notice. Each run prints a Markdown summary
(channel, version, artifact SHA-256, mode, verification outcome) and appends it
to `$GITHUB_STEP_SUMMARY` when set. With `$GITHUB_OUTPUT` set, it also writes
`promoted=true|false` (true only after a verified or deliberately unverified
promotion) and `previous_version` (the restore point's version, empty if none
or if equal to `VERSION`).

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

`CHANNEL` must match `^[a-z0-9][a-z0-9-]*$`; it is validated before any AWS call.

#### Deploy role permissions

- `s3:ListBucket` on the bucket. Without it S3 answers a missing manifest with
  `AccessDenied` instead of `NoSuchKey`, so the first promotion of a new channel
  is refused (safely, channel unchanged).
- `s3:GetObject` and `s3:PutObject` on `channels/*` and `releases/*`.
- `cloudfront:CreateInvalidation` on the distribution, only if
  `CLOUDFRONT_DISTRIBUTION_ID` is configured.
- The publish path also uses `s3:CreateBucket`, `s3:PutBucketPublicAccessBlock`
  and `s3:PutBucketCORS` (bucket bootstrap); promote-only does not.

For a quick private staging deployment without CloudFront, run:

```sh
AWS_PROFILE=YOUR_PROFILE FEETBAG_RUNTIME_BUCKET=YOUR_BUCKET PRESIGN_RUNTIME_URL=true ./scripts/deploy-runtime-aws.sh
```

The script prints a signed manifest URL. Host apps can pass that URL as `manifestUrl`. This is private and browser-usable, but it expires. For stable no-redeploy usage, put a small host-app backend or CloudFront signer in front of the manifest so the URL can be refreshed without shipping a new host bundle.

The GitHub Actions workflow `Deploy Feetbag Runtime To AWS` uses the same script and expects `AWS_DEPLOY_ROLE_ARN` to be configured as a repository secret. It runs unit/integration tests, typecheck, and Chromium e2e before obtaining AWS credentials. The e2e server builds the runtime; publication uses those exact bytes. CI and deployment read the Bun version from `.bun-version` for repeatable builds.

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

The smoke test runs only when the deploy step reports `promoted=true`, so a
stale automatic run never smoke-tests (or rolls back) another run's release. If
the smoke test fails and `previous_version` is set, the workflow reruns the
script with `PROMOTE_ONLY=true VERSION=<previous_version>`, which verifies the
older release before and after repointing, and records the rollback in the job
summary. The job still fails. If there is no different previous version, the
summary states that the channel is left on the failing release. A rollback
needs the previous manifest's `version` to be a full git SHA; otherwise, or if
the rollback's own verification fails (which restores the failing release as
its previous manifest), the summary reports the rollback as failed.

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
# Or only the immutable release object, without any manifest:
python3 scripts/verify-runtime-host.py https://feedback.example.com <git-sha> --release-only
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
