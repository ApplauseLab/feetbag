import { afterEach, describe, expect, it } from "bun:test";
import { recordingSupported, startRecordingSession, type Recording, type RecordingSession } from "../src/recording/session";
import { installRecordingHarness } from "./harness/recording";
import { waitUntil } from "./harness/wait";
import { TestAudioContext, TestMediaStream, TestMediaStreamTrack } from "./setup";

type Harness = ReturnType<typeof installRecordingHarness>;
let harness: Harness | null = null;
let session: RecordingSession | null = null;
let audioContextsBefore = 0;

afterEach(() => {
  session?.discard();
  session = null;
  harness?.restore();
  harness = null;
});

describe("recording session", () => {
  it("records the shared surface and delivers the recording when stopped", async () => {
    const run = start({ displayAudio: true, microphone: true });
    expect(run.session.phase()).toBe("starting");

    await waitUntil(() => run.session.phase() === "recording");
    expect(controls()).not.toBeNull();
    expect(run.harness.recorderTrackKinds).toEqual([["video", "audio"]]);
    run.session.stop();

    expect(run.session.phase()).toBe("ended");
    expect(run.session.error()).toBeNull();
    expect(run.phases).toEqual(["recording", "finishing"]);
    expect(run.recordings).toHaveLength(1);
    const [recording] = run.recordings;
    expect(await recording!.blob.text()).toBe("recording-data");
    expect(recording).toMatchObject({
      mimeType: "video/webm;codecs=vp9,opus",
      extension: "webm",
      audioSources: ["display", "microphone"],
      microphoneCaptured: true,
      displayAudioCaptured: true,
    });
    expect(recording!.startedPage.route).toBe(recording!.endedPage.route);
    expect(controls()).toBeNull();
    expectReleased(run.harness);
  });

  it("stops from the on-page controls", async () => {
    const run = start();
    await waitUntil(() => run.session.phase() === "recording");

    controls()!.querySelector<HTMLButtonElement>(".afw-recording-stop")!.click();

    expect(run.recordings).toHaveLength(1);
    expect(run.session.phase()).toBe("ended");
  });

  it("finishes the recording when the user stops sharing from the browser", async () => {
    const run = start();
    await waitUntil(() => run.session.phase() === "recording");

    run.harness.displayTracks[0]!.end();

    expect(run.recordings).toHaveLength(1);
    expect(run.session.phase()).toBe("ended");
  });

  it("stays in the finishing phase until the browser flushes the recorder", async () => {
    const run = start({ deferStop: true });
    await waitUntil(() => run.session.phase() === "recording");

    run.session.stop();
    expect(run.session.phase()).toBe("finishing");
    expect(controls()).toBeNull();
    expect(run.recordings).toEqual([]);
    run.session.stop();
    expect(run.harness.recorders[0]!.stopCalls).toBe(1);

    run.harness.recorders[0]!.emitLateStop();
    expect(run.session.phase()).toBe("ended");
    expect(run.recordings).toHaveLength(1);
  });

  it("explains a declined share and never shows the controls", async () => {
    const run = start({ displayDenied: true });

    await waitUntil(() => run.session.phase() === "ended");

    expect(run.session.error()).toBe("Screen sharing was not started. Allow screen access and choose a surface to record.");
    expect(run.phases).toEqual(["ended"]);
    expect(run.recordings).toEqual([]);
    expect(controls()).toBeNull();
  });

  it("releases everything it acquired when the recorder cannot start", async () => {
    const run = start({ displayAudio: true, microphone: true, startThrows: true });

    await waitUntil(() => run.session.phase() === "ended");

    expect(run.session.error()).toBe("Recording could not start: start failed");
    expect(controls()).toBeNull();
    expectReleased(run.harness);
  });

  it("records without a microphone when access to it is denied", async () => {
    const run = start({ microphoneDenied: true });
    await waitUntil(() => run.session.phase() === "recording");

    run.session.stop();

    expect(run.recordings[0]).toMatchObject({ audioSources: [], microphoneCaptured: false, displayAudioCaptured: false });
  });

  it("reports an empty recording instead of delivering it", async () => {
    const run = start({ chunks: [null] });
    await waitUntil(() => run.session.phase() === "recording");

    run.session.stop();

    expect(run.recordings).toEqual([]);
    expect(run.session.phase()).toBe("ended");
    expect(run.session.error()).toBe("The browser produced an empty recording. Nothing was added; try recording again.");
    expectReleased(run.harness);
  });

  it("reports a recorder failure as soon as it happens and delivers nothing", async () => {
    const run = start();
    await waitUntil(() => run.session.phase() === "recording");

    run.harness.recorders[0]!.fail();

    expect(run.session.error()).toBe("The browser recorder failed. Try sharing the screen again.");
    expect(run.session.phase()).toBe("ended");
    expect(run.phases).toEqual(["recording", "finishing", "ended"]);
    expect(run.recordings).toEqual([]);
    expectReleased(run.harness);
  });

  it("reports a recorder failure that arrives while the recording is finishing", async () => {
    const run = start({ deferStop: true });
    await waitUntil(() => run.session.phase() === "recording");
    run.session.stop();

    run.harness.recorders[0]!.fail();

    expect(run.session.error()).toBe("The browser recorder failed. Try sharing the screen again.");
    expect(run.phases).toEqual(["recording", "finishing", "finishing"]);
    run.harness.recorders[0]!.emitLateStop();
    expect(run.phases.at(-1)).toBe("ended");
    expect(run.recordings).toEqual([]);
  });

  it("reports a share request that fails outright only after the session is returned", async () => {
    const installed = installRecordingHarness();
    navigator.mediaDevices.getDisplayMedia = () => { throw new Error("capture blocked"); };
    const events: string[] = [];
    const started = startRecordingSession({ onChange: (changed) => events.push(changed.error() ?? ""), onRecorded: () => undefined });
    harness = installed;
    session = started;

    expect(events).toEqual([]);
    expect(started.phase()).toBe("starting");
    await waitUntil(() => started.phase() === "ended");

    expect(events).toEqual(["Recording could not start: capture blocked"]);
  });

  it("still reports the end when releasing the capture fails", async () => {
    const run = start({ deferStop: true });
    await waitUntil(() => run.session.phase() === "recording");
    run.harness.displayTracks[0]!.stop = () => { throw new Error("track is gone"); };
    run.session.stop();

    expect(() => run.harness.recorders[0]!.emitLateStop()).toThrow("track is gone");

    expect(run.session.phase()).toBe("ended");
    expect(run.phases.at(-1)).toBe("ended");
    expect(run.errors.at(-1)).toBe("The recording could not be stopped cleanly. No recording was added.");
    expect(run.recordings).toEqual([]);
  });

  it("shows the elapsed time on the controls while recording and stops counting afterwards", async () => {
    const realSetInterval = window.setInterval;
    const realClearInterval = window.clearInterval;
    const ticking = new Map<number, () => void>();
    window.setInterval = ((callback: () => void) => {
      ticking.set(ticking.size + 1, callback);
      return ticking.size;
    }) as unknown as typeof window.setInterval;
    window.clearInterval = ((id: number) => void ticking.delete(id)) as typeof window.clearInterval;
    const realNow = Date.now;
    try {
      const run = start();
      await waitUntil(() => run.session.phase() === "recording");
      const timer = controls()!.querySelector(".afw-recording-timer")!;
      expect(timer.textContent).toBe("0:00");
      expect(ticking.size).toBe(1);

      const startedAt = realNow();
      Date.now = () => startedAt + 65_000;
      ticking.forEach((tick) => tick());
      expect(timer.textContent).toBe("1:05");

      run.session.stop();
      expect(ticking.size).toBe(0);
      expect(run.recordings[0]!.durationMs).toBeGreaterThanOrEqual(65_000);
    } finally {
      Date.now = realNow;
      window.setInterval = realSetInterval;
      window.clearInterval = realClearInterval;
    }
  });

  it("refuses a recording whose format the browser did not identify", async () => {
    const run = start({ recorderMimeType: "", chunkMimeType: "" });
    await waitUntil(() => run.session.phase() === "recording");

    run.session.stop();

    expect(run.recordings).toEqual([]);
    expect(run.session.error()).toContain("did not identify a supported recording format");
  });

  it("goes quiet and releases the capture when discarded while recording", async () => {
    const run = start({ displayAudio: true, microphone: true, deferStop: true });
    await waitUntil(() => run.session.phase() === "recording");
    const eventsBefore = run.phases.length;

    run.session.discard();

    expect(run.session.phase()).toBe("ended");
    expect(controls()).toBeNull();
    expectReleased(run.harness);
    run.harness.recorders[0]!.emitLateStop();
    expect(run.phases).toHaveLength(eventsBefore);
    expect(run.recordings).toEqual([]);
  });

  it("releases the capture when discarded while the recording is finishing", async () => {
    const run = start({ displayAudio: true, microphone: true, deferStop: true });
    await waitUntil(() => run.session.phase() === "recording");
    run.session.stop();
    const eventsBefore = run.phases.length;

    run.session.discard();

    expectReleased(run.harness);
    run.harness.recorders[0]!.emitLateStop();
    expect(run.phases).toHaveLength(eventsBefore);
    expect(run.recordings).toEqual([]);
  });

  it("releases a microphone that is granted after the session was discarded", async () => {
    let grantMicrophone!: (stream: MediaStream) => void;
    const run = start({ microphonePromise: new Promise((resolve) => { grantMicrophone = resolve; }) });
    await waitUntil(() => run.harness.displayTracks.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 0));

    run.session.discard();
    const lateTrack = new TestMediaStreamTrack("audio");
    grantMicrophone(new TestMediaStream([lateTrack]) as unknown as MediaStream);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(lateTrack.readyState).toBe("ended");
    expect(run.phases).toEqual([]);
    expect(run.harness.recorders).toEqual([]);
    expect(controls()).toBeNull();
    expectReleased(run.harness);
  });

  it("mutes and unmutes the microphone from the controls without stopping the recording", async () => {
    const run = start({ microphone: true });
    await waitUntil(() => run.session.phase() === "recording");
    const gain = TestAudioContext.instances.at(-1)!.gains[0]!;

    controlButton("Mic on").click();
    expect(gain.gain.value).toBe(0);
    controlButton("Mic muted").click();
    expect(gain.gain.value).toBe(1);

    expect(run.session.phase()).toBe("recording");
  });

  it("knows whether the browser can record at all", () => {
    const installed = installRecordingHarness();
    expect(recordingSupported()).toBe(true);
    installed.restore();

    expect(recordingSupported()).toBe(false);
  });
});

function start(options: Parameters<typeof installRecordingHarness>[0] = {}) {
  const installed = installRecordingHarness(options);
  audioContextsBefore = TestAudioContext.instances.length;
  const phases: string[] = [];
  const errors: Array<string | null> = [];
  const recordings: Recording[] = [];
  const started = startRecordingSession({
    onChange: (changed) => {
      phases.push(changed.phase());
      errors.push(changed.error());
    },
    onRecorded: (_session, recording) => recordings.push(recording),
  });
  harness = installed;
  session = started;
  return { harness: installed, session: started, phases, errors, recordings };
}

function controls() {
  return document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar");
}

function controlButton(label: string) {
  const button = [...controls()!.querySelectorAll("button")].find((candidate) => candidate.getAttribute("aria-label") === label);
  if (!button) throw new Error(`Recording control not found: ${label}`);
  return button;
}

function expectReleased(installed: Harness) {
  const tracks = [...installed.displayTracks, ...installed.microphoneTracks];
  expect(tracks.length).toBeGreaterThan(0);
  expect(tracks.map((track) => track.readyState)).toEqual(tracks.map(() => "ended"));
  expect(installed.recorders.map((recorder) => [recorder.ondataavailable, recorder.onstop, recorder.onerror])).toEqual(installed.recorders.map(() => [null, null, null]));
  for (const context of TestAudioContext.instances.slice(audioContextsBefore)) {
    expect(context.closeCalls).toBe(1);
    expect(context.nodes.every((node) => node.disconnectCalls > 0)).toBe(true);
  }
}
