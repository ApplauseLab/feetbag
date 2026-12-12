import { mediaStreamFromTracks, stopStreams, tracksByKind, type FeedbackDisplayMediaOptions } from "../capture/streams.js";

export const RECORDING_CAPTURE_OPTIONS: FeedbackDisplayMediaOptions = {
  video: { displaySurface: "window" },
  audio: true,
  preferCurrentTab: false,
  selfBrowserSurface: "exclude",
  surfaceSwitching: "exclude",
};

export interface RecordingOutput {
  readonly stream: MediaStream;
  readonly generatedStream: MediaStream | null;
  readonly mixedStream: MediaStream | null;
  readonly video: HTMLVideoElement | null;
  readonly stop: () => void;
  readonly audioContext: AudioContext | null;
  readonly audioNodes: AudioNode[];
  readonly microphoneGain: GainNode | null;
  readonly audioSources: Array<"microphone" | "display">;
}

export async function createRecordingOutput(displayStream: MediaStream, microphoneStream: MediaStream | null): Promise<RecordingOutput> {
  const audio = await createRecordingAudio(displayStream, microphoneStream);
  return recordingOutputWithVideo(displayStream, null, null, () => undefined, audio);
}

function recordingOutputWithVideo(videoStream: MediaStream, generatedStream: MediaStream | null, video: HTMLVideoElement | null, stop: () => void, audio: Omit<RecordingOutput, "stream" | "generatedStream" | "video" | "stop">): RecordingOutput {
  const videoTracks = tracksByKind(videoStream, "video");
  const audioTracks = tracksByKind(audio.mixedStream, "audio");
  return {
    ...audio,
    stream: mediaStreamFromTracks([...videoTracks, ...audioTracks]),
    generatedStream,
    video,
    stop,
  };
}

async function createRecordingAudio(displayStream: MediaStream, microphoneStream: MediaStream | null): Promise<Omit<RecordingOutput, "stream" | "generatedStream" | "video" | "stop">> {
  const displayTracks = tracksByKind(displayStream, "audio");
  const microphoneTracks = tracksByKind(microphoneStream, "audio");
  const sources: Array<"microphone" | "display"> = [];
  if (displayTracks.length > 0) sources.push("display");
  if (microphoneTracks.length > 0) sources.push("microphone");
  if (sources.length === 0) return { mixedStream: null, audioContext: null, audioNodes: [], microphoneGain: null, audioSources: [] };

  const AudioContextConstructor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (AudioContextConstructor) {
    let audioContext: AudioContext | null = null;
    const audioNodes: AudioNode[] = [];
    let provisionalMixedStream: MediaStream | null = null;
    try {
      audioContext = new AudioContextConstructor();
      if (audioContext.state === "suspended") await audioContext.resume();
      if (audioContext.state !== "running") throw new Error(`Audio context is ${audioContext.state}.`);
      const destination = audioContext.createMediaStreamDestination();
      provisionalMixedStream = destination.stream;
      audioNodes.push(destination);
      let microphoneGain: GainNode | null = null;
      if (displayTracks.length > 0) {
        const displaySource = audioContext.createMediaStreamSource(mediaStreamFromTracks(displayTracks));
        displaySource.connect(destination);
        audioNodes.push(displaySource);
      }
      if (microphoneTracks.length > 0) {
        const microphoneSource = audioContext.createMediaStreamSource(mediaStreamFromTracks(microphoneTracks));
        audioNodes.push(microphoneSource);
        microphoneGain = audioContext.createGain();
        microphoneGain.gain.value = 1;
        microphoneSource.connect(microphoneGain).connect(destination);
        audioNodes.push(microphoneGain);
      }
      return { mixedStream: destination.stream, audioContext, audioNodes, microphoneGain, audioSources: sources };
    } catch {
      audioNodes.forEach((node) => safelyDisconnect(node));
      stopStreams(provisionalMixedStream);
      if (audioContext) await audioContext.close().catch(() => undefined);
      // A single source is an explicit supported fallback when Web Audio cannot mix.
    }
  }
  const fallbackSource = displayTracks[0] ? "display" : "microphone";
  const fallbackTrack = displayTracks[0] ?? microphoneTracks[0]!;
  return {
    mixedStream: mediaStreamFromTracks([fallbackTrack]),
    audioContext: null,
    audioNodes: [],
    microphoneGain: null,
    audioSources: [fallbackSource],
  };
}

export function selectRecordingFormat() {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=opus",
    "video/webm",
    "video/mp4;codecs=h264,aac",
    "video/mp4",
  ];
  const supports = MediaRecorder.isTypeSupported;
  const mimeType = typeof supports === "function" ? candidates.find((candidate) => supports.call(MediaRecorder, candidate)) ?? "" : "";
  return { mimeType };
}

export function authoritativeRecordingMimeType(recorder: MediaRecorder, chunks: Blob[]) {
  const recorderType = typeof recorder.mimeType === "string" ? recorder.mimeType.trim() : "";
  if (recorderType) return recorderType;
  const chunkTypes = [...new Set(chunks.map((chunk) => chunk.type.trim()).filter(Boolean))];
  return chunkTypes.length === 1 ? chunkTypes[0]! : "";
}

export function recordingExtension(mimeType: string) {
  const base = mimeType.toLowerCase().split(";", 1)[0];
  if (base === "video/webm") return "webm";
  if (base === "video/mp4") return "mp4";
  if (base === "video/ogg") return "ogv";
  if (base === "video/x-matroska") return "mkv";
  return null;
}

export function liveDisplayVideoTrack(stream: MediaStream) {
  const track = tracksByKind(stream, "video").find((candidate) => candidate.readyState === "live");
  if (!track) throw new Error("The shared display has no live video track.");
  return track;
}

export function clearRecorderHandlers(recorder: MediaRecorder) {
  recorder.ondataavailable = null;
  recorder.onerror = null;
  recorder.onstop = null;
}

export function safelyDisconnect(node: AudioNode) {
  try { node.disconnect(); } catch { /* A partially connected graph is still safe to clean. */ }
}

export function recordingStartupError(error: unknown) {
  if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "AbortError")) {
    return "Screen sharing was not started. Allow screen access and choose a surface to record.";
  }
  const detail = error instanceof Error ? error.message : "The browser could not start recording.";
  return `Recording could not start: ${detail}`;
}

export async function getMicrophoneCapture() {
  if (!navigator.mediaDevices?.getUserMedia) return null;
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  } catch {
    return null;
  }
}
