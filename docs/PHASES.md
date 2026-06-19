# Feetbag Phases

This planning file belongs to `@applauselab/feetbag` and should move with the package.

## Product Direction

The initial widget is a local-only, reusable feedback capture app. It does not
call a backend. A reviewer collects element feedback, screenshots, annotations,
and recordings, then exports one local ZIP containing `feedback.json` and all
artifact files.

## Grill Decisions

- Local-only is the initial operating mode.
- Package extraction/publishing is deferred until the initial version stabilizes.
- The primary output is one ZIP, not separate JSON/screenshot/recording files.
- Reviewers can add as many element comment groups, screenshots, and recordings as needed.
- Screenshot annotations are V1 scope and should move toward a Lightshot/Excalidraw-style editable layer model.
- Export includes full annotation layer data, not only annotation counts.
- Redaction, AI assist, submission adapters, app-provided metadata, and session replay are deferred.
- Recording is part of the initial version.

## Phase FW0 - Embedded Prototype

Status: Complete.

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

Status: Implemented in current package slice.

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

Status: Implemented in current package slice.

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

Status: Deferred.

Goal: Prepare the stabilized widget for extraction and reuse outside this repo.

Scope:

- Extract the embedded prototype into a standalone repo.
- Rename package to `@applauselab/feetbag` for GitHub Packages under the ApplauseLab organization.
- Build ESM output and `.d.ts` types.
- Keep vanilla `mountFeedbackWidget(config)` as the primary API.
- Keep zero backend dependency.
- Keep CSS self-contained via injected styles.
- Add README examples for Vite, React, Next, and plain script usage.

## Verification

- `bun test`
- `bun run typecheck`
- `bun --filter @app/web test src/features/feedback`
- `bun --filter @app/web typecheck`
