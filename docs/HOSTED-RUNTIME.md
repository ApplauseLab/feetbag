# Hosted Runtime

Feetbag supports two integration modes:

- Live loader: `@applauselab/feetbag` loads the current hosted runtime for a channel.
- Pinned runtime: `@applauselab/feetbag/runtime` bundles the runtime into the host app build.

## Default Channel

The loader defaults to:

```text
https://applauselab.github.io/feetbag/channels/staging.json
```

The manifest points at an immutable runtime bundle:

```json
{
  "channel": "staging",
  "version": "<git-sha>",
  "runtimeUrl": "https://ApplauseLab.github.io/feetbag/releases/<git-sha>/index.js"
}
```

Updating `channels/staging.json` rolls every live-loader host app forward on the next page load. Repointing it to an older release rolls the widget back without redeploying host apps.

## Deployment

The `Deploy Feetbag Runtime` workflow builds the runtime, copies `dist/runtime/index.js` into `releases/<git-sha>/index.js`, writes `channels/<channel>.json`, and pushes those files to the persistent `gh-pages` branch. Older release files remain available for rollback or host-level pinning.

## CSP

Host apps using the live loader must allow:

- `connect-src https://applauselab.github.io` for the manifest request.
- `script-src https://applauselab.github.io` for the browser ESM runtime import.
- `blob:` where the app already restricts media or download URLs, because Feetbag previews and exports local blobs.
