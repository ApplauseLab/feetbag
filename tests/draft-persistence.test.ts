import { describe, expect, it } from "bun:test";
import { createDraftPersistence } from "../src/draft/persistence";
import { openFeedbackDraft } from "../src/draft-store";
import type { FeedbackDraft } from "../src/draft/items";
import { trackConnections, upgradeDraftDatabase } from "./harness/indexeddb";
import { waitUntil } from "./harness/wait";

const identity = { origin: "https://example.test", projectKey: "test", environment: "staging", reviewSessionId: "review" };
const empty: FeedbackDraft = { elementComments: [], screenshots: [], recordings: [], activeRecordingId: null, activeScreenshotId: null };
const edited: FeedbackDraft = { ...empty, activeScreenshotId: "changed" };

describe("draft persistence", () => {
  it("keeps edits made while a clear is waiting for storage", async () => {
    let current = empty;
    const persistence = createDraftPersistence({ identity, snapshot: () => current, onHydrate: () => undefined, onChange: () => undefined });
    try {
      await persistence.ready;
      const clearing = persistence.clear(() => { current = empty; });
      // Let clear enqueue its transaction, but keep IndexedDB completion pending.
      await Promise.resolve();
      current = edited;
      persistence.save();
      expect(await clearing).toBe(false);
      expect(current).toEqual(edited);
      const stored = await openFeedbackDraft<FeedbackDraft>(identity);
      expect(await stored.load()).toEqual(edited);
    } finally { persistence.dispose(); }
  });

  it("keeps edits made before clear has finished waiting for hydration", async () => {
    let current = empty;
    const persistence = createDraftPersistence({ identity, snapshot: () => current, onHydrate: () => undefined, onChange: () => undefined });
    try {
      const clearing = persistence.clear();
      current = edited;
      persistence.save();
      expect(await clearing).toBe(false);
      const stored = await openFeedbackDraft<FeedbackDraft>(identity);
      expect(await stored.load()).toEqual(edited);
    } finally { persistence.dispose(); }
  });

  it("clears early edits that preceded the clear request", async () => {
    const persistence = createDraftPersistence({ identity, snapshot: () => edited, onHydrate: () => undefined, onChange: () => undefined });
    try {
      persistence.save();
      expect(await persistence.clear()).toBe(true);
      const stored = await openFeedbackDraft<FeedbackDraft>(identity);
      expect(await stored.load()).toBeNull();
    } finally { persistence.dispose(); }
  });

  it("resets the live draft before exposing clear completion to later edits", async () => {
    let current = edited;
    const persistence = createDraftPersistence({ identity, snapshot: () => current, onHydrate: () => undefined, onChange: () => undefined });
    try {
      await persistence.ready;
      const clearing = persistence.clear(() => { current = empty; });
      await clearing.then(() => {
        expect(current).toEqual(empty);
        current = edited;
        persistence.save();
      });
      expect(await clearing).toBe(true);
      expect(current).toEqual(edited);
      const stored = await openFeedbackDraft<FeedbackDraft>(identity);
      expect(await stored.load()).toEqual(edited);
    } finally { persistence.dispose(); }
  });

  it("loads stored feedback and reports its session identity", async () => {
    const stored = await openFeedbackDraft<FeedbackDraft>(identity);
    await stored.save(edited);
    const hydrated: Array<[FeedbackDraft | null, string | null]> = [];
    const persistence = createDraftPersistence({ identity, snapshot: () => empty, onHydrate: (draft, session) => hydrated.push([draft, session]), onChange: () => undefined });
    try {
      await persistence.ready;
      expect(hydrated).toEqual([[edited, "review"]]);
      expect(persistence.error()).toBeNull();
    } finally { persistence.dispose(); }
  });

  it("preserves edits made before hydration instead of replacing them with stored feedback", async () => {
    const stored = await openFeedbackDraft<FeedbackDraft>(identity);
    await stored.save(empty);
    const hydrated: Array<FeedbackDraft | null> = [];
    const persistence = createDraftPersistence({ identity, snapshot: () => edited, onHydrate: (draft) => hydrated.push(draft), onChange: () => undefined });
    try {
      persistence.save();
      await persistence.ready;
      expect(hydrated).toEqual([null]);
      expect(await stored.load()).toEqual(edited);
    } finally { persistence.dispose(); }
  });

  it("persists early edits even when disposed before hydration finishes, without notifying the view", async () => {
    const connections = trackConnections();
    let changes = 0;
    const persistence = createDraftPersistence({ identity, snapshot: () => edited, onHydrate: () => { changes++; }, onChange: () => { changes++; } });
    persistence.save();
    persistence.dispose();
    await persistence.ready;
    await waitUntil(() => connections.open() === 0);
    expect(changes).toBe(0);
    const stored = await openFeedbackDraft<FeedbackDraft>(identity);
    expect(await stored.load()).toEqual(edited);
  });

  it("releases storage after a save in flight at disposal", async () => {
    const connections = trackConnections();
    let current = empty;
    const persistence = createDraftPersistence({ identity, snapshot: () => current, onHydrate: () => undefined, onChange: () => undefined });
    await persistence.ready;
    current = edited;
    persistence.save();
    persistence.dispose();
    await waitUntil(() => connections.open() === 0);
    const stored = await openFeedbackDraft<FeedbackDraft>(identity);
    expect(await stored.load()).toEqual(edited);
  });

  it("releases storage disposed during hydration so repeated mounts never block an upgrade", async () => {
    const connections = trackConnections();
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const persistence = createDraftPersistence({ identity, snapshot: () => empty, onHydrate: () => undefined, onChange: () => undefined });
      persistence.dispose();
      await persistence.ready;
    }
    await waitUntil(() => connections.opened() === 3 && connections.open() === 0);
    expect(await upgradeDraftDatabase()).toBe("upgraded");
  });

  it("warns when an upgrade elsewhere closes storage, keeping the live draft", async () => {
    let current = empty;
    const persistence = createDraftPersistence({ identity, snapshot: () => current, onHydrate: () => undefined, onChange: () => undefined });
    try {
      await persistence.ready;
      expect(await upgradeDraftDatabase()).toBe("upgraded");
      current = edited;
      persistence.save();
      await waitUntil(() => persistence.error() !== null);
      expect(persistence.error()).toBe("Feedback storage was updated by another page. Keep this page open and export before reloading.");
      expect(current).toEqual(edited);
    } finally { persistence.dispose(); }
  });

  it("reports an upgrade elsewhere when clearing after storage closed", async () => {
    const persistence = createDraftPersistence({ identity, snapshot: () => edited, onHydrate: () => undefined, onChange: () => undefined });
    try {
      await persistence.ready;
      expect(await upgradeDraftDatabase()).toBe("upgraded");
      expect(await persistence.clear()).toBe(false);
      expect(persistence.error()).toBe("Feedback storage was updated by another page. Keep this page open and export before reloading.");
    } finally { persistence.dispose(); }
  });

  it("rejects clearing a draft overwritten by another widget", async () => {
    const persistence = createDraftPersistence({ identity, snapshot: () => empty, onHydrate: () => undefined, onChange: () => undefined });
    try {
      await persistence.ready;
      const competing = await openFeedbackDraft<FeedbackDraft>(identity);
      await competing.save(edited);
      expect(await persistence.clear()).toBe(false);
      expect(persistence.error()).toContain("changed in another widget or tab");
      expect(await competing.load()).toEqual(edited);
    } finally { persistence.dispose(); }
  });

  it("does not hydrate or clear after disposal while hydration is pending", async () => {
    const stored = await openFeedbackDraft<FeedbackDraft>(identity);
    await stored.save(edited);
    let changes = 0;
    const persistence = createDraftPersistence({ identity, snapshot: () => empty, onHydrate: () => { changes++; }, onChange: () => { changes++; } });
    const clearing = persistence.clear();
    persistence.dispose();
    expect(await clearing).toBe(false);
    expect(changes).toBe(0);
    expect(await stored.load()).toEqual(edited);
  });

  it("clears storage before reporting success", async () => {
    const stored = await openFeedbackDraft<FeedbackDraft>(identity);
    await stored.save(edited);
    const persistence = createDraftPersistence({ identity, snapshot: () => empty, onHydrate: () => undefined, onChange: () => undefined });
    try {
      expect(await persistence.clear()).toBe(true);
      expect(await stored.load()).toBeNull();
    } finally { persistence.dispose(); }
  });
});
