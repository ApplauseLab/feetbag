import { describe, expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
import { buttonLabels, clickButton, feedbackItemCount, hasButton, openRecording, setValue } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { downloadExport, exportPackage, textFile, unzip } from "./harness/export";
import { installRecordingHarness } from "./harness/recording";

function addComment() {
  const target = document.createElement("button");
  target.textContent = "Checkout";
  document.body.append(target);
  clickButton("Add element");
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  setValue("#feedback-element-comment", "Checkout does not work");
  clickButton("Add comment");
}

describe("widget export", () => {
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
    expect(document.querySelector<HTMLButtonElement>(".afw-export")?.disabled).toBe(true);
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(downloadedBlob).toBeNull();
    addComment();
    expect(document.querySelector<HTMLButtonElement>(".afw-export")?.disabled).toBe(false);
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    expect(downloadedBlob).toBeNull();
    await downloadExport();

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
    addComment();
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await downloadExport();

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
    expect(payload.elementComments[0].comments).toEqual(["Checkout does not work"]);
    expect(payload.title).toBe("1 commented element");
    expect(payload.page.route).toBe("/orders/new?feedbackSession=review-1&release=abc123");
    widget.unmount();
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
    await downloadExport();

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
    await downloadExport();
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
});
