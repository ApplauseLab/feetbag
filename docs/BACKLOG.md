# Feetbag Backlog

Source reviewed: `https://app.storylane.io/share/n5gw8vfzgkat` via Playwriter on 2026-06-17.

The Storylane demo presents Userback's feedback flow as: open widget, optionally
let AI classify feedback, capture screenshot, annotate, add screenshot comments,
redact sensitive data, record video/audio with annotations, submit a
high-context report with metadata and session replay.

## Observed Feature Inventory

- Feedback launcher: a persistent `Feedback` button starts the flow.
- AI assist or manual feedback type: AI can classify the feedback type automatically, with dropdown selection as a fallback.
- Screenshot capture: users can instantly capture the current screen; the screenshot tool can open by default.
- Screenshot annotation: users can draw, highlight, and mark up screenshots.
- Screenshot comments: users can click anywhere on the screenshot and leave point-specific comments.
- Redaction: users can blur or block out personal/confidential details before submitting.
- Video recording: users can record interactions instead of, or in addition to, screenshots.
- Real-time recording annotations: users can annotate while recording screen and voice.
- Fast submit flow: after visuals and description are attached, one submit sends a detailed report.
- Review-ready report: report bundles screenshots, videos, description, comments, metadata, and session replay context.

## Current V1 Scope

Source status reconciled 2026-12-08. This is the product backlog, not the current
deployment ledger. See [Handover](HANDOVER.md), [Architecture](ARCHITECTURE.md), and
[Export Performance](EXPORT-PERFORMANCE.md) for operations, ownership, and measured limits.

- Local-only ZIP export.
- Multiple element comment groups, screenshots, and recordings; no product count
  cap, but browser storage/memory and classic ZIP format limits still apply.
- Editable/resizable screenshot annotations.
- Full annotation layer data in `feedback.json`.
- Route/browser/element reproduction context.

## Implemented

- `@applauselab/feetbag` package with `mountFeedbackWidget(config)`.
- Self-contained injected CSS.
- Element comments grouped by selected element with add/edit/remove.
- Route/browser/element context in JSON.
- Explicit entire-selected-surface and selected-area capture (`captureMode: "full"` remains the stable export value).
- Userback-style full-page annotation overlay after screenshot capture.
- Host-provided `screenshotProvider` hook.
- Multiple screenshots.
- Screenshot notes.
- Annotation tools: draw, circle, rectangle, arrow, text.
- Direct annotation select, real-time move, four-corner real-time resize, multiline text placement, and double-click text edit.
- Annotation undo and keyboard delete/backspace for the selected annotation.
- Inline screenshot-note add/edit/cancel/remove controls.
- Direct recording text placement without browser-native prompts.
- Compact screenshot cards with `Edit screenshot` reopening the full-screen editor.
- Multiple recordings with preview, remove, individual download, duration metadata.
- Primary ZIP export containing `feedback.json`, screenshots, and recordings.
- `schemaVersion: 1`.
- Per-recording display capture, transactional startup, and idempotent cleanup.
- One-track Web Audio mixing for microphone narration plus available display audio, with gain-based microphone mute and explicit single-source/video-only fallback.
- Recorder MIME negotiation with aligned preview, JSON filename/content type, download extension, and ZIP path.
- Pre-recording permission copy, guarded startup, elapsed timer, separate microphone/display-audio status, and actionable recording errors.
- Automated recording coverage for source combinations, denials, mute, encoding identity, external share end, failures, empty output, cleanup, and unmount.
- Window-scroll page pinning for recording annotations: draw, circle, rectangle, arrow, text, and live previews use document CSS-pixel coordinates while the fixed viewport canvas repaints on coalesced scroll. Shape endpoints remain stable across scroll and release, CSS/backing canvas scales stay aligned, timer ticks preserve active controls, and dragged toolbars re-clamp after viewport shrink.
- IndexedDB-backed drafts preserve committed comments, screenshots, notes, annotations, recordings, and active artifact selections across routes, remounts, refreshes, and browser restarts until an explicit in-widget clear.
- Cross-page drafts attach capture-page context to element comments and screenshots and start/end page context to recordings.
- Dedicated recording `Select` mode with fixed-display selection handles, continuous move/four-corner resize previews, shared transforms across every annotation kind, text double-click editing, keyboard deletion, cancellation, and one-step Undo commits.

The current page-pinning boundary excludes DOM element attachment, fixed/sticky element special-casing, nested scrollers, recording-annotation JSON persistence, and burn-in to exported recordings.

## P0: Annotation Polish

Goal: make screenshot markup feel like a minimum Lightshot/Excalidraw workflow.

Scope:

- Add redo.
- Consider highlighter after rectangle/arrow.

Acceptance:

- A reviewer can mark, correct, and export visual feedback without restarting screenshot capture.

## P1: Review Before Export

Goal: make the ZIP export understandable for non-technical reviewers.

Scope:

- Show a review panel before export.
- List counts for element groups, comments, screenshots, annotations, and recordings.
- Show the route and environment.
- Explain that one ZIP will be downloaded locally.

Acceptance:

- A reviewer understands what will be included before export.

## P2: Screenshot Point Comments

Goal: support comments tied to visual coordinates, not only DOM elements.

Scope:

- Let users click on captured screenshot to add numbered pins.
- Each pin has editable comments.
- Pins can be moved/removed.
- Pin comments appear in JSON with screenshot-relative coordinates.

Acceptance:

- Reviewer can comment on whitespace, layout gaps, image content, canvas, or charts.

## P2: Recording UX

Goal: make recording safer and clearer.

Status: Recording audio/lifecycle implementation is committed and covered by
session, widget-integration, and Chromium e2e tests. Generated-tone Chrome
verification is historical evidence; physical-device/share-dialog audibility
still requires environment-specific acceptance. Deployment state is checked
separately rather than inferred from this backlog.

Scope:

- Microphone capture is requested and enabled by default, with immediate gain-based mute.
- Pre-recording copy explains screen, microphone, and conditional display-audio capture.
- The recording toolbar shows elapsed time and separate source status.
- Add discard/remove affordance, already covered by recording remove control.
- Include recording filename, content type, size, duration, and created time in JSON.
- Composite live recording annotations into exported WebM output; the current overlay is not burned in.

Acceptance:

- Reviewer can record, preview, remove, and export multiple videos without losing form comments.

## P3: Redaction Tools

Goal: reduce privacy risk before users export visual artifacts.

Status: Deferred.

Scope:

- Add blur/block rectangle tool for screenshots.
- Add undo/redo for redactions.
- Require explicit confirmation before recording/exporting if sensitive content may be present.
- Add config to disable visual capture entirely for sensitive apps.

## P3: App Metadata

Goal: let host apps add reproducibility context.

Status: Deferred.

Scope:

- Add optional `metadata` config for fields like role, tenant, build SHA, and feature flags.
- Include metadata in `feedback.json`.

## P4: Optional Submission Adapters

Goal: keep local-first behavior while allowing future hosted integrations.

Status: Deferred.

Scope:

- Add optional `onSubmit` hook receiving payload and local blobs.
- If `onSubmit` is absent, default remains ZIP export.
- Support examples for GitHub Issue, Linear, S3 pre-signed upload, and custom endpoint.

## P4: Session Replay Metadata

Goal: capture enough breadcrumbs for reproduction without full session replay complexity.

Status: Deferred.

Scope:

- Capture recent route changes.
- Capture recent clicks/inputs as sanitized breadcrumbs.
- Redact typed values by default.
- Add config for allowlisted fields.
- Include last N breadcrumbs in JSON.
