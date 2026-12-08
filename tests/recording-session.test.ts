import { afterEach, describe, expect, it } from "bun:test";
import { recordingSupported, startRecordingSession, type Recording, type RecordingSession } from "../src/recording/session";
import { installRecordingHarness } from "./harness/recording";
import { waitUntil } from "./harness/wait";
import { TestAudioContext, TestMediaStream } from "./setup";

type Harness = ReturnType<typeof installRecordingHarness>;
let harness: Harness | null = null;
let session: RecordingSession | null = null;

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
    expect(run.recordings).toEqual([]);
    expectReleased(run.harness);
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
    run.harness.recorders[0]!.emitLateStop();

    expect(run.phases).toHaveLength(eventsBefore);
    expect(run.recordings).toEqual([]);
    expect(run.session.phase()).toBe("ended");
    expect(controls()).toBeNull();
    expectReleased(run.harness);
  });

  it("releases a surface that is granted after the session was discarded", async () => {
    let grantMicrophone!: (stream: MediaStream) => void;
    const run = start({ microphonePromise: new Promise((resolve) => { grantMicrophone = resolve; }) });
    await waitUntil(() => run.harness.displayTracks.length === 1);

    run.session.discard();
    const lateMicrophone = new TestMediaStream([]);
    grantMicrophone(lateMicrophone as unknown as MediaStream);
    await new Promise((resolve) => setTimeout(resolve, 0));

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
  const phases: string[] = [];
  const recordings: Recording[] = [];
  const started = startRecordingSession({
    onChange: (changed) => phases.push(changed.phase()),
    onRecorded: (_session, recording) => recordings.push(recording),
  });
  harness = installed;
  session = started;
  return { harness: installed, session: started, phases, recordings };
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
}
