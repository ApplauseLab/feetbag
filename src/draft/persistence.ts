import { FeedbackDraftConflictError, openFeedbackDraft, type FeedbackDraftIdentity, type FeedbackDraftStore } from "../draft-store";
import type { FeedbackDraft } from "./items";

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
  let error: string | null = null;
  let store: FeedbackDraftStore<FeedbackDraft> | null = null;
  const ready = hydrate();

  function save() {
    if (disposed) return;
    if (hydrating) {
      changedDuringHydration = true;
      return;
    }
    if (!store) return;
    void store.save(options.snapshot()).catch((cause) => {
      if (disposed || error) return;
      error = cause instanceof FeedbackDraftConflictError
        ? "This feedback draft changed in another widget or tab. Your feedback is still here; export it before reopening."
        : "Feedback could not be saved in this browser. Keep this page open and export before leaving.";
      options.onChange();
    });
  }

  async function hydrate() {
    try {
      const opened = await openFeedbackDraft<FeedbackDraft>(options.identity);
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
      if (!disposed) {
        hydrating = false;
        if (changedDuringHydration) save();
        options.onChange();
      }
    }
  }

  return {
    ready,
    save,
    error: () => error,
    async clear(): Promise<boolean> {
      await ready;
      if (!store || disposed) return false;
      try {
        await store.clear();
        return !disposed;
      } catch (cause) {
        if (disposed) return false;
        error = cause instanceof FeedbackDraftConflictError
          ? "This feedback draft changed in another widget or tab. Reopen before clearing it; your feedback is still here."
          : "Feedback could not be cleared from browser storage.";
        options.onChange();
        return false;
      }
    },
    dispose() {
      disposed = true;
    },
  };
}
