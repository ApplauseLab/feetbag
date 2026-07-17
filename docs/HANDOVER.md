# Feetbag Handover

Last reconciled: 2026-07-17.

This document is the entry point for the next planning or implementation
session. Read it before relying on status labels elsewhere in `docs/`.

## Product Summary

Feetbag is a browser-only feedback widget for staging applications. A reviewer
can attach comments to DOM elements, capture and annotate screenshots, capture
recordings, and export one local ZIP containing `feedback.json` and media. The
widget does not submit feedback to a backend.

The host interface is:

```ts
import { mountFeedbackWidget } from "@applauselab/feetbag";

const widget = mountFeedbackWidget({
  projectKey: "<project>",
  environment: "staging",
});

widget.unmount();
```

See [ADR 0001](adr/0001-live-loader-and-pinned-runtime.md) for why the package
root is a live loader and why a pinned runtime export also exists.

## State Matrix

These states are intentionally listed separately. Do not describe the project
as simply "deployed" without saying which state is meant.

| Surface | Current state | Evidence |
| --- | --- | --- |
| Git `main` | `99b0c68` (`Add durable AWS runtime proxy`) and equal to `origin/main` | `git log`, `git status` |
| AWS staging runtime | Deployed from `99b0c68c02512c666049f18b11c8cb87adc843e2` | Live `channels/staging.json` |
| AWS Lambda proxy | Running the local CORS ownership fix, but that fix is not committed | Browser verification and local diff |
| GitHub Package | `@applauselab/feetbag@0.1.0`, tagged `latest` | GitHub Packages registry |
| Package provenance | `0.1.0` was built from the current uncommitted widget worktree, not `99b0c68` | Session publish output and local diff |
| Local widget source | FW1A work plus FW3 recording audio/lifecycle/UX implementation is uncommitted | `src/index.ts`, tests, and documentation diff |
| Demo app | Exists under `demo/` and is untracked | `demo/index.html`, `demo/server.ts` |

The most important operational fact is that the package, runtime, proxy, and
Git commit do not currently identify one reproducible release.

## What Was Completed

### Package And Distribution

- Package name: `@applauselab/feetbag`.
- Published version: `0.1.0` with dist-tag `latest`.
- Registry: GitHub Packages.
- Root export: live loader.
- Pinned export: `@applauselab/feetbag/runtime`.
- `.npmrc` now references `NODE_AUTH_TOKEN`; no token is committed.
- A clean temporary consumer installed `0.1.0` and resolved both exports.

### AWS Runtime

- Private S3 stores immutable runtime releases and mutable channel manifests.
- The durable Lambda Function URL is:

```text
https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/
```

- The default staging manifest is:

```text
https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/channels/staging.json
```

- A real Chrome test found duplicate CORS headers from Lambda Function URL and
  the Python handler.
- The handler was changed to stop emitting CORS headers.
- The deploy script now updates Lambda Function URL CORS from
  `FEETBAG_ALLOWED_ORIGINS`.
- The fixed proxy was deployed successfully with AWS profile `xheal-staging`.

### Browser Demo

Run:

```sh
bun run demo
```

Then open `http://localhost:4173/`. The demo imports the locally built package
loader, which fetches and mounts the live AWS staging runtime. Its status badge
changes to `Hosted runtime mounted` only after the remote trigger appears.

### Verification Completed

- `bun run test`: 113 passing tests, 0 failures (local annotation/capture/FW1A/FW3, draft persistence/page attribution, recording page-pinning, and recording selection/manipulation run).
- `bun run typecheck`: passing.
- `bun run build`: passing.
- Package dry run: eight intended files only.
- Clean registry install: `@applauselab/feetbag@0.1.0` installed successfully.
- Clean consumer import: live loader and pinned runtime exports resolved.
- Chrome live integration:
  - staging manifest returned `200`;
  - immutable runtime returned `200`;
  - trigger appeared;
  - `Feedback capture` dialog opened;
  - element, screenshot, recording, and export actions appeared;
  - no Feetbag application error remained after the CORS fix.

Playwriter itself emitted extension transport warnings, and the tiny demo server
returned `404` for an unimplemented browser asset such as `favicon.ico`. Neither
was a Feetbag runtime failure.

The local pinned runtime completed a real Chrome FW1A walkthrough using the
supported host screenshot-provider seam and a synthetic recording stream. It
covered multiline screenshot placement, double-click edit, Escape cancellation,
recording text placement, native focus behavior, inline notes, composed PNGs,
and ZIP inspection. The walkthrough found an immediate-blur bug caused by the
canvas pointer default action; pointer handling and regression tests were fixed
before the walkthrough passed.

The local FW3 tests exercise mixed/source-fallback recording, suspended-context
resume, gain mute, permission failures, authoritative MIME identity, cleanup
exits, external display end during startup and recording, deferred stop/unmount,
pending-microphone unmount and late resolution, blocked restart while finalizing,
recorder/startup errors, empty output, stable ZIP re-export snapshots, combined
comments/screenshot/multiple-recording ZIP export, and compatibility metadata.
A local Chrome run supplied known generated display and microphone tones to the
real Web Audio mixer and `MediaRecorder`; ZIP metadata reported both sources and
`ffprobe` confirmed VP9 video plus 48 kHz stereo Opus audio. This does not prove
the physical microphone and browser share-dialog path, which remains the release
gate. No FW3 runtime was committed, deployed, published, or accepted on staging
during this implementation.

## Current Branch Work

Read the actual diff before editing. This branch includes:

- Shared screen-capture reuse remains limited to screenshots; each recording now requests and owns a dedicated display stream.
- Recording annotation overlay with navigate, draw, circle, rectangle, arrow,
  text, undo, movable toolbar, stop, and microphone controls.
- Transactional recording sessions with one-track Web Audio mixing of microphone and available display audio, gain-based microphone mute, MIME negotiation, source metadata, and complete idempotent cleanup.
- In-widget recording permission confirmation, startup guard, elapsed timer, source status, and actionable errors.
- Screenshot and recording thumbnail navigation.
- Widget event shielding to avoid leaking clicks into host outside-click
  handlers.
- Panel scroll preservation and reduced repeated open animation.
- Default local trigger label changed from `Send feedback` to `Feetbag`.
- Additional browser-like tests for the above behavior.
- Shared deterministic multiline text geometry and canvas rendering.
- One shared inline DOM text editor used by screenshot and recording overlays.
- Screenshot text placement and double-click editing with commit, cancel,
  deletion, keyboard ownership, responsive positioning, and undo boundaries.
- Excalidraw-style four-corner resizing across text, rectangle, circle, arrow,
  and freehand annotations, with proportional text scaling and opposite-corner anchoring.
- Annotation movement and resizing repaint continuously while the pointer is held;
  a local Chrome walkthrough confirmed held previews match released results.
- Screenshot capture prefers Current Tab, hides Feetbag through frame acquisition,
  flushes stale shared-stream frames, and cleans up chooser, crop, timeout, and
  unmount paths. Browser-owned UI can still appear when a window or monitor is shared.
- Inline screenshot-note add/edit/cancel/remove controls with no native prompts.
- Recording text placement without native prompts; recording remains in Text mode.
- Recording annotations and previews are stored in document CSS pixels and rendered relative to current window scroll. Header marks scroll away and return, footer marks retain independent page positions, active draw/circle/rectangle/arrow/text gestures remain aligned without scroll changing shape size, CSS/backing canvas scales stay aligned, scroll repaint is animation-frame coalesced, and resize does not rewrite document coordinates.
- Recording has separate `Navigate` and `Select` modes. Select provides fixed-display four-corner handles, continuous move/resize previews, shared anchored transforms for every annotation kind, direct text editing/deletion, keyboard deletion, cancellation, and one Undo entry per committed change.
- Recording selection, transforms, and active text editors remain page-pinned during window scroll and are covered at 0.5x and 2x canvas backing scales. Escape only cancels editing/manipulation or deselects; it does not stop recording.
- A local Chrome long-page walkthrough confirmed independent header/footer pinning and restoration. A 390x844 walkthrough confirmed the recording panel hides during capture, every wrapped toolbar control remains visible with a 44px touch target, Stop works, and the panel restores afterward.
- A local Chrome recording-Select walkthrough confirmed that rectangle geometry and all four selection handles resize continuously before pointer release, then move continuously before release. At 390x844, Select retained a 44px target and Stop remained reachable.
- Recording page pinning currently covers window scrolling only. DOM element attachment, fixed/sticky element special-casing, nested scrollers, annotation JSON persistence, and recording burn-in are explicitly out of scope.
- Recording annotations are not yet composited into exported WebM files; README
  now states that limitation instead of claiming burn-in.
- Lambda proxy CORS ownership fix.
- Published package version `0.1.0` and token placeholder in `.npmrc`.
- Live demo app and `bun run demo` script.
- Product backlog documentation.
- IndexedDB-backed feedback drafts that survive navigation, remounts, refreshes, and browser restarts until explicitly cleared.
- Per-artifact page attribution for cross-page drafts: element and screenshot capture pages plus recording start/end pages.

The live AWS runtime does not contain these branch changes. It still shows
the older `Send feedback` trigger, which is a quick visual indication that the
staging channel remains on `99b0c68`.

## Immediate Next Actions

Execute these in order unless planning changes the release strategy.

### 1. Restore Source And Artifact Traceability

Review the entire dirty worktree, including files that predated this handover.
Split or commit the coherent work without reverting unrelated changes. The
commit containing the widget code should reproduce the runtime bundled in
package `0.1.0` as closely as possible.

Do not republish `0.1.0`; registry versions are immutable.

### 2. Deploy The Reviewed Widget Runtime

After the widget changes are committed and verified, deploy the runtime so the
release key uses that new Git SHA:

```sh
AWS_PROFILE=xheal-staging ./scripts/deploy-runtime-aws.sh
```

Then repeat the browser acceptance path in the demo. Confirm the manifest now
names the new commit and that the visible trigger/recording UX matches the
reviewed source.

### 3. Decide Whether A Package Follow-Up Is Needed

The package root is already usable as `0.1.0`. Publish `0.1.1` only if package
metadata, declarations, loader behavior, pinned runtime, or README content
changes. Runtime-only updates do not require a package release for live-loader
hosts.

The README was clarified after `0.1.0` to show the `NODE_AUTH_TOKEN` npm config
and current recording audio behavior, so include those documentation changes if
a `0.1.1` package follow-up is prepared.

### 4. Close Release Gaps

- Choose a real license; `package.json` currently says `UNLICENSED`.
- Decide tag, release, or manual package publishing automation.
- Add package provenance so every published artifact maps to a commit.
- Consider a CI browser smoke test for the live manifest and runtime import.
- Decide whether the Lambda proxy remains open to all origins or receives an
  origin allowlist/access token.

### 5. Continue Product Work

Use `docs/BACKLOG.md` for product priorities. The leading unfinished work is:

- Annotation redo and remaining manipulation polish.
- Review-before-export UX.
- Screenshot coordinate comments.
- FW3 real Chromium mixed-audio/audibility and ZIP acceptance.
- Recording annotation composition into exported WebM output.
- Deferred redaction, host metadata, submission adapters, and sanitized
  breadcrumbs.

## Consumer Installation

In a host app, configure:

```ini
@applauselab:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
```

Install with a GitHub token that has `read:packages`:

```sh
NODE_AUTH_TOKEN="$(gh auth token)" bun add @applauselab/feetbag
```

For live loading, the host CSP must allow the Lambda origin in `connect-src`
and `script-src`. Screen capture and recording require HTTPS except on
`localhost` and remain permission-gated browser actions.

## Session Start Checklist

1. Read this handover and ADR 0001.
2. Run `git status --short --branch` and inspect the complete diff.
3. Fetch the live staging manifest and compare its SHA with `HEAD`.
4. Query the `latest` GitHub Package version with an authenticated token.
5. Run tests, typecheck, and build before changing release state.
6. Keep package publication, runtime deployment, proxy deployment, and Git
   commits explicit as separate operations.
