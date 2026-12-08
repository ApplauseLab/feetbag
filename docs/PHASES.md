# Feetbag Phases

This planning file belongs to `@applauselab/feetbag` and should move with the package.

Source status reconciled 2026-12-08. These are product phases, not deployment
versions. See [Handover](HANDOVER.md) for release evidence and
[Architecture](ARCHITECTURE.md) for the current modular implementation.

## Product Direction

The initial widget is a local-only, reusable feedback capture app. It does not
call a backend. A reviewer collects element feedback, screenshots, annotations,
and recordings, then exports one local ZIP containing `feedback.json` and all
artifact files.

## Grill Decisions

- Local-only is the initial operating mode.
- The standalone package and hosted runtime are implemented; future releases
  must preserve source-to-artifact traceability.
- The primary output is one ZIP, not separate JSON/screenshot/recording files.
- Reviewers can add as many element comment groups, screenshots, and recordings as needed.
- Screenshot annotations are V1 scope and should move toward a Lightshot/Excalidraw-style editable layer model.
- Export includes full annotation layer data, not only annotation counts.
- Redaction, AI assist, submission adapters, app-provided metadata, and session replay are deferred.
- Recording is part of the initial version.

## Phase FW0 - Embedded Prototype

Status: Complete (historical prototype; the host-specific wrapper is not maintained in this repository).

Goal: Prove a minimal local feedback widget inside the host app.

Implemented:

- Vanilla `mountFeedbackWidget(config)` API.
- React host wrapper in Shokolinops web.
- Local-only capture with no API/backend dependency.
- Element comments grouped by selected element.
- Page, browser, and element reproduction context.

## Phase FW1 - Local Feedback Package

Status: In progress.

Goal: Ship the initial local-only reusable feedback flow: element comments,
multiple screenshots, multiple recordings, editable screenshot annotations, and
one ZIP export containing all local artifacts.

### W1: ZIP Export Contract

Status: Implemented in committed source; covered by export and browser tests.

Scope:

- Add `schemaVersion: 1` to `feedback.json`.
- Replace JSON-only export with one `.zip` download.
- Include `feedback.json` at the ZIP root.
- Include rendered screenshots under `screenshots/`.
- Include original screenshots when annotations exist.
- Include recordings under `recordings/`.
- Reference artifact filenames from JSON.
- Export full screenshot annotation layer data.
- Open a full-page annotation overlay immediately after screenshot capture, then save the annotated screenshot into the feedback list.

Acceptance:

- Clicking the primary export button downloads one `.zip`.
- The ZIP contains `feedback.json` plus every captured screenshot and recording.
- `feedback.json` references artifact filenames rather than embedding base64 blobs.

### W2: Multiple Recordings

Status: Implemented in committed source; covered by recording and browser tests.

Scope:

- Change the internal model from one recording to `recordings[]`.
- Add per-recording preview, download, and remove controls.
- Add recording duration metadata.
- Export every recording in the ZIP and JSON.

Acceptance:

- A reviewer can record twice and export one ZIP containing both recordings.

### W3: Annotation Polish

Status: In progress.

Scope:

- Keep draw/circle/text/select/move/resize.
- Add rectangle and arrow tools.
- Add keyboard delete for selected annotations.
- Add undo/redo or equivalent mistake recovery.
- Improve direct manipulation affordances where needed.

Implemented:

- Rectangle tool.
- Arrow tool with drag direction preserved.
- Undo for annotation changes.
- Keyboard delete/backspace for the selected annotation.
- Userback-style page annotation overlay with a floating toolbar, save, and cancel.
- Saved screenshots use a compact preview card with `Edit screenshot` to reopen the full-screen editor.
- Inline annotation toolbar/list controls were removed from the feedback form.
- Direct, multiline DOM text editing at screenshot canvas coordinates.
- Double-click screenshot text editing with commit, cancel, deletion, and one-step undo behavior.
- Direct recording text entry that remains in Text mode after placement.
- Inline screenshot-note add/edit/cancel/remove controls with one active editor.
- Excalidraw-style four-corner resize handles for text and geometric/freehand annotations.
- Real-time move and resize previews whose held-pointer geometry matches the committed result.
- Current-tab-preferred screenshot capture that hides Feetbag and flushes fresh video frames before drawing.
- Recording annotations and live previews use document CSS-pixel coordinates and repaint against coalesced window scroll, including active draw/circle/rectangle/arrow/text gestures, retained shape endpoints, undo, backing-store scaling, and viewport resize behavior.
- Recording `Select` mode with real-time move and shared four-corner resize behavior for draw, circle, rectangle, signed/degenerate arrow, and proportional multiline text annotations.
- Recording text double-click editing, blank-to-delete, Escape cancellation/deselection, selected-annotation keyboard deletion, and one-step Undo boundaries.
- Recording selection and transform previews remain page-pinned through scroll and correct at 0.5x/2x canvas backing scales; mobile controls wrap with a reachable 44px `Select` target.

Recording page pinning is intentionally limited to window page coordinates. DOM element attachment, fixed/sticky element special-casing, nested scrollers, recording-annotation JSON persistence, and recording burn-in remain out of scope.

### FW1A: Direct Text Editing

Status: Implemented and accepted in local Chrome.

Plan: `plans/phase-FW1A-direct-text-editing.md`.

Automated verification covers deterministic multiline geometry and export,
screenshot placement and editing semantics, recording placement, keyboard
ownership, responsive editor positioning, inline screenshot notes, and removal
of native prompt paths. A local Chrome walkthrough also covered multiline
placement, double-click edit and Escape cancellation, recording placement,
inline notes, screenshot composition, and ZIP inspection. That walkthrough
found and fixed the canvas pointer-focus regression before acceptance.

Acceptance:

- Reviewers can mark visual issues without needing separate written explanation for each screenshot.

### W4: Review And Export UX

Status: Backlog.

Scope:

- Add a final review panel before export.
- Show route, element comment count, screenshot count, recording count, and ZIP contents.
- Add clear empty-state copy explaining what will download.

Acceptance:

- A non-technical reviewer understands what is included before exporting.

## Phase FW2 - Standalone Package Readiness

Status: Implemented with release follow-up required.

Goal: Prepare the stabilized widget for extraction and reuse outside this repo.

Scope:

- Extract the embedded prototype into a standalone repo.
- Rename package to `@applauselab/feetbag` for GitHub Packages under the ApplauseLab organization.
- Build ESM output and `.d.ts` types.
- Keep vanilla `mountFeedbackWidget(config)` as the primary API.
- Keep zero backend dependency.
- Keep CSS self-contained via injected styles.
- Add README examples for Vite, React, Next, and plain script usage.

Current source state:

- The root live loader and pinned `./runtime` export are implemented. The source
  package declares version `0.1.0`; inspect registry/consumer metadata for installed artifacts.
- Tested runtime publication uses immutable source-SHA keys and ordered channel
  promotion. The historical uncommitted-worktree release note is not current source status.
- Package, hosted runtime, and proxy versions remain separate. Verify actual
  deployment evidence using [Handover](HANDOVER.md) and [Hosted Runtime](HOSTED-RUNTIME.md).
- Public/open-source preparation and package publication are separate follow-up work.

## Phase FW3 - Reliable Recording Audio

Status: Implementation committed; automated recording/session/widget and real
Chromium fake-media coverage are present. Physical-device audibility remains an
environment-specific acceptance check, not a claim established by CI.

Goal: Reliably capture microphone narration and browser-provided display audio
in exported recordings, with deterministic mixing, visible source status,
browser-compatible encoding, and complete failure cleanup.

Plan: `plans/phase-FW3-reliable-recording-audio.md`.

Scope:

- Mix microphone and available display audio into one recorder audio track.
- Enable the microphone by default with a live mute control.
- Give each recording an owned capture and cleanup lifecycle.
- Negotiate recorder formats and preserve content identity through ZIP export.
- Add permission copy, timer, source indicators, and actionable errors.
- Verify audible mixed output in a real Chromium browser before deployment.

Implementation and verification scope:

- Recording sessions own dedicated display/microphone capture, mixed output, recorder data, and one idempotent cleanup path. The recorder uses the display video track directly because live annotations are not burned in.
- Web Audio combines available display and microphone sources into exactly one recorder audio track; gain mute and explicit single-source/video-only fallbacks are covered.
- Permission copy, startup guard, elapsed timer, source status, actionable failures, MIME-derived artifact identity, and additive schema-v1 audio metadata are implemented.
- Browser-like tests cover source combinations, suspended-context resume/fallback, permission denial, gain mute, authoritative format identity, deferred cleanup exits, external display end during startup and recording, blocked restart while finalizing, recorder/startup errors, empty output, unmount, compatibility metadata, and combined comments/screenshot/multiple-recording ZIP export.
- Local Chrome recorded known generated display and microphone tones through the real mixer and `MediaRecorder`; `ffprobe` confirmed VP9 video and a 48 kHz stereo Opus track in the exported WebM.
- Use `bun run test`, `bun run typecheck`, `bun run build`, and `bun run test:e2e`
  for current verification. Record the actual outputs with the change; static
  phase labels do not establish physical-device audibility or deployed-version acceptance.

Acceptance:

- A reviewer can hear narration and available display audio in preview and export.
- Missing or denied audio sources degrade without losing the video recording.
- Every recording exit path releases its media and audio resources.
- The deployed runtime maps to committed, verified source.

## Verification

- `bun run test` (includes the required browser-like setup and publication/proxy tests)
- `bun run typecheck`
- `bun run build`
- `bun run test:e2e`, then targeted real-browser checks as needed. For long-lived
  demo work use the tmux workflow and `?runtime=local` described in [Handover](HANDOVER.md).
