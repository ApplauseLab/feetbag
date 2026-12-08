import { expect, it, jest } from "bun:test";
import { createOwnedFeedbackDraft } from "../src/draft/model";
import { openFeedbackDraft } from "../src/draft-store";
import type { FeedbackDraft, PersistedRecordingState, PersistedScreenshotState } from "../src/draft/items";
import type { FeedbackSelectedElement } from "../src/types";

const identity = { origin: "https://example.test", projectKey: "owned-model", environment: "staging", reviewSessionId: "review" };
const page = { title: "Orders", origin: identity.origin, route: "/orders", pathname: "/orders", search: "", hash: "", referrer: "" };
const element = { selector: "h1", humanLabel: "Title", text: "Orders", tagName: "h1" } as FeedbackSelectedElement;
const screenshot = (id: string): PersistedScreenshotState => ({ id, blob: new Blob([id], { type: "image/png" }), originalBlob: new Blob([`original-${id}`]), width: 400, height: 300, contentType: "image/png", captureMode: "full", annotations: [], notes: [], page });
const recording = (id: string): PersistedRecordingState => ({ id, blob: new Blob([id]), contentType: "video/webm", durationMs: 1200, createdAt: "2026-01-01", extension: "webm", mimeType: "video/webm", audioSources: [], microphoneCaptured: false, displayAudioCaptured: false, startedPage: page, endedPage: page });

function harness() {
  const created: string[] = [], revoked: string[] = [], changes: Array<string | undefined> = [];
  URL.createObjectURL = () => { const url = `blob:model-${created.length}`; created.push(url); return url; };
  URL.revokeObjectURL = (url) => { revoked.push(url); };
  const model = createOwnedFeedbackDraft({ identity, onChange: (reason) => changes.push(reason), onSession: () => undefined });
  return { model, created, revoked, changes };
}

async function stored() {
  return (await openFeedbackDraft<FeedbackDraft>(identity)).load();
}

it("owns screenshot and recording URLs through removal, undo, replacement and dispose", async () => {
  const { model, created, revoked } = harness();
  try {
    await model.ready;
    model.addScreenshot(screenshot("screen"));
    model.addRecording(recording("video"));
    expect(created).toHaveLength(2); // No redundant original-image URL.
    const original = model.view().screenshots[0]!;
    model.remove({ kind: "screenshot", id: "screen" });
    expect(model.view().screenshots).toHaveLength(0);
    expect(revoked).toEqual([]);
    expect((await stored())!.screenshots).toHaveLength(0);
    expect(model.undo()).toBe(true);
    expect(model.view().screenshots[0]).toBe(original);
    expect(model.view().activeScreenshotId).toBe("screen");
    expect(created).toHaveLength(2);
    model.replaceScreenshot(original, new Blob(["composed"]), []);
    expect(revoked).toEqual([original.url]);
    const count = created.length;
    expect(model.replaceScreenshot(original, new Blob(["stale"]), [])).toBe(false);
    expect(created).toHaveLength(count);
    model.remove({ kind: "recording", id: "video" });
    model.dispose();
    model.dispose();
    expect(revoked.sort()).toEqual([...created].sort());
    expect(model.addScreenshot(screenshot("late"))).toBe(false);
    expect(created).toHaveLength(count);
  } finally { model.dispose(); }
});

it("finalizes only the previous undo when another removal or committed edit occurs", async () => {
  const { model, revoked } = harness();
  try {
    await model.ready;
    model.addScreenshot(screenshot("one"));
    model.addScreenshot(screenshot("two"));
    const [two, one] = model.view().screenshots;
    model.remove({ kind: "screenshot", id: "one" });
    model.remove({ kind: "screenshot", id: "two" });
    expect(revoked).toEqual([one!.url]);
    model.addComment(element, page, "A committed edit");
    expect(revoked).toEqual([one!.url, two!.url]);
    expect(model.undo()).toBe(false);
    expect(model.view().elementComments[0]!.comments).toEqual(["A committed edit"]);
  } finally { model.dispose(); }
});

it("expires undo and releases its attachment without requesting a destructive editor rerender", async () => {
  const { model, revoked, changes } = harness();
  await model.ready;
  jest.useFakeTimers();
  try {
    model.addRecording(recording("video"));
    const url = model.view().recordings[0]!.url;
    model.remove({ kind: "recording", id: "video" });
    jest.advanceTimersByTime(6001);
    expect(model.undoMessage()).toBeNull();
    expect(model.undo()).toBe(false);
    expect(revoked).toEqual([url]);
    expect(changes.at(-1)).toBe("undo-expired");
  } finally { model.dispose(); jest.useRealTimers(); }
});

it("owns comment/note mutation rules, rejects invalid targets and restores ordered removals", async () => {
  const { model } = harness();
  try {
    await model.ready;
    expect(model.addComment(element, page, " First ")).toBe(0);
    model.addComment(element, page, "Second");
    model.saveComment(0, 0, "Revised");
    expect(model.saveComment(0, 99, "Invalid")).toBe(false);
    model.remove({ kind: "element", index: 0, commentIndex: 0 });
    expect(model.view().elementComments[0]!.comments).toEqual(["Second"]);
    model.undo();
    expect(model.view().elementComments[0]!.comments).toEqual(["Revised", "Second"]);
    model.addScreenshot(screenshot("screen"));
    model.saveNote("screen", null, " First note ");
    model.saveNote("screen", null, "Second note");
    model.saveNote("screen", 0, "Revised note");
    model.remove({ kind: "screenshot", id: "screen", noteIndex: 0 });
    expect(model.view().screenshots[0]!.notes).toEqual(["Second note"]);
    model.undo();
    expect(model.view().screenshots[0]!.notes).toEqual(["Revised note", "Second note"]);
    model.remove({ kind: "element", index: 0 });
    expect(model.remove({ kind: "screenshot", id: "screen", noteIndex: 99 })).toBe(false);
    expect(model.saveNote("screen", 99, "Invalid")).toBe(false);
    expect(model.addScreenshot(screenshot("screen"))).toBe(false);
    expect(model.undoMessage()).toBe("Element removed");
  } finally { model.dispose(); }
});

it("isolates owned metadata from callers and persistence snapshots from URL lifetimes", async () => {
  const { model, created } = harness();
  try {
    await model.ready;
    const source = screenshot("screen");
    source.notes.push("Initial");
    model.addScreenshot(source);
    source.notes.push("Uncommitted caller mutation");
    expect(model.view().screenshots[0]!.notes).toEqual(["Initial"]);
    expect(() => model.view().screenshots[0]!.notes.push("Mutation through view")).toThrow();
    const saved = (await stored())!;
    expect(Object.keys(saved.screenshots[0]!)).not.toContain("url");
    expect(Object.keys(saved.screenshots[0]!)).not.toContain("originalUrl");
    expect(Object.keys(saved.screenshots[0]!)).not.toContain("dataUrl");
    model.dispose();
    const restored = createOwnedFeedbackDraft({ identity, onChange: () => undefined, onSession: (session) => expect(session).toBe("review") });
    try {
      await restored.ready;
      expect(created).toHaveLength(2);
      expect(restored.view().screenshots[0]!.notes).toEqual(["Initial"]);
      expect(await restored.view().screenshots[0]!.originalBlob.text()).toBe("original-screen");
      expect(restored.view().activeScreenshotId).toBe("screen");
    } finally { restored.dispose(); }
  } finally { model.dispose(); }
});

it("saves early committed items on disposal without late hydration allocations or notifications", async () => {
  const { model, created, revoked, changes } = harness();
  model.addScreenshot(screenshot("early"));
  model.dispose();
  const changeCount = changes.length;
  await model.ready;
  expect(changes).toHaveLength(changeCount);
  expect(created).toHaveLength(1);
  expect(revoked).toEqual(created);
  expect((await stored())!.screenshots[0]!.id).toBe("early");
});

it("clear resets live items and pending undo atomically before a later edit", async () => {
  const { model, created, revoked } = harness();
  try {
    await model.ready;
    model.addScreenshot(screenshot("removed"));
    model.addRecording(recording("live"));
    model.remove({ kind: "screenshot", id: "removed" });
    expect(await model.clear(() => {
      expect(model.hasItems()).toBe(false);
      expect(model.undoMessage()).toBeNull();
      expect(revoked).toEqual(created);
      model.addComment(element, page, "After clear");
    })).toBe(true);
    expect(model.view().elementComments[0]!.comments).toEqual(["After clear"]);
    expect((await stored())!.elementComments[0]!.comments).toEqual(["After clear"]);
  } finally { model.dispose(); }
});

it("does not clear edits made while hydration or a storage clear is pending", async () => {
  const { model, revoked } = harness();
  try {
    model.addScreenshot(screenshot("early"));
    const initialClear = model.clear(() => { throw new Error("must not clear newer edit"); });
    model.addComment(element, page, "During hydration");
    expect(await initialClear).toBe(false);
    const clearing = model.clear(() => { throw new Error("must not clear newer edit"); });
    await Promise.resolve();
    model.saveComment(0, null, "During clear");
    expect(await clearing).toBe(false);
    expect(revoked).toEqual([]);
    expect((await stored())!.elementComments[0]!.comments).toEqual(["During hydration", "During clear"]);
  } finally { model.dispose(); }
});

it("keeps live and undo attachment ownership if another widget wins a storage conflict", async () => {
  const { model, revoked } = harness();
  try {
    await model.ready;
    model.addScreenshot(screenshot("screen"));
    model.remove({ kind: "screenshot", id: "screen" });
    const competitor = await openFeedbackDraft<FeedbackDraft>(identity);
    await competitor.save({ elementComments: [], screenshots: [screenshot("other")], recordings: [], activeScreenshotId: "other", activeRecordingId: null });
    expect(await model.clear(() => { throw new Error("conflicted clear"); })).toBe(false);
    expect(model.error()).toContain("changed in another widget or tab");
    expect(model.undoMessage()).toBe("Screenshot removed");
    expect(revoked).toEqual([]);
    expect(model.undo()).toBe(true);
    expect(model.view().screenshots[0]!.id).toBe("screen");
  } finally { model.dispose(); }
});

it("rolls back partially allocated hydration URLs when a later allocation fails", async () => {
  const store = await openFeedbackDraft<FeedbackDraft>(identity);
  await store.save({ elementComments: [], screenshots: [screenshot("one"), screenshot("two")], recordings: [], activeScreenshotId: "one", activeRecordingId: null });
  const { model, created, revoked } = harness();
  const allocate = URL.createObjectURL;
  URL.createObjectURL = (blob) => {
    if (created.length === 1) throw new Error("URL allocation unavailable");
    return allocate(blob);
  };
  try {
    await model.ready;
    expect(model.hasItems()).toBe(false);
    expect(model.error()).toContain("storage is unavailable");
    expect(created).toHaveLength(1);
    expect(revoked).toEqual(created);
  } finally { model.dispose(); }
});
