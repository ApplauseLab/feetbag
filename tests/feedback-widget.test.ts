import { describe, expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/index";

describe("mountFeedbackWidget", () => {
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
    window.confirm = () => true;

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Send feedback");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(document.querySelector(".afw-root")?.textContent).not.toContain("button#submit-order");
    setValue("#feedback-element-comment", "This button label is unclear.");
    clickButton("Add comment");
    expect(document.querySelector("#feedback-element-comment")).toBeNull();
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(document.querySelector("#feedback-element-comment")).toBeNull();
    clickButton("Add");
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

  it("keeps feedback when a remove confirmation is cancelled", async () => {
    const target = document.createElement("button");
    target.id = "submit-order";
    target.textContent = "Create order";
    document.body.append(target);
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-json";
    };
    window.confirm = () => false;

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Send feedback");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Do not remove this accidentally.");
    clickButton("Add comment");
    clickButton("Remove");
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.elementComments[0].comments).toEqual(["Do not remove this accidentally."]);
    widget.unmount();
  });

  it("adds captured screenshot metadata to downloaded JSON", async () => {
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-json";
    };

    const widget = mountFeedbackWidget({
      projectKey: "guardiola",
      environment: "staging",
      screenshotProvider: async () => ({
        blob: new Blob(["fake-png"], { type: "image/png" }),
        width: 1280,
        height: 720,
        contentType: "image/png",
      }),
    });
    clickButton("Send feedback");
    clickButton("Add screenshot");
    clickButton("Full screenshot");
    await waitUntil(() => hasButton("Save"));
    expect(buttonLabels()).toContain("Rectangle");
    expect(buttonLabels()).toContain("Arrow");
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
    });
    expect(payload.screenshots).toEqual([payload.screenshot]);
    expect(textFile(zip, "screenshots/feedback-screenshot-1.png")).toBe("fake-png");
    widget.unmount();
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

    clickButton("Send feedback");
    clickButton("Add screenshot");
    clickButton("Selected area");

    expect(providerCalled).toBe(true);
    widget.unmount();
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
    clickButton("Send feedback");
    clickButton("Add screenshot");
    clickButton("Full screenshot");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    clickButton("Add screenshot");
    clickButton("Full screenshot");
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

  it("adds editable notes to screenshots", async () => {
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-note";
    };
    window.prompt = () => "This screenshot needs context.";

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
    clickButton("Send feedback");
    clickButton("Add screenshot");
    clickButton("Full screenshot");
    await waitUntil(() => hasButton("Save"));
    clickButton("Save");
    await waitUntil(() => Array.from(document.querySelectorAll("button")).some((item) => item.textContent === "Add note"));
    clickButton("Add note");
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.screenshot.notes).toEqual(["This screenshot needs context."]);
    widget.unmount();
  });

  it("keeps multiple recordings in the exported ZIP", async () => {
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return `blob:recording-${blob.size}`;
    };
    const originalGetDisplayMedia = navigator.mediaDevices?.getDisplayMedia;
    Object.assign(navigator, {
      mediaDevices: {
        getDisplayMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }),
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
    Object.assign(globalThis, { MediaRecorder: FakeMediaRecorder });

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Send feedback");
    clickButton("Add recording");
    await waitUntil(() => hasButton("Stop recording"));
    clickButton("Stop recording");
    await waitUntil(() => Array.from(document.querySelectorAll("strong")).some((item) => item.textContent === "1 recording"));
    clickButton("Add recording");
    await waitUntil(() => hasButton("Stop recording"));
    clickButton("Stop recording");
    await waitUntil(() => Array.from(document.querySelectorAll("strong")).some((item) => item.textContent === "2 recordings"));
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const zip = await unzip(downloadedBlob!);
    const payload = JSON.parse(textFile(zip, "feedback.json"));
    expect(payload.recordings).toHaveLength(2);
    expect(payload.recordings[0].filename).toBe("feedback-recording-1.webm");
    expect(zip.has("recordings/feedback-recording-1.webm")).toBe(true);
    expect(zip.has("recordings/feedback-recording-2.webm")).toBe(true);

    Object.assign(globalThis, { MediaRecorder: originalMediaRecorder });
    Object.assign(navigator, { mediaDevices: { getDisplayMedia: originalGetDisplayMedia } });
    widget.unmount();
  });
});

function clickButton(text: string) {
  const button = Array.from(document.querySelectorAll("button")).find((item) => buttonLabel(item) === text);
  if (!button) throw new Error(`Button not found: ${text}`);
  button.click();
}

function clickNthButton(text: string, index: number) {
  const button = Array.from(document.querySelectorAll("button")).filter((item) => buttonLabel(item) === text)[index];
  if (!button) throw new Error(`Button not found: ${text} at ${index}`);
  button.click();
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

function setValue(selector: string, value: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
  if (!element) throw new Error(`Control not found: ${selector}`);
  element.value = value;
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
