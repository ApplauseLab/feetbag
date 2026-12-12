# ADR 0001: Live Loader With A Pinned Runtime Escape Hatch

- Status: Accepted
- Date: 2026-07-16
- Decision owners: ApplauseLab

## Context

Feetbag is embedded in staging web applications, but its screenshot, annotation,
recording, and ZIP-export implementation should not be duplicated across those
hosts. Host applications need a small, stable interface and should normally
receive Feetbag fixes without being rebuilt and redeployed.

Remote browser code introduces its own constraints:

- A host Content Security Policy may reject remote ESM.
- Private S3 objects cannot be imported directly by browsers.
- Channel updates must be reversible without overwriting immutable releases.
- Cross-origin response headers must have one owner. Combining Lambda Function
  URL CORS with application-generated CORS headers produces invalid duplicate
  `Access-Control-Allow-Origin` values.
- Some hosts require fixed, reviewable code in their own bundle.

## Decision

### Host Interface

The host-facing seam is one function:

```ts
mountFeedbackWidget(config): MountedFeedbackWidget
```

The returned `unmount()` function is the teardown interface for SPA navigation,
HMR, tests, and host cleanup. Hosts do not need to know the annotation, media,
ZIP, or deployment implementation.

### Package Exports

`@applauselab/feetbag` exposes two adapters at that seam:

- The package root is a small live loader. It fetches a channel manifest and
  dynamically imports the runtime URL in that manifest.
- `@applauselab/feetbag/runtime` is the pinned adapter. It bundles the complete
  runtime into the host build.

The live loader is the default because it lets one channel update repair or
roll back Feetbag for all live-loader hosts. The pinned adapter is the escape
hatch for hosts that prohibit remote ESM or require deployment-time pinning.

Public distribution update (2026-12-11): operators must provide `manifestUrl`
or `runtimeUrl`. The package has no default service or channel. Channels are
selected by explicit manifest URL; existing operators retain live updates on
their own infrastructure. The package is prepared for public npm under MIT.

### Runtime Publication

Runtime bundles are immutable and addressed by source Git SHA:

```text
releases/<git-sha>/index.js
```

A mutable channel manifest points to one immutable release:

```text
channels/staging.json
```

Changing the channel manifest rolls hosts forward or backward on their next
page load. Existing release objects are not replaced.

### AWS Access

Delivery update (2026-12-08): CloudFront with Origin Access Control and the S3
REST origin now replaces the Lambda proxy for new integrations. CloudFront's
response headers policy owns CORS; channel manifests are uncached and releases
are immutable. See [hosted runtime operations](../HOSTED-RUNTIME.md). The Lambda
URL remains a compatibility endpoint for already installed loaders. The
following describes the original delivery decision.

Runtime objects remain in private S3. A Lambda Function URL proxy serves only
channel manifests and release bundles. Lambda Function URL configuration owns
CORS. The Python response implementation owns content type, cache control,
authorization, and object allowlisting, but does not emit CORS headers.

This single-owner rule prevents the duplicate-header failure discovered during
the first real browser integration test.

### Feedback Data

The initial product remains local-only. Feetbag exports one ZIP in the browser
and does not submit feedback to an ApplauseLab backend. Remote runtime delivery
does not change that privacy model.

## Consequences

### Positive

- Hosts learn one small interface while the implementation remains deep.
- Live-loader hosts receive runtime fixes without host redeployment.
- A channel can be rolled back by changing one manifest.
- Pinned hosts retain a fixed-build option.
- S3 remains private.
- CSS, native browser animation, media capture, annotations, and ZIP generation stay local to the
  Feetbag module rather than leaking into every host.

### Costs And Risks

- Live-loader hosts must permit the AWS origin in `connect-src` and
  `script-src`.
- Availability of the channel manifest and proxy becomes part of widget mount.
- The package version and hosted runtime version are independent. A package may
  load a newer runtime than the one that existed when the package was
  published.
- Runtime compatibility must therefore preserve the loader-to-runtime
  `mountFeedbackWidget(config)` interface. [ADR 0002](0002-loader-runtime-protocol.md)
  names that contract and tests the current loader against the candidate runtime.
- Publishing from an uncommitted worktree breaks artifact traceability and must
  not become the normal release process.

## Rejected Alternatives

### Bundle The Runtime Only

This avoids remote ESM and CSP configuration but requires every host to upgrade
and redeploy for each Feetbag fix. The pinned export already covers hosts that
need this tradeoff without imposing it on all hosts.

### Publish Mutable Runtime Objects

Replacing one `index.js` object would weaken cache behavior and make rollback
and incident diagnosis ambiguous. Immutable release keys plus mutable manifests
separate artifact identity from channel selection.

### Public S3 Bucket

This is operationally simpler but removes the access-control seam. The private
bucket plus proxy keeps future token or origin restrictions possible.

### Emit CORS In Both Lambda Layers

This was tested unintentionally and failed in Chrome because the response had
multiple `Access-Control-Allow-Origin` values. CORS must have exactly one owner.

## Operational Invariants

1. Build and verify a runtime before updating a channel manifest.
2. Use a source Git SHA as the runtime release version.
3. Never overwrite an existing release object.
4. Give CORS one owner: CloudFront response headers for static hosting, or
   Function URL configuration for the legacy Lambda proxy.
5. Verify manifest fetch, runtime import, visible trigger, and dialog open in a
   real browser after proxy or runtime deployment.
6. Keep the pinned export available while any supported host forbids remote ESM.
