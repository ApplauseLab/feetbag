# AWS Hosted Runtime

Feetbag supports two integration modes:

- Live loader: `@applauselab/feetbag` loads the current hosted runtime for a channel.
- Pinned runtime: `@applauselab/feetbag/runtime` bundles the runtime into the host app build.

## Default Channel

The loader defaults to:

```text
https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/channels/staging.json
```

For private AWS hosting, most host apps should pass a signed or app-proxied `manifestUrl`. The manifest points at an immutable runtime bundle:

```json
{
  "channel": "staging",
  "version": "<git-sha>",
  "runtimeUrl": "https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/releases/<git-sha>/index.js"
}
```

Updating `channels/staging.json` rolls every live-loader host app forward on the next page load. Repointing it to an older release rolls the widget back without redeploying host apps.

## Privacy Model

The runtime bucket is private. Browser access should happen through one of:

- The deployed Lambda Function URL proxy, which reads the private S3 bucket.
- CloudFront signed URLs in `manifestUrl` and `runtimeUrl` if a custom domain is added later.
- A host app backend endpoint that returns a signed manifest.
- A CloudFront or API Gateway layer that checks auth and returns the manifest/runtime.

The loader also supports `runtimeLoadMode: "fetch"` with `manifestRequestInit` and `runtimeRequestInit` for authenticated fetches. In that mode it imports the fetched runtime through a local blob URL, which allows headers that native dynamic `import()` cannot send.

## Deployment

The AWS deploy script builds the runtime, creates a private S3 bucket if needed, uploads `dist/runtime/index.js` to `releases/<git-sha>/index.js`, and writes `channels/<channel>.json`.

```sh
AWS_PROFILE=xheal-staging ./scripts/deploy-runtime-aws.sh
```

Environment variables:

- `CHANNEL`, default `staging`.
- `VERSION`, default current git SHA.
- `AWS_REGION`, default `eu-central-1`.
- `FEETBAG_RUNTIME_BUCKET`, default `applauselab-feetbag-runtime-<account>-<region>`.
- `FEETBAG_RUNTIME_BASE_URL`, default `s3://<bucket>`.
- `PRESIGN_RUNTIME_URL=true` writes a presigned runtime URL into the channel manifest.
- `PRESIGN_EXPIRES_IN`, default `43200` seconds.
- `CLOUDFRONT_DISTRIBUTION_ID`, optional manifest invalidation target.

For a quick private staging deployment without CloudFront, run:

```sh
AWS_PROFILE=xheal-staging PRESIGN_RUNTIME_URL=true ./scripts/deploy-runtime-aws.sh
```

The script prints a signed manifest URL. Host apps can pass that URL as `manifestUrl`. This is private and browser-usable, but it expires. For stable no-redeploy usage, put a small host-app backend or CloudFront signer in front of the manifest so the URL can be refreshed without shipping a new host bundle.

The GitHub Actions workflow `Deploy Feetbag Runtime To AWS` uses the same script and expects `AWS_DEPLOY_ROLE_ARN` to be configured as a repository secret.

## Durable Proxy

The deployed proxy URL is:

```text
https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/
```

It serves:

- `/channels/staging.json`
- `/releases/<version>/index.js`

The S3 bucket stays private. The proxy can optionally be redeployed with `FEETBAG_ACCESS_TOKEN` and `FEETBAG_ALLOWED_ORIGINS` to gate access.

## CSP

Host apps using the live loader must allow the chosen runtime origin:

- `connect-src` for the manifest and runtime fetches.
- `script-src` for direct browser ESM imports.
- `script-src blob:` when using `runtimeLoadMode: "fetch"`.
- `blob:` where the app already restricts media or download URLs, because Feetbag previews and exports local blobs.
