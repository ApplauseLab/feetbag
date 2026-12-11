# Feetbag Handover

Source reconciled: **2026-12-08**. This describes the repository, not a claim that
the installed package, deployed proxy, and staging runtime all contain HEAD.

## Start Here

1. Read [Architecture](ARCHITECTURE.md) and [Glossary](GLOSSARY.md).
2. Inspect `git status --short --branch`, the current diff, and `git log -5 --oneline`.
   Parallel worktrees may contain independent work; do not reset or stop them.
3. Use [Hosted Runtime](HOSTED-RUNTIME.md) for deployment procedures and
   [ADR 0001](adr/0001-live-loader-and-pinned-runtime.md) for the distribution decision.
4. Run `bun install --frozen-lockfile`, `bun run typecheck`, `bun run test`, and
   `bun run build`. For Chromium acceptance run `E2E_PORT=58769 bun run test:e2e`
   with an unused port; Playwright manages its own server.
5. Keep source, package publication, runtime promotion, and proxy deployment
   explicit as separate operations. Obtain authorization before changing release state.

## Current Source Capabilities

Feetbag captures feedback locally and exports one ZIP containing `feedback.json`,
screenshots, and recordings. Feedback is not submitted to a backend.

- Stable `mountFeedbackWidget(config)` / `unmount()` host interface, with live
  loader and pinned-runtime adapters.
- Multiple page-attributed element comments, screenshots with annotations/notes,
  and recordings with start/end pages and actual audio-source metadata.
- Shared annotation canvas with text, draw, circle, rectangle, arrow, select,
  continuous move/resize previews, keyboard deletion, and annotation Undo.
- Transactional recording sessions with dedicated display capture, microphone
  narration, available display-audio mixing, mute, format negotiation, and cleanup.
- Owned committed draft model: mutation rules, removal Undo, attachment URL
  lifetime, IndexedDB snapshot/hydration coordination, and conflict handling.
- Mount-local editor drafts survive unrelated rendering and collapse/reopen;
  clear, cancellation, and item removal reset the appropriate editor state.
- Abortable screenshot operations reject late provider/composition results before
  committing attachments after clear or unmount.
- Export snapshots keep report metadata and attachment references together;
  re-export does not depend on the subsequently edited live draft.
- Loader disable/cancellation/timeout and fetch-mode Blob URL lifetimes are covered.
- Theme tokens belong to each widget/overlay root via `data-afw-theme`; multiple
  differently themed instances do not recolor each other.
- Runtime publication conditionally creates immutable SHA-addressed releases,
  verifies before promotion, and prevents stale automatic promotion. Proxy errors
  are not cached as immutable JavaScript.

These are committed source capabilities, not the old July work-in-progress list.
The demo is tracked under `demo/`; the runtime entry is no longer a monolith.

## Release Evidence Is Separate

| Surface | Authoritative evidence |
| --- | --- |
| Checked-out source | `git rev-parse HEAD`, diff, PR checks |
| Staging runtime | `channels/staging.json` version and referenced bundle; compare to the intended merge SHA |
| Production runtime | `channels/prod.json` version and referenced bundle; promotion is explicit |
| CloudFront | `feetbag-runtime-cdn` stack outputs, distribution status, CORS/cache checks, and browser imports |
| Legacy Lambda proxy | Compatibility endpoint for installed loaders; runtime promotion does not deploy proxy source |
| Installed package | Consumer lockfile/registry metadata; `package.json` declares the source version only |
| Local demo | URL's `runtime` selection, the serving process's working directory, and the built runtime |

Example self-hosted staging manifest (configure your own URL):

```text
https://feedback.example.com/channels/staging.json
```

Do not copy a deployment SHA into this document as an evergreen status claim.
After an authorized deployment, record the manifest version, runtime response,
browser smoke result, and CI run in the release/PR evidence. Package publication
and public/open-source preparation are separate decisions, outside this maintenance batch.

## Local Development And Verification

Use the existing `feetbag` tmux session for long-lived development processes:
`widget` runs `bun run dev:widget`, and `website` runs `bun run dev:website`.
Inspect process/worktree ownership before restarting either; do not interrupt a
parallel task. The local demo uses `http://localhost:4173/?runtime=local`.
The demo now always uses the locally built runtime, with or without `runtime=local`.

Tests are mapped in [Architecture](ARCHITECTURE.md#verification-map). The former
4,153-line widget suite is split by behavior with shared harnesses. Run a focused
suite with `bun test --preload ./tests/setup.ts tests/widget-screenshot-text.test.ts`.
The ordinary `bun run test` command supplies the setup and includes publication/proxy tests.
`bunx tsc --noEmit --noUnusedLocals --noUnusedParameters` checks unused code too.

Real Chromium e2e uses synthetic screen/microphone sources. It verifies capture,
annotation, cleanup, export, and playback metadata; it does not establish physical
microphone audibility on every browser/OS. Previously recorded generated-tone
verification is historical evidence, not a current physical-device acceptance claim.

## Deliberate Limits And Next Product Work

- Unfinished editors and active captures are not persisted across full reloads.
  Committed drafts are persisted, with conflicts surfaced rather than overwritten.
- Recording annotations guide the live session. They are page-scoped and pinned
  to window document coordinates, not burned into recordings or persisted in JSON.
  Nested scrollers and fixed/sticky-element attachment are not implemented.
- Redo, review-before-export, screenshot point comments, recording burn-in,
  redaction, app metadata, and submission/replay adapters remain product backlog;
  see [Backlog](BACKLOG.md) and [Phases](PHASES.md).
- ZIP remains an in-memory, uncompressed classic ZIP. See the measured memory,
  main-thread CRC costs, format limits, and decision in [Export Performance](EXPORT-PERFORMANCE.md).
- Browser media support and actual display-audio availability depend on the
  browser, chosen share surface, and user permissions.
