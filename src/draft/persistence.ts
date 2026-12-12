import { FeedbackDraftClosedError, FeedbackDraftConflictError, openFeedbackDraft, type FeedbackDraftIdentity, type FeedbackDraftStore } from "../draft-store.js";
import type { FeedbackDraft } from "./items.js";

const UPGRADED_ELSEWHERE = "Feedback storage was updated by another page. Keep this page open and export before reloading.";
const upgradedElsewhere = (cause: unknown) => cause instanceof FeedbackDraftClosedError && cause.versionChanged;

/** Owns hydration/save ordering and conflict handling for one mounted draft. */
export function createDraftPersistence(options: {
  readonly identity: FeedbackDraftIdentity;
  readonly snapshot: () => FeedbackDraft;
  readonly onHydrate: (draft: FeedbackDraft | null, reviewSessionId: string | null) => void;
  readonly onChange: () => void;
}) {
  let hydrating = true;
  let changedDuringHydration = false;
  let disposed = false;
  let editVersion = 0;
  let error: string | null = null;
  let store: FeedbackDraftStore<FeedbackDraft> | null = null;
  const ready = hydrate();

  function save() {
    if (disposed) return;
    editVersion += 1;
    if (hydrating) {
      changedDuringHydration = true;
      return;
    }
    writeSnapshot();
  }

  function writeSnapshot() {
    if (!store) return;
    void store.save(options.snapshot()).catch((cause) => {
      if (disposed || error) return;
      error = cause instanceof FeedbackDraftConflictError
        ? "This feedback draft changed in another widget or tab. Your feedback is still here; export it before reopening."
        : upgradedElsewhere(cause)
          ? UPGRADED_ELSEWHERE
          : "Feedback could not be saved in this browser. Keep this page open and export before leaving.";
      options.onChange();
    });
  }

  async function hydrate() {
    let opened: FeedbackDraftStore<FeedbackDraft> | null = null;
    try {
      opened = await openFeedbackDraft<FeedbackDraft>(options.identity);
      const draft = await opened.load();
      if (disposed) {
        if (changedDuringHydration) await opened.save(options.snapshot());
        return;
      }
      store = opened;
      options.onHydrate(changedDuringHydration ? null : draft, opened.reviewSessionId);
    } catch {
      if (disposed) return;
      error = "Feedback storage is unavailable. Keep this page open and export before leaving.";
    } finally {
      // Disposed or failed hydration never hands the store over; close() waits for its early save.
      if (opened !== store) void opened?.close();
      if (!disposed) {
        hydrating = false;
        if (changedDuringHydration) writeSnapshot();
        options.onChange();
      }
    }
  }

  return {
    ready,
    save,
    error: () => error,
    /** Reset the live draft in the same turn as the version check, before another edit can arrive. */
    async clear(onCleared: () => void = () => undefined): Promise<boolean> {
      const version = editVersion;
      await ready;
      if (!store || disposed || version !== editVersion) return false;
      try {
        await store.clear();
        // A later save is queued after this clear. Keep the live draft too, rather than
        // asking the caller to discard edits that storage is about to restore.
        if (disposed || version !== editVersion) return false;
        onCleared();
        return true;
      } catch (cause) {
        if (disposed) return false;
        error = cause instanceof FeedbackDraftConflictError
          ? "This feedback draft changed in another widget or tab. Reopen before clearing it; your feedback is still here."
          : upgradedElsewhere(cause)
            ? UPGRADED_ELSEWHERE
            : "Feedback could not be cleared from browser storage.";
        options.onChange();
        return false;
      }
    },
    dispose() {
      disposed = true;
      // Queued saves settle before the connection is released.
      void store?.close();
    },
  };
}
