import { describe, expect, it, jest } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
import { openFeedbackDraft } from "../src/draft-store";
import { TestAudioContext, TestMediaStream, TestMediaStreamTrack } from "./setup";

describe("mountFeedbackWidget", () => {
  it("uses the Geist sans typeface for the whole widget", () => {
    const widget = mountFeedbackWidget({ projectKey: "brand-typography" });
    clickButton("Feetbag");

    expect(getComputedStyle(document.querySelector<HTMLElement>(".afw-root")!).fontFamily).toContain("AFW Geist");
    expect(Array.from(document.querySelectorAll("style")).some((style) => style.textContent?.includes("fonts.gstatic.com/s/geist"))).toBe(true);
    expect(Array.from(document.querySelectorAll("style")).some((style) => style.textContent?.includes("JetBrains"))).toBe(false);
    widget.unmount();
  });

  it("defaults to the green gradient brand theme", () => {
    const widget = mountFeedbackWidget({ projectKey: "brand-theme-default" });

    const css = Array.from(document.querySelectorAll("style")).map((style) => style.textContent ?? "").join("");
    expect(css).toContain("--afw-accent:#00a83a");
    const gradient = document.querySelector(".afw-trigger .afw-logo #afw-green-gradient-bg");
    expect(gradient?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(gradient?.children.length).toBe(4);
    widget.unmount();
  });

  it("switches logo and colour tokens with the theme option", () => {
    const widget = mountFeedbackWidget({ projectKey: "brand-theme-blue", theme: "blue" });

    const css = Array.from(document.querySelectorAll("style")).map((style) => style.textContent ?? "").join("");
    expect(css).toContain("--afw-accent:#2f55f5");
    expect(css).not.toContain("--afw-accent:#00a83a");
    expect(document.querySelector(".afw-trigger .afw-logo #afw-blue-bg")).not.toBeNull();
    widget.unmount();
  });

  it("keeps selected-element fields compact despite host label spacing", () => {
    const hostStyle = document.createElement("style");
    hostStyle.textContent = "label { margin-block: 40px; }";
    document.head.append(hostStyle);
    const target = document.createElement("button");
    target.textContent = "Select me";
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "compact-element-comment" });

    try {
      clickButton("Feetbag");
      clickButton("Add element");
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      const box = document.querySelector<HTMLElement>(".afw-element-box")!;
      const label = box.querySelector("label")!;
      expect(getComputedStyle(box).display).toBe("grid");
      expect(getComputedStyle(box).gap).toBe("8px");
      expect(getComputedStyle(label).marginTop).toBe("0px");
      expect(getComputedStyle(label).marginBottom).toBe("0px");
    } finally {
      widget.unmount();
      hostStyle.remove();
      target.remove();
    }
  });

  it("shows screenshot capture choices without instructional copy", () => {
    const widget = mountFeedbackWidget({ projectKey: "compact-capture-choices" });
    clickButton("Feetbag");
    clickButton("Add screenshot");

    expect(document.querySelector(".afw-capture-choice")).not.toBeNull();
    expect(document.querySelector(".afw-root")?.textContent).not.toContain("Entire surface captures all of the surface");
    widget.unmount();
  });

  it("toggles screenshot choices and closes them when recording starts", async () => {
    const harness = installRecordingHarness();
    const widget = mountFeedbackWidget({ projectKey: "exclusive-capture-choices" });
    clickButton("Feetbag");

    clickButton("Add screenshot");
    expect(hasButton("Entire selected surface")).toBe(true);
    clickButton("Add recording");
    expect(hasButton("Entire selected surface")).toBe(false);
    await waitUntil(() => hasButton("Stop recording"));
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);

    clickButton("Add screenshot");
    expect(hasButton("Entire selected surface")).toBe(true);
    clickButton("Add screenshot");
    expect(hasButton("Entire selected surface")).toBe(false);
    widget.unmount();
    harness.restore();
  });

  it("does not leak widget compatibility events to host handlers while preserving local delivery", () => {
    const eventTypes = ["click", "gotpointercapture", "lostpointercapture", "mousemove", "touchmove", "touchcancel"] as const;
    const leaked: string[] = [];
    const local: string[] = [];
    const onHostEvent = (event: Event) => leaked.push(event.type);
    for (const type of eventTypes) document.addEventListener(type, onHostEvent);

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    try {
      clickButton("Feetbag");
      clickButton("Add screenshot");
      const trigger = document.querySelector<HTMLButtonElement>(".afw-trigger")!;
      dispatchPointer(trigger, "gotpointercapture", { x: 10, y: 10 }, 1);
      dispatchPointer(trigger, "lostpointercapture", { x: 10, y: 10 }, 1);
      for (const type of ["mousemove", "touchmove", "touchcancel"] as const) {
        trigger.addEventListener(type, () => local.push(type));
        trigger.dispatchEvent(new Event(type, { bubbles: true }));
      }

      expect(leaked).toEqual([]);
      expect(local).toEqual(["mousemove", "touchmove", "touchcancel"]);
    } finally {
      for (const type of eventTypes) document.removeEventListener(type, onHostEvent);
      widget.unmount();
    }
  });

  it("shows the logo trigger under the configured label without parsing markup", () => {
    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging", triggerLabel: "Send feedback", theme: "green" });
    try {
      const trigger = document.querySelector<HTMLButtonElement>(".afw-trigger")!;
      const logo = trigger.querySelector("svg.afw-logo")!;

      expect(trigger.getAttribute("aria-label")).toBe("Send feedback");
      expect(trigger.textContent).toBe("Send feedback");
      expect(logo.getAttribute("aria-hidden")).toBe("true");
      expect([...logo.children].map((shape) => shape.tagName.toLowerCase())).toEqual(["rect", "path"]);
      expect(logo.querySelectorAll("path[d]").length).toBe(1);
    } finally {
      widget.unmount();
    }
  });

  it("shows and exports without feedback query params", async () => {
    window.history.pushState(null, "", "/orders/new");
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-no-query";
    };

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    expect(document.querySelector<HTMLButtonElement>(".afw-trigger")?.textContent).toBe("Feetbag");
    clickButton("Feetbag");
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.reviewSessionId).toBeNull();
    expect(payload.release).toBeNull();
    expect(payload.page.route).toBe("/orders/new");
    widget.unmount();
  });

  it("exports a local feedback ZIP without a backend", async () => {
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-zip";
    };

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    document.querySelector<HTMLButtonElement>(".afw-trigger")?.click();
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const zip = await unzip(downloadedBlob!);
    const payload = JSON.parse(textFile(zip, "feedback.json"));
    expect(Array.from(zip.keys())).toEqual(["feedback.json"]);
    expect(payload.schemaVersion).toBe(1);
    expect(payload.projectKey).toBe("guardiola");
    expect(payload.environment).toBe("staging");
    expect(payload.reviewSessionId).toBe("review-1");
    expect(payload.release).toBe("abc123");
    expect(payload.recording).toBeNull();
    expect(payload.recordings).toEqual([]);
    expect(payload.elementComments).toEqual([]);
    expect(payload.title).toBe("Feedback");
    expect(payload.page.route).toBe("/orders/new?feedbackSession=review-1&release=abc123");
    widget.unmount();
  });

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
    const { payload } = await exportPackage();
    expect(payload.elementComments).toEqual([]);
    expect(payload.screenshots).toEqual([]);
    expect(payload.recordings).toEqual([]);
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

  it("adds, edits, and removes comments on one selected element", async () => {
    const target = document.createElement("button");
    target.id = "submit-order";
    target.setAttribute("aria-label", "Submit order");
    target.textContent = "Create order";
    document.body.append(target);
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-json";
    };
    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(document.querySelector(".afw-root")?.textContent).not.toContain("button#submit-order");
    setValue("#feedback-element-comment", "This button label is unclear.");
    clickButton("Add comment");
    expect(document.querySelector("#feedback-element-comment")).toBeNull();
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(document.querySelector("#feedback-element-comment")).toBeNull();
    clickButton("Add comment");
    setValue("#feedback-new-comment-0", "It also needs a loading state.");
    clickButton("Add comment");
    clickButton("Edit");
    setValue("#feedback-comment-0-0", "This button label is unclear and too final.");
    clickButton("Save");
    clickNthButton("Remove", 1);
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.elementComments).toHaveLength(1);
    expect(payload.title).toBe("1 commented element");
    expect(payload.elementComments[0].element.humanLabel).toBe('button "Submit order"');
    expect(payload.elementComments[0].comments).toEqual(["This button label is unclear and too final."]);
    expect(payload.elementComments[0].element.visualContext.screenshotHint).toContain("button");
    widget.unmount();
  });

  it("shows captured elements as rows with only one expanded at a time", () => {
    const first = document.createElement("button");
    first.textContent = "First target";
    const second = document.createElement("button");
    second.textContent = "Second target";
    document.body.append(first, second);
    const widget = mountFeedbackWidget({ projectKey: "element-tabs" });
    clickButton("Feetbag");

    clickButton("Add element");
    first.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "First target feedback");
    clickButton("Add comment");
    clickButton("Add element");
    second.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Second target feedback");
    clickButton("Add comment");

    expect(feedbackItemCount("element")).toBe(2);
    const row = (label: string) => document.querySelector<HTMLButtonElement>(`.afw-item-toggle[aria-label="${label}"]`)!;
    expect(row("First target")).not.toBeNull();
    expect(row("Second target")).not.toBeNull();
    const expandedBody = () => document.querySelectorAll(".afw-item.expanded .afw-item-body");
    expect(expandedBody()).toHaveLength(1);
    expect(expandedBody()[0]?.textContent).toContain("Second target feedback");
    expect(expandedBody()[0]?.textContent).not.toContain("First target feedback");

    row("First target").click();
    expect(expandedBody()).toHaveLength(1);
    expect(expandedBody()[0]?.textContent).toContain("First target feedback");
    expect(row("First target").getAttribute("aria-expanded")).toBe("true");
    expect(row("Second target").getAttribute("aria-expanded")).toBe("false");

    row("First target").click();
    expect(expandedBody()).toHaveLength(0);
    widget.unmount();
    first.remove();
    second.remove();
  });

  it("snapshots selected-element pages and keeps comments grouped by page", async () => {
    window.history.pushState(null, "", "/catalog/first");
    const target = document.createElement("button");
    target.textContent = "Buy now";
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "element-pages", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    window.history.pushState(null, "", "/catalog/after-selection");
    setValue("#feedback-element-comment", "Selected on the first page.");
    clickButton("Add comment");

    clickButton("Add comment");
    setValue("#feedback-new-comment-0", "This remains part of the original group.");
    clickButton("Add comment");
    window.history.pushState(null, "", "/catalog/second");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "The same element on another page.");
    clickButton("Add comment");

    const payload = await exportPayload();
    expect(payload.elementComments).toHaveLength(2);
    expect(payload.elementComments.map((item: { page: { route: string } }) => item.page.route)).toEqual(["/catalog/second", "/catalog/first"]);
    expect(payload.elementComments[1].comments).toEqual(["Selected on the first page.", "This remains part of the original group."]);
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

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(confirmCalls).toBe(0);
    expect(payload.elementComments).toEqual([]);
    widget.unmount();
  });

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

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.screenshot.notes).toEqual(["Edited screenshot context."]);
    widget.unmount();
  });

  it("creates and exports positioned multiline screenshot text without a native prompt", async () => {
    let downloadedBlob: Blob | null = null;
    let promptCalls = 0;
    const fillTextCalls: CanvasTextCall[] = [];
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext(fillTextCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    URL.createObjectURL = (blob: Blob) => {
      if (blob.type === "application/zip") downloadedBlob = blob;
      return "blob:feedback-text";
    };
    window.prompt = () => {
      promptCalls += 1;
      return "unexpected";
    };
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 30 }));
    const editor = annotationEditor();
    expect(editor.style.left).toBe("40px");
    expect(editor.style.top).toBe("30px");
    editor.value = "  Longest line  \nshort\n";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    expect(Number.parseFloat(editor.style.height)).toBeGreaterThan(50);
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));
    expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(activeTool("Select")).toBe(true);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    const text = payload.screenshot.annotations[0];
    expect(promptCalls).toBe(0);
    expect(text.kind).toBe("text");
    expect(text.x).toBe(40);
    expect(text.y).toBe(30);
    expect(text.text).toBe("  Longest line  \nshort\n");
    expect(text.width).toBeGreaterThan(48);
    expect(text.height).toBeGreaterThan(50);
    const firstLine = fillTextCalls.map((call) => call.text).lastIndexOf("  Longest line  ");
    expect(fillTextCalls.slice(firstLine, firstLine + 3).map((call) => call.text)).toEqual(["  Longest line  ", "short", ""]);
    expect(fillTextCalls[firstLine + 1]!.y - fillTextCalls[firstLine]!.y).toBeCloseTo(21.6);
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    widget.unmount();
  });

  it("keeps a screenshot text editor focused after canvas pointerdown", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    const pointerdown = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 40, clientY: 30 });

    canvas.dispatchEvent(pointerdown);

    expect(pointerdown.defaultPrevented).toBe(true);
    const editor = annotationEditor();
    expect(document.activeElement).toBe(editor);
    editor.value = "Screenshot text";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector(".afw-inline-text-editor")).toBe(editor);
    expect(editor.value).toBe("Screenshot text");
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    clickButton("Cancel");
    widget.unmount();
  });

  it("commits blur without swallowing the toolbar action", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 30 }));
    const editor = annotationEditor();
    editor.value = "Toolbar commit";
    const draw = buttonWithLabel("Draw");
    draw.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    draw.focus();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(draw.isConnected).toBe(true);
    draw.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    draw.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(activeTool("Draw")).toBe(true);
    clickButton("Undo");
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect(document.querySelector(".afw-panel")?.textContent).toContain("No annotations");
    widget.unmount();
  });

  it("does not turn double-click pointer jitter into move history", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 30 }));
    let editor = annotationEditor();
    editor.value = "Jitter target";
    editor.blur();

    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 44, clientY: 38 }));
    canvas.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 45, clientY: 38 }));
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 45, clientY: 38 }));
    canvas.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 44, clientY: 39 }));
    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 44, clientY: 39 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Jitter target");
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    clickButton("Undo");
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect(document.querySelector(".afw-panel")?.textContent).toContain("No annotations");
    widget.unmount();
  });

  it("cancels text edits and makes committed deletion one undo step", async () => {
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      if (blob.type === "application/zip") downloadedBlob = blob;
      return "blob:feedback-text-lifecycle";
    };
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 10, top: 20, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 50, clientY: 50 }));
    let editor = annotationEditor();
    editor.value = "Original";
    editor.blur();

    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 50, clientY: 50 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Original");
    editor.value = "Changed";
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Backspace" }));
    expect(document.querySelector(".afw-inline-text-editor")).toBe(editor);
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));

    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 50, clientY: 50 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Original");
    editor.value = " \n ";
    editor.blur();
    clickButton("Undo");
    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 50, clientY: 50 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Original");
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    clickButton("Undo");
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 120, clientY: 70 }));
    editor = annotationEditor();
    editor.value = " \n ";
    editor.blur();
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.screenshot.annotations).toEqual([]);
    widget.unmount();
  });

  it("repositions an active screenshot text editor when the canvas resizes", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 20 }));
    const editor = annotationEditor();
    expect(editor.style.left).toBe("40px");
    screenshotCanvas({ left: 0, top: 0, width: 100, height: 50 });
    window.dispatchEvent(new Event("resize"));
    expect(editor.style.left).toBe("20px");
    expect(editor.style.top).toBe("10px");
    widget.unmount();
    expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    expect(document.querySelector(".afw-page-annotation")).toBeNull();
  });

  it("renders fixed-display-size resize handles at all four selection corners", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const fillRectCalls: CanvasRectCall[] = [];
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext([], fillRectCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });

    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 });

    const handles = fillRectCalls.slice(-4);
    expect(handles).toHaveLength(4);
    expect(handles.map(({ width, height }) => [width, height])).toEqual(Array(4).fill([10, 10]));
    expect(new Set(handles.map(({ x, y }) => `${x},${y}`)).size).toBe(4);
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    widget.unmount();
  });

  it("previews annotation moves with matching selection bounds before commit", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const fillRectCalls: CanvasRectCall[] = [];
    const strokeRectCalls: CanvasRectCall[] = [];
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext([], fillRectCalls, strokeRectCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 33);

    dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 33);
    fillRectCalls.length = 0;
    strokeRectCalls.length = 0;
    dispatchPointer(canvas, "pointermove", { x: 70, y: 50 }, 33);
    expect(strokeRectCalls).toContainEqual({ x: 50 * canvas.width / 200, y: 30 * canvas.height / 100, width: 50 * canvas.width / 200, height: 40 * canvas.height / 100 });
    expect(Math.min(...fillRectCalls.slice(-4).map((call) => call.x))).toBe(50 * canvas.width / 200 - 9);
    expect(Math.min(...fillRectCalls.slice(-4).map((call) => call.y))).toBe(30 * canvas.height / 100 - 9);
    dispatchPointer(canvas, "pointerup", { x: 70, y: 50 }, 33);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect((await exportPayload()).screenshot.annotations[0]).toMatchObject({ kind: "rectangle", x: 50, y: 30, width: 50, height: 40 });
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    widget.unmount();
  });

  it("selects and moves a long two-point freehand stroke from its midpoint", async () => {
    const widget = await openScreenshotEditor();
    try {
      const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
      clickButton("Draw");
      pointerDrag(canvas, { x: 20, y: 50 }, [{ x: 180, y: 50 }], { x: 180, y: 50 }, 34);

      pointerDrag(canvas, { x: 100, y: 50 }, [{ x: 110, y: 60 }], { x: 120, y: 70 }, 35);
      clickButton("Save");
      await waitUntil(() => hasButton("Download screenshot"));

      expect((await exportPayload()).screenshot.annotations[0]).toEqual({
        id: expect.any(String),
        kind: "draw",
        points: [{ x: 40, y: 70 }, { x: 200, y: 70 }],
      });
    } finally {
      widget.unmount();
    }
  });

  it("keeps sparse draw and arrow hit tolerance fixed in display CSS pixels", async () => {
    for (const displayScale of [0.5, 2]) {
      for (const kind of ["Draw", "Arrow"] as const) {
        const widget = await openScreenshotEditor();
        const canvas = screenshotCanvas({ left: 0, top: 0, width: 200 * displayScale, height: 100 * displayScale });
        clickButton(kind);
        pointerDrag(canvas, scaledPoint({ x: 20, y: 30 }, displayScale), [scaledPoint({ x: 180, y: 30 }, displayScale)], scaledPoint({ x: 180, y: 30 }, displayScale), 36);

        const midpointX = 100 * displayScale;
        dispatchPointer(canvas, "pointerdown", { x: midpointX, y: 30 * displayScale + 19 }, 37);
        dispatchPointer(canvas, "pointermove", { x: midpointX + 10, y: 30 * displayScale + 19 }, 37);
        dispatchPointer(canvas, "pointerup", { x: midpointX + 10, y: 30 * displayScale + 19 }, 37);
        dispatchPointer(canvas, "pointerdown", { x: midpointX, y: 30 * displayScale + 17 }, 38);
        dispatchPointer(canvas, "pointermove", { x: midpointX + 10, y: 30 * displayScale + 17 }, 38);
        dispatchPointer(canvas, "pointerup", { x: midpointX + 10, y: 30 * displayScale + 17 }, 38);

        clickButton("Save");
        await waitUntil(() => hasButton("Download screenshot"));
        const annotation = (await exportPayload()).screenshot.annotations[0];
        const expectedShift = 10 / displayScale;
        if (kind === "Draw") expect(annotation.points).toEqual([{ x: 20 + expectedShift, y: 30 }, { x: 180 + expectedShift, y: 30 }]);
        else expect(annotation).toMatchObject({ kind: "arrow", x: 20 + expectedShift, y: 30, width: 160, height: 0 });
        widget.unmount();
      }
    }
  });

  it("rejects non-primary and non-left screenshot annotation starts in every tool mode", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    for (const tool of ["Select", "Draw", "Circle", "Rectangle", "Arrow", "Text"] as const) {
      clickButton(tool);
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 61, isPrimary: false, button: 0, clientX: 20, clientY: 20 }));
      dispatchPointer(canvas, "pointermove", { x: 80, y: 70 }, 61);
      dispatchPointer(canvas, "pointerup", { x: 80, y: 70 }, 61);
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 62, isPrimary: true, button: 2, clientX: 20, clientY: 20 }));
      dispatchPointer(canvas, "pointermove", { x: 80, y: 70 }, 62);
      dispatchPointer(canvas, "pointerup", { x: 80, y: 70 }, 62);
      expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    }
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect((await exportPayload()).screenshot.annotations).toEqual([]);
    widget.unmount();
  });

  it("owns screenshot annotation drags by pointer and survives synchronous lost capture on release", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    const originalRelease = canvas.releasePointerCapture.bind(canvas);
    canvas.releasePointerCapture = (pointerId: number) => {
      originalRelease(pointerId);
      dispatchPointer(canvas, "lostpointercapture", { x: 80, y: 70 }, pointerId);
    };
    clickButton("Rectangle");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 20 }, 63);
    dispatchPointer(canvas, "pointerdown", { x: 120, y: 70 }, 64);
    dispatchPointer(canvas, "pointermove", { x: 180, y: 90 }, 64);
    dispatchPointer(canvas, "pointerup", { x: 180, y: 90 }, 64);
    dispatchPointer(canvas, "pointermove", { x: 70, y: 60 }, 63);
    dispatchPointer(canvas, "pointerup", { x: 80, y: 70 }, 63);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect((await exportPayload()).screenshot.annotations).toEqual([
      expect.objectContaining({ kind: "rectangle", x: 20, y: 20, width: 60, height: 50 }),
    ]);
    widget.unmount();
  });

  it("rolls back screenshot draw, box, and move previews on cancel or lost capture", async () => {
    for (const [tool, cancellation] of [["Draw", "pointercancel"], ["Rectangle", "lostpointercapture"]] as const) {
      const widget = await openScreenshotEditor();
      const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
      clickButton(tool);
      dispatchPointer(canvas, "pointerdown", { x: 20, y: 20 }, 65);
      dispatchPointer(canvas, "pointermove", { x: 80, y: 70 }, 65);
      dispatchPointer(canvas, cancellation, { x: 80, y: 70 }, 65);
      clickButton("Save");
      await waitUntil(() => hasButton("Download screenshot"));
      expect((await exportPayload()).screenshot.annotations).toEqual([]);
      widget.unmount();
    }

    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 80, y: 70 }], { x: 80, y: 70 }, 66);
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 45 }, 67);
    dispatchPointer(canvas, "pointermove", { x: 100, y: 80 }, 67);
    dispatchPointer(canvas, "pointercancel", { x: 100, y: 80 }, 67);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect((await exportPayload()).screenshot.annotations[0]).toMatchObject({ kind: "rectangle", x: 20, y: 20, width: 60, height: 50 });
    widget.unmount();
  });

  it("resizes text, rectangle, negative-direction arrow, and freehand from all four corners", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });

    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 });
    pointerDrag(canvas, { x: 80, y: 20 }, [{ x: 100, y: 10 }], { x: 100, y: 10 });

    clickButton("Arrow");
    pointerDrag(canvas, { x: 180, y: 80 }, [{ x: 140, y: 40 }], { x: 140, y: 40 });
    pointerDrag(canvas, { x: 140, y: 80 }, [{ x: 120, y: 100 }], { x: 120, y: 100 });

    clickButton("Draw");
    pointerDrag(canvas, { x: 20, y: 70 }, [{ x: 30, y: 80 }, { x: 40, y: 75 }], { x: 40, y: 75 });
    pointerDrag(canvas, { x: 40, y: 80 }, [{ x: 60, y: 90 }], { x: 60, y: 90 });

    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 105, clientY: 10 }));
    const editor = annotationEditor();
    editor.value = "Hi\nWide";
    editor.blur();
    pointerDrag(canvas, { x: 105, y: 10 }, [{ x: 85, y: 0 }], { x: 85, y: 0 });

    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const payload = await exportPayload();
    const annotations = payload.screenshot.annotations;
    const rectangle = annotations.find((item: { kind: string }) => item.kind === "rectangle");
    const arrow = annotations.find((item: { kind: string }) => item.kind === "arrow");
    const draw = annotations.find((item: { kind: string }) => item.kind === "draw");
    const text = annotations.find((item: { kind: string }) => item.kind === "text");

    expect(rectangle).toMatchObject({ x: 30, y: 10, width: 70, height: 50 });
    expect(rectangle.x).toBe(30);
    expect(rectangle.y + rectangle.height).toBe(60);
    expect(arrow).toMatchObject({ x: 180, y: 100, width: -60, height: -60 });
    expect(arrow.x + arrow.width).toBe(120);
    expect(arrow.y + arrow.height).toBe(40);
    expect(draw.points).toEqual([{ x: 20, y: 70 }, { x: 40, y: 90 }, { x: 60, y: 80 }]);
    expect(text.fontSize).toBeGreaterThan(18);
    expect(text.width).toBeGreaterThanOrEqual(48);
    expect(text.height).toBeGreaterThan(53.2);
    expect(text.x + text.width).toBeCloseTo(161);
    expect(text.y + text.height).toBeCloseTo(63.2);
    widget.unmount();
  });

  it("commits a resize as one undo step instead of adding pointermove history", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 20 }));
    const editor = annotationEditor();
    editor.value = "Undo resize";
    editor.blur();

    pointerDrag(canvas, { x: 40, y: 20 }, [{ x: 35, y: 15 }, { x: 25, y: 5 }], { x: 20, y: 0 });
    clickButton("Undo");
    clickButton("Undo");
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const payload = await exportPayload();
    expect(payload.screenshot.annotations).toEqual([]);
    widget.unmount();
  });

  it("uses the same proportional text transform for live preview and committed export", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const fillTextCalls: CanvasTextCall[] = [];
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext(fillTextCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 20 }, 41);
    const editor = annotationEditor();
    editor.value = "Hi";
    editor.blur();

    dispatchPointer(canvas, "pointerdown", { x: 68, y: 51.6 }, 41);
    dispatchPointer(canvas, "pointermove", { x: 116, y: 83.2 }, 41);
    const previewText = fillTextCalls.at(-1)!;
    dispatchPointer(canvas, "pointerup", { x: 116, y: 83.2 }, 41);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const text = (await exportPayload()).screenshot.annotations[0];

    expect(text).toMatchObject({ kind: "text", x: 20, y: 20 });
    expect(text.fontSize).toBeCloseTo(36, 10);
    expect(text.width).toBeCloseTo(96, 10);
    expect(text.height / 31.6).toBeCloseTo(2, 10);
    expect(text.width / 48).toBeCloseTo(2, 10);
    expect(text.fontSize / 18).toBeCloseTo(2, 10);
    const committedText = fillTextCalls.at(-1)!;
    const previewScale = canvas.width / 200;
    expect(previewText.text).toBe("Hi");
    expect(previewText.x / previewScale).toBeCloseTo(committedText.x, 10);
    expect(previewText.y / previewScale).toBeCloseTo(committedText.y, 10);
    expect(committedText).toEqual({ text: "Hi", x: 36, y: 30 });
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    widget.unmount();
  });

  it("expands collapsed arrow and freehand axes while preserving direction and opposite anchors", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Arrow");
    pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 100, y: 20 }], { x: 100, y: 20 }, 11);
    pointerDrag(canvas, { x: 100, y: 20 }, [{ x: 120, y: 40 }], { x: 120, y: 40 }, 11);
    clickButton("Arrow");
    pointerDrag(canvas, { x: 170, y: 15 }, [{ x: 170, y: 75 }], { x: 170, y: 75 }, 12);
    pointerDrag(canvas, { x: 170, y: 75 }, [{ x: 150, y: 90 }], { x: 150, y: 90 }, 12);
    clickButton("Draw");
    pointerDrag(canvas, { x: 20, y: 80 }, [{ x: 50, y: 80 }, { x: 80, y: 80 }], { x: 80, y: 80 }, 13);
    pointerDrag(canvas, { x: 80, y: 80 }, [{ x: 100, y: 95 }], { x: 100, y: 95 }, 13);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const annotations = (await exportPayload()).screenshot.annotations;
    const arrows = annotations.filter((annotation: { kind: string }) => annotation.kind === "arrow");
    const draw = annotations.find((annotation: { kind: string }) => annotation.kind === "draw");

    expect(arrows[0]).toMatchObject({ x: 20, y: 20, width: 100, height: 20 });
    expect(arrows[1]).toMatchObject({ x: 170, y: 15, width: -20, height: 75 });
    expect(draw.points).toEqual([{ x: 20, y: 80 }, { x: 60, y: 87.5 }, { x: 100, y: 95 }]);
    widget.unmount();
  });

  it("keeps exact horizontal and vertical arrow and freehand resize axes degenerate", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Arrow");
    pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 100, y: 20 }], { x: 100, y: 20 }, 51);
    pointerDrag(canvas, { x: 100, y: 20 }, [{ x: 120, y: 20 }], { x: 120, y: 20 }, 51);
    clickButton("Arrow");
    pointerDrag(canvas, { x: 160, y: 15 }, [{ x: 160, y: 75 }], { x: 160, y: 75 }, 52);
    pointerDrag(canvas, { x: 160, y: 75 }, [{ x: 160, y: 90 }], { x: 160, y: 90 }, 52);
    clickButton("Draw");
    pointerDrag(canvas, { x: 20, y: 80 }, [{ x: 50, y: 80 }, { x: 80, y: 80 }], { x: 80, y: 80 }, 53);
    pointerDrag(canvas, { x: 80, y: 80 }, [{ x: 100, y: 80 }], { x: 100, y: 80 }, 53);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const annotations = (await exportPayload()).screenshot.annotations;
    const arrows = annotations.filter((annotation: { kind: string }) => annotation.kind === "arrow");
    const draw = annotations.find((annotation: { kind: string }) => annotation.kind === "draw");

    expect(arrows[0]).toMatchObject({ x: 20, y: 20, width: 100, height: 0 });
    expect(arrows[1]).toMatchObject({ x: 160, y: 15, width: 0, height: 75 });
    expect(draw.points).toEqual([{ x: 20, y: 80 }, { x: 60, y: 80 }, { x: 100, y: 80 }]);
    widget.unmount();
  });

  it("cancels resize without committing data or an undo entry", async () => {
    for (const cancellation of ["pointercancel", "lostpointercapture"] as const) {
      const widget = await openScreenshotEditor();
      const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 40, y: 30 }, [{ x: 100, y: 70 }], { x: 100, y: 70 }, 29);
      dispatchPointer(canvas, "pointerdown", { x: 100, y: 70 }, 29);
      dispatchPointer(canvas, "pointermove", { x: 140, y: 90 }, 29);
      dispatchPointer(canvas, cancellation, { x: 140, y: 90 }, 29);
      clickButton("Undo");
      clickButton("Save");
      await waitUntil(() => hasButton("Download screenshot"));
      expect((await exportPayload()).screenshot.annotations).toEqual([]);
      widget.unmount();
    }
  });

  it("keeps opposite anchors for all handles at 0.5x and 2x display scales", async () => {
    const scenarios = [
      { handle: "nw", start: { x: 40, y: 30 }, end: { x: 20, y: 10 }, anchor: { x: 100, y: 70 } },
      { handle: "ne", start: { x: 100, y: 30 }, end: { x: 120, y: 10 }, anchor: { x: 40, y: 70 } },
      { handle: "se", start: { x: 100, y: 70 }, end: { x: 120, y: 90 }, anchor: { x: 40, y: 30 } },
      { handle: "sw", start: { x: 40, y: 70 }, end: { x: 20, y: 90 }, anchor: { x: 100, y: 30 } },
    ] as const;
    for (const displayScale of [0.5, 2]) {
      for (const scenario of scenarios) {
        const widget = await openScreenshotEditor();
        const canvas = screenshotCanvas({ left: 0, top: 0, width: 200 * displayScale, height: 100 * displayScale });
        clickButton("Rectangle");
        pointerDrag(canvas, scaledPoint({ x: 40, y: 30 }, displayScale), [scaledPoint({ x: 100, y: 70 }, displayScale)], scaledPoint({ x: 100, y: 70 }, displayScale), 73);
        pointerDrag(canvas, scaledPoint(scenario.start, displayScale), [scaledPoint(scenario.end, displayScale)], scaledPoint(scenario.end, displayScale), 73);
        clickButton("Save");
        await waitUntil(() => hasButton("Download screenshot"));
        const rectangle = (await exportPayload()).screenshot.annotations[0];
        const oppositeX = scenario.handle.includes("w") ? rectangle.x + rectangle.width : rectangle.x;
        const oppositeY = scenario.handle.includes("n") ? rectangle.y + rectangle.height : rectangle.y;
        expect(oppositeX).toBeCloseTo(scenario.anchor.x, 10);
        expect(oppositeY).toBeCloseTo(scenario.anchor.y, 10);
        expect(rectangle.width).toBe(80);
        expect(rectangle.height).toBe(60);
        widget.unmount();
      }
    }
  });

  it("clamps resized geometry to the minimum without moving the opposite anchor", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 100, height: 50 });
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 20, y: 15 }, [{ x: 50, y: 35 }], { x: 50, y: 35 }, 88);
    pointerDrag(canvas, { x: 50, y: 35 }, [{ x: 15, y: 10 }], { x: 15, y: 10 }, 88);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const rectangle = (await exportPayload()).screenshot.annotations[0];

    expect(rectangle).toMatchObject({ x: 40, y: 30, width: 8, height: 8 });
    widget.unmount();
  });

  it("starts recordings in navigate mode and only captures pointers while annotating", async () => {
    const originalGetDisplayMedia = navigator.mediaDevices?.getDisplayMedia;
    const originalGetUserMedia = navigator.mediaDevices?.getUserMedia;
    const audioTrack = { enabled: true, kind: "audio", readyState: "live", stop: () => undefined };
    Object.assign(navigator, {
      mediaDevices: {
        getDisplayMedia: async () => ({ getTracks: () => [{ kind: "video", readyState: "live", stop: () => undefined }] }),
        getUserMedia: async () => ({ getTracks: () => [audioTrack] }),
      },
    });
    class FakeMediaRecorder extends EventTarget {
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["recording"], { type: "video/webm" }) });
        this.onstop?.();
      }
    }
    const originalMediaRecorder = globalThis.MediaRecorder;
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const fillTextCalls: CanvasTextCall[] = [];
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext(fillTextCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    Object.assign(globalThis, { MediaRecorder: FakeMediaRecorder });

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => hasButton("Navigate"));
    const canvas = document.querySelector<HTMLCanvasElement>(".afw-recording-annotation-canvas");
    expect(canvas?.style.pointerEvents).toBe("none");

    let promptCalls = 0;
    window.prompt = () => {
      promptCalls += 1;
      return "unexpected";
    };
    clickButton("Text");
    setCanvasRect(canvas!, { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
    canvas?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 30, clientY: 40 }));
    const textEditor = annotationEditor();
    textEditor.value = "Recording text";
    const resizedWidth = originalWidth + 200;
    const resizedHeight = originalHeight + 100;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: resizedWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: resizedHeight });
    setCanvasRect(canvas!, { left: 0, top: 0, width: resizedWidth, height: resizedHeight });
    window.dispatchEvent(new Event("resize"));
    expect(canvas?.width).toBe(resizedWidth);
    expect(canvas?.height).toBe(resizedHeight);
    expect(textEditor.style.left).toBe("30px");
    expect(textEditor.style.top).toBe("40px");
    textEditor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", metaKey: true }));
    expect(promptCalls).toBe(0);
    expect(activeTool("Text")).toBe(true);
    expect(fillTextCalls.some((call) => call.text === "Recording text" && call.x === 38 && call.y === 45)).toBe(true);

    clickButton("Draw");
    expect(canvas?.style.pointerEvents).toBe("auto");
    clickButton("Navigate");
    expect(canvas?.style.pointerEvents).toBe("none");
    expect(buttonLabels()).toContain("Mic on");
    clickButton("Mic on");
    expect(TestAudioContext.instances.at(-1)?.gains[0]?.gain.value).toBe(0);
    expect(buttonLabels()).toContain("Mic muted");
    clickButton("Mic muted");
    expect(TestAudioContext.instances.at(-1)?.gains[0]?.gain.value).toBe(1);
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar");
    const handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle");
    dispatchPointer(handle!, "pointerdown", { x: 20, y: 20 }, 61);
    dispatchPointer(handle!, "pointermove", { x: 80, y: 90 }, 61);
    dispatchPointer(handle!, "pointerup", { x: 80, y: 90 }, 61);
    expect(toolbar?.style.transform).toBe("none");
    expect(toolbar?.style.left).toBe("60px");
    expect(toolbar?.style.top).toBe("70px");
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);

    Object.assign(globalThis, { MediaRecorder: originalMediaRecorder });
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    Object.assign(navigator, { mediaDevices: { getDisplayMedia: originalGetDisplayMedia, getUserMedia: originalGetUserMedia } });
    widget.unmount();
  });

  it("keeps a recording text editor focused after canvas pointerdown", async () => {
    const harness = installRecordingHarness();
    const widget = await openRecording();
    const canvas = document.querySelector<HTMLCanvasElement>(".afw-recording-annotation-canvas");
    if (!canvas) throw new Error("Recording annotation canvas not found");
    setCanvasRect(canvas, { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
    clickButton("Text");
    const pointerdown = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 30, clientY: 40 });

    canvas.dispatchEvent(pointerdown);

    expect(pointerdown.defaultPrevented).toBe(true);
    const editor = annotationEditor();
    expect(document.activeElement).toBe(editor);
    editor.value = "Recording text";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector(".afw-inline-text-editor")).toBe(editor);
    expect(editor.value).toBe("Recording text");
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    widget.unmount();
    harness.restore();
  });

  it("pins header and footer recording annotations to independent document positions", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 10, y: 20 }, [{ x: 40, y: 60 }], { x: 40, y: 60 }, 101);
    expect(calls.strokeRects.at(-1)).toEqual({ x: 10, y: 20, width: 30, height: 40 });

    scroll.set(0, 500);
    scroll.flush();
    expect(calls.strokeRects.at(-1)).toEqual({ x: 10, y: -480, width: 30, height: 40 });
    pointerDrag(canvas, { x: 50, y: 100 }, [{ x: 90, y: 150 }], { x: 90, y: 150 }, 102);
    expect(calls.strokeRects.slice(-2)).toEqual([
      { x: 10, y: -480, width: 30, height: 40 },
      { x: 50, y: 100, width: 40, height: 50 },
    ]);

    scroll.set(0, 0);
    scroll.flush();
    expect(calls.strokeRects.slice(-2)).toEqual([
      { x: 10, y: 20, width: 30, height: 40 },
      { x: 50, y: 600, width: 40, height: 50 },
    ]);
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("stores every recording annotation tool in document CSS pixels", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    scroll.set(25, 300);
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();

    clickButton("Draw");
    pointerDrag(canvas, { x: 10, y: 20 }, [{ x: 30, y: 40 }], { x: 30, y: 40 }, 111);
    clickButton("Circle");
    pointerDrag(canvas, { x: 20, y: 30 }, [{ x: 60, y: 70 }], { x: 60, y: 70 }, 112);
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 40 }, [{ x: 80, y: 90 }], { x: 80, y: 90 }, 113);
    clickButton("Arrow");
    pointerDrag(canvas, { x: 40, y: 50 }, [{ x: 90, y: 100 }], { x: 90, y: 100 }, 114);
    clickButton("Text");
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 60 }, 115);
    const editor = annotationEditor();
    editor.value = "Page text";
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));

    calls.reset();
    scroll.set(0, 0);
    scroll.flush();
    expect(calls.moves).toContainEqual({ x: 35, y: 320 });
    expect(calls.lines).toContainEqual({ x: 55, y: 340 });
    expect(calls.ellipses).toContainEqual({ x: 65, y: 350, radiusX: 20, radiusY: 20 });
    expect(calls.strokeRects).toContainEqual({ x: 55, y: 340, width: 50, height: 50 });
    expect(calls.moves).toContainEqual({ x: 65, y: 350 });
    expect(calls.lines).toContainEqual({ x: 115, y: 400 });
    expect(calls.text).toContainEqual({ text: "Page text", x: 83, y: 365 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("keeps box previews and active text editors pinned while scrolling", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 121);
    dispatchPointer(canvas, "pointermove", { x: 70, y: 80 }, 121);
    scroll.set(0, 40);
    scroll.flush();
    expect(calls.strokeRects.at(-1)).toEqual({ x: 20, y: -10, width: 50, height: 50 });
    dispatchPointer(canvas, "pointerup", { x: 70, y: 80 }, 121);

    clickButton("Text");
    dispatchPointer(canvas, "pointerdown", { x: 30, y: 90 }, 122);
    const editor = annotationEditor();
    expect(editor.style.top).toBe("90px");
    scroll.set(0, 75);
    scroll.flush();
    expect(editor.style.left).toBe("30px");
    expect(editor.style.top).toBe("55px");
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("keeps every active recording gesture continuous through scroll, release, resize, and undo", async () => {
    for (const kind of ["Draw", "Circle", "Rectangle", "Arrow", "Text"] as const) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton(kind);

      if (kind === "Text") {
        dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 201);
        const editor = annotationEditor();
        editor.value = "Pinned text";
        expect(editor.style.top).toBe("30px");
        scroll.set(0, 40);
        scroll.flush();
        expect(editor.style.top).toBe("-10px");
        editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));
      } else {
        dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 201);
        dispatchPointer(canvas, "pointermove", { x: 70, y: 80 }, 201);
        expectRecordingGesture(calls, kind, 20, 30, 70, 80);
        scroll.set(0, 40);
        scroll.flush();
        expectRecordingGesture(calls, kind, 20, -10, 70, 40);
        dispatchPointer(canvas, "pointerup", { x: 170, y: 180 }, 201);
        expectRecordingGesture(calls, kind, 20, -10, 170, 140);
      }

      window.dispatchEvent(new Event("resize"));
      if (kind === "Text") expect(calls.text.at(-1)).toEqual({ text: "Pinned text", x: 28, y: -5 });
      else expectRecordingGesture(calls, kind, 20, -10, 170, 140);
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });

  it("owns recording annotation gestures by pointer and ignores foreign move and release", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 301);
    dispatchPointer(canvas, "pointerdown", { x: 120, y: 130 }, 302);
    dispatchPointer(canvas, "pointermove", { x: 70, y: 80 }, 301);
    const rendersAfterOwnerMove = calls.strokeRects.length;
    dispatchPointer(canvas, "pointermove", { x: 170, y: 180 }, 302);
    dispatchPointer(canvas, "pointerup", { x: 170, y: 180 }, 302);
    expect(calls.strokeRects.length).toBe(rendersAfterOwnerMove);
    dispatchPointer(canvas, "pointerup", { x: 70, y: 80 }, 301);
    expect(calls.strokeRects.at(-1)).toEqual({ x: 20, y: 30, width: 50, height: 50 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("cancels recording annotation previews without committing or adding Undo history", async () => {
    for (const cancellation of ["pointercancel", "lostpointercapture"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 10, y: 10 }, [{ x: 40, y: 40 }], { x: 40, y: 40 }, 311);
      dispatchPointer(canvas, "pointerdown", { x: 60, y: 60 }, 312);
      dispatchPointer(canvas, "pointermove", { x: 100, y: 100 }, 312);
      dispatchPointer(canvas, cancellation, { x: 100, y: 100 }, 312);
      expect(calls.strokeRects.at(-1)).toEqual({ x: 10, y: 10, width: 30, height: 30 });
      calls.reset();
      clickButton("Undo");
      expect(calls.strokeRects).toEqual([]);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("commits normally when releasePointerCapture synchronously emits lostpointercapture", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    const originalRelease = canvas.releasePointerCapture.bind(canvas);
    canvas.releasePointerCapture = (pointerId: number) => {
      originalRelease(pointerId);
      dispatchPointer(canvas, "lostpointercapture", { x: 70, y: 80 }, pointerId);
    };
    clickButton("Circle");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 321);
    dispatchPointer(canvas, "pointermove", { x: 70, y: 80 }, 321);
    dispatchPointer(canvas, "pointerup", { x: 170, y: 180 }, 321);
    expect(calls.ellipses.at(-1)).toEqual({ x: 95, y: 105, radiusX: 75, radiusY: 75 });
    calls.reset();
    clickButton("Undo");
    expect(calls.ellipses).toEqual([]);
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("uses a distinct freehand release point with document scroll and backing-scale conversion", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    scroll.set(25, 100);
    const widget = await openRecording();
    const canvas = recordingCanvas();
    const rect = { left: 10, top: 20, width: canvas.width / 2, height: canvas.height / 2 };
    setCanvasRect(canvas, rect);
    clickButton("Draw");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 40 }, 331);
    dispatchPointer(canvas, "pointerup", { x: 40, y: 60 }, 331);
    expect(calls.moves.at(-1)).toEqual({ x: 20, y: 40 });
    expect(calls.lines.at(-1)).toEqual({ x: 60, y: 80 });

    calls.reset();
    scroll.set(0, 0);
    scroll.flush();
    expect(calls.moves.at(-1)).toEqual({ x: 70, y: 240 });
    expect(calls.lines.at(-1)).toEqual({ x: 110, y: 280 });

    calls.reset();
    scroll.set(25, 100);
    scroll.flush();
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 70 }, 332);
    dispatchPointer(canvas, "pointermove", { x: 80, y: 100 }, 332);
    calls.reset();
    dispatchPointer(canvas, "pointerup", { x: 80, y: 100 }, 332);
    expect(calls.lines).toHaveLength(2);
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("uses client deltas for quick release, unsampled release movement, and scroll-only release", async () => {
    for (const kind of ["Draw", "Circle", "Rectangle", "Arrow"] as const) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton(kind);

      dispatchPointer(canvas, "pointerdown", { x: 10, y: 20 }, 351);
      dispatchPointer(canvas, "pointerup", { x: 40, y: 60 }, 351);
      expectRecordingGesture(calls, kind, 10, 20, 40, 60);
      clickButton("Undo");

      calls.reset();
      dispatchPointer(canvas, "pointerdown", { x: 10, y: 20 }, 352);
      dispatchPointer(canvas, "pointermove", { x: 30, y: 40 }, 352);
      dispatchPointer(canvas, "pointerup", { x: 50, y: 70 }, 352);
      expectRecordingGesture(calls, kind, 10, 20, 50, 70);
      clickButton("Undo");

      calls.reset();
      dispatchPointer(canvas, "pointerdown", { x: 10, y: 120 }, 353);
      dispatchPointer(canvas, "pointermove", { x: 30, y: 140 }, 353);
      scroll.set(0, 100);
      scroll.flush();
      expectRecordingGesture(calls, kind, 10, 20, 30, 40);
      calls.reset();
      dispatchPointer(canvas, "pointerup", { x: 30, y: 140 }, 353);
      expectRecordingGesture(calls, kind, 10, 20, 30, 40);
      if (kind === "Draw") expect(calls.lines).toHaveLength(1);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });

  it("aligns all recording tools, previews, text, and scroll at 0.5x and 2x backing scales", async () => {
    for (const backingScale of [0.5, 2]) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      scroll.set(25, 300);
      const widget = await openRecording();
      const canvas = recordingCanvas();
      const rect = { left: 11, top: 17, width: canvas.width / backingScale, height: canvas.height / backingScale };
      setCanvasRect(canvas, rect);
      const client = (x: number, y: number) => ({ x: rect.left + x, y: rect.top + y });

      clickButton("Draw");
      pointerDrag(canvas, client(10, 20), [client(30, 40)], client(30, 40), 211);
      clickButton("Circle");
      pointerDrag(canvas, client(20, 30), [client(60, 70)], client(160, 170), 212);
      clickButton("Rectangle");
      dispatchPointer(canvas, "pointerdown", client(30, 40), 213);
      dispatchPointer(canvas, "pointermove", client(80, 90), 213);
      expect(calls.strokeRects.at(-1)).toEqual(scaledRect({ x: 30, y: 40, width: 50, height: 50 }, backingScale));
      dispatchPointer(canvas, "pointerup", client(180, 190), 213);
      clickButton("Arrow");
      pointerDrag(canvas, client(40, 50), [client(90, 100)], client(190, 200), 214);
      clickButton("Text");
      dispatchPointer(canvas, "pointerdown", client(50, 60), 215);
      const editor = annotationEditor();
      expect(editor.style.left).toBe(`${rect.left + 50}px`);
      expect(editor.style.top).toBe(`${rect.top + 60}px`);
      editor.value = "Scaled text";
      editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));

      calls.reset();
      scroll.set(0, 0);
      scroll.flush();
      expect(calls.moves).toContainEqual(scaledCanvasPoint({ x: 35, y: 320 }, backingScale));
      expect(calls.lines).toContainEqual(scaledCanvasPoint({ x: 55, y: 340 }, backingScale));
      expect(calls.ellipses).toContainEqual({ x: 115 * backingScale, y: 400 * backingScale, radiusX: 70 * backingScale, radiusY: 70 * backingScale });
      expect(calls.strokeRects).toContainEqual(scaledRect({ x: 55, y: 340, width: 150, height: 150 }, backingScale));
      expect(calls.moves).toContainEqual(scaledCanvasPoint({ x: 65, y: 350 }, backingScale));
      expect(calls.lines).toContainEqual(scaledCanvasPoint({ x: 215, y: 500 }, backingScale));
      expect(calls.text).toContainEqual({ text: "Scaled text", x: 83 * backingScale, y: 365 * backingScale });
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });

  it("shields recording canvas, editor, toolbar, manipulation, and double-click events from host bubble handlers", async () => {
    const harness = installRecordingHarness();
    const widget = await openRecording();
    const canvas = recordingCanvas();
    const eventTypes = ["pointerdown", "pointermove", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture", "mousemove", "touchmove", "touchcancel", "click", "dblclick", "contextmenu"] as const;
    const leaked: string[] = [];
    const local: string[] = [];
    const onHostEvent = (event: Event) => leaked.push(event.type);
    eventTypes.forEach((type) => {
      document.addEventListener(type, onHostEvent);
      window.addEventListener(type, onHostEvent);
    });

    try {
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 391);
      clickButton("Select");
      pointerDrag(canvas, { x: 50, y: 40 }, [{ x: 60, y: 45 }], { x: 65, y: 50 }, 392);
      pointerDrag(canvas, { x: 95, y: 70 }, [{ x: 105, y: 80 }], { x: 110, y: 85 }, 393);
      clickButton("Text");
      dispatchPointer(canvas, "pointerdown", { x: 130, y: 40 }, 394);
      const editor = annotationEditor();
      dispatchPointer(editor, "pointerdown", { x: 135, y: 45 }, 395);
      dispatchPointer(editor, "pointerup", { x: 135, y: 45 }, 395);
      editor.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      editor.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      editor.value = "Shielded";
      editor.blur();
      clickButton("Select");
      canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 135, clientY: 45 }));
      annotationEditor().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      const handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
      const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
      dispatchPointer(handle, "pointerdown", { x: 20, y: 20 }, 396);
      dispatchPointer(handle, "gotpointercapture", { x: 20, y: 20 }, 396);
      dispatchPointer(handle, "pointermove", { x: 40, y: 40 }, 396);
      dispatchPointer(handle, "pointerup", { x: 40, y: 40 }, 396);
      const toolbarLeft = toolbar.style.left;
      dispatchPointer(handle, "pointerdown", { x: 40, y: 40 }, 397);
      dispatchPointer(handle, "lostpointercapture", { x: 40, y: 40 }, 397);
      dispatchPointer(handle, "pointermove", { x: 80, y: 80 }, 397);
      expect(toolbar.style.left).toBe(toolbarLeft);
      dispatchPointer(canvas, "pointerdown", { x: 65, y: 50 }, 398);
      dispatchPointer(canvas, "gotpointercapture", { x: 65, y: 50 }, 398);
      dispatchPointer(canvas, "lostpointercapture", { x: 65, y: 50 }, 398);
      dispatchPointer(canvas, "pointercancel", { x: 65, y: 50 }, 398);
      for (const type of ["mousemove", "touchmove", "touchcancel"] as const) {
        canvas.addEventListener(type, () => local.push(type));
        canvas.dispatchEvent(new Event(type, { bubbles: true }));
      }

      expect(leaked).toEqual([]);
      expect(local).toEqual(["mousemove", "touchmove", "touchcancel"]);
    } finally {
      eventTypes.forEach((type) => {
        document.removeEventListener(type, onHostEvent);
        window.removeEventListener(type, onHostEvent);
      });
      widget.unmount();
      harness.restore();
    }
  });

  it("clears recording selection on every tool change and only owns deletion after reselecting", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 398);
    clickButton("Select");
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 398);
    dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 398);
    const input = document.body.appendChild(document.createElement("input"));
    const select = document.body.appendChild(document.createElement("select"));
    const editable = document.body.appendChild(document.createElement("div"));
    editable.contentEditable = "true";
    const editableChild = editable.appendChild(document.createElement("span"));
    const hostKeys: string[] = [];
    const onHostKey = (event: KeyboardEvent) => hostKeys.push(event.key);
    document.addEventListener("keydown", onHostKey);
    window.addEventListener("keydown", onHostKey);
    for (const [target, key] of [[input, "Delete"], [select, "Backspace"], [editableChild, "Delete"]] as const) {
      target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }));
    }
    for (const tool of ["Navigate", "Draw", "Circle", "Rectangle", "Arrow", "Text"] as const) {
      clickButton("Select");
      dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 399);
      dispatchPointer(canvas, "pointermove", { x: 60, y: 50 }, 399);
      calls.reset();
      clickButton(tool);
      expect(canvas.hasPointerCapture(399)).toBe(false);
      expect(calls.fillRects).toEqual([]);
      expect(calls.strokeRects.at(-1)).toEqual({ x: 30, y: 20, width: 50, height: 40 });
      const hostKeyCount = hostKeys.length;
      const toolDelete = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" });
      document.body.dispatchEvent(toolDelete);
      expect(toolDelete.defaultPrevented).toBe(false);
      expect(hostKeys.length).toBeGreaterThan(hostKeyCount);
      clickButton("Select");
      const unselectedBackspace = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Backspace" });
      document.body.dispatchEvent(unselectedBackspace);
      expect(unselectedBackspace.defaultPrevented).toBe(false);
    }
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 400);
    dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 400);
    const hostKeyCount = hostKeys.length;
    const deleteKey = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" });
    document.body.dispatchEvent(deleteKey);
    expect(deleteKey.defaultPrevented).toBe(true);
    expect(hostKeys).toHaveLength(hostKeyCount);
    document.removeEventListener("keydown", onHostKey);
    window.removeEventListener("keydown", onHostKey);
    input.remove();
    select.remove();
    editable.remove();
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("cancels every active recording gesture before every representative tool switch", async () => {
    for (const action of ["draw", "box", "move", "resize"] as const) {
      for (const destination of ["Navigate", "Select", "Draw", "Text"] as const) {
        const currentTool = action === "draw" ? "Draw" : action === "box" ? "Rectangle" : "Select";
        if (destination === currentTool) continue;
        const harness = installRecordingHarness();
        const calls = recordingCanvasCalls();
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
        let widget: ReturnType<typeof mountFeedbackWidget> | undefined;
        try {
          widget = await openRecording();
          const canvas = recordingCanvas();
          if (action === "draw") clickButton("Draw");
          else if (action === "box") clickButton("Rectangle");
          else {
            clickButton("Rectangle");
            pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 620);
            clickButton("Select");
            dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 621);
            dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 621);
          }

          const pointerId = action === "draw" ? 622 : action === "box" ? 623 : action === "move" ? 624 : 625;
          const start = action === "resize" ? { x: 30, y: 20 } : { x: 50, y: 40 };
          dispatchPointer(canvas, "pointerdown", start, pointerId);
          dispatchPointer(canvas, "pointermove", { x: 100, y: 90 }, pointerId);
          calls.reset();

          clickButton(destination);

          expect(canvas.hasPointerCapture(pointerId)).toBe(false);
          expect(calls.fillRects).toEqual([]);
          if (action === "draw" || action === "box") expect(calls.hasAnnotationRender()).toBe(false);
          else expect(calls.strokeRects.at(-1)).toEqual({ x: 30, y: 20, width: 50, height: 40 });

          dispatchPointer(canvas, "pointerup", { x: 140, y: 130 }, pointerId);
          calls.reset();
          window.dispatchEvent(new Event("resize"));
          if (action === "draw" || action === "box") expect(calls.hasAnnotationRender()).toBe(false);
          else expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });

          calls.reset();
          clickButton("Undo");
          expect(calls.hasAnnotationRender()).toBe(false);
        } finally {
          widget?.unmount();
          HTMLCanvasElement.prototype.getContext = originalGetContext;
          harness.restore();
        }
      }
    }
  });

  it("scopes recording annotations and Undo to routes across SPA links, replacement, Back/Forward, and hashes", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    window.history.replaceState(null, "", "/products");
    const setTraversalUrl = window.history.replaceState.bind(window.history);
    const widget = await openRecording();
    try {
      const canvas = recordingCanvas();
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 701);
      clickButton("Navigate");
      const link = document.createElement("a");
      link.href = "/cake-requests";
      link.addEventListener("click", (event) => {
        event.preventDefault();
        window.history.pushState(null, "", link.href);
      });
      document.body.append(link);
      calls.reset();
      let clears = calls.clearCount;
      link.click();
      expect(calls.clearCount).toBeGreaterThan(clears);
      expect(calls.hasAnnotationRender()).toBe(false);
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      clickButton("Circle");
      pointerDrag(canvas, { x: 120, y: 100 }, [{ x: 180, y: 140 }], { x: 180, y: 140 }, 702);

      // Deliver the URL + popstate contract; real Back/Forward is checked in the browser.
      setTraversalUrl(null, "", "/products");
      calls.reset();
      window.dispatchEvent(new Event("popstate"));
      expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });
      expect(calls.ellipses).toEqual([]);
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      setTraversalUrl(null, "", "/cake-requests");
      calls.reset();
      window.dispatchEvent(new Event("popstate"));
      expect(calls.ellipses).toContainEqual({ x: 150, y: 120, radiusX: 30, radiusY: 20 });
      expect(calls.strokeRects).toEqual([]);

      calls.reset();
      clears = calls.clearCount;
      window.history.replaceState(null, "", "/cake-requests?view=board");
      expect(calls.clearCount).toBeGreaterThan(clears);
      expect(calls.hasAnnotationRender()).toBe(false);
      window.history.replaceState(null, "", "/cake-requests");
      expect(calls.ellipses.length).toBeGreaterThan(0);
      calls.reset();
      clears = calls.clearCount;
      window.location.hash = "#/details";
      window.dispatchEvent(new Event("hashchange"));
      expect(calls.clearCount).toBeGreaterThan(clears);
      expect(calls.hasAnnotationRender()).toBe(false);
      window.location.hash = "";
      window.dispatchEvent(new Event("hashchange"));
      expect(calls.ellipses.length).toBeGreaterThan(0);
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      expect(harness.recorders).toHaveLength(1);
      expect(harness.recorders[0]!.state).toBe("recording");
      expect(harness.recorders[0]!.stopCalls).toBe(0);
      expect(hasButton("Stop recording")).toBe(true);
    } finally {
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("cancels unfinished recording gestures, editors, and selections on route changes", async () => {
    for (const action of ["draw", "box", "move", "resize", "text", "edit"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      window.history.replaceState(null, "", "/products");
      const widget = await openRecording();
      try {
        const canvas = recordingCanvas();
        if (action === "edit") {
          clickButton("Text");
          dispatchPointer(canvas, "pointerdown", { x: 30, y: 20 }, 710);
          annotationEditor().value = "Original";
          annotationEditor().blur();
          clickButton("Select");
          canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 40, clientY: 30 }));
          annotationEditor().value = "Uncommitted";
        } else if (action === "text") {
          clickButton("Text");
          dispatchPointer(canvas, "pointerdown", { x: 30, y: 20 }, 710);
          annotationEditor().value = "Uncommitted";
        } else {
          if (action === "move" || action === "resize") {
            clickButton("Rectangle");
            pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 710);
            clickButton("Select");
            dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 711);
            dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 711);
          } else clickButton(action === "draw" ? "Draw" : "Rectangle");
          dispatchPointer(canvas, "pointerdown", action === "resize" ? { x: 30, y: 20 } : { x: 50, y: 40 }, 712);
          dispatchPointer(canvas, "pointermove", { x: 100, y: 90 }, 712);
        }
        const editor = document.querySelector(".afw-inline-text-editor");
        calls.reset();
        const clears = calls.clearCount;
        window.history.pushState(null, "", "/cake-requests");
        expect(calls.clearCount).toBeGreaterThan(clears);
        expect(calls.hasAnnotationRender()).toBe(false);
        expect(canvas.hasPointerCapture(712)).toBe(false);
        expect(editor?.isConnected ?? false).toBe(false);
        dispatchPointer(canvas, "pointerup", { x: 140, y: 130 }, 712);
        calls.reset();
        window.history.pushState(null, "", "/products");
        expect(calls.fillRects).toEqual([]);
        if (action === "edit") expect(calls.text.map((call) => call.text)).toEqual(["Original"]);
        else if (action === "move" || action === "resize") expect(calls.strokeRects).toEqual([{ x: 30, y: 20, width: 50, height: 40 }]);
        else expect(calls.hasAnnotationRender()).toBe(false);
      } finally {
        widget.unmount();
        HTMLCanvasElement.prototype.getContext = originalGetContext;
        harness.restore();
      }
    }
  });

  it("leaves same-route edits intact and cleans recording navigation hooks on stop and unmount", async () => {
    const originalPush = window.history.pushState;
    const originalReplace = window.history.replaceState;
    const harness = installRecordingHarness();
    const widget = await openRecording();
    try {
      clickButton("Text");
      dispatchPointer(recordingCanvas(), "pointerdown", { x: 30, y: 20 }, 720);
      const editor = annotationEditor();
      editor.value = "Still editing";
      window.history.replaceState({ hostState: true }, "", window.location.href);
      window.history.pushState(null, "", window.location.href);
      expect(editor.isConnected).toBe(true);
      expect(editor.value).toBe("Still editing");
      clickButton("Stop recording");
      expect(window.history.pushState).toBe(originalPush);
      expect(window.history.replaceState).toBe(originalReplace);
      clickButton("Add recording");
      await waitUntil(() => hasButton("Stop recording"));
      widget.unmount();
      expect(window.history.pushState).toBe(originalPush);
      expect(window.history.replaceState).toBe(originalReplace);
    } finally {
      widget.unmount();
      harness.restore();
    }
  });

  it("cancels every recording annotation drag kind on Escape before pointer release", async () => {
    for (const action of ["draw", "box", "move", "resize"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      const pointerId = action === "draw" ? 601 : action === "box" ? 602 : action === "move" ? 603 : 604;

      if (action === "draw") clickButton("Draw");
      else if (action === "box") clickButton("Rectangle");
      else {
        clickButton("Rectangle");
        pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 600);
        clickButton("Select");
        dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 605);
        dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 605);
      }

      const start = action === "resize" ? { x: 30, y: 20 } : { x: 50, y: 40 };
      dispatchPointer(canvas, "pointerdown", start, pointerId);
      dispatchPointer(canvas, "pointermove", { x: 100, y: 90 }, pointerId);
      calls.reset();
      const escape = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" });
      document.body.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(canvas.hasPointerCapture(pointerId)).toBe(false);
      expect(calls.fillRects).toEqual([]);
      dispatchPointer(canvas, "pointerup", { x: 140, y: 130 }, pointerId);
      calls.reset();
      window.dispatchEvent(new Event("resize"));
      if (action === "draw" || action === "box") expect(calls.hasAnnotationRender()).toBe(false);
      else expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });

      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("cancels active recording transforms before keyboard deletion and records one Undo step", async () => {
    for (const action of ["move", "resize"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 610);
      clickButton("Select");
      dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 611);
      dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 611);

      const pointerId = action === "move" ? 612 : 613;
      const start = action === "move" ? { x: 50, y: 40 } : { x: 30, y: 20 };
      dispatchPointer(canvas, "pointerdown", start, pointerId);
      dispatchPointer(canvas, "pointermove", { x: 100, y: 90 }, pointerId);
      const deletion = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" });
      document.body.dispatchEvent(deletion);
      expect(deletion.defaultPrevented).toBe(true);
      expect(canvas.hasPointerCapture(pointerId)).toBe(false);
      dispatchPointer(canvas, "pointerup", { x: 140, y: 130 }, pointerId);
      calls.reset();
      window.dispatchEvent(new Event("resize"));
      expect(calls.strokeRects).toEqual([]);

      clickButton("Undo");
      expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);

      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("rejects right-click and secondary-pointer starts on the recording canvas and toolbar", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 501, isPrimary: true, button: 2, clientX: 20, clientY: 20 }));
    dispatchPointer(canvas, "pointermove", { x: 80, y: 60 }, 501);
    dispatchPointer(canvas, "pointerup", { x: 80, y: 60 }, 501);
    canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 502, isPrimary: false, button: 0, clientX: 20, clientY: 20 }));
    dispatchPointer(canvas, "pointermove", { x: 80, y: 60 }, 502);
    dispatchPointer(canvas, "pointerup", { x: 80, y: 60 }, 502);
    expect(calls.strokeRects).toEqual([]);
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
    const handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    setElementRect(toolbar, { left: 100, top: 100, width: 300, height: 60 });
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 503, isPrimary: true, button: 2, clientX: 120, clientY: 120 }));
    dispatchPointer(handle, "pointermove", { x: 300, y: 300 }, 503);
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 504, isPrimary: false, button: 0, clientX: 120, clientY: 120 }));
    dispatchPointer(handle, "pointermove", { x: 300, y: 300 }, 504);
    expect(toolbar.style.left).toBe("");
    pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 505);
    expect(calls.strokeRects).toContainEqual({ x: 20, y: 20, width: 60, height: 40 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("selects and manipulates the topmost overlapping recording annotation", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 506);
    clickButton("Circle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 507);
    clickButton("Select");
    calls.reset();
    pointerDrag(canvas, { x: 50, y: 40 }, [{ x: 70, y: 50 }], { x: 70, y: 50 }, 508);
    expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });
    expect(calls.ellipses).toContainEqual({ x: 75, y: 50, radiusX: 25, radiusY: 20 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("renders four recording selection handles and previews moves through the exact unsampled commit", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 401);
    clickButton("Select");
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 402);
    calls.reset();
    dispatchPointer(canvas, "pointermove", { x: 65, y: 50 }, 402);
    expect(calls.fillRects.slice(-4).map(({ width, height }) => [width, height])).toEqual(Array(4).fill([10, 10]));
    expect(calls.strokeRects).toContainEqual({ x: 45, y: 30, width: 50, height: 40 });
    dispatchPointer(canvas, "pointerup", { x: 75, y: 55 }, 402);
    expect(calls.strokeRects).toContainEqual({ x: 55, y: 35, width: 50, height: 40 });
    calls.reset();
    clickButton("Undo");
    expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("resizes every recording annotation kind from every anchored corner", async () => {
    const handles = ["nw", "ne", "se", "sw"] as const;
    for (const kind of ["Draw", "Circle", "Rectangle", "Arrow", "Text"] as const) {
      for (const handle of handles) {
        const harness = installRecordingHarness();
        const calls = recordingCanvasCalls();
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
        let widget: ReturnType<typeof mountFeedbackWidget> | undefined;
        try {
          widget = await openRecording();
          const canvas = recordingCanvas();
          clickButton(kind);
          if (kind === "Text") {
            dispatchPointer(canvas, "pointerdown", { x: 40, y: 30 }, 410);
            const editor = annotationEditor();
            editor.value = "Line one\nLine two";
            editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));
          } else if (kind === "Arrow") {
            pointerDrag(canvas, { x: 100, y: 70 }, [{ x: 40, y: 30 }], { x: 40, y: 30 }, 410);
          } else {
            pointerDrag(canvas, { x: 40, y: 30 }, [{ x: 70, y: 50 }, { x: 100, y: 70 }], { x: 100, y: 70 }, 410);
          }
          clickButton("Select");
          dispatchPointer(canvas, "pointerdown", { x: 60, y: 45 }, 411);
          dispatchPointer(canvas, "pointerup", { x: 60, y: 45 }, 411);
          calls.reset();
          window.dispatchEvent(new Event("resize"));
          const before = recordingAnnotationSnapshot(calls, kind);
          const start = handle === "nw" ? { x: before.bounds.x, y: before.bounds.y }
            : handle === "ne" ? { x: before.bounds.x + before.bounds.width, y: before.bounds.y }
              : handle === "se" ? { x: before.bounds.x + before.bounds.width, y: before.bounds.y + before.bounds.height }
                : { x: before.bounds.x, y: before.bounds.y + before.bounds.height };
          const delta = { x: handle.includes("w") ? -20 : 20, y: handle.includes("n") ? -15 : 15 };
          dispatchPointer(canvas, "pointerdown", start, 412);
          calls.reset();
          dispatchPointer(canvas, "pointermove", { x: start.x + delta.x, y: start.y + delta.y }, 412);
          const preview = recordingAnnotationSnapshot(calls, kind);
          calls.reset();
          dispatchPointer(canvas, "pointerup", { x: start.x + delta.x, y: start.y + delta.y }, 412);
          const committed = recordingAnnotationSnapshot(calls, kind);
          expect(committed).toEqual(preview);
          expect(handle.includes("w") ? committed.bounds.x + committed.bounds.width : committed.bounds.x)
            .toBeCloseTo(handle.includes("w") ? before.bounds.x + before.bounds.width : before.bounds.x, 8);
          expect(handle.includes("n") ? committed.bounds.y + committed.bounds.height : committed.bounds.y)
            .toBeCloseTo(handle.includes("n") ? before.bounds.y + before.bounds.height : before.bounds.y, 8);
          if (kind !== "Text") {
            expect(committed.bounds.width).toBeCloseTo(before.bounds.width + 20, 8);
            expect(committed.bounds.height).toBeCloseTo(before.bounds.height + 15, 8);
          } else {
            expect(committed.bounds.width).toBeGreaterThan(before.bounds.width);
            expect(committed.bounds.height).toBeGreaterThan(before.bounds.height);
          }
          if (kind === "Arrow") {
            expect(committed.start.x).toBeGreaterThan(committed.end.x);
            expect(committed.start.y).toBeGreaterThan(committed.end.y);
          }
          calls.reset();
          clickButton("Undo");
          dispatchPointer(canvas, "pointerdown", { x: 60, y: 45 }, 413);
          calls.reset();
          dispatchPointer(canvas, "pointerup", { x: 60, y: 45 }, 413);
          expect(recordingAnnotationSnapshot(calls, kind)).toEqual(before);
          calls.reset();
          clickButton("Undo");
          expect(calls.hasAnnotationRender()).toBe(false);
        } finally {
          widget?.unmount();
          HTMLCanvasElement.prototype.getContext = originalGetContext;
          harness.restore();
        }
      }
    }
  });

  it("edits, cancels, deletes, restores, and keyboard-deletes recording text in Select mode", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Text");
    dispatchPointer(canvas, "pointerdown", { x: 40, y: 50 }, 421);
    let editor = annotationEditor();
    editor.value = "Original\ntext";
    editor.blur();
    clickButton("Select");
    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 45, clientY: 55 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Original\ntext");
    expect(editor.style.top).toBe("50px");
    scroll.set(0, 20);
    scroll.flush();
    expect(editor.style.top).toBe("30px");
    scroll.set(0, 0);
    scroll.flush();
    editor.value = "Changed";
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    expect(activeTool("Select")).toBe(true);
    expect(calls.text.at(-1)?.text).toBe("text");
    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 45, clientY: 55 }));
    editor = annotationEditor();
    editor.value = " \n ";
    editor.blur();
    calls.reset();
    clickButton("Undo");
    expect(calls.text.map((call) => call.text)).toContain("Original");
    dispatchPointer(canvas, "pointerdown", { x: 45, y: 55 }, 422);
    dispatchPointer(canvas, "pointerup", { x: 45, y: 55 }, 422);
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Delete" }));
    calls.reset();
    clickButton("Undo");
    expect(calls.text.map((call) => call.text)).toContain("Original");
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    expect(hasButton("Stop recording")).toBe(true);
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("keeps selected recording transforms page-pinned and fixed-display at 0.5x and 2x backing scales", async () => {
    for (const backingScale of [0.5, 2]) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      setCanvasRect(canvas, { left: 0, top: 0, width: canvas.width / backingScale, height: canvas.height / backingScale });
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 40, y: 30 }, [{ x: 100, y: 70 }], { x: 100, y: 70 }, 431);
      clickButton("Select");
      dispatchPointer(canvas, "pointerdown", { x: 60, y: 50 }, 432);
      dispatchPointer(canvas, "pointermove", { x: 80, y: 60 }, 432);
      scroll.set(0, 100);
      scroll.flush();
      expect(calls.strokeRects).toContainEqual(scaledRect({ x: 60, y: -60, width: 60, height: 40 }, backingScale));
      dispatchPointer(canvas, "pointerup", { x: 90, y: 65 }, 432);
      scroll.set(0, 0);
      scroll.flush();
      expect(calls.strokeRects).toContainEqual(scaledRect({ x: 70, y: 45, width: 60, height: 40 }, backingScale));
      dispatchPointer(canvas, "pointerdown", { x: 130, y: 85 }, 433);
      dispatchPointer(canvas, "pointermove", { x: 150, y: 105 }, 433);
      scroll.set(0, 50);
      scroll.flush();
      dispatchPointer(canvas, "pointerup", { x: 160, y: 115 }, 433);
      scroll.set(0, 0);
      scroll.flush();
      expect(calls.strokeRects).toContainEqual(scaledRect({ x: 70, y: 45, width: 90, height: 70 }, backingScale));
      expect(calls.fillRects.slice(-4).map(({ width, height }) => [width, height])).toEqual(Array(4).fill([10 * backingScale, 10 * backingScale]));
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });

  it("ignores foreign selection pointers and cancels manipulation without history", async () => {
    for (const cancellation of ["pointercancel", "lostpointercapture"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 441);
      clickButton("Select");
      dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 442);
      dispatchPointer(canvas, "pointermove", { x: 150, y: 140 }, 999);
      dispatchPointer(canvas, "pointerup", { x: 150, y: 140 }, 999);
      dispatchPointer(canvas, "pointermove", { x: 70, y: 50 }, 442);
      dispatchPointer(canvas, cancellation, { x: 70, y: 50 }, 442);
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("keeps recording controls stable across timer ticks", async () => {
    const intervals = installIntervalHarness();
    const harness = installRecordingHarness({ microphone: true });
    const widget = await openRecording();
    const microphone = buttonWithLabel("Mic on");
    microphone.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 221 }));
    intervals.tick();
    expect(microphone.isConnected).toBe(true);
    expect(buttonWithLabel("Mic on")).toBe(microphone);
    microphone.click();
    expect(buttonLabels()).toContain("Mic muted");
    widget.unmount();
    harness.restore();
    intervals.restore();
  });

  it("hides the Feetbag root only while the recording overlay owns the controls", async () => {
    const harness = installRecordingHarness({ deferStop: true });
    const widget = mountFeedbackWidget({ projectKey: "recording-root-lifecycle" });
    clickButton("Feetbag");
    clickButton("Add recording");
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    await waitUntil(() => hasButton("Stop recording"));
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("none");

    clickButton("Stop recording");
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    expect(document.querySelector(".afw-recording-annotation")).toBeNull();
    expect(buttonWithLabel("Finishing recording").disabled).toBe(true);
    widget.unmount();
    harness.restore();
  });

  it("wraps every recording control within the top layer at 390px", async () => {
    const harness = installRecordingHarness({ microphone: true });
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    const widget = await openRecording();
    const overlay = document.querySelector<HTMLElement>(".afw-recording-annotation")!;
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
    const toolbarLabels = Array.from(toolbar.querySelectorAll("button")).map(buttonLabel);

    expect(getComputedStyle(overlay).zIndex).toBe("2147483647");
    expect(getComputedStyle(toolbar).width).toBe("calc(390px - 16px)");
    expect(getComputedStyle(toolbar).maxWidth).toBe("calc(390px - 16px)");
    expect(getComputedStyle(toolbar).bottom).toBe("18px");
    expect(getComputedStyle(toolbar).maxHeight).toBe("calc(100dvh - 16px - env(safe-area-inset-top) - env(safe-area-inset-bottom))");
    const widgetStyles = Array.from(document.querySelectorAll("style")).map((style) => style.textContent).join("\n");
    expect(widgetStyles).toContain("bottom:calc(8px + env(safe-area-inset-bottom))");
    expect(widgetStyles).toContain("max-height:calc(100dvh - 16px - env(safe-area-inset-top) - env(safe-area-inset-bottom))");
    expect(getComputedStyle(toolbar).flexWrap).toBe("wrap");
    expect(getComputedStyle(toolbar).overflow).toBe("auto");
    expect(toolbarLabels).toEqual([
      "Move recording toolbar",
      "Navigate",
      "Select",
      "Draw",
      "Circle",
      "Rectangle",
      "Arrow",
      "Text",
      "Undo",
      "Mic on",
      "Stop recording",
    ]);
    expect(Array.from(toolbar.querySelectorAll<HTMLElement>("button")).every((control) => {
      const style = getComputedStyle(control);
      return style.minWidth === "44px" && style.minHeight === "44px";
    })).toBe(true);
    const stop = toolbar.querySelector<HTMLButtonElement>(".afw-recording-stop");
    expect(stop).not.toBeNull();
    expect(getComputedStyle(stop!).display).not.toBe("none");
    const visibleText = (control: Element) => Array.from(control.childNodes)
      .filter((child) => !(child instanceof HTMLElement && child.classList.contains("afw-sr-only")))
      .map((child) => child.textContent ?? "")
      .join("")
      .trim();
    const iconName = (label: string) => buttonWithLabel(label).querySelector("svg")?.getAttribute("data-lucide");
    expect(visibleText(stop!)).toBe("");
    expect(stop!.querySelector("svg")?.getAttribute("data-lucide")).toBe("square");
    const handle = toolbar.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    expect(visibleText(handle)).toBe("");
    expect(handle.querySelector("svg")?.getAttribute("data-lucide")).toBe("move");
    expect(iconName("Navigate")).toBe("pointer");
    expect(iconName("Select")).toBe("mouse-pointer-2");
    expect(toolbar.querySelector(".afw-recording-timer")?.textContent).toBe("0:00");
    widget.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    harness.restore();
  });

  it("re-clamps a dragged recording toolbar after viewport shrink while leaving the default placement alone", async () => {
    const harness = installRecordingHarness();
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const widget = await openRecording();
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
    const handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    const toolbarStyle = getComputedStyle(toolbar);
    expect(toolbarStyle.flexWrap).toBe("wrap");
    expect(toolbarStyle.justifyContent).toBe("center");
    expect(toolbarStyle.boxSizing).toBe("border-box");
    expect(toolbarStyle.maxWidth).toBe(`calc(${originalWidth}px - 16px)`);
    expect(toolbarStyle.maxHeight).toBe(`calc(${originalHeight}px - 16px)`);
    expect(toolbarStyle.overflow).toBe("auto");
    setElementRect(toolbar, { left: 300, top: 200, width: 300, height: 60 });
    window.dispatchEvent(new Event("resize"));
    expect(toolbar.style.left).toBe("");
    expect(toolbar.style.top).toBe("");

    dispatchPointer(handle, "pointerdown", { x: 320, y: 220 }, 231);
    dispatchPointer(handle, "pointermove", { x: 900, y: 700 }, 231);
    dispatchPointer(handle, "pointerup", { x: 900, y: 700 }, 231);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 400 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 300 });
    window.dispatchEvent(new Event("resize"));
    expect(toolbar.style.left).toBe("92px");
    expect(toolbar.style.top).toBe("232px");
    widget.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    harness.restore();
  });

  it("owns recording toolbar drags by pointer and cleans up cancellation and lost capture", async () => {
    const harness = installRecordingHarness();
    const widget = await openRecording();
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
    let handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    setElementRect(toolbar, { left: 100, top: 100, width: 300, height: 60 });
    dispatchPointer(handle, "pointerdown", { x: 120, y: 120 }, 341);
    dispatchPointer(handle, "pointerdown", { x: 220, y: 220 }, 342);
    dispatchPointer(handle, "pointermove", { x: 500, y: 500 }, 342);
    expect(toolbar.style.left).toBe("");
    dispatchPointer(handle, "pointermove", { x: 300, y: 280 }, 341);
    expect(toolbar.style.left).toBe("280px");
    dispatchPointer(handle, "pointerup", { x: 500, y: 500 }, 342);
    dispatchPointer(handle, "pointermove", { x: 340, y: 320 }, 341);
    expect(toolbar.style.left).toBe("320px");
    dispatchPointer(handle, "pointercancel", { x: 340, y: 320 }, 341);
    dispatchPointer(handle, "pointermove", { x: 400, y: 380 }, 341);
    expect(toolbar.style.left).toBe("320px");

    handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    setElementRect(toolbar, { left: 320, top: 300, width: 300, height: 60 });
    dispatchPointer(handle, "pointerdown", { x: 340, y: 320 }, 343);
    dispatchPointer(handle, "lostpointercapture", { x: 340, y: 320 }, 343);
    dispatchPointer(handle, "pointermove", { x: 500, y: 500 }, 343);
    expect(toolbar.style.left).toBe("320px");
    widget.unmount();
    harness.restore();
  });

  it("keeps document placement through undo and viewport resize", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    scroll.set(0, 100);
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 20, y: 50 }, [{ x: 60, y: 90 }], { x: 60, y: 90 }, 131);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth + 200 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight + 100 });
    setCanvasRect(canvas, { left: 0, top: 0, width: originalWidth + 200, height: originalHeight + 100 });
    window.dispatchEvent(new Event("resize"));
    scroll.set(0, 0);
    scroll.flush();
    expect(calls.strokeRects.at(-1)).toEqual({ x: 20, y: 150, width: 40, height: 40 });

    calls.reset();
    clickButton("Undo");
    expect(calls.strokeRects).toEqual([]);
    widget.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("coalesces scroll repaints and blocks late repaint after stop or unmount", async () => {
    for (const cleanup of ["stop", "unmount"] as const) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const paintsBeforeScroll = calls.clearCount;
      scroll.set(0, 10, false);
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
      expect(scroll.pending).toBe(1);
      expect(calls.clearCount).toBe(paintsBeforeScroll);
      const lateFrame = scroll.peek();

      if (cleanup === "stop") clickButton("Stop recording");
      else widget.unmount();
      const paintsAfterCleanup = calls.clearCount;
      expect(scroll.cancelled).toBe(1);
      lateFrame(performance.now());
      window.dispatchEvent(new Event("scroll"));
      expect(calls.clearCount).toBe(paintsAfterCleanup);
      expect(scroll.pending).toBe(0);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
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
    await waitUntil(() => hasButton("More options"));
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

  it("keeps multiple recordings in the exported ZIP", async () => {
    let downloadedBlob: Blob | null = null;
    const recorderTrackKinds: string[][] = [];
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return `blob:recording-${blob.size}`;
    };
    const originalGetDisplayMedia = navigator.mediaDevices?.getDisplayMedia;
    const originalGetUserMedia = navigator.mediaDevices?.getUserMedia;
    const displayMediaOptions: unknown[] = [];
    const originalCanvasCaptureStream = (document.createElement("canvas") as HTMLCanvasElement & { captureStream?: () => MediaStream }).captureStream;
    const originalCanvasGetContext = document.createElement("canvas").getContext;
    const videoTrack = { kind: "video", readyState: "live", stop: () => undefined };
    const screenAudioTrack = { kind: "audio", readyState: "live", stop: () => undefined };
    const micAudioTrack = { kind: "audio", readyState: "live", stop: () => undefined };
    const canvasPrototype = Object.getPrototypeOf(document.createElement("canvas")) as { captureStream?: () => MediaStream; getContext: typeof HTMLCanvasElement.prototype.getContext };
    canvasPrototype.captureStream = () => ({ getTracks: () => [videoTrack] }) as MediaStream;
    canvasPrototype.getContext = (() => ({ clearRect: () => undefined, drawImage: () => undefined })) as unknown as typeof canvasPrototype.getContext;
    Object.assign(navigator, {
      mediaDevices: {
        getDisplayMedia: async (options: unknown) => {
          displayMediaOptions.push(options);
          return { getTracks: () => [videoTrack, screenAudioTrack] };
        },
        getUserMedia: async () => ({ getTracks: () => [micAudioTrack] }),
      },
    });
    class FakeMediaRecorder extends EventTarget {
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;

      start() {
        this.state = "recording";
        this.ondataavailable?.({ data: new Blob([`recording-${Date.now()}`], { type: "video/webm" }) });
      }

      stop() {
        this.state = "inactive";
        this.onstop?.();
      }
    }
    const originalMediaRecorder = globalThis.MediaRecorder;
    Object.assign(globalThis, {
      MediaRecorder: class extends FakeMediaRecorder {
        constructor(stream: MediaStream) {
          super();
          recorderTrackKinds.push(stream.getTracks().map((track) => track.kind));
        }
      },
    });

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => hasButton("Stop recording"));
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    clickButton("Add recording");
    await waitUntil(() => hasButton("Stop recording"));
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 2);
    expect(document.querySelector(".afw-panel")?.querySelectorAll("video.afw-video")).toHaveLength(1);
    expect(document.querySelector(".afw-panel")?.querySelectorAll("video.afw-recording-thumb")).toHaveLength(2);
    expect(buttonLabels()).toContain("Recording 1");
    expect(buttonLabels()).toContain("Recording 2");
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const zip = await unzip(downloadedBlob!);
    const payload = JSON.parse(textFile(zip, "feedback.json"));
    expect(displayMediaOptions).toEqual(Array(2).fill(
      { video: { displaySurface: "window" }, audio: true, preferCurrentTab: false, selfBrowserSurface: "exclude", surfaceSwitching: "exclude" },
    ));
    expect(recorderTrackKinds.every((kinds) => kinds.includes("audio"))).toBe(true);
    expect(recorderTrackKinds.every((kinds) => kinds.includes("video"))).toBe(true);
    expect(payload.recordings).toHaveLength(2);
    expect(payload.recordings[0].filename).toBe("feedback-recording-1.webm");
    expect(zip.has("recordings/feedback-recording-1.webm")).toBe(true);
    expect(zip.has("recordings/feedback-recording-2.webm")).toBe(true);

    Object.assign(globalThis, { MediaRecorder: originalMediaRecorder });
    canvasPrototype.captureStream = originalCanvasCaptureStream;
    canvasPrototype.getContext = originalCanvasGetContext;
    Object.assign(navigator, { mediaDevices: { getDisplayMedia: originalGetDisplayMedia, getUserMedia: originalGetUserMedia } });
    widget.unmount();
  });

  it("re-exports the original payload and artifacts after recordings change", async () => {
    const harness = installRecordingHarness({ chunks: ["first-recording", "second-recording"] });
    const downloadedZips: Blob[] = [];
    URL.createObjectURL = (blob: Blob) => {
      if (blob.type === "application/zip") downloadedZips.push(blob);
      return `blob:snapshot-${blob.type}-${blob.size}`;
    };
    const widget = await openRecording();
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await waitUntil(() => downloadedZips.length === 1);

    clickButton("Add recording");
    await waitUntil(() => hasButton("Stop recording"));
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 2);
    clickButton("More options");
    clickButton("Export last ZIP again");
    await waitUntil(() => downloadedZips.length === 2);

    const firstZip = await unzip(downloadedZips[0]!);
    const repeatedZip = await unzip(downloadedZips[1]!);
    expect(JSON.parse(textFile(repeatedZip, "feedback.json"))).toEqual(JSON.parse(textFile(firstZip, "feedback.json")));
    expect(Array.from(repeatedZip.keys())).toEqual(["feedback.json", "recordings/feedback-recording-1.webm"]);
    expect(textFile(repeatedZip, "recordings/feedback-recording-1.webm")).toBe("first-recording");
    widget.unmount();
    harness.restore();
  });

  it("exports comments, a screenshot, and multiple recordings in one ZIP", async () => {
    const harness = installRecordingHarness({ displayAudio: true, microphone: true });
    const target = document.createElement("button");
    target.textContent = "Checkout";
    document.body.append(target);
    const widget = mountFeedbackWidget({
      projectKey: "combined",
      screenshotProvider: async () => ({
        blob: new Blob(["combined-screenshot"], { type: "image/png" }),
        width: 640,
        height: 360,
        contentType: "image/png",
      }),
    });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "The checkout action is unclear.");
    clickButton("Add comment");
    clickButton("Add screenshot");
    clickButton("Entire selected surface");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    for (let index = 0; index < 2; index += 1) {
      clickButton("Add recording");
      await waitUntil(() => hasButton("Stop recording"));
      clickButton("Stop recording");
      await waitUntil(() => document.querySelectorAll(".afw-recording-thumb").length === index + 1);
    }

    const { payload, zip } = await exportPackage();
    expect(payload.elementComments[0].comments).toEqual(["The checkout action is unclear."]);
    expect(payload.screenshots).toHaveLength(1);
    expect(payload.recordings).toHaveLength(2);
    expect(payload.recording).toEqual(payload.recordings[0]);
    expect(payload.recordings[0].audioSources).toEqual(["display", "microphone"]);
    expect(payload.recordings[0].microphoneCaptured).toBe(true);
    expect(payload.recordings[0].displayAudioCaptured).toBe(true);
    expect(Array.from(zip.keys())).toEqual([
      "feedback.json",
      "screenshots/feedback-screenshot-1.png",
      "recordings/feedback-recording-1.webm",
      "recordings/feedback-recording-2.webm",
    ]);
    widget.unmount();
    harness.restore();
  });

  it("starts sharing from the recording button and guards duplicate startup", async () => {
    let resolveDisplay!: (stream: MediaStream) => void;
    let displayCalls = 0;
    const display = new TestMediaStream([new TestMediaStreamTrack("video")]);
    const harness = installRecordingHarness();
    Object.assign(navigator, { mediaDevices: {
      getDisplayMedia: () => {
        displayCalls += 1;
        return new Promise<MediaStream>((resolve) => { resolveDisplay = resolve; });
      },
      getUserMedia: async () => new TestMediaStream(),
    } });
    const widget = mountFeedbackWidget({ projectKey: "guard" });
    clickButton("Feetbag");
    expect(buttonWithLabel("Add recording").querySelector("svg")?.getAttribute("data-lucide")).toBe("video");
    clickButton("Add recording");
    expect(document.querySelector(".afw-panel")?.textContent).not.toContain("Share and record");
    expect(buttonWithLabel("Starting recording").disabled).toBe(true);
    clickButton("Starting recording");
    expect(displayCalls).toBe(1);
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    resolveDisplay(display as unknown as MediaStream);
    await waitUntil(() => hasButton("Stop recording"));
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("none");
    widget.unmount();
    harness.restore();
  });

  it("mixes display and microphone into exactly one recorder audio track", async () => {
    const harness = installRecordingHarness({ displayAudio: true, microphone: true });
    const widget = await openRecording();
    expect(harness.recorderTrackKinds[0]).toEqual(["video", "audio"]);
    expect(document.body.textContent).toContain("Mic on");
    expect(document.body.textContent).toContain("Display audio shared");
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    widget.unmount();
    harness.restore();
  });

  it("preserves recording players and playback position across unrelated rerenders", async () => {
    const harness = installRecordingHarness();
    const widget = await openRecording();
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    const player = document.querySelector<HTMLVideoElement>("video.afw-video")!;
    const thumbnail = document.querySelector<HTMLVideoElement>("video.afw-recording-thumb")!;
    player.currentTime = 5;

    clickButton("Add screenshot");

    expect(document.querySelector("video.afw-video")).toBe(player);
    expect(document.querySelector("video.afw-recording-thumb")).toBe(thumbnail);
    expect(document.querySelector<HTMLVideoElement>("video.afw-video")?.currentTime).toBe(5);
    widget.unmount();
    harness.restore();
  });

  it("resumes a suspended audio context before constructing the mixed graph", async () => {
    TestAudioContext.initialState = "suspended";
    const harness = installRecordingHarness({ displayAudio: true, microphone: true });
    const widget = await openRecording();
    const context = TestAudioContext.instances.at(-1)!;
    expect(context.resumeCalls).toBe(1);
    expect(context.state).toBe("running");
    expect(harness.recorderTrackKinds[0]).toEqual(["video", "audio"]);
    widget.unmount();
    harness.restore();
  });

  it("falls back honestly when a suspended audio context cannot run", async () => {
    const originalAudioContext = window.AudioContext;
    class SuspendedAudioContext extends TestAudioContext {
      constructor() {
        super();
        this.state = "suspended";
      }
      override async resume() {
        this.resumeCalls += 1;
      }
    }
    Object.assign(window, { AudioContext: SuspendedAudioContext });
    const harness = installRecordingHarness({ displayAudio: true, microphone: true });
    const widget = await openRecording();
    const context = TestAudioContext.instances.at(-1)!;
    expect(context.resumeCalls).toBe(1);
    expect(context.closeCalls).toBe(1);
    expect(document.body.textContent).toContain("Mic unavailable");
    widget.unmount();
    harness.restore();
    Object.assign(window, { AudioContext: originalAudioContext });
  });

  it("continues when microphone permission is denied and reports display-only metadata", async () => {
    const harness = installRecordingHarness({ displayAudio: true, microphoneDenied: true });
    const widget = await openRecording();
    expect(document.body.textContent).toContain("Mic unavailable");
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    const payload = await exportPayload();
    expect(payload.recordings[0].audioSources).toEqual(["display"]);
    expect(payload.recordings[0].microphoneCaptured).toBe(false);
    widget.unmount();
    harness.restore();
  });

  it("records video-only with honest source status when no audio is available", async () => {
    const harness = installRecordingHarness({ microphoneDenied: true });
    const widget = await openRecording();
    expect(harness.recorderTrackKinds[0]).toEqual(["video"]);
    expect(document.body.textContent).toContain("No display audio");
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    const payload = await exportPayload();
    expect(payload.recordings[0].audioSources).toEqual([]);
    widget.unmount();
    harness.restore();
  });

  it("reports display denial without opening a recorder or losing the widget", async () => {
    const harness = installRecordingHarness({ displayDenied: true });
    const widget = mountFeedbackWidget({ projectKey: "denied" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => document.body.textContent?.includes("Screen sharing was not started") ?? false);
    expect(harness.recorders).toHaveLength(0);
    expect(document.querySelector(".afw-recording-annotation")).toBeNull();
    widget.unmount();
    harness.restore();
  });

  it("uses the first supported recording MIME candidate", async () => {
    const harness = installRecordingHarness({ supportedTypes: ["video/webm;codecs=vp8,opus", "video/mp4"] });
    let widget: ReturnType<typeof mountFeedbackWidget> | undefined;
    try {
      widget = await openRecording();
      expect(harness.recorderMimeTypes).toEqual(["video/webm;codecs=vp8,opus"]);
      clickButton("Stop recording");
      await waitUntil(() => feedbackItemCount("recording") === 1);
    } finally {
      widget?.unmount();
      harness.restore();
    }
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

  it("reports a throwing MediaRecorder.stop and removes recording controls without an artifact", async () => {
    const harness = installRecordingHarness({ stopThrows: true });
    let widget: ReturnType<typeof mountFeedbackWidget> | undefined;
    try {
      widget = await openRecording();
      clickButton("Stop recording");
      await waitUntil(() => document.body.textContent?.includes("empty recording") ?? false);
      expect(document.querySelector(".afw-recording-annotation")).toBeNull();
      expect(feedbackItemCount("recording")).toBe(0);
      expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    } finally {
      widget?.unmount();
      harness.restore();
    }
  });

  it("rejects an acquired display stream without a live video track", async () => {
    const harness = installRecordingHarness({ displayEnded: true });
    const widget = mountFeedbackWidget({ projectKey: "ended-display" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => document.body.textContent?.includes("no live video track") ?? false);
    expect(harness.recorders).toHaveLength(0);
    expect(harness.displayTracks[0]?.stopCalls).toBe(1);
    widget.unmount();
    harness.restore();
  });

  it("mutes through microphone gain without stopping the microphone track", async () => {
    const harness = installRecordingHarness({ microphone: true });
    const widget = await openRecording();
    clickButton("Mic on");
    expect(TestAudioContext.instances.at(-1)?.gains[0]?.gain.value).toBe(0);
    expect(harness.microphoneTracks[0]?.stopCalls).toBe(0);
    clickButton("Mic muted");
    expect(TestAudioContext.instances.at(-1)?.gains[0]?.gain.value).toBe(1);
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    const payload = await exportPayload();
    expect(payload.recordings[0].audioSources).toEqual(["microphone"]);
    expect(payload.recordings[0].microphoneCaptured).toBe(true);
    expect(payload.recordings[0].displayAudioCaptured).toBe(false);
    widget.unmount();
    harness.restore();
  });

  it("uses an explicit single-source fallback when Web Audio is unavailable", async () => {
    const originalAudioContext = window.AudioContext;
    Object.assign(window, { AudioContext: undefined });
    const harness = installRecordingHarness({ displayAudio: true, microphone: true });
    const widget = await openRecording();
    expect(harness.recorderTrackKinds[0]).toEqual(["video", "audio"]);
    expect(document.body.textContent).toContain("Mic unavailable");
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    const payload = await exportPayload();
    expect(payload.recordings[0].audioSources).toEqual(["display"]);
    widget.unmount();
    harness.restore();
    Object.assign(window, { AudioContext: originalAudioContext });
  });

  it("closes a partially constructed audio graph before falling back", async () => {
    const originalAudioContext = window.AudioContext;
    class FailingAudioContext extends TestAudioContext {
      override createGain(): never {
        throw new Error("gain unavailable");
      }
    }
    Object.assign(window, { AudioContext: FailingAudioContext });
    const harness = installRecordingHarness({ displayAudio: true, microphone: true });
    const widget = await openRecording();
    const failedContext = TestAudioContext.instances.at(-1)!;
    expect(failedContext.closeCalls).toBe(1);
    expect(failedContext.nodes.every((node) => node.disconnectCalls === 1)).toBe(true);
    expect(document.body.textContent).toContain("Mic unavailable");
    widget.unmount();
    harness.restore();
    Object.assign(window, { AudioContext: originalAudioContext });
  });

  it("preserves negotiated MP4 identity through blob, JSON, download, and ZIP path", async () => {
    const harness = installRecordingHarness({ microphone: true, supportedTypes: ["video/mp4"] });
    const widget = await openRecording();
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    const { payload, zip } = await exportPackage();
    expect(harness.recorderMimeTypes).toEqual(["video/mp4"]);
    expect(payload.recordings[0].contentType).toBe("video/mp4");
    expect(payload.recordings[0].filename).toBe("feedback-recording-1.mp4");
    expect(zip.has("recordings/feedback-recording-1.mp4")).toBe(true);
    widget.unmount();
    harness.restore();
  });

  it("uses an authoritative chunk MIME when the recorder reports none", async () => {
    const harness = installRecordingHarness({ recorderMimeType: "", chunkMimeType: "video/webm" });
    const widget = await openRecording();
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    const payload = await exportPayload();
    expect(payload.recordings[0].contentType).toBe("video/webm");
    expect(payload.recordings[0].filename).toBe("feedback-recording-1.webm");
    widget.unmount();
    harness.restore();
  });

  it("rejects output whose recorder and chunks have no known container identity", async () => {
    const harness = installRecordingHarness({ recorderMimeType: "", chunkMimeType: "application/octet-stream" });
    const widget = await openRecording();
    clickButton("Stop recording");
    await waitUntil(() => document.body.textContent?.includes("did not identify a supported recording format") ?? false);
    expect(document.querySelectorAll(".afw-recording-thumb")).toHaveLength(0);
    widget.unmount();
    harness.restore();
  });

  it("stops every owned track and closes/disconnects the audio graph on toolbar stop", async () => {
    const harness = installRecordingHarness({ displayAudio: true, microphone: true });
    const widget = await openRecording();
    const context = TestAudioContext.instances.at(-1)!;
    clickButton("Stop recording");
    await waitUntil(() => harness.displayTracks.every((track) => track.stopCalls === 1));
    expect(harness.microphoneTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(harness.canvasTracks).toHaveLength(0);
    expect(context.generatedTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(context.closeCalls).toBe(1);
    expect(context.nodes.every((node) => node.disconnectCalls === 1)).toBe(true);
    widget.unmount();
    harness.restore();
  });

  it("finalizes exactly once when browser chrome ends display sharing", async () => {
    const harness = installRecordingHarness({ microphone: true });
    const widget = await openRecording();
    harness.displayTracks[0]!.end();
    harness.displayTracks[0]!.end();
    await waitUntil(() => feedbackItemCount("recording") === 1);
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    expect(harness.recorders[0]?.stopCalls).toBe(1);
    expect(document.querySelectorAll(".afw-recording-thumb")).toHaveLength(1);
    widget.unmount();
    harness.restore();
  });

  it("cleans up and reports recorder errors without adding an artifact", async () => {
    const harness = installRecordingHarness({ microphone: true });
    const widget = await openRecording();
    harness.recorders[0]!.fail();
    await waitUntil(() => document.body.textContent?.includes("browser recorder failed") ?? false);
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    expect(feedbackItemCount("recording")).toBe(0);
    expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(harness.microphoneTracks[0]?.stopCalls).toBe(1);
    expect(TestAudioContext.instances.at(-1)?.closeCalls).toBe(1);
    expect(TestAudioContext.instances.at(-1)?.generatedTracks.every((track) => track.stopCalls === 1)).toBe(true);
    widget.unmount();
    harness.restore();
  });

  it("rejects empty output while preserving an existing recording", async () => {
    const harness = installRecordingHarness({ chunks: ["first", null] });
    const widget = await openRecording();
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);
    clickButton("Add recording");
    await waitUntil(() => hasButton("Stop recording"));
    clickButton("Stop recording");
    await waitUntil(() => document.body.textContent?.includes("empty recording") ?? false);
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    expect(document.querySelectorAll(".afw-recording-thumb")).toHaveLength(1);
    widget.unmount();
    harness.restore();
  });

  it("unwinds acquired resources when recorder startup throws", async () => {
    const harness = installRecordingHarness({ microphone: true, startThrows: true });
    const widget = mountFeedbackWidget({ projectKey: "startup" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => document.body.textContent?.includes("Recording could not start") ?? false);
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(harness.microphoneTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(TestAudioContext.instances.at(-1)?.closeCalls).toBe(1);
    expect(document.querySelector(".afw-recording-annotation")).toBeNull();
    widget.unmount();
    harness.restore();
  });

  it("unmount cleanup is idempotent and late recorder events cannot add recordings", async () => {
    const harness = installRecordingHarness({ microphone: true, deferStop: true });
    const widget = await openRecording();
    const recorder = harness.recorders[0]!;
    widget.unmount();
    widget.unmount();
    recorder.emitLateStop();
    expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(harness.microphoneTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(document.querySelector(".afw-root")).toBeNull();
    harness.restore();
  });

  it("cancels provisional startup resources during pending microphone permission", async () => {
    let resolveMicrophone!: (stream: MediaStream) => void;
    const pendingMicrophone = new Promise<MediaStream>((resolve) => { resolveMicrophone = resolve; });
    const harness = installRecordingHarness({ microphonePromise: pendingMicrophone });
    const widget = mountFeedbackWidget({ projectKey: "pending-unmount" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => harness.displayTracks.length > 0);

    widget.unmount();
    widget.unmount();
    expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    const lateMicrophoneTrack = new TestMediaStreamTrack("audio");
    resolveMicrophone(new TestMediaStream([lateMicrophoneTrack]) as unknown as MediaStream);
    await waitUntil(() => lateMicrophoneTrack.stopCalls === 1);
    expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(harness.recorders).toHaveLength(0);
    harness.restore();

    const nextHarness = installRecordingHarness({ microphone: true });
    const nextWidget = await openRecording();
    expect(nextHarness.recorders).toHaveLength(1);
    nextWidget.unmount();
    nextHarness.restore();
  });

  it("immediately cancels pending microphone startup when display sharing ends", async () => {
    let resolveMicrophone!: (stream: MediaStream) => void;
    const pendingMicrophone = new Promise<MediaStream>((resolve) => { resolveMicrophone = resolve; });
    const harness = installRecordingHarness({ microphonePromise: pendingMicrophone });
    const widget = mountFeedbackWidget({ projectKey: "display-ended-pending-mic" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => harness.displayTracks.length > 0);

    harness.displayTracks[0]!.end();
    await waitUntil(() => document.body.textContent?.includes("shared display ended before recording started") ?? false);
    expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    expect(hasButton("Starting recording")).toBe(false);
    expect(hasButton("Add recording")).toBe(true);
    expect(harness.recorders).toHaveLength(0);

    const lateMicrophoneTrack = new TestMediaStreamTrack("audio");
    resolveMicrophone(new TestMediaStream([lateMicrophoneTrack]) as unknown as MediaStream);
    await waitUntil(() => lateMicrophoneTrack.stopCalls === 1);
    expect(harness.recorders).toHaveLength(0);
    widget.unmount();
    harness.restore();
  });

  it("forces discard when unmounted after a deferred toolbar stop", async () => {
    const harness = installRecordingHarness({ microphone: true, deferStop: true });
    const widget = await openRecording();
    const recorder = harness.recorders[0]!;
    clickButton("Stop recording");
    expect(hasButton("Add recording")).toBe(false);
    expect(buttonWithLabel("Finishing recording").disabled).toBe(true);
    widget.unmount();
    recorder.emitLateStop();
    expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(harness.microphoneTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(TestAudioContext.instances.at(-1)?.closeCalls).toBe(1);
    harness.restore();
  });

  it("freezes recording duration and end-page attribution at the first deferred stop request", async () => {
    const originalNow = Date.now;
    let now = 1_000;
    Date.now = () => now;
    const harness = installRecordingHarness({ deferStop: true });
    let widget: ReturnType<typeof mountFeedbackWidget> | null = null;
    try {
      window.history.pushState(null, "", "/recording-boundary-start");
      widget = mountFeedbackWidget({ projectKey: "recording-boundary", environment: "staging", reviewSessionId: "boundary-session" });
      clickButton("Feetbag");
      clickButton("Add recording");
      await waitUntil(() => hasButton("Stop recording"));
      now = 4_500;
      window.history.pushState(null, "", "/recording-boundary-stop");
      clickButton("Stop recording");

      now = 20_000;
      window.history.pushState(null, "", "/recording-boundary-after-stop");
      harness.recorders[0]!.emitLateStop();
      await waitUntil(() => feedbackItemCount("recording") === 1);
      const firstPayload = await exportPayload();
      expect(firstPayload.recording.durationMs).toBe(3_500);
      expect(firstPayload.recording.startedPage.route).toBe("/recording-boundary-start");
      expect(firstPayload.recording.endedPage.route).toBe("/recording-boundary-stop");
      expect(firstPayload.recordings[0]).toEqual(firstPayload.recording);
    } finally {
      widget?.unmount();
      harness.restore();
      Date.now = originalNow;
    }
  });

  it("does not start another capture while the prior recorder is finalizing", async () => {
    const harness = installRecordingHarness({ deferStop: true });
    const widget = await openRecording();
    clickButton("Stop recording");
    buttonWithLabel("Finishing recording").click();
    expect(harness.displayCalls).toBe(1);
    expect(hasButton("Add recording")).toBe(false);
    widget.unmount();
    harness.restore();
  });

  it("unwinds without constructing a recorder when display sharing ends during microphone permission", async () => {
    let resolveMicrophone!: (stream: MediaStream) => void;
    const harness = installRecordingHarness({ microphonePromise: new Promise<MediaStream>((resolve) => { resolveMicrophone = resolve; }) });
    const widget = mountFeedbackWidget({ projectKey: "pending-mic" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => harness.displayTracks.length > 0);
    harness.displayTracks[0]!.end();
    resolveMicrophone(new TestMediaStream([new TestMediaStreamTrack("audio")]) as unknown as MediaStream);
    await waitUntil(() => document.body.textContent?.includes("shared display ended") ?? false);
    expect(harness.recorders).toHaveLength(0);
    expect(harness.displayTracks.every((track) => track.stopCalls === 1)).toBe(true);
    expect(TestAudioContext.instances).toHaveLength(0);
    widget.unmount();
    harness.restore();
  });

  it("contains no native prompt or confirmation path", async () => {
    const sourceDirectory = new URL("../src/", import.meta.url).pathname;
    const files = [...new Bun.Glob("**/*.ts").scanSync(sourceDirectory)];
    expect(files).toContain("widget/mount.ts");
    for (const file of files) {
      const source = await Bun.file(`${sourceDirectory}${file}`).text();
      expect(source).not.toContain("window.prompt");
      expect(source).not.toContain("window.confirm");
    }
  });
});

function clickButton(text: string) {
  const button = Array.from(document.querySelectorAll("button")).find((item) => buttonLabel(item) === text);
  if (!button) throw new Error(`Button not found: ${text}`);
  button.click();
}

function buttonWithLabel(text: string) {
  const button = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((item) => buttonLabel(item) === text);
  if (!button) throw new Error(`Button not found: ${text}`);
  return button;
}

function clickNthButton(text: string, index: number) {
  const button = Array.from(document.querySelectorAll("button")).filter((item) => buttonLabel(item) === text)[index];
  if (!button) throw new Error(`Button not found: ${text} at ${index}`);
  button.click();
}

function feedbackItemCount(kind: "screenshot" | "recording" | "element") {
  return document.querySelectorAll(`.afw-item[data-kind="${kind}"]`).length;
}

function hasButton(text: string) {
  return buttonLabels().includes(text);
}

function buttonLabels() {
  return Array.from(document.querySelectorAll("button")).map(buttonLabel);
}

function buttonLabel(button: HTMLButtonElement) {
  return button.getAttribute("aria-label") ?? button.textContent ?? "";
}

function startEntireSurfaceCapture(root: HTMLElement) {
  const click = (label: string) => {
    const control = Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((item) => buttonLabel(item) === label);
    if (!control) throw new Error(`Button not found in widget: ${label}`);
    control.click();
  };
  click("Feetbag");
  click("Add screenshot");
  click("Entire selected surface");
}

function setValue(selector: string, value: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!element) throw new Error(`Control not found: ${selector}`);
  element.value = value;
}

let screenshotEditorSequence = 0;

async function openScreenshotEditor() {
  screenshotEditorSequence += 1;
  const widget = mountFeedbackWidget({
    projectKey: `screenshot-editor-${screenshotEditorSequence}`,
    environment: "staging",
    screenshotProvider: async () => ({ blob: new Blob(["fake-png"], { type: "image/png" }), width: 200, height: 100, contentType: "image/png" }),
  });
  clickButton("Feetbag");
  clickButton("Add screenshot");
  clickButton("Entire selected surface");
  await waitUntil(() => hasButton("Save"));
  return widget;
}

function screenshotCanvas(rect: { left: number; top: number; width: number; height: number }) {
  const canvas = document.querySelector<HTMLCanvasElement>(".afw-page-annotation-canvas");
  if (!canvas) throw new Error("Screenshot annotation canvas not found");
  setCanvasRect(canvas, rect);
  return canvas;
}

function setCanvasRect(canvas: HTMLCanvasElement, rect: { left: number; top: number; width: number; height: number }) {
  canvas.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect;
}

function annotationEditor() {
  const editor = document.querySelector<HTMLTextAreaElement>(".afw-inline-text-editor");
  if (!editor) throw new Error("Annotation text editor not found");
  return editor;
}

function activeTool(label: string) {
  const tool = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((item) => buttonLabel(item) === label);
  return Boolean(tool && !tool.classList.contains("secondary"));
}

interface CanvasTextCall {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

interface CanvasRectCall {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function testCanvasContext(fillTextCalls: CanvasTextCall[] = [], fillRectCalls: CanvasRectCall[] = [], strokeRectCalls: CanvasRectCall[] = []) {
  return {
    beginPath: () => undefined,
    clearRect: () => undefined,
    closePath: () => undefined,
    drawImage: () => undefined,
    ellipse: () => undefined,
    fill: () => undefined,
    fillRect: (x: number, y: number, width: number, height: number) => fillRectCalls.push({ x, y, width, height }),
    fillText: (text: string, x: number, y: number) => fillTextCalls.push({ text, x, y }),
    lineTo: () => undefined,
    measureText: (value: string) => ({ width: value.length * 10 }),
    moveTo: () => undefined,
    quadraticCurveTo: () => undefined,
    restore: () => undefined,
    save: () => undefined,
    setLineDash: () => undefined,
    stroke: () => undefined,
    strokeRect: (x: number, y: number, width: number, height: number) => strokeRectCalls.push({ x, y, width, height }),
  };
}

function pointerDrag(canvas: HTMLCanvasElement, start: { x: number; y: number }, moves: Array<{ x: number; y: number }>, end: { x: number; y: number }, pointerId = 7) {
  dispatchPointer(canvas, "pointerdown", start, pointerId);
  for (const point of moves) dispatchPointer(canvas, "pointermove", point, pointerId);
  dispatchPointer(canvas, "pointerup", end, pointerId);
}

function dispatchPointer(target: Element, type: string, point: { x: number; y: number }, pointerId: number) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: point.x, clientY: point.y, pointerId, isPrimary: true, button: 0 }));
}

async function openAreaSelection() {
  const widget = mountFeedbackWidget({
    projectKey: "selection-pointer",
    screenshotProvider: async () => ({ blob: new Blob(["selection"], { type: "image/png" }), width: 200, height: 100 }),
  });
  clickButton("Feetbag");
  clickButton("Add screenshot");
  clickButton("Selected area");
  await waitUntil(() => document.querySelector(".afw-selection-overlay") !== null);
  return widget;
}

function areaSelectionElements() {
  const overlay = document.querySelector<HTMLElement>(".afw-selection-overlay");
  const image = document.querySelector<HTMLImageElement>(".afw-selection-image");
  if (!overlay || !image) throw new Error("Area selection UI not found");
  return { overlay, image };
}

function setElementRect(element: Element, rect: { left: number; top: number; width: number; height: number }) {
  element.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect;
}

function scaledPoint(point: { x: number; y: number }, scale: number) {
  return { x: point.x * scale, y: point.y * scale };
}

function recordingCanvas() {
  const canvas = document.querySelector<HTMLCanvasElement>(".afw-recording-annotation-canvas");
  if (!canvas) throw new Error("Recording annotation canvas not found");
  setCanvasRect(canvas, { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
  return canvas;
}

function recordingCanvasCalls() {
  const strokeRects: CanvasRectCall[] = [];
  const dashedStrokeRects: CanvasRectCall[] = [];
  const fillRects: CanvasRectCall[] = [];
  const ellipses: Array<{ x: number; y: number; radiusX: number; radiusY: number }> = [];
  const moves: Array<{ x: number; y: number }> = [];
  const lines: Array<{ x: number; y: number }> = [];
  const text: CanvasTextCall[] = [];
  let clearCount = 0;
  let dashed = false;
  const context = {
    ...testCanvasContext(text, fillRects),
    clearRect: () => { clearCount += 1; },
    ellipse: (x: number, y: number, radiusX: number, radiusY: number) => ellipses.push({ x, y, radiusX, radiusY }),
    moveTo: (x: number, y: number) => moves.push({ x, y }),
    lineTo: (x: number, y: number) => lines.push({ x, y }),
    setLineDash: (segments: number[]) => { dashed = segments.length > 0; },
    strokeRect: (x: number, y: number, width: number, height: number) => {
      const rect = { x, y, width, height };
      strokeRects.push(rect);
      if (dashed) dashedStrokeRects.push(rect);
    },
  };
  return {
    context,
    strokeRects,
    dashedStrokeRects,
    fillRects,
    ellipses,
    moves,
    lines,
    text,
    get clearCount() { return clearCount; },
    hasAnnotationRender() {
      return strokeRects.length > 0 || ellipses.length > 0 || moves.length > 0 || lines.length > 0 || text.length > 0;
    },
    reset() {
      strokeRects.length = 0;
      dashedStrokeRects.length = 0;
      fillRects.length = 0;
      ellipses.length = 0;
      moves.length = 0;
      lines.length = 0;
      text.length = 0;
    },
  };
}

function selectionBounds(calls: ReturnType<typeof recordingCanvasCalls>) {
  const outline = calls.dashedStrokeRects.at(-1);
  if (!outline) throw new Error("Selection outline not rendered");
  return { x: outline.x + 4, y: outline.y + 4, width: outline.width - 8, height: outline.height - 8 };
}

function recordingAnnotationSnapshot(calls: ReturnType<typeof recordingCanvasCalls>, kind: "Draw" | "Circle" | "Rectangle" | "Arrow" | "Text"): Record<string, any> {
  const bounds = selectionBounds(calls);
  if (kind === "Rectangle") {
    const outline = calls.dashedStrokeRects.at(-1)!;
    const outlineIndex = calls.strokeRects.lastIndexOf(outline);
    return { bounds, rect: calls.strokeRects[outlineIndex - 1] };
  }
  if (kind === "Circle") return { bounds, ellipse: calls.ellipses.at(-1) };
  if (kind === "Arrow") return { bounds, start: calls.moves.at(-2), end: calls.lines.at(-3) };
  if (kind === "Draw") return { bounds, start: calls.moves.at(-1), points: [...calls.lines] };
  return { bounds, text: [...calls.text] };
}

function expectRecordingGesture(calls: ReturnType<typeof recordingCanvasCalls>, kind: "Draw" | "Circle" | "Rectangle" | "Arrow", startX: number, startY: number, endX: number, endY: number) {
  if (kind === "Draw") {
    expect(calls.moves.at(-1)).toEqual({ x: startX, y: startY });
    expect(calls.lines.at(-1)).toEqual({ x: endX, y: endY });
  } else if (kind === "Circle") {
    expect(calls.ellipses.at(-1)).toEqual({ x: (startX + endX) / 2, y: (startY + endY) / 2, radiusX: (endX - startX) / 2, radiusY: (endY - startY) / 2 });
  } else if (kind === "Rectangle") {
    expect(calls.strokeRects.at(-1)).toEqual({ x: startX, y: startY, width: endX - startX, height: endY - startY });
  } else {
    expect(calls.moves.at(-2)).toEqual({ x: startX, y: startY });
    expect(calls.lines.at(-3)).toEqual({ x: endX, y: endY });
  }
}

function scaledCanvasPoint(point: { x: number; y: number }, scale: number) {
  return { x: point.x * scale, y: point.y * scale };
}

function scaledRect(rect: CanvasRectCall, scale: number): CanvasRectCall {
  return { x: rect.x * scale, y: rect.y * scale, width: rect.width * scale, height: rect.height * scale };
}

function installIntervalHarness() {
  const originalSetInterval = window.setInterval;
  const originalClearInterval = window.clearInterval;
  const callbacks = new Map<number, TimerHandler>();
  let nextId = 0;
  window.setInterval = ((callback: TimerHandler) => {
    const id = ++nextId;
    callbacks.set(id, callback);
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = ((id: number) => { callbacks.delete(id); }) as typeof window.clearInterval;
  return {
    tick() {
      callbacks.forEach((callback) => {
        if (typeof callback === "function") callback();
      });
    },
    restore() {
      callbacks.clear();
      window.setInterval = originalSetInterval;
      window.clearInterval = originalClearInterval;
    },
  };
}

function installScrollFrameHarness() {
  const scrollXDescriptor = Object.getOwnPropertyDescriptor(window, "scrollX");
  const scrollYDescriptor = Object.getOwnPropertyDescriptor(window, "scrollY");
  const originalRequestAnimationFrame = window.requestAnimationFrame;
  const originalCancelAnimationFrame = window.cancelAnimationFrame;
  const frames = new Map<number, FrameRequestCallback>();
  let x = 0;
  let y = 0;
  let nextId = 0;
  let cancelled = 0;
  Object.defineProperties(window, {
    scrollX: { configurable: true, get: () => x },
    scrollY: { configurable: true, get: () => y },
  });
  window.requestAnimationFrame = (callback: FrameRequestCallback) => {
    const id = ++nextId;
    frames.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (id: number) => {
    if (frames.delete(id)) cancelled += 1;
  };
  return {
    set(nextX: number, nextY: number, dispatch = true) {
      x = nextX;
      y = nextY;
      if (dispatch) window.dispatchEvent(new Event("scroll"));
    },
    flush() {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(performance.now()));
    },
    peek() {
      const callback = frames.values().next().value;
      if (!callback) throw new Error("No animation frame pending");
      return callback;
    },
    get pending() { return frames.size; },
    get cancelled() { return cancelled; },
    restore() {
      frames.clear();
      window.requestAnimationFrame = originalRequestAnimationFrame;
      window.cancelAnimationFrame = originalCancelAnimationFrame;
      if (scrollXDescriptor) Object.defineProperty(window, "scrollX", scrollXDescriptor);
      else Reflect.deleteProperty(window, "scrollX");
      if (scrollYDescriptor) Object.defineProperty(window, "scrollY", scrollYDescriptor);
      else Reflect.deleteProperty(window, "scrollY");
    },
  };
}

async function openRecording() {
  const widget = mountFeedbackWidget({ projectKey: "recording-test", environment: "staging" });
  clickButton("Feetbag");
  clickButton("Add recording");
  await waitUntil(() => hasButton("Stop recording"));
  return widget;
}

async function exportPayload() {
  return (await exportPackage()).payload;
}

async function exportPackage() {
  let downloadedBlob: Blob | null = null;
  const createObjectURL = URL.createObjectURL;
  URL.createObjectURL = (blob: Blob) => {
    if (blob.type === "application/zip") downloadedBlob = blob;
    return `blob:test-${blob.type}-${blob.size}`;
  };
  try {
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const zip = await unzip(downloadedBlob!);
    return { payload: JSON.parse(textFile(zip, "feedback.json")), zip };
  } finally {
    URL.createObjectURL = createObjectURL;
  }
}

function installRecordingHarness(options: {
  displayAudio?: boolean;
  microphone?: boolean;
  microphoneDenied?: boolean;
  displayDenied?: boolean;
  displayEnded?: boolean;
  supportedTypes?: string[];
  chunks?: Array<string | null>;
  startThrows?: boolean;
  stopThrows?: boolean;
  deferStop?: boolean;
  recorderMimeType?: string;
  chunkMimeType?: string;
  microphonePromise?: Promise<MediaStream>;
} = {}) {
  const originalMediaRecorder = globalThis.MediaRecorder;
  const originalMediaDevices = navigator.mediaDevices;
  const canvasPrototype = HTMLCanvasElement.prototype as typeof HTMLCanvasElement.prototype & { captureStream?: (frameRate?: number) => MediaStream };
  const originalCaptureStream = canvasPrototype.captureStream;
  const displayTracks: TestMediaStreamTrack[] = [];
  const microphoneTracks: TestMediaStreamTrack[] = [];
  const canvasTracks: TestMediaStreamTrack[] = [];
  const recorderTrackKinds: string[][] = [];
  const recorderMimeTypes: string[] = [];
  const recorders: HarnessMediaRecorder[] = [];
  let displayCalls = 0;

  class HarnessMediaRecorder extends EventTarget {
    static isTypeSupported(type: string) {
      const supported = options.supportedTypes ?? ["video/webm;codecs=vp9,opus", "video/webm"];
      return supported.includes(type);
    }
    state: RecordingState = "inactive";
    mimeType: string;
    stopCalls = 0;
    ondataavailable: ((event: BlobEvent) => void) | null = null;
    onstop: ((event: Event) => void) | null = null;
    onerror: ((event: Event) => void) | null = null;
    private readonly chunk: string | null;

    constructor(stream: MediaStream, recorderOptions?: MediaRecorderOptions) {
      super();
      this.mimeType = options.recorderMimeType === undefined ? recorderOptions?.mimeType || "video/webm" : options.recorderMimeType;
      this.chunk = options.chunks?.[recorders.length] === undefined ? "recording-data" : options.chunks[recorders.length]!;
      recorderTrackKinds.push(stream.getTracks().map((track) => track.kind));
      recorderMimeTypes.push(this.mimeType);
      recorders.push(this);
    }

    start() {
      if (options.startThrows) throw new Error("start failed");
      this.state = "recording";
    }

    stop() {
      this.stopCalls += 1;
      if (options.stopThrows) throw new Error("stop failed");
      this.state = "inactive";
      if (options.deferStop) return;
      if (this.chunk !== null) this.ondataavailable?.({ data: new Blob([this.chunk], { type: options.chunkMimeType ?? this.mimeType }) } as BlobEvent);
      this.onstop?.(new Event("stop"));
    }

    fail() {
      this.onerror?.(new Event("error"));
    }

    emitLateStop() {
      if (this.chunk !== null) this.ondataavailable?.({ data: new Blob([this.chunk], { type: options.chunkMimeType ?? this.mimeType }) } as BlobEvent);
      this.onstop?.(new Event("stop"));
    }
  }

  canvasPrototype.captureStream = () => {
    const track = new TestMediaStreamTrack("video");
    canvasTracks.push(track);
    return new TestMediaStream([track]) as unknown as MediaStream;
  };
  Object.assign(navigator, { mediaDevices: {
    getDisplayMedia: async () => {
      displayCalls += 1;
      if (options.displayDenied) throw new DOMException("denied", "NotAllowedError");
      const tracks = [new TestMediaStreamTrack("video")];
      if (options.displayAudio) tracks.push(new TestMediaStreamTrack("audio"));
      if (options.displayEnded) tracks[0]!.end();
      displayTracks.push(...tracks);
      return new TestMediaStream(tracks) as unknown as MediaStream;
    },
    getUserMedia: async () => {
      if (options.microphonePromise) return options.microphonePromise;
      if (options.microphoneDenied) throw new DOMException("denied", "NotAllowedError");
      const tracks = options.microphone ? [new TestMediaStreamTrack("audio")] : [];
      microphoneTracks.push(...tracks);
      return new TestMediaStream(tracks) as unknown as MediaStream;
    },
  } });
  Object.assign(globalThis, { MediaRecorder: HarnessMediaRecorder });

  return {
    displayTracks,
    microphoneTracks,
    canvasTracks,
    recorderTrackKinds,
    recorderMimeTypes,
    recorders,
    get displayCalls() { return displayCalls; },
    restore() {
      canvasPrototype.captureStream = originalCaptureStream;
      Object.assign(globalThis, { MediaRecorder: originalMediaRecorder });
      Object.assign(navigator, { mediaDevices: originalMediaDevices });
    },
  };
}

function installScreenshotHarness(acquire: () => Promise<MediaStream>, autoFrames = true) {
  const originalMediaDevices = navigator.mediaDevices;
  const videoPrototype = Object.getPrototypeOf(document.createElement("video")) as HTMLVideoElement;
  const originalPlay = videoPrototype.play;
  const originalFrameCallback = videoPrototype.requestVideoFrameCallback;
  const originalCancelFrameCallback = videoPrototype.cancelVideoFrameCallback;
  const originalVideoWidth = Object.getOwnPropertyDescriptor(videoPrototype, "videoWidth");
  const originalVideoHeight = Object.getOwnPropertyDescriptor(videoPrototype, "videoHeight");
  const originalSrcObject = Object.getOwnPropertyDescriptor(videoPrototype, "srcObject");
  const track = new TestMediaStreamTrack("video");
  const stream = new TestMediaStream([track]);
  const callbacks = new Map<number, VideoFrameRequestCallback>();
  let assignedStream: MediaStream | null = null;
  let displayCalls = 0;
  let nextCallbackId = 0;
  let cancelledFrameCallbacks = 0;
  let pendingTrackEndedListeners = 0;
  const addTrackListener = track.addEventListener.bind(track);
  const removeTrackListener = track.removeEventListener.bind(track);
  track.addEventListener = ((type: string, listener: Parameters<typeof track.addEventListener>[1], options?: Parameters<typeof track.addEventListener>[2]) => {
    if (type === "ended") pendingTrackEndedListeners += 1;
    addTrackListener(type, listener, options);
  }) as typeof track.addEventListener;
  track.removeEventListener = ((type: string, listener: Parameters<typeof track.removeEventListener>[1]) => {
    if (type === "ended") pendingTrackEndedListeners = Math.max(0, pendingTrackEndedListeners - 1);
    removeTrackListener(type, listener);
  }) as typeof track.removeEventListener;
  Object.assign(navigator, { mediaDevices: {
    getDisplayMedia: () => {
      displayCalls += 1;
      return acquire();
    },
  } });
  Object.defineProperties(videoPrototype, {
    videoWidth: { configurable: true, get: () => 640 },
    videoHeight: { configurable: true, get: () => 360 },
    srcObject: { configurable: true, get: () => assignedStream, set: (value: MediaStream | null) => { assignedStream = value; } },
  });
  videoPrototype.play = async () => undefined;
  videoPrototype.requestVideoFrameCallback = ((callback: VideoFrameRequestCallback) => {
    const id = ++nextCallbackId;
    callbacks.set(id, callback);
    if (autoFrames) queueMicrotask(() => {
      if (!callbacks.delete(id)) return;
      callback(performance.now(), {} as VideoFrameCallbackMetadata);
    });
    return id;
  }) as typeof videoPrototype.requestVideoFrameCallback;
  videoPrototype.cancelVideoFrameCallback = ((id: number) => {
    if (callbacks.delete(id)) cancelledFrameCallbacks += 1;
  }) as typeof videoPrototype.cancelVideoFrameCallback;

  return {
    track,
    stream,
    get displayCalls() { return displayCalls; },
    get pendingFrameCallbacks() { return callbacks.size; },
    get cancelledFrameCallbacks() { return cancelledFrameCallbacks; },
    get pendingTrackEndedListeners() { return pendingTrackEndedListeners; },
    restore() {
      Object.assign(navigator, { mediaDevices: originalMediaDevices });
      videoPrototype.play = originalPlay;
      videoPrototype.requestVideoFrameCallback = originalFrameCallback;
      videoPrototype.cancelVideoFrameCallback = originalCancelFrameCallback;
      if (originalVideoWidth) Object.defineProperty(videoPrototype, "videoWidth", originalVideoWidth);
      if (originalVideoHeight) Object.defineProperty(videoPrototype, "videoHeight", originalVideoHeight);
      if (originalSrcObject) Object.defineProperty(videoPrototype, "srcObject", originalSrcObject);
      else Reflect.deleteProperty(videoPrototype, "srcObject");
    },
  };
}

async function waitUntil(predicate: () => boolean) {
  for (let index = 0; index < 20; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("Timed out waiting for condition");
}

async function unzip(blob: Blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const decoder = new TextDecoder();
  const files = new Map<string, Uint8Array>();
  let offset = 0;
  while (offset < data.byteLength) {
    const view = new DataView(data.buffer, data.byteOffset + offset);
    if (view.getUint32(0, true) !== 0x04034b50) break;
    const compressedSize = view.getUint32(18, true);
    const nameLength = view.getUint16(26, true);
    const extraLength = view.getUint16(28, true);
    const nameStart = offset + 30;
    const dataStart = nameStart + nameLength + extraLength;
    const name = decoder.decode(data.slice(nameStart, nameStart + nameLength));
    files.set(name, data.slice(dataStart, dataStart + compressedSize));
    offset = dataStart + compressedSize;
  }
  return files;
}

function textFile(files: Map<string, Uint8Array>, path: string) {
  const file = files.get(path);
  if (!file) throw new Error(`Missing zip file: ${path}`);
  return new TextDecoder().decode(file);
}
