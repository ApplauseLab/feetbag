import type { FeedbackDraftIdentity } from "../draft-store.js";
import type { FeedbackElementComment, FeedbackPageContext, FeedbackSelectedElement, ScreenshotAnnotation } from "../types.js";
import { samePage } from "../page-context.js";
import { createDraftPersistence } from "./persistence.js";
import { addCommentForElement, appendCommentAtIndex, removeElementComment, sameElement, updateElementComment, type FeedbackDraft, type PersistedRecordingState, type PersistedScreenshotState, type RecordingState, type ScreenshotState } from "./items.js";

export type DraftRemoval =
  | { readonly kind: "element"; readonly index: number; readonly commentIndex?: number }
  | { readonly kind: "screenshot"; readonly id: string; readonly noteIndex?: number }
  | { readonly kind: "recording"; readonly id: string };

interface DraftView {
  readonly elementComments: readonly FeedbackElementComment[];
  readonly recordings: readonly RecordingState[];
  readonly screenshots: readonly ScreenshotState[];
  readonly activeRecordingId: string | null;
  readonly activeScreenshotId: string | null;
}

const emptyDraft = (): DraftView => ({ elementComments: [], recordings: [], screenshots: [], activeRecordingId: null, activeScreenshotId: null });

// Freeze owned metadata, never caller objects. Blobs are already immutable and
// structuredClone shares their backing data rather than copying attachment bytes.
function freeze<T>(value: T): T {
  if (value && typeof value === "object" && !(value instanceof Blob) && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function own<T>(value: T): T {
  return freeze(structuredClone(value));
}

/** Owns committed items, their attachment URLs, persistence, and one removal undo. */
export function createOwnedFeedbackDraft(options: {
  readonly identity: FeedbackDraftIdentity;
  readonly onChange: (reason?: "undo-expired") => void;
  readonly onSession: (reviewSessionId: string | null) => void;
}) {
  let state = freeze(emptyDraft());
  let disposed = false;
  let clearing = false;
  let pending: { before: DraftView; message: string; timer: number } | null = null;
  const urls = new Set<string>();
  const persistence = createDraftPersistence({
    identity: options.identity,
    snapshot,
    onChange: options.onChange,
    onHydrate: (saved, session) => {
      options.onSession(session);
      if (!saved || disposed) return;
      // Build completely before publishing. Failed allocation leaves no partial hydration.
      try {
        state = freeze({
          ...saved,
          recordings: saved.recordings.map((item) => ({ ...item, url: allocate(item.blob) })),
          screenshots: saved.screenshots.map((item) => ({ ...item, url: allocate(item.blob) })),
        });
      } finally { releaseUnusedUrls(); }
    },
  });

  function allocate(blob: Blob) {
    const url = URL.createObjectURL(blob);
    urls.add(url);
    return url;
  }

  function releaseUnusedUrls() {
    const retained = new Set<string>();
    if (!disposed) {
      for (const draft of [state, pending?.before]) {
        if (draft) for (const item of [...draft.recordings, ...draft.screenshots]) retained.add(item.url);
      }
    }
    for (const url of urls) if (!retained.has(url)) {
      urls.delete(url);
      URL.revokeObjectURL(url);
    }
  }

  function finishUndo() {
    if (pending) window.clearTimeout(pending.timer);
    pending = null;
  }

  function commit(next: DraftView) {
    if (disposed) return false;
    finishUndo();
    state = freeze(next);
    releaseUnusedUrls();
    persistence.save();
    options.onChange();
    return true;
  }

  function snapshot(): FeedbackDraft {
    return {
      elementComments: [...state.elementComments],
      recordings: state.recordings.map(({ url: _url, ...item }) => item),
      screenshots: state.screenshots.map(({ url: _url, ...item }) => item),
      activeRecordingId: state.activeRecordingId,
      activeScreenshotId: state.activeScreenshotId,
    };
  }

  return {
    ready: persistence.ready,
    view: (): DraftView => state,
    error: persistence.error,
    undoMessage: () => pending?.message ?? null,
    hasItems: () => state.elementComments.length + state.recordings.length + state.screenshots.length > 0,
    select(kind: "screenshot" | "recording", id: string) {
      if (disposed) return;
      if (kind === "screenshot" && !state.screenshots.some((item) => item.id === id)) return;
      if (kind === "recording" && !state.recordings.some((item) => item.id === id)) return;
      state = freeze(kind === "screenshot" ? { ...state, activeScreenshotId: id } : { ...state, activeRecordingId: id });
    },
    addComment(element: FeedbackSelectedElement, page: FeedbackPageContext, text: string) {
      if (disposed || !text.trim()) return -1;
      const elementComments = addCommentForElement([...state.elementComments], own(element), own(page), text.trim());
      const index = elementComments.findIndex((item) => samePage(item.page, page) && sameElement(item.element, element));
      commit({ ...state, elementComments });
      return index;
    },
    saveComment(elementIndex: number, commentIndex: number | null, text: string) {
      if (!text.trim() || !state.elementComments[elementIndex]) return false;
      if (commentIndex !== null && state.elementComments[elementIndex]!.comments[commentIndex] === undefined) return false;
      const elementComments = commentIndex === null
        ? appendCommentAtIndex([...state.elementComments], elementIndex, text.trim())
        : updateElementComment([...state.elementComments], elementIndex, commentIndex, text.trim());
      return commit({ ...state, elementComments });
    },
    addRecording(item: PersistedRecordingState) {
      if (disposed || state.recordings.some((recording) => recording.id === item.id)) return false;
      return commit({ ...state, recordings: [{ ...own(item), url: allocate(item.blob) }, ...state.recordings], activeRecordingId: item.id });
    },
    addScreenshot(item: PersistedScreenshotState) {
      if (disposed || state.screenshots.some((screenshot) => screenshot.id === item.id)) return false;
      return commit({ ...state, screenshots: [{ ...own(item), url: allocate(item.blob) }, ...state.screenshots], activeScreenshotId: item.id });
    },
    replaceScreenshot(original: ScreenshotState, blob: Blob, annotations: ScreenshotAnnotation[]) {
      if (disposed || !state.screenshots.includes(original)) return false;
      const ownedAnnotations = own(annotations);
      const replacement = { ...original, blob, url: allocate(blob), contentType: blob.type || "image/png", annotations: ownedAnnotations };
      return commit({ ...state, screenshots: state.screenshots.map((item) => item === original ? replacement : item) });
    },
    saveNote(id: string, index: number | null, text: string) {
      if (!text.trim() || !state.screenshots.some((item) => item.id === id)) return false;
      if (index !== null && state.screenshots.find((item) => item.id === id)!.notes[index] === undefined) return false;
      return commit({ ...state, screenshots: state.screenshots.map((item) => item.id !== id ? item : {
        ...item, notes: index === null ? [...item.notes, text.trim()] : item.notes.map((note, i) => i === index ? text.trim() : note),
      }) });
    },
    remove(target: DraftRemoval) {
      if (disposed) return false;
      const before = state;
      let next: DraftView;
      let message: string;
      if (target.kind === "element") {
        if (!state.elementComments[target.index]) return false;
        if (target.commentIndex !== undefined && state.elementComments[target.index]!.comments[target.commentIndex] === undefined) return false;
        const elementComments = target.commentIndex === undefined
          ? state.elementComments.filter((_, index) => index !== target.index)
          : removeElementComment([...state.elementComments], target.index, target.commentIndex);
        next = { ...state, elementComments };
        message = target.commentIndex === undefined ? "Element removed" : "Comment removed";
      } else if (target.kind === "recording") {
        if (!state.recordings.some((item) => item.id === target.id)) return false;
        const recordings = state.recordings.filter((item) => item.id !== target.id);
        next = { ...state, recordings, activeRecordingId: recordings[0]?.id ?? null };
        message = "Recording removed";
      } else {
        if (!state.screenshots.some((item) => item.id === target.id)) return false;
        if (target.noteIndex !== undefined && state.screenshots.find((item) => item.id === target.id)!.notes[target.noteIndex] === undefined) return false;
        const screenshots = target.noteIndex === undefined
          ? state.screenshots.filter((item) => item.id !== target.id)
          : state.screenshots.map((item) => item.id !== target.id ? item : { ...item, notes: item.notes.filter((_, index) => index !== target.noteIndex) });
        next = { ...state, screenshots, activeScreenshotId: target.noteIndex === undefined ? screenshots[0]?.id ?? null : state.activeScreenshotId };
        message = target.noteIndex === undefined ? "Screenshot removed" : "Note removed";
      }
      finishUndo();
      state = freeze(next);
      pending = { before, message, timer: window.setTimeout(() => {
        finishUndo();
        releaseUnusedUrls();
        options.onChange("undo-expired");
      }, 6000) };
      releaseUnusedUrls();
      persistence.save();
      options.onChange();
      return true;
    },
    undo() {
      if (!pending || disposed || clearing) return false;
      return commit(pending.before);
    },
    async clear(onCleared: () => void) {
      if (disposed) return false;
      clearing = true;
      try {
        return await persistence.clear(() => {
          finishUndo();
          state = freeze(emptyDraft());
          releaseUnusedUrls();
          onCleared();
          options.onChange();
        });
      } finally { clearing = false; }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      persistence.dispose();
      finishUndo();
      releaseUnusedUrls();
      // Keep logical state for persistence's early-edit/dispose hydration path.
    },
  };
}
