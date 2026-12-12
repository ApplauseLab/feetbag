# Feetbag Architecture

Source map reconciled 2026-12-08. [Glossary](GLOSSARY.md) defines the domain terms;
[Handover](HANDOVER.md) separates source capability from deployed release evidence.

## Host Interface And Entry Points

The host learns `mountFeedbackWidget(config): MountedFeedbackWidget`, then calls
`unmount()` during teardown. Public config/payload types live in `src/types.ts`.

- `src/loader.ts`: package-root live loader. Fetches a manifest or uses a supplied
  runtime URL, imports the module, then mounts it. Disabled loading is a no-op;
  cancellation and the overall load deadline prevent late mount/error callbacks.
  Native module evaluation cannot be interrupted after it begins.
- `src/index.ts`: pinned-runtime re-exports. Hosts bundle this adapter when they
  cannot permit remote code or want updates tied to their own deployments.
- The loader and pinned runtime share the same interface. See
  [ADR 0001](adr/0001-live-loader-and-pinned-runtime.md) and [Hosted Runtime](HOSTED-RUNTIME.md).
- `src/protocol.ts`: loader-to-runtime protocol version, checked by the loader and
  exported by the runtime; see [ADR 0002](adr/0002-loader-runtime-protocol.md).

## Ownership Map

| Module | Owns | Caller does not coordinate |
| --- | --- | --- |
| `widget/mount.ts` | Panel/editor text, expansion, DOM media views, selection UI | Committed collection mutation, attachment URL release, persisted snapshots, removal Undo data |
| `widget/theme.ts` | Theme token sets scoped by `data-afw-theme` on independently mounted surfaces | Global class-substring token overrides between widgets |
| `draft/model.ts` | Committed items, mutation rules, active media IDs, frozen owned metadata, removal Undo, attachment URLs | URL reachability across live/undo state, partial hydration cleanup, stale screenshot replacement |
| `draft/persistence.ts` | Hydration/save ordering, edit version, storage-error/conflict messages, successful-clear callback ordering, store release on dispose | Whether hydration can overwrite an early edit or a completed clear can erase a later edit |
| `draft-store.ts` | IndexedDB schema, connection lifetime, active-session lookup, per-key write queue, optimistic revisions/tombstones | IndexedDB transactions, inter-widget lost-update detection, connections blocking upgrades |
| `recording/session.ts` | Recording phases, acquired streams, audio mixer, recorder, toolbar/overlay, result identity, cleanup | Provisional-resource unwinding or late recorder events |
| `capture/screenshot-operation.ts` | Screenshot capture/edit exclusivity, abort, acquisition, area selection, crop, annotation, composition, capture page, stale-result rejection, error messages, capture-owner release | Liveness checks after each await, obsolete finalizers, discarding late composition |
| `capture/screen-capture.ts` | Shared still-capture acquisition with owner tokens and fresh-frame waiting | Reusing or releasing a screenshot stream across mounts |
| `annotation/canvas.ts` | Tools, pointer ownership, gesture previews, committed annotations, selection, text editor, annotation Undo | Gesture lifecycle and manipulation history |
| `annotation/screenshot-editor.ts` | Screenshot-specific annotation view, temporary image URL, save/cancel/abort | Full-page editor DOM teardown |
| `annotation/recording-overlay.ts` | Recording-specific annotation view, document projection, per-page histories | Scroll/route projection and overlay interaction policy |
| `export/package.ts` | Immutable report/attachment snapshot and filename assignment | Rebuilding old exports from current mutable UI state |
| `export/zip.ts` | Stored-entry ZIP headers, CRC-32, central directory, output Blob | Binary ZIP layout |

Paths in the table are relative to `src/`. `widget/dom.ts` and icons/styles are
presentation helpers. `capture/image.ts`, `capture/area-selection.ts`,
`capture/streams.ts`, and `recording/media.ts` support their owning modules.
`page-context.ts` snapshots attribution; `page-navigation.ts` observes same-document navigation.

Each widget root and body-mounted picker/crop/annotation surface receives its own
`data-afw-theme` value. Mount passes the resolved theme through capture and recording
session/overlay interfaces; descendants inherit that surface's tokens. Differently
themed widgets can coexist without the last mounted stylesheet recoloring the others.
Annotation ink is content, not a theme token.

## Lifecycles And Invariants

### Draft And Removal Undo

1. The model opens persistence. A committed edit during hydration wins over stored
   data; an early edit followed by disposal still has a logical snapshot to save.
2. Semantic mutations replace frozen committed state and schedule persistence.
   The widget never reconstructs a persisted draft or supplies an undo data snapshot.
3. Removal persists the item as absent but retains the prior state for one
   six-second Undo. A subsequent committed edit/removal or expiry ends that Undo.
4. Attachment URLs remain live while reachable from either current state or the
   pending Undo state. Replacement, expiry, clear, and disposal reconcile ownership.
   Screenshot state keeps rendered/original Blobs and only one preview URL; no base64 copy.
5. Clear resets live state in the successful storage callback, after the edit-version
   check. Concurrent edits or storage conflicts preserve feedback. Editor resets
   happen in that same turn. Export does not clear a draft.
6. Disposal closes the store after its started saves settle, including an early
   edit saved after disposal during hydration. A `versionchange` closes the
   connection at once; later saves warn while the live draft stays exportable.

Unfinished textarea values belong to the view, not committed persistence. Render
preserves active textarea focus/selection/scroll. Undo expiry removes its banner
in place so typing and IME composition do not lose their DOM node.

### Capture And Recording

Screenshot capture/edit has one abortable operation per mount, owned by
`capture/screenshot-operation.ts`. Its continuations check liveness after async work,
especially before handing a result to the widget's commit callbacks. Clear cancels it
and unmount disposes it; an obsolete finalizer cannot reopen a newer operation's
panel. Composition may finish internally after cancellation, but its result is discarded.
The widget supplies only surface hide/show, current-state lookup, commit, error, and
settle callbacks; it keeps the screenshot choices, expansion, and open state.

Still screenshots can share a capture stream through owner tokens. Recordings
acquire dedicated streams instead. The recording session owns `starting`,
`recording`, `finishing`, and `ended` transitions; the widget consumes a completed
recording only through its callback. First stop fixes duration/end-page attribution;
disposal discards rather than publishing a late result.

The annotation canvas is shared by two adapters. Screenshot points are image
coordinates. Recording points are document CSS pixels projected against window
scroll; route changes switch page-local annotations/history while the recording
continues. Recording annotations do not modify exported recording bytes.

### Export And Distribution

Export first freezes JSON metadata and assigns filenames alongside immutable Blob
references. ZIP generation consumes that snapshot; later edits/removals do not
change a re-export. The ZIP writer calculates CRC over a temporary byte view and
retains the original Blob as the stored entry. Remaining memory/time limits are
measured in [Export Performance](EXPORT-PERFORMANCE.md).

Runtime distribution is independent of feedback data. Tested bundles are published
under immutable source-SHA keys; mutable channels select releases. Installed loader
code changes only when the host updates its package. Proxy code deployment is also
separate from runtime promotion.

## Verification Map

| Concern | Focused suites |
| --- | --- |
| Widget shell/event shielding | `tests/widget-presentation.test.ts` |
| Element comments, persistence/removal integration | `tests/widget-elements.test.ts`, `tests/widget-draft.test.ts` |
| Screenshot acquisition/notes/text/geometry | `tests/widget-screenshot-*.test.ts` |
| Recording lifecycle/controls/gestures/coordinates/navigation/selection | `tests/widget-recording-*.test.ts` |
| Cross-artifact export integration | `tests/widget-export.test.ts` |
| Shared harnesses | `tests/harness/{widget,canvas,screenshot,export,recording,wait,indexeddb}.ts` |
| Editor preservation/late composition | `tests/editor-lifecycle.test.ts` |
| Screenshot operation exclusivity/abort/stale results | `tests/screenshot-operation.test.ts` |
| Committed model, storage ordering/conflicts | `tests/draft-model.test.ts`, `tests/draft-persistence.test.ts`, `tests/draft-store.test.ts` |
| Annotation mechanics, recording session | `tests/annotation-*.test.ts`, `tests/recording-session.test.ts` |
| Export snapshot and ZIP interoperability | `tests/export-package.test.ts`, `tests/zip.test.ts` |
| Loader behavior | `tests/loader.test.ts`, `tests/loader-lifecycle.test.ts`, `tests/loader-protocol.test.ts` |
| Released loaders against the candidate runtime | `e2e/loader-compatibility.spec.ts` with `tests/fixtures/loaders/` |
| Independent widget/overlay themes | `e2e/theme.spec.ts` |
| Publication/proxy invariants | `tests/deployment/`, invoked by `tests/deployment.test.ts` |
| Real Chromium flows | `e2e/` with fake media devices; Playwriter for targeted real-browser checks |

The 128 original widget test expressions were moved without changing their bodies;
the suite is grouped by behavior rather than one 4,153-line file. Harnesses contain
fixture/interaction mechanics, not assertions that replace the behavior under test.
Manual ZIP measurement runners under `tests/benchmarks/` are excluded from normal
test discovery; see the measurement document for invocation.
