# Phase FW1A - Direct Text Editing

FW1A completes the direct text-entry portion of FW1/W3 Annotation Polish. It replaces browser-native prompts with Excalidraw-style editing on screenshot and recording canvases, and replaces screenshot-note prompts with the widget's existing inline form pattern.

It preserves the current annotation layer and ZIP schema. FW2 package and runtime architecture are unaffected. Depends on Phase FW1, where the editable screenshot annotation layer lands.

## Decisions

| # | Decision | Choice |
| --- | --- | --- |
| 1 | Phase identity | FW1A follow-up within FW1 Annotation Polish |
| 2 | Annotation surfaces | Screenshot and recording Text tools |
| 3 | Editing surface | Inline DOM textarea positioned over the canvas |
| 4 | Creation gesture | Select Text, then click an empty canvas coordinate |
| 5 | Editing gesture | Double-click an existing text annotation |
| 6 | Commit behavior | Blur or `Ctrl/Cmd+Enter` commits |
| 7 | Cancel behavior | `Escape` cancels and restores the prior state |
| 8 | Multiline behavior | `Enter` inserts manual line breaks; no automatic wrapping |
| 9 | Empty text | New text is discarded; cleared existing text is deleted |
| 10 | Tool mode | Screenshot returns to Select; recording remains in Text |
| 11 | Appearance | Preserve the Feetbag white card, red outline, and typography |
| 12 | Undo boundary | One committed placement, edit, or deletion equals one undo step |
| 13 | Keyboard ownership | The focused editor owns text keys and blocks canvas shortcuts |
| 14 | Screenshot notes | Replace native prompts with inline add/edit textareas |
| 15 | Data contract | Preserve schema version 1 and the existing text annotation shape |
| 16 | Acceptance | Automated tests plus a real Chrome walkthrough; deployment is separate |

Decisions 3, 8, and 15 have non-trivial implications expanded in sections 0.1, 0.2, and 0.3.

## 0.1 Why Direct Editing

A centered modal would avoid `window.prompt`, but it would still disconnect entered text from its canvas position. The reference behavior is spatial: the reviewer clicks where the text belongs and types there.

A DOM textarea layered over the canvas provides native text selection, multiline input, focus, and keyboard behavior while the canvas remains responsible for saved rendering.

## 0.2 Why Manual Line Breaks

Automatic wrapping would require a persisted wrap width and reflow rules for move, resize, and export. Manual line breaks preserve a deterministic mapping between stored text and rendered lines while still supporting multiline feedback.

The annotation width follows the longest line. Its height follows the number of lines and current font size.

## 0.3 Why Preserve Schema Version 1

The existing annotation already stores text, position, dimensions, and font size. Newlines can remain inside the existing `text` string, so no new persisted field or schema version is needed.

Existing single-line annotations remain valid without migration.

## 1. Architecture

```text
Text tool click / text double-click
                 |
                 v
     Inline annotation textarea
     positioned from canvas coordinates
                 |
       input -> live auto-sizing
                 |
       commit / cancel boundary
                 |
                 v
       ScreenshotAnnotation state
          |                 |
          v                 v
   Canvas preview     Screenshot PNG
                      and JSON export
```

The screenshot and recording editors share one text-editing primitive. Each caller remains responsible for annotation state, undo history, tool mode, and rendering.

Screenshot notes use the existing feedback-panel textarea pattern rather than the canvas editor.

## 2. Data Contract

`ScreenshotAnnotation` retains its current text variant:

```ts
{
  id,
  kind: "text",
  x,
  y,
  text,
  width,
  height,
  fontSize
}
```

The `text` value may contain newline characters. Width represents the longest rendered line, including card padding. Height represents all lines, line spacing, and vertical padding.

No payload or ZIP schema migration is required.

## 3. UI Behavior

- Clicking blank canvas space in Text mode opens an empty editor at that coordinate.
- Double-clicking existing text opens the editor with its current content.
- The underlying annotation is omitted while its editor is visible, preventing duplicate text.
- Input grows horizontally to the longest line and vertically as lines are added.
- The editor mirrors the saved annotation's font, padding, background, and border.
- `Ctrl/Cmd+Enter` or focus leaving the editor commits.
- `Escape` cancels without adding undo history.
- Clearing existing text and committing removes the annotation.
- Screenshot canvas resize repositions and rescales the active editor.
- Canvas delete, screenshot cancel, and other global shortcuts do not fire while typing.
- Cleanup removes active editors and event listeners when overlays or the widget unmount.

## 4. Rendering

- Split annotation text into lines during canvas rendering.
- Render each line using a consistent line height.
- Measure the longest line for annotation width.
- Derive annotation height from line count and font size.
- Preserve existing move, hit-testing, selection, resize, composition, and JSON behavior.
- Resizing text changes font size and recalculates multiline dimensions.

## 5. Screenshot Notes

- `Add note` reveals an inline textarea with Add and Cancel controls.
- `Edit` replaces the note row with a populated textarea and Save, Cancel, and Remove controls.
- Only one screenshot-note editor is active at a time.
- Blank additions do nothing.
- Blank edits are not silently saved.
- Native `window.prompt` is removed from note entry.

## 6. Tests

Minimum automated coverage:

- New screenshot text appears at the selected coordinate.
- Multiline dimensions and exported text are preserved.
- Double-click editing starts with the existing value.
- Escape restores existing text and creates no undo entry.
- Blur and `Ctrl/Cmd+Enter` commit exactly once.
- Clearing existing text deletes it and Undo restores it.
- Backspace/Delete while typing does not delete the selected annotation.
- Recording text creation does not call `window.prompt`.
- Screenshot notes add, edit, cancel, remove, and export correctly.
- No reachable or dead annotation flow retains `window.prompt`.

Verification commands:

```sh
bun run test
bun run typecheck
bun run build
```

The browser walkthrough covers screenshot placement/editing, recording placement, focus behavior, responsive canvas positioning, screenshot composition, and ZIP inspection.

## 7. Workstreams

### Workstream A - Shared text geometry and rendering

Goal: the annotation model renders and measures deterministic multiline text.

- [x] Update multiline measurement and canvas rendering in `src/index.ts`.
- [x] Add the shared inline text-editor primitive and styles in `src/index.ts`.
- [x] Remove the unreachable legacy annotation helper block that still contains native prompts.

### Workstream B - Editor integrations

Goal: all active text-entry flows work without browser-native prompts.

- [x] Integrate creation and editing into the screenshot annotation overlay in `src/index.ts`.
- [x] Integrate creation into the recording annotation overlay in `src/index.ts`.
- [x] Preserve each surface's existing post-commit tool mode.
- [x] Add inline screenshot-note add/edit state in `src/index.ts`.
- [x] Ensure overlay and widget teardown clean up active editors.

### Workstream C - Regression coverage and documentation

Goal: lock the behavior and reconcile project documentation.

- [x] Add direct text and screenshot-note coverage in `tests/feedback-widget.test.ts`.
- [x] Update `tests/setup.ts` only if additional keyboard or focus globals are required.
- [x] Update `docs/PHASES.md`, `docs/BACKLOG.md`, and `docs/HANDOVER.md` after implementation.
- [x] Correct the recording burn-in claim in `README.md` unless recording composition is fixed separately.
- [x] Complete a real Chrome walkthrough after automated verification passes.

## 8. Open Questions / Known Limitations

There are no unresolved FW1A design questions.

The current recording compositor appears to draw only the source video, despite the README claiming annotations are burned into the exported WebM. Correcting recording composition for every annotation type is larger than FW1A and should be tracked under Recording UX.

FW1A verifies direct recording text entry and overlay rendering only. Documentation must not continue asserting verified burn-in until that separate defect is fixed.

## 9. Out Of Scope

- Automatic word wrapping.
- Rich-text formatting, colors, fonts, alignment, or font controls.
- Text rotation.
- Mobile IME-specific redesign beyond normal textarea behavior.
- Redo or broader annotation manipulation polish.
- Recording compositor repair.
- Replacement of native removal confirmations.
- Runtime deployment or package publication.

## 10. Files Touched

New:

- `plans/phase-FW1A-direct-text-editing.md`

Modified:

- `src/index.ts`
- `tests/feedback-widget.test.ts`
- `tests/setup.ts` if additional DOM globals are required
- `docs/PHASES.md`
- `docs/BACKLOG.md`
- `docs/HANDOVER.md`
- `README.md` to reconcile recording burn-in documentation

## 11. Phase Boundary

Done when:

1. Screenshot text can be created and edited directly at its canvas position without a native prompt.
2. Recording text can be entered directly on the recording overlay without a native prompt.
3. Multiline text renders consistently in the editor, screenshot preview, composed PNG, and exported annotation data.
4. Commit, cancellation, empty-text deletion, tool switching, and Undo follow the locked decisions.
5. Screenshot notes use inline add/edit controls.
6. No `window.prompt` remains in active or obsolete annotation/note code.
7. Automated tests, typecheck, and build pass.
8. A real Chrome walkthrough succeeds for screenshot, recording, notes, and ZIP inspection.
9. No staging deployment or package publication is required to close FW1A.

Not done yet:

- Recording annotation burn-in correction - Recording UX follow-up.
- Redo and broader manipulation polish - remaining FW1/P0 Annotation Polish backlog.
- Runtime deployment and package publication - release follow-up after source and artifact traceability is restored.

No ADR is required. These are local, reversible interaction decisions that belong in this phase plan.
