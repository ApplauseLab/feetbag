import { describe, expect, it, jest } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
import { clickButton, clickNthButton, feedbackItemCount, hasButton, openRecording, setValue } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { exportPackage, exportPayload, textFile, unzip } from "./harness/export";
import { installRecordingHarness } from "./harness/recording";
import { openFeedbackDraft } from "../src/draft-store";
import type { FeedbackDraft } from "../src/draft/items";
import { trackConnections, upgradeDraftDatabase } from "./harness/indexeddb";

describe("widget draft", () => {
  it("restores a session draft across routes and keeps capture-page attribution", async () => {
    const target = document.createElement("button");
    target.textContent = "Save order";
    document.body.append(target);
    const screenshotProvider = async () => ({
      blob: new Blob(["persisted-screenshot"], { type: "image/png" }),
      width: 320,
      height: 180,
      contentType: "image/png",
    });
    const first = mountFeedbackWidget({ projectKey: "persistent-draft", environment: "staging", screenshotProvider });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Keep this across navigation.");
    clickButton("Add comment");
    clickButton("Add screenshot");
    clickButton("Entire selected surface");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    first.unmount();

    window.history.pushState(null, "", "/account/settings");
    const second = mountFeedbackWidget({ projectKey: "persistent-draft", environment: "staging", screenshotProvider });
    clickButton("Feetbag");
    await waitUntil(() => document.body.textContent?.includes("Keep this across navigation.") ?? false);

    const { payload, zip } = await exportPackage();
    expect(payload.reviewSessionId).toBe("review-1");
    expect(payload.page.route).toBe("/account/settings");
    expect(payload.elementComments[0].page.route).toBe("/orders/new?feedbackSession=review-1&release=abc123");
    expect(payload.screenshots[0].page.route).toBe("/orders/new?feedbackSession=review-1&release=abc123");
    expect(textFile(zip, "screenshots/feedback-screenshot-1.png")).toBe("persisted-screenshot");
    second.unmount();
  });

  it("clears a persisted draft only after in-widget confirmation", async () => {
    const target = document.createElement("button");
    target.textContent = "Delete me";
    document.body.append(target);
    const first = mountFeedbackWidget({ projectKey: "clear-persistent-draft", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Persist until explicitly cleared.");
    clickButton("Add comment");
    clickButton("More options");
    clickButton("Clear feedback");
    expect(document.body.textContent).toContain("Clear all feedback?");
    clickButton("Clear all");
    await waitUntil(() => !document.body.textContent?.includes("Persist until explicitly cleared."));
    first.unmount();

    const second = mountFeedbackWidget({ projectKey: "clear-persistent-draft", environment: "staging" });
    clickButton("Feetbag");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(feedbackItemCount("element")).toBe(0);
    expect(feedbackItemCount("screenshot")).toBe(0);
    expect(feedbackItemCount("recording")).toBe(0);
    expect(document.querySelector<HTMLButtonElement>(".afw-export")?.disabled).toBe(true);
    second.unmount();
  });

  it("restores completed recording blobs with their start and end pages", async () => {
    const harness = installRecordingHarness({ chunks: ["persisted-recording"] });
    const first = await openRecording();
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    first.unmount();

    window.history.pushState(null, "", "/orders/complete");
    const second = mountFeedbackWidget({ projectKey: "recording-test", environment: "staging" });
    clickButton("Feetbag");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    const { payload, zip } = await exportPackage();

    expect(payload.recordings).toHaveLength(1);
    expect(payload.recordings[0].startedPage.route).toBe("/orders/new?feedbackSession=review-1&release=abc123");
    expect(payload.recordings[0].endedPage.route).toBe("/orders/new?feedbackSession=review-1&release=abc123");
    expect(textFile(zip, "recordings/feedback-recording-1.webm")).toBe("persisted-recording");
    second.unmount();
    harness.restore();
  });

  it("keeps capturing in memory when browser draft storage is unavailable", async () => {
    const currentIndexedDB = globalThis.indexedDB;
    Reflect.deleteProperty(globalThis, "indexedDB");
    const target = document.createElement("button");
    target.textContent = "Offline storage target";
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "storage-unavailable", environment: "staging" });
    clickButton("Feetbag");
    await waitUntil(() => document.body.textContent?.includes("Feedback storage is unavailable") ?? false);
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Still export this feedback.");
    clickButton("Add comment");

    const { payload } = await exportPackage();
    expect(payload.elementComments[0].comments).toEqual(["Still export this feedback."]);
    widget.unmount();
    Object.assign(globalThis, { indexedDB: currentIndexedDB });
  });

  it("surfaces a concurrent draft conflict without losing in-memory feedback", async () => {
    const target = document.body.appendChild(document.createElement("button"));
    target.textContent = "Concurrent target";
    const widget = mountFeedbackWidget({ projectKey: "concurrent-widget", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Locally retained first comment.");
    clickButton("Add comment");

    const concurrent = await openFeedbackDraft<unknown>({
      origin: window.location.origin,
      projectKey: "concurrent-widget",
      environment: "staging",
      reviewSessionId: "review-1",
    });
    const persisted = await concurrent.load();
    expect(persisted).not.toBeNull();
    await concurrent.save(persisted);

    clickButton("Add comment");
    setValue("#feedback-new-comment-0", "Locally retained after conflict.");
    clickButton("Add comment");
    await waitUntil(() => document.body.textContent?.includes("changed in another widget or tab") ?? false);

    const payload = await exportPayload();
    expect(payload.elementComments[0].comments).toEqual([
      "Locally retained first comment.",
      "Locally retained after conflict.",
    ]);
    widget.unmount();
  });

  it("persists a comment committed just before unmount and releases storage across remounts", async () => {
    const connections = trackConnections();
    const target = document.body.appendChild(document.createElement("button"));
    target.textContent = "Remount target";
    const first = mountFeedbackWidget({ projectKey: "remount-storage", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Saved while unmounting.");
    clickButton("Add comment");
    first.unmount();
    for (let cycle = 0; cycle < 3; cycle += 1) mountFeedbackWidget({ projectKey: "remount-storage", environment: "staging" }).unmount();
    await waitUntil(() => connections.opened() === 4 && connections.open() === 0);

    const stored = await openFeedbackDraft<FeedbackDraft>({ origin: window.location.origin, projectKey: "remount-storage", environment: "staging", reviewSessionId: "review-1" });
    expect((await stored.load())?.elementComments[0]?.comments).toEqual(["Saved while unmounting."]);
    await stored.close();
    expect(await upgradeDraftDatabase()).toBe("upgraded");
  });

  it("warns after an upgrade elsewhere closes storage and still exports the live draft", async () => {
    const target = document.body.appendChild(document.createElement("button"));
    target.textContent = "Upgrade target";
    const widget = mountFeedbackWidget({ projectKey: "upgraded-storage", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Kept before upgrade.");
    clickButton("Add comment");
    const concurrent = await openFeedbackDraft<FeedbackDraft>({ origin: window.location.origin, projectKey: "upgraded-storage", environment: "staging", reviewSessionId: "review-1" });
    expect((await concurrent.load())?.elementComments[0]?.comments).toEqual(["Kept before upgrade."]);
    await concurrent.close();
    expect(await upgradeDraftDatabase()).toBe("upgraded");

    clickButton("Add comment");
    setValue("#feedback-new-comment-0", "Kept after upgrade.");
    clickButton("Add comment");
    await waitUntil(() => document.body.textContent?.includes("Feedback storage was updated by another page") ?? false);
    const payload = await exportPayload();
    expect(payload.elementComments[0].comments).toEqual(["Kept before upgrade.", "Kept after upgrade."]);
    widget.unmount();
  });

  it("restores a removed element with undo", async () => {
    const target = document.createElement("button");
    target.textContent = "Undo target";
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "undo-element", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Bring me back.");
    clickButton("Add comment");

    clickButton("Remove element");
    expect(feedbackItemCount("element")).toBe(0);
    expect(document.querySelector(".afw-undo")?.textContent).toContain("Element removed");
    clickButton("Undo removal");
    expect(feedbackItemCount("element")).toBe(1);
    expect(document.querySelector(".afw-undo")).toBeNull();

    const payload = await exportPayload();
    expect(payload.elementComments[0].comments).toEqual(["Bring me back."]);
    widget.unmount();
    target.remove();
  });

  it("closes the undo window without discarding text being typed", () => {
    jest.useFakeTimers();
    const target = document.createElement("button");
    target.textContent = "Typing target";
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "undo-expiry", environment: "staging" });
    try {
      clickButton("Feetbag");
      clickButton("Add element");
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      setValue("#feedback-element-comment", "Keep");
      clickButton("Add comment");
      clickButton("Add comment");
      setValue("#feedback-new-comment-0", "Also keep");
      clickButton("Add comment");

      clickButton("Remove");
      expect(document.querySelector(".afw-undo")).not.toBeNull();
      clickButton("Add comment");
      const draft = document.querySelector<HTMLTextAreaElement>("#feedback-new-comment-0")!;
      draft.value = "Half-typed thought";
      jest.advanceTimersByTime(6001);

      expect(document.querySelector(".afw-undo")).toBeNull();
      expect(document.querySelector<HTMLTextAreaElement>("#feedback-new-comment-0")).toBe(draft);
      expect(draft.value).toBe("Half-typed thought");
    } finally {
      widget.unmount();
      target.remove();
      jest.useRealTimers();
    }
  });

  it("closes index-based editors when a removal is undone", () => {
    const target = document.createElement("button");
    target.textContent = "Editor target";
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "undo-editors", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "First");
    clickButton("Add comment");
    clickButton("Add comment");
    setValue("#feedback-new-comment-0", "Second");
    clickButton("Add comment");

    clickNthButton("Remove", 0);
    clickButton("Edit");
    expect(document.querySelector("#feedback-comment-0-0")).not.toBeNull();
    clickButton("Undo removal");

    expect(document.querySelector("textarea[id^='feedback-comment-']")).toBeNull();
    expect(Array.from(document.querySelectorAll(".afw-item.expanded .afw-comment-text")).map((item) => item.textContent)).toEqual(["First", "Second"]);
    widget.unmount();
    target.remove();
  });

  it("restores a removed screenshot note with undo", async () => {
    const widget = mountFeedbackWidget({
      projectKey: "undo-note",
      environment: "staging",
      screenshotProvider: async () => ({ blob: new Blob(["png"], { type: "image/png" }), width: 100, height: 60, contentType: "image/png" }),
    });
    clickButton("Feetbag");
    clickButton("Add screenshot");
    clickButton("Entire selected surface");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => hasButton("Add note"));
    clickButton("Add note");
    setValue("textarea[id^='feedback-screenshot-note-']", "Recoverable note");
    clickButton("Add");

    clickButton("Remove");
    expect(document.querySelector(".afw-item.expanded .afw-comment-text")).toBeNull();
    clickButton("Undo removal");
    expect(document.querySelector(".afw-item.expanded .afw-comment-text")?.textContent).toBe("Recoverable note");

    const payload = await exportPayload();
    expect(payload.screenshot.notes).toEqual(["Recoverable note"]);
    widget.unmount();
  });

  it("keeps removed recording media until the undo window closes", async () => {
    const harness = installRecordingHarness();
    const revoked: string[] = [];
    const revokeObjectURL = URL.revokeObjectURL;
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
    };
    try {
      const widget = await openRecording();
      clickButton("Stop recording");
      await waitUntil(() => feedbackItemCount("recording") === 1);

      clickButton("Remove recording");
      expect(feedbackItemCount("recording")).toBe(0);
      expect(revoked).toHaveLength(0);
      clickButton("Undo removal");
      expect(feedbackItemCount("recording")).toBe(1);
      expect(document.querySelectorAll("video.afw-video")).toHaveLength(1);

      clickButton("Remove recording");
      widget.unmount();
      expect(revoked.length).toBeGreaterThan(0);
    } finally {
      URL.revokeObjectURL = revokeObjectURL;
      harness.restore();
    }
  });

  it("removes feedback without opening a native confirmation", async () => {
    const target = document.createElement("button");
    target.id = "submit-order";
    target.textContent = "Create order";
    document.body.append(target);
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-json";
    };
    let confirmCalls = 0;
    window.confirm = () => {
      confirmCalls += 1;
      return false;
    };

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Do not remove this accidentally.");
    clickButton("Add comment");
    clickButton("Remove element");
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(confirmCalls).toBe(0);
    expect(downloadedBlob).toBeNull();
    expect(document.querySelector<HTMLButtonElement>(".afw-export")?.disabled).toBe(true);
    widget.unmount();
  });

  it("preserves page snapshots through artifact edits and draft restoration", async () => {
    const harness = installRecordingHarness();
    const target = document.createElement("button");
    target.textContent = "Draft target";
    document.body.append(target);
    window.history.pushState(null, "", "/comment-page");
    const widget = mountFeedbackWidget({
      projectKey: "artifact-pages",
      environment: "staging",
      screenshotProvider: async () => {
        window.history.pushState(null, "", "/capture-provider-returned");
        return { blob: new Blob(["page-context"], { type: "image/png" }), width: 320, height: 180 };
      },
    });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Keep the comment page.");
    clickButton("Add comment");
    window.history.pushState(null, "", "/capture-start");
    clickButton("Add screenshot");
    clickButton("Entire selected surface");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    clickButton("Add note");
    setValue("textarea[id^='feedback-screenshot-note-']", "Keep the acquisition page.");
    document.querySelector<HTMLTextAreaElement>("textarea[id^='feedback-screenshot-note-']")?.closest(".afw-comment-item")?.querySelector<HTMLButtonElement>("button")?.click();

    window.history.pushState(null, "", "/recording-start");
    clickButton("Add recording");
    await waitUntil(() => hasButton("Stop recording"));
    window.history.pushState(null, "", "/recording-end");
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);

    widget.unmount();
    harness.restore();
    const restoredWidget = mountFeedbackWidget({ projectKey: "artifact-pages", environment: "staging" });
    clickButton("Feetbag");
    await waitUntil(() => hasButton("Export 3 items"));
    const payload = await exportPayload();
    expect(payload.elementComments[0].page.route).toBe("/comment-page");
    expect(payload.screenshot.page.route).toBe("/capture-start");
    expect(payload.screenshot.notes).toEqual(["Keep the acquisition page."]);
    expect(payload.screenshots[0].page).toEqual(payload.screenshot.page);
    expect(payload.recording.startedPage.route).toBe("/recording-start");
    expect(payload.recording.endedPage.route).toBe("/recording-end");
    expect(payload.recordings[0]).toEqual(payload.recording);
    restoredWidget.unmount();
  });
});
