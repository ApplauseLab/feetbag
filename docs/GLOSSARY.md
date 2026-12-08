# Feetbag Glossary

| Term | Meaning / owner |
| --- | --- |
| Host | Application embedding Feetbag. Calls mount/unmount; owns its own navigation and lifecycle. |
| Live loader | Package-root adapter that resolves a hosted runtime. Its installed code is independent of channel updates. |
| Pinned runtime | `@applauselab/feetbag/runtime`, bundled by the host rather than remotely imported. |
| Channel / release | Mutable manifest selecting an immutable source-SHA-addressed runtime bundle. Neither is feedback storage. |
| Review session | Draft identity scoped with origin, project, and environment; an omitted session can resume the active local draft. |
| Committed draft | Saved element comments, screenshots/notes/annotations, recordings, and active media IDs. Owned by `draft/model.ts`. |
| Editor draft | Unfinished UI text. Survives unrelated renders within a mount, but is not persisted across reloads. |
| Artifact / attachment | Captured screenshot or recording Blob plus metadata. A preview URL is a temporary view of the Blob, not its identity or stored bytes. |
| Original screenshot | The unannotated Blob retained for re-editing and optional annotated-export original file. No separate original preview URL or base64 representation is retained. |
| Removal Undo | One six-second committed-item rollback owned by the draft model. Removed media stays owned until expiry or another committed change. |
| Annotation Undo | Gesture/edit history within an annotation canvas; independent of removal Undo. Redo is not implemented. |
| Export snapshot | Frozen report JSON and immutable attachment references captured together. Enables stable re-export after live edits/removal. |
| Capture page | Immutable page attribution recorded when selecting/capturing feedback, not whichever route is open during export. |
| Page key | Origin, pathname, query, and hash used to group recording-overlay annotations and navigation history. |
| Image coordinates | Screenshot annotation geometry measured against original image dimensions. |
| Document CSS pixels | Recording-overlay geometry measured relative to window document scroll; distinct from canvas backing-store pixels. |
| Capture owner | Token retaining a shared still-capture session; final-owner release ends it. Recordings own dedicated capture streams. |
| Screenshot operation | Abortable capture/edit lifetime in a mounted widget. Its pending result must remain live before commit. |
| Recording session | Transactional owner of capture/audio/recorder/controls and starting → recording → finishing → ended transitions. |
| Theme root | Independently mounted surface marked with `data-afw-theme`; its descendants inherit only that surface's theme tokens. |
| Draft revision | IndexedDB optimistic-concurrency version; prevents one widget/tab silently overwriting another's committed state. |
| Edit version | Mount-local persistence counter that detects changes while hydration or clear is pending. |
| Tombstone | Stored deleted draft revision. Prevents stale saves from resurrecting an already-cleared revision. |
| Module / interface / seam | A module hides behavior behind an interface (including lifetime/ordering rules); the seam is where callers cross that interface. |

See [Architecture](ARCHITECTURE.md) for ownership and call sequences, and
[Backlog](BACKLOG.md) for product capabilities that are not implemented.
