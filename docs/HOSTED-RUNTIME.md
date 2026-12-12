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

The AWS deploy script builds the runtime (or accepts an already tested `RUNTIME_FILE`), creates a private S3 bucket if needed, conditionally creates `releases/<git-sha>/index.js`, and writes `channels/<channel>.json`. S3 conditional creation prevents replacement even under concurrent publication. An identical retry is allowed; different bytes for the same SHA fail before channel promotion. `VERSION` must match the checked-out commit. Local builds require committed runtime sources.

```sh
AWS_PROFILE=YOUR_PROFILE FEETBAG_RUNTIME_BUCKET=YOUR_BUCKET FEETBAG_RUNTIME_BASE_URL=https://YOUR-DISTRIBUTION.cloudfront.net ./scripts/deploy-runtime-aws.sh
```

Environment variables:

- `CHANNEL`, default `staging`.
- `VERSION`, default current git SHA.
- `RUNTIME_FILE`, optional prebuilt runtime. The caller must test this exact artifact; the script does not rebuild it.
- `REQUIRE_MAIN_HEAD=true`, skips channel promotion if the source commit is no longer `origin/main`. Automatic Actions deployments enable this; explicit manual rollback does not.
- `AWS_REGION`, default `eu-central-1`.
- `FEETBAG_RUNTIME_BUCKET`, default `applauselab-feetbag-runtime-<account>-<region>`.
- `FEETBAG_RUNTIME_BASE_URL`, required HTTPS origin unless presigning. Invalid/missing origins fail before publishing.
- `PRESIGN_RUNTIME_URL=true` writes a presigned runtime URL into the channel manifest.
- `PRESIGN_EXPIRES_IN`, default `43200` seconds.
- `CLOUDFRONT_DISTRIBUTION_ID`, optional manifest invalidation target.

For a quick private staging deployment without CloudFront, run:

```sh
AWS_PROFILE=YOUR_PROFILE FEETBAG_RUNTIME_BUCKET=YOUR_BUCKET PRESIGN_RUNTIME_URL=true ./scripts/deploy-runtime-aws.sh
```

The script prints a signed manifest URL. Host apps can pass that URL as `manifestUrl`. This is private and browser-usable, but it expires. For stable no-redeploy usage, put a small host-app backend or CloudFront signer in front of the manifest so the URL can be refreshed without shipping a new host bundle.

The GitHub Actions workflow `Deploy Feetbag Runtime To AWS` uses the same script and expects `AWS_DEPLOY_ROLE_ARN` to be configured as a repository secret. It runs unit/integration tests, typecheck, and Chromium e2e before obtaining AWS credentials. The e2e server builds the runtime; publication uses those exact bytes. CI and deployment pin Bun 1.4.0 for repeatable builds.

Configure `AWS_REGION` and `FEETBAG_RUNTIME_BASE_URL` (and optionally
`FEETBAG_RUNTIME_BUCKET`) as repository variables. Deployment skips repositories
without a base URL, so forks do not attempt to publish.
Restrict the AWS OIDC role's audience to `sts.amazonaws.com` and its subject to
`repo:YOUR_ORG/YOUR_REPO:ref:refs/heads/main`, rather than a repository wildcard.
This limits manual deployment to `main` as well; rollback from a different ref
requires an explicitly authorized release path. Protect `main` and review
workflow changes before merging them.

Pushes to main publish `staging`. Promote production explicitly with
`gh workflow run deploy-runtime-aws.yml --ref main -f channel=prod`. Both
channels share immutable release objects; production promotion reruns checks
and verifies identical bytes before reusing the release.

After both channels are promoted, verify the expected merge SHA:

```sh
python3 scripts/verify-runtime-host.py https://feedback.example.com <git-sha>
```

This checks both manifests, runtime hashes, CORS/preflight, HEAD requests, cache
headers, and missing-release responses. Also exercise the live loader in a real
browser in both `import` and `fetch` modes before retiring an old endpoint.

Deployments serialize per channel without cancelling an active publisher. Because Actions does not guarantee queue order, automatic runs check the current main SHA immediately before channel promotion. A stale run may create its immutable release, but cannot move the channel backwards.

For deliberate rollback, manually dispatch this workflow on the desired commit/ref with the target channel. This still runs verification and uses the channel mutex, but deliberately bypasses the main-head guard. A release whose existing bytes differ from the rebuild is rejected; restoring an older artifact must never overwrite that release key.

Publication and proxy behavior are tested without AWS access by `python3 -B -m unittest discover -s tests/deployment -v` (also included in `bun run test`). Proxy errors and manifests use `no-store`; only successful JavaScript responses use immutable caching. Proxy source changes require a separate Lambda code deployment, not just runtime publication.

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
