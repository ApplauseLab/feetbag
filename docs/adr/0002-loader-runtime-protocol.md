# ADR 0002: Loader-To-Runtime Protocol

- Status: Accepted
- Date: 2026-12-12
- Decision owners: ApplauseLab

## Context

[ADR 0001](0001-live-loader-and-pinned-runtime.md) releases the installed live
loader and the hosted runtime independently. Promoting a runtime on a channel
reaches every host on its next page load, whatever loader version that host
installed. Previously the loader only checked that the imported module exported a
`mountFeedbackWidget` function: there was no named contract, no clear failure for
an incompatible pair, and no test that released loaders still mount a candidate
runtime.

A manifest field cannot protect loaders that are already installed: they ignore
fields they do not know. Compatibility of existing channels must therefore be
preserved by the runtime itself.

## Decision

### Protocol

`src/protocol.ts` defines the runtime protocol major version. Protocol 1:

- The runtime module exports `mountFeedbackWidget(config)` returning
  `{ unmount() }`.
- `config` is the loader config passed through unchanged; the runtime ignores
  keys it does not know (including loader-only keys such as `manifestUrl`).
- The runtime exports `feetbagRuntimeProtocol = 1`. Runtimes published before
  this export existed are protocol 1.

### Loader Behavior

After import, a runtime whose `feetbagRuntimeProtocol` is not supported by the
loader is not mounted. The loader reports `FeetbagRuntimeIncompatibleError`
(carrying `runtimeProtocol` and `supportedProtocols`) through `onLoadError` and
the console warning; the message tells the operator to upgrade the installed
package or select a compatible channel.

A manifest may carry an optional numeric `protocol`. When present and
unsupported, the loader fails with the same error before requesting or evaluating
runtime code. It is an early check only; the runtime export is authoritative.
The deploy script does not write it; self-hosters may add it.

### Breaking Changes

A change is breaking for installed loaders if any frozen loader can no longer
mount and unmount the runtime through `runtimeUrl` or a manifest in the load
modes it supports. Examples: renaming or removing `mountFeedbackWidget`,
changing its return value, requiring a new config key, rejecting unknown keys,
or changing the meaning of an existing key.

Existing channels stay backward compatible. A breaking runtime increments the
protocol and is published only on a new channel/manifest URL (for example
`channels/v2-staging.json`), served to loaders released with support for it.
Old channels keep serving protocol-1 runtimes.

### Compatibility Fixtures

`tests/fixtures/loaders/` holds built loaders frozen from earlier source commits,
with provenance. No package version had been published when the first ones were
frozen, so they are source snapshots standing in for loaders hosts may have built.
From the first published package version onward, the built loader of every
published version is added. `e2e/loader-compatibility.spec.ts` mounts the
candidate runtime through each of them before publication. Frozen loaders are
never edited.

### Support Window

Policy placeholder owned by the maintainers: all published loader versions are
supported until explicitly retired. Retiring one removes its fixture.

## Consequences

- Runtime changes that would break installed hosts fail CI instead of reaching
  a channel.
- Incompatible pairs fail visibly and without mounting, rather than with a
  runtime exception or a half-mounted widget.
- Only loaders released after this change recognize the protocol; older loaders
  remain protected solely by the backward-compatibility rule and fixtures.
- Fixtures grow with each published version; retiring them is an explicit decision.
