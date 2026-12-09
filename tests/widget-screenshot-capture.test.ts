import { describe, expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
import { buttonLabels, buttonWithLabel, clickButton, clickNthButton, feedbackItemCount, hasButton, setValue, startEntireSurfaceCapture } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { downloadExport, exportPayload, textFile, unzip } from "./harness/export";
import { TestMediaStream, TestMediaStreamTrack } from "./setup";
import { dispatchPointer, setElementRect, testCanvasContext } from "./harness/canvas";
import { areaSelectionElements, installScreenshotHarness, openAreaSelection } from "./harness/screenshot";

describe("widget screenshot capture", () => {
  it("adds captured screenshot metadata to downloaded JSON", async () => {
    let downloadedBlob: Blob | null = null;
    let widgetDisplayDuringCapture: string | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-json";
    };

    const widget = mountFeedbackWidget({
      projectKey: "guardiola",
      environment: "staging",
      screenshotProvider: async () => {
        widgetDisplayDuringCapture = document.querySelector<HTMLElement>(".afw-root")?.style.display ?? null;
        await Promise.resolve();
        expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("none");
        return {
          blob: new Blob(["fake-png"], { type: "image/png" }),
          width: 1280,
          height: 720,
          contentType: "image/png",
        };
      },
    });
    clickButton("Feetbag");
    clickButton("Add screenshot");
    clickButton("Entire selected surface");
    await waitUntil(() => hasButton("Save"));
    expect(String(widgetDisplayDuringCapture)).toBe("none");
    expect(buttonLabels()).toContain("Rectangle");
    expect(buttonLabels()).toContain("Arrow");
    expect(buttonWithLabel("Undo").querySelector("svg")?.getAttribute("data-lucide")).toBe("undo-2");
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect(buttonLabels()).toContain("Edit screenshot");
    expect(buttonLabels()).not.toContain("Undo");
    clickButton("Edit screenshot");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await downloadExport();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const zip = await unzip(downloadedBlob!);
    const payload = JSON.parse(textFile(zip, "feedback.json"));
    expect(payload.screenshot).toEqual({
      kind: "image",
      filename: "feedback-screenshot-1.png",
      contentType: "image/png",
      sizeBytes: 8,
      width: 1280,
      height: 720,
      captureMode: "full",
      annotated: false,
      annotationsCount: 0,
      annotations: [],
      notes: [],
      page: {
        title: "",
        origin: "https://staging.example.test",
        route: "/orders/new?feedbackSession=review-1&release=abc123",
        pathname: "/orders/new",
        search: "?feedbackSession=review-1&release=abc123",
        hash: "",
        referrer: "",
      },
    });
    expect(payload.screenshots).toEqual([payload.screenshot]);
    expect(textFile(zip, "screenshots/feedback-screenshot-1.png")).toBe("fake-png");
    widget.unmount();
  });

  it("uses current-tab screenshot options and flushes two captured frames while Feetbag is hidden", async () => {
    const originalMediaDevices = navigator.mediaDevices;
    const videoPrototype = Object.getPrototypeOf(document.createElement("video")) as HTMLVideoElement;
    const originalPlay = videoPrototype.play;
    const originalFrameCallback = videoPrototype.requestVideoFrameCallback;
    const originalVideoWidth = Object.getOwnPropertyDescriptor(videoPrototype, "videoWidth");
    const originalVideoHeight = Object.getOwnPropertyDescriptor(videoPrototype, "videoHeight");
    const originalSrcObject = Object.getOwnPropertyDescriptor(videoPrototype, "srcObject");
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const options: unknown[] = [];
    let freshFrames = 0;
    let rootDisplayAtDraw: string | null = null;
    const stream = new TestMediaStream([new TestMediaStreamTrack("video")]);
    Object.assign(navigator, { mediaDevices: {
      getDisplayMedia: async (value: unknown) => {
        options.push(value);
        return stream as unknown as MediaStream;
      },
    } });
    Object.defineProperties(videoPrototype, {
      videoWidth: { configurable: true, get: () => 640 },
      videoHeight: { configurable: true, get: () => 360 },
      srcObject: { configurable: true, get: () => stream, set: () => undefined },
    });
    videoPrototype.play = async () => undefined;
    videoPrototype.requestVideoFrameCallback = ((callback: VideoFrameRequestCallback) => {
      freshFrames += 1;
      queueMicrotask(() => callback(performance.now(), {} as VideoFrameCallbackMetadata));
      return freshFrames;
    }) as typeof videoPrototype.requestVideoFrameCallback;
    HTMLCanvasElement.prototype.getContext = (() => ({
      ...testCanvasContext(),
      drawImage: () => {
        rootDisplayAtDraw = document.querySelector<HTMLElement>(".afw-root")?.style.display ?? null;
        expect(freshFrames).toBe(2);
      },
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    const widget = mountFeedbackWidget({ projectKey: "capture-options" });
    try {
      clickButton("Feetbag");
      clickButton("Add screenshot");
      clickButton("Entire selected surface");
      await waitUntil(() => hasButton("Save"));

      expect(options).toEqual([{
        video: { displaySurface: "browser" },
        audio: false,
        preferCurrentTab: true,
        selfBrowserSurface: "include",
        surfaceSwitching: "exclude",
      }]);
      expect(String(rootDisplayAtDraw)).toBe("none");
    } finally {
      widget.unmount();
      Object.assign(navigator, { mediaDevices: originalMediaDevices });
      videoPrototype.play = originalPlay;
      videoPrototype.requestVideoFrameCallback = originalFrameCallback;
      if (originalVideoWidth) Object.defineProperty(videoPrototype, "videoWidth", originalVideoWidth);
      if (originalVideoHeight) Object.defineProperty(videoPrototype, "videoHeight", originalVideoHeight);
      if (originalSrcObject) Object.defineProperty(videoPrototype, "srcObject", originalSrcObject);
      else Reflect.deleteProperty(videoPrototype, "srcObject");
      HTMLCanvasElement.prototype.getContext = originalGetContext;
    }
  });

  it("shares one pending screenshot acquisition across mounted owners and releases by owner", async () => {
    let resolveDisplay!: (stream: MediaStream) => void;
    const acquisition = new Promise<MediaStream>((resolve) => { resolveDisplay = resolve; });
    const harness = installScreenshotHarness(() => acquisition);
    const first = mountFeedbackWidget({ projectKey: "first-owner" });
    const firstRoot = document.querySelectorAll<HTMLElement>(".afw-root")[0]!;
    const second = mountFeedbackWidget({ projectKey: "second-owner" });
    const secondRoot = document.querySelectorAll<HTMLElement>(".afw-root")[1]!;

    startEntireSurfaceCapture(firstRoot);
    startEntireSurfaceCapture(secondRoot);
    await waitUntil(() => harness.displayCalls === 1);
    expect(harness.displayCalls).toBe(1);
    first.unmount();
    expect(harness.track.stopCalls).toBe(0);
    resolveDisplay(harness.stream as unknown as MediaStream);
    await waitUntil(() => secondRoot.querySelector(".afw-page-annotation") !== null || document.querySelector(".afw-page-annotation") !== null);
    expect(harness.track.stopCalls).toBe(0);

    second.unmount();
    expect(harness.track.stopCalls).toBe(1);
    harness.restore();
  });

  it("stops a screenshot stream that resolves after its final owner unmounts", async () => {
    let resolveDisplay!: (stream: MediaStream) => void;
    const acquisition = new Promise<MediaStream>((resolve) => { resolveDisplay = resolve; });
    const harness = installScreenshotHarness(() => acquisition);
    const widget = mountFeedbackWidget({ projectKey: "late-capture" });
    startEntireSurfaceCapture(document.querySelector<HTMLElement>(".afw-root")!);
    await waitUntil(() => harness.displayCalls === 1);
    expect(harness.displayCalls).toBe(1);

    widget.unmount();
    resolveDisplay(harness.stream as unknown as MediaStream);
    await waitUntil(() => harness.track.stopCalls === 1);

    expect(document.querySelector(".afw-page-annotation")).toBeNull();
    harness.restore();
  });

  it("cancels a pending video-frame callback when screenshot capture unmounts", async () => {
    const harness = installScreenshotHarness(() => Promise.resolve(harness.stream as unknown as MediaStream), false);
    const widget = mountFeedbackWidget({ projectKey: "frame-abort" });
    startEntireSurfaceCapture(document.querySelector<HTMLElement>(".afw-root")!);
    await waitUntil(() => harness.pendingFrameCallbacks > 0);

    widget.unmount();

    expect(harness.cancelledFrameCallbacks).toBe(1);
    expect(harness.track.stopCalls).toBe(1);
    harness.restore();
  });

  it("bounds fresh-frame waiting, cancels the callback, and restores the widget with an error", async () => {
    const originalSetTimeout = globalThis.setTimeout;
    const frameTimeouts: number[] = [];
    globalThis.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      if (timeout === 1_000) {
        frameTimeouts.push(timeout);
        return originalSetTimeout(handler, 5, ...args);
      }
      return originalSetTimeout(handler, timeout, ...args);
    }) as typeof globalThis.setTimeout;
    const harness = installScreenshotHarness(() => Promise.resolve(harness.stream as unknown as MediaStream), false);
    const widget = mountFeedbackWidget({ projectKey: "frame-timeout" });
    try {
      startEntireSurfaceCapture(document.querySelector<HTMLElement>(".afw-root")!);
      await waitUntil(() => harness.pendingFrameCallbacks === 1);
      expect(harness.pendingTrackEndedListeners).toBe(2);

      await waitUntil(() => document.body.textContent?.includes("Timed out waiting for a fresh screen capture frame") ?? false);

      expect(frameTimeouts).toEqual([1_000]);
      expect(harness.cancelledFrameCallbacks).toBe(1);
      expect(harness.pendingFrameCallbacks).toBe(0);
      expect(harness.pendingTrackEndedListeners).toBe(1);
      expect(harness.track.stopCalls).toBe(0);
      expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
      expect(document.querySelector(".afw-panel")?.textContent).toContain("Timed out waiting for a fresh screen capture frame");
    } finally {
      globalThis.setTimeout = originalSetTimeout;
      widget.unmount();
      harness.restore();
    }
    expect(harness.track.stopCalls).toBe(1);
  });

  it("starts selected-area screenshot capture before waiting for area drag", async () => {
    let providerCalled = false;
    const widget = mountFeedbackWidget({
      projectKey: "guardiola",
      environment: "staging",
      screenshotProvider: async () => {
        providerCalled = true;
        return new Promise(() => undefined);
      },
    });

    clickButton("Feetbag");
    clickButton("Add screenshot");
    clickButton("Selected area");

    await waitUntil(() => providerCalled);
    widget.unmount();
  });

  it("removes selected-area UI and resolves capture teardown when unmounted", async () => {
    const widget = mountFeedbackWidget({
      projectKey: "selection-unmount",
      screenshotProvider: async () => ({ blob: new Blob(["selection"], { type: "image/png" }), width: 100, height: 100 }),
    });
    clickButton("Feetbag");
    clickButton("Add screenshot");
    clickButton("Selected area");
    await waitUntil(() => document.querySelector(".afw-selection-overlay") !== null);

    widget.unmount();
    widget.unmount();

    expect(document.querySelector(".afw-selection-overlay")).toBeNull();
    expect(document.querySelector(".afw-root")).toBeNull();
  });

  it("cancels selected-area capture on pointercancel without leaving a stale overlay", async () => {
    const widget = await openAreaSelection();
    const { overlay, image } = areaSelectionElements();
    setElementRect(image, { left: 10, top: 20, width: 200, height: 100 });

    dispatchPointer(overlay, "pointerdown", { x: 30, y: 40 }, 17);
    dispatchPointer(overlay, "pointermove", { x: 90, y: 80 }, 99);
    dispatchPointer(overlay, "pointercancel", { x: 90, y: 80 }, 17);

    await waitUntil(() => document.querySelector(".afw-selection-overlay") === null
      && document.querySelector<HTMLElement>(".afw-root")?.style.display === "");
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    expect(document.querySelector(".afw-page-annotation")).toBeNull();
    widget.unmount();
  });

  it("handles lost pointer capture idempotently and preserves normal pointerup completion", async () => {
    const cancelledWidget = await openAreaSelection();
    let elements = areaSelectionElements();
    setElementRect(elements.image, { left: 10, top: 20, width: 200, height: 100 });
    dispatchPointer(elements.overlay, "pointerdown", { x: 30, y: 40 }, 23);
    dispatchPointer(elements.overlay, "lostpointercapture", { x: 30, y: 40 }, 91);
    expect(document.querySelector(".afw-selection-overlay")).not.toBeNull();
    dispatchPointer(elements.overlay, "lostpointercapture", { x: 30, y: 40 }, 23);
    dispatchPointer(elements.overlay, "lostpointercapture", { x: 30, y: 40 }, 23);
    await waitUntil(() => document.querySelector(".afw-selection-overlay") === null);
    expect(document.querySelector(".afw-page-annotation")).toBeNull();
    cancelledWidget.unmount();

    const completedWidget = await openAreaSelection();
    elements = areaSelectionElements();
    setElementRect(elements.image, { left: 10, top: 20, width: 200, height: 100 });
    const originalRelease = elements.overlay.releasePointerCapture.bind(elements.overlay);
    elements.overlay.releasePointerCapture = (pointerId: number) => {
      originalRelease(pointerId);
      elements.overlay.dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true, pointerId }));
    };
    dispatchPointer(elements.overlay, "pointerdown", { x: 30, y: 40 }, 29);
    dispatchPointer(elements.overlay, "pointerup", { x: 130, y: 90 }, 29);

    await waitUntil(() => document.querySelector(".afw-page-annotation") !== null);
    expect(document.querySelector(".afw-selection-overlay")).toBeNull();
    completedWidget.unmount();
  });

  it("keeps multiple captured screenshots in downloaded JSON", async () => {
    let captureCount = 0;
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return `blob:feedback-${captureCount}-${blob.size}`;
    };

    const widget = mountFeedbackWidget({
      projectKey: "guardiola",
      environment: "staging",
      screenshotProvider: async () => {
        captureCount += 1;
        return {
          blob: new Blob([`fake-png-${captureCount}`], { type: "image/png" }),
          width: 100 + captureCount,
          height: 200 + captureCount,
          contentType: "image/png",
        };
      },
    });
    clickButton("Feetbag");
    clickButton("Add screenshot");
    clickButton("Entire selected surface");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    clickButton("Add screenshot");
    clickButton("Entire selected surface");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => hasButton("Screenshot 2"));
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await downloadExport();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const zip = await unzip(downloadedBlob!);
    const payload = JSON.parse(textFile(zip, "feedback.json"));
    expect(payload.screenshots).toHaveLength(2);
    expect(payload.screenshots.map((item: { width: number }) => item.width)).toEqual([102, 101]);
    expect(payload.screenshot.width).toBe(102);
    expect(textFile(zip, "screenshots/feedback-screenshot-1.png")).toBe("fake-png-2");
    expect(textFile(zip, "screenshots/feedback-screenshot-2.png")).toBe("fake-png-1");
    widget.unmount();
  });

  it("adds, edits, cancels, removes, and exports inline screenshot notes", async () => {
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-note";
    };
    const widget = mountFeedbackWidget({
      projectKey: "guardiola",
      environment: "staging",
      screenshotProvider: async () => ({
        blob: new Blob(["fake-png"], { type: "image/png" }),
        width: 100,
        height: 100,
        contentType: "image/png",
      }),
    });
    clickButton("Feetbag");
    clickButton("Add screenshot");
    clickButton("Entire selected surface");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => Array.from(document.querySelectorAll("button")).some((item) => item.textContent === "Add note"));
    clickButton("Add note");
    expect(document.querySelectorAll("textarea[id^='feedback-screenshot-note-']")).toHaveLength(1);
    clickButton("Add");
    expect(document.querySelectorAll("textarea[id^='feedback-screenshot-note-']")).toHaveLength(1);
    setValue("textarea[id^='feedback-screenshot-note-']", "This screenshot needs context.");
    clickButton("Add");
    clickButton("Edit");
    setValue("textarea[id^='feedback-screenshot-note-']", "Cancelled edit");
    clickButton("Cancel");
    expect(document.querySelector(".afw-comment-text")?.textContent).toBe("This screenshot needs context.");
    clickButton("Add note");
    clickButton("Edit");
    expect(document.querySelectorAll("textarea[id^='feedback-screenshot-note-']")).toHaveLength(1);
    clickButton("Cancel");
    clickButton("Add note");
    setValue("textarea[id^='feedback-screenshot-note-']", "Temporary note");
    clickButton("Add");
    clickNthButton("Edit", 0);
    setValue("textarea[id^='feedback-screenshot-note-']", "Edited screenshot context.");
    clickButton("Save");
    clickNthButton("Edit", 1);
    clickNthButton("Remove", 1);
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await downloadExport();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.screenshot.notes).toEqual(["Edited screenshot context."]);
    widget.unmount();
  });

  it("reports screenshot acquisition failure and restores the widget without adding a screenshot", async () => {
    const harness = installScreenshotHarness(async () => { throw new Error("display unavailable"); });
    const widget = mountFeedbackWidget({ projectKey: "screenshot-denied" });
    try {
      clickButton("Feetbag");
      clickButton("Add screenshot");
      clickButton("Entire selected surface");
      await waitUntil(() => document.body.textContent?.includes("display unavailable") ?? false);
      expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
      expect(feedbackItemCount("screenshot")).toBe(0);
      expect(harness.track.stopCalls).toBe(0);
    } finally {
      widget.unmount();
      harness.restore();
    }
  });

  it("cancels area selection on a tiny drag or Escape without adding a screenshot", async () => {
    const widget = await openAreaSelection();
    try {
      const { overlay, image } = areaSelectionElements();
      setElementRect(image, { left: 10, top: 20, width: 200, height: 100 });
      dispatchPointer(overlay, "pointerdown", { x: 30, y: 40 }, 41);
      dispatchPointer(overlay, "pointerup", { x: 36, y: 46 }, 41);
      await waitUntil(() => document.querySelector(".afw-selection-overlay") === null);
      await waitUntil(() => document.querySelector<HTMLElement>(".afw-root")?.style.display === "");
      expect(feedbackItemCount("screenshot")).toBe(0);
      expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");

      clickButton("Add screenshot");
      clickButton("Selected area");
      await waitUntil(() => document.querySelector(".afw-selection-overlay") !== null);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await waitUntil(() => document.querySelector(".afw-selection-overlay") === null
        && document.querySelector<HTMLElement>(".afw-root")?.style.display === "");
      expect(feedbackItemCount("screenshot")).toBe(0);
    } finally {
      widget.unmount();
    }
  });

  it("normalizes and clamps a reverse area drag and exports cropped dimensions", async () => {
    const widget = await openAreaSelection();
    const { overlay, image } = areaSelectionElements();
    const imagePrototype = Object.getPrototypeOf(image) as HTMLImageElement;
    const widthDescriptor = Object.getOwnPropertyDescriptor(imagePrototype, "naturalWidth");
    const heightDescriptor = Object.getOwnPropertyDescriptor(imagePrototype, "naturalHeight");
    Object.defineProperties(imagePrototype, {
      naturalWidth: { configurable: true, get: () => 200 },
      naturalHeight: { configurable: true, get: () => 100 },
    });
    try {
      setElementRect(image, { left: 10, top: 20, width: 200, height: 100 });
      dispatchPointer(overlay, "pointerdown", { x: 170, y: 90 }, 42);
      dispatchPointer(overlay, "pointermove", { x: -20, y: -20 }, 42);
      dispatchPointer(overlay, "pointerup", { x: -20, y: -20 }, 42);
      await waitUntil(() => document.querySelector(".afw-page-annotation") !== null);
      clickButton("Save");
      await waitUntil(() => feedbackItemCount("screenshot") === 1);
      const payload = await exportPayload();
      expect(payload.screenshots[0].width).toBe(160);
      expect(payload.screenshots[0].height).toBe(70);
      expect(payload.screenshots[0].captureMode).toBe("selection");
    } finally {
      if (widthDescriptor) Object.defineProperty(imagePrototype, "naturalWidth", widthDescriptor);
      else Reflect.deleteProperty(imagePrototype, "naturalWidth");
      if (heightDescriptor) Object.defineProperty(imagePrototype, "naturalHeight", heightDescriptor);
      else Reflect.deleteProperty(imagePrototype, "naturalHeight");
      widget.unmount();
    }
  });
});
