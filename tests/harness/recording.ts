import { TestMediaStream, TestMediaStreamTrack } from "../setup";

/** Replaces screen capture, microphone capture and MediaRecorder with controllable fakes. */
export function installRecordingHarness(options: {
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
    readonly chunk: string | null;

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
