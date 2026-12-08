import { describe, expect, it } from "bun:test";
import { TestAudioContext, TestMediaStream, TestMediaStreamTrack } from "./setup";
import { installRecordingHarness } from "./harness/recording";
import { mountFeedbackWidget } from "../src/index";
import { buttonWithLabel, clickButton, feedbackItemCount, hasButton, openRecording } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { exportPackage, exportPayload } from "./harness/export";

describe("widget recording lifecycle", () => {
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
});
