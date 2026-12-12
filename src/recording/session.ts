import type { FeedbackPageContext } from "../types.js";
import type { FeedbackWidgetThemeName } from "../widget/theme.js";
import { pageContext } from "../page-context.js";
import { stopStreams, tracksByKind } from "../capture/streams.js";
import { createRecordingAnnotationOverlay, type RecordingAnnotationOverlay } from "../annotation/recording-overlay.js";
import {
  authoritativeRecordingMimeType,
  clearRecorderHandlers,
  createRecordingOutput,
  getMicrophoneCapture,
  liveDisplayVideoTrack,
  RECORDING_CAPTURE_OPTIONS,
  recordingExtension,
  recordingStartupError,
  safelyDisconnect,
  selectRecordingFormat,
  type RecordingOutput,
} from "./media.js";

/** A finished screen recording and what is known about how it was captured. */
export interface Recording {
  readonly blob: Blob;
  readonly mimeType: string;
  readonly extension: string;
  readonly durationMs: number;
  readonly audioSources: Array<"microphone" | "display">;
  readonly microphoneCaptured: boolean;
  readonly displayAudioCaptured: boolean;
  readonly startedPage: FeedbackPageContext;
  readonly endedPage: FeedbackPageContext;
}

export interface RecordingSession {
  /** `finishing` lasts from the stop request until the browser has flushed the recorder. */
  readonly phase: () => "starting" | "recording" | "finishing" | "ended";
  /** Why the session produced no recording, as soon as that is known. */
  readonly error: () => string | null;
  /** Ends the recording; the result arrives through `onRecorded`, or as an `error`. */
  readonly stop: () => void;
  /** Releases the capture without producing a recording or any further event. */
  readonly discard: () => void;
}

export interface RecordingSessionEvents {
  readonly theme?: FeedbackWidgetThemeName;
  /** The phase or error changed. Never fires before `startRecordingSession` has returned. */
  readonly onChange: (session: RecordingSession) => void;
  /** The session ended with a recording. */
  readonly onRecorded: (session: RecordingSession, recording: Recording) => void;
}

interface ActiveCapture {
  readonly id: string;
  readonly displayStream: MediaStream;
  readonly microphoneStream: MediaStream | null;
  readonly generatedStream: MediaStream | null;
  readonly mixedStream: MediaStream | null;
  readonly outputStream: MediaStream;
  readonly overlay: RecordingAnnotationOverlay | null;
  readonly video: HTMLVideoElement | null;
  readonly recorder: MediaRecorder;
  readonly chunks: Blob[];
  readonly startedAt: number;
  readonly audioSources: Array<"microphone" | "display">;
  readonly microphoneCaptured: boolean;
  readonly displayAudioCaptured: boolean;
  readonly microphoneGain: GainNode | null;
  readonly audioContext: AudioContext | null;
  readonly audioNodes: AudioNode[];
  readonly stopOutput: () => void;
  readonly startedPage: FeedbackPageContext;
  endedAt: number | null;
  endedPage: FeedbackPageContext | null;
  stopRequested: boolean;
  finalized: boolean;
  cleaned: boolean;
  failed: boolean;
}

export function recordingSupported() {
  return Boolean(navigator.mediaDevices?.getDisplayMedia) && typeof MediaRecorder !== "undefined";
}

/**
 * Asks the user for a surface to share and records it with the on-page recording controls,
 * until it is stopped from those controls, by the caller, or by the share ending.
 */
export function startRecordingSession(events: RecordingSessionEvents): RecordingSession {
  let starting = true;
  let recording = false;
  let errorMessage: string | null = null;
  let active: ActiveCapture | null = null;
  let timer: number | null = null;
  let cancelStartup: (() => void) | null = null;
  let discarded = false;
  const handle: RecordingSession = {
    phase: () => recording ? "recording" : starting ? "starting" : active?.stopRequested ? "finishing" : "ended",
    error: () => errorMessage,
    stop: () => {
      if (active) requestRecordingStop(active);
    },
    discard: () => {
      if (discarded) return;
      discarded = true;
      stopRecordingTimer();
      cancelStartup?.();
      cancelStartup = null;
      if (active) requestRecordingStop(active, true);
    },
  };
  void startup();
  return handle;

  function emit() {
    if (!discarded) events.onChange(handle);
  }

  async function startup() {
    let displayStream: MediaStream | null = null;
    let microphoneStream: MediaStream | null = null;
    let output: RecordingOutput | null = null;
    let overlay: RecordingAnnotationOverlay | null = null;
    let recorder: MediaRecorder | null = null;
    let session: ActiveCapture | null = null;
    let displayEnded = false;
    let startupCancelled = false;
    let outputStopped = false;
    let overlayRemoved = false;
    let recorderHandlersCleared = false;
    let audioContextClosed = false;
    const stoppedTracks = new Set<MediaStreamTrack>();
    const disconnectedNodes = new Set<AudioNode>();
    const cleanupStartup = () => {
      startupCancelled = true;
      if (session?.cleaned) return;
      if (recorder && !recorderHandlersCleared) {
        recorderHandlersCleared = true;
        clearRecorderHandlers(recorder);
      }
      if (overlay && !overlayRemoved) {
        overlayRemoved = true;
        overlay.remove();
      }
      if (output && !outputStopped) {
        outputStopped = true;
        output.stop();
        if (output.video) output.video.srcObject = null;
      }
      [output?.mixedStream, output?.generatedStream, microphoneStream, displayStream].forEach((stream) => stream?.getTracks().forEach((track) => {
        if (stoppedTracks.has(track)) return;
        stoppedTracks.add(track);
        track.stop();
      }));
      output?.audioNodes.forEach((node) => {
        if (disconnectedNodes.has(node)) return;
        disconnectedNodes.add(node);
        safelyDisconnect(node);
      });
      if (output?.audioContext && !audioContextClosed) {
        audioContextClosed = true;
        void output.audioContext.close().catch(() => undefined);
      }
      if (session) session.cleaned = true;
    };
    cancelStartup = cleanupStartup;
    try {
      // Requested within the click so the user activation still counts. A synchronous failure becomes a
      // rejection, so no event can fire before the caller holds the session.
      displayStream = await requestDisplayCapture();
      const displayVideoTrack = liveDisplayVideoTrack(displayStream);
      let rejectDisplayEnded!: (reason: Error) => void;
      const displayEndedSignal = new Promise<never>((_, reject) => { rejectDisplayEnded = reject; });
      displayVideoTrack.addEventListener?.("ended", () => {
        displayEnded = true;
        if (session) requestRecordingStop(session);
        else rejectDisplayEnded(new Error("The shared display ended before recording started."));
      }, { once: true });
      if (startupCancelled || discarded) throw new Error("Recording was cancelled.");
      const microphoneCapture = getMicrophoneCapture().then((stream) => {
        if (!stream || (!startupCancelled && !discarded && !displayEnded)) return stream;
        stopStreams(stream);
        return null;
      });
      microphoneStream = await Promise.race([microphoneCapture, displayEndedSignal]);
      if (startupCancelled || discarded || displayEnded) throw new Error("The shared display ended before recording started.");
      const format = selectRecordingFormat();
      output = await createRecordingOutput(displayStream, microphoneStream);
      liveDisplayVideoTrack(displayStream);
      if (startupCancelled || discarded || displayEnded) throw new Error("The shared display ended before recording started.");
      overlay = createRecordingAnnotationOverlay({
        theme: events.theme,
        onStop: () => handle.stop(),
        microphoneAvailable: output.audioSources.includes("microphone"),
        displayAudioAvailable: output.audioSources.includes("display"),
        onMicrophoneEnabled: (enabled) => {
          const gain = active?.microphoneGain;
          if (gain) gain.gain.value = enabled ? 1 : 0;
          else tracksByKind(microphoneStream, "audio").forEach((track) => { track.enabled = enabled; });
        },
      });
      recorder = format.mimeType ? new MediaRecorder(output.stream, { mimeType: format.mimeType }) : new MediaRecorder(output.stream);
      liveDisplayVideoTrack(displayStream);
      if (startupCancelled || discarded || displayEnded) throw new Error("The shared display ended before recording started.");
      const startedSession: ActiveCapture = {
        id: `recording-session-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        displayStream,
        microphoneStream,
        generatedStream: output.generatedStream,
        mixedStream: output.mixedStream,
        outputStream: output.stream,
        overlay,
        video: output.video,
        recorder,
        chunks: [],
        startedAt: Date.now(),
        audioSources: output.audioSources,
        microphoneCaptured: output.audioSources.includes("microphone"),
        displayAudioCaptured: output.audioSources.includes("display"),
        microphoneGain: output.microphoneGain,
        audioContext: output.audioContext,
        audioNodes: output.audioNodes,
        stopOutput: output.stop,
        startedPage: pageContext(),
        endedAt: null,
        endedPage: null,
        stopRequested: false,
        finalized: false,
        cleaned: false,
        failed: false,
      };
      session = startedSession;
      recorder.ondataavailable = (event) => {
        if (!startedSession.finalized && event.data.size > 0) startedSession.chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (startedSession.finalized) return;
        startedSession.failed = true;
        errorMessage = "The browser recorder failed. Try sharing the screen again.";
        if (startedSession.stopRequested) emit();
        requestRecordingStop(startedSession);
      };
      recorder.onstop = () => finalizeActiveCapture(startedSession);
      recorder.start();
      if (startedSession.finalized || displayEnded) throw new Error("The shared display ended before recording started.");
      active = startedSession;
      if (cancelStartup === cleanupStartup) cancelStartup = null;
      recording = true;
      starting = false;
      startRecordingTimer(startedSession);
      emit();
    } catch (error) {
      cleanupStartup();
      if (cancelStartup === cleanupStartup) cancelStartup = null;
      starting = false;
      if (!discarded) {
        errorMessage = recordingStartupError(error);
        emit();
      }
    }
  }

  function requestRecordingStop(session: ActiveCapture, discard = false) {
    if (session.finalized) return;
    if (session.stopRequested) {
      if (discard) {
        session.finalized = true;
        clearRecorderHandlers(session.recorder);
        cleanupActiveCapture(session);
      }
      return;
    }
    session.endedAt = Date.now();
    session.endedPage = pageContext();
    session.stopRequested = true;
    stopRecordingTimer();
    recording = false;
    session.overlay?.remove();
    emit();
    if (discard) {
      session.finalized = true;
      clearRecorderHandlers(session.recorder);
      if (session.recorder.state !== "inactive") {
        try { session.recorder.stop(); } catch { /* Cleanup below owns all resources. */ }
      }
      cleanupActiveCapture(session);
      return;
    }
    if (session.recorder.state !== "inactive") {
      try {
        session.recorder.stop();
        return;
      } catch {
        errorMessage = "The recording could not be stopped cleanly. No recording was added.";
      }
    }
    finalizeActiveCapture(session);
  }

  function finalizeActiveCapture(session: ActiveCapture) {
    if (session.finalized) return;
    if (session.endedAt === null) {
      session.endedAt = Date.now();
      session.endedPage = pageContext();
    }
    session.finalized = true;
    clearRecorderHandlers(session.recorder);
    const chunks = session.chunks.filter((chunk) => chunk.size > 0);
    const durationMs = Math.max(0, session.endedAt - session.startedAt);
    cleanupActiveCapture(session);
    if (session.failed) {
      emit();
      return;
    }
    if (discarded || chunks.length === 0) {
      if (!discarded) {
        errorMessage = "The browser produced an empty recording. Nothing was added; try recording again.";
        emit();
      }
      return;
    }
    const mimeType = authoritativeRecordingMimeType(session.recorder, chunks);
    const extension = recordingExtension(mimeType);
    if (!mimeType || !extension) {
      errorMessage = "The browser did not identify a supported recording format. No recording was added; try a current Chromium browser.";
      emit();
      return;
    }
    const blob = new Blob(chunks, { type: mimeType });
    if (blob.size === 0) {
      errorMessage = "The browser produced an empty recording. Nothing was added; try recording again.";
      emit();
      return;
    }
    errorMessage = null;
    if (!discarded) events.onRecorded(handle, {
      blob,
      mimeType,
      extension,
      durationMs,
      audioSources: session.audioSources,
      microphoneCaptured: session.microphoneCaptured,
      displayAudioCaptured: session.displayAudioCaptured,
      startedPage: session.startedPage,
      endedPage: session.endedPage!,
    });
  }

  function cleanupActiveCapture(session: ActiveCapture) {
    if (session.cleaned) return;
    session.cleaned = true;
    if (active === session) active = null;
    recording = false;
    stopRecordingTimer();
    try {
      session.stopOutput();
      session.overlay?.remove();
      stopStreams(session.outputStream, session.mixedStream, session.generatedStream, session.microphoneStream, session.displayStream);
      session.audioNodes.forEach((node) => safelyDisconnect(node));
      if (session.audioContext) void session.audioContext.close().catch(() => undefined);
      if (session.video) session.video.srcObject = null;
    } catch (error) {
      // The session is over either way; say so before the failure propagates.
      errorMessage ??= "The recording could not be stopped cleanly. No recording was added.";
      emit();
      throw error;
    }
  }

  function startRecordingTimer(session: ActiveCapture) {
    stopRecordingTimer();
    const update = () => {
      if (active !== session || session.finalized || discarded) return;
      session.overlay?.updateElapsed(Date.now() - session.startedAt);
    };
    update();
    timer = window.setInterval(update, 1000);
  }

  function stopRecordingTimer() {
    if (timer === null) return;
    window.clearInterval(timer);
    timer = null;
  }
}

function requestDisplayCapture(): Promise<MediaStream> {
  try {
    return navigator.mediaDevices.getDisplayMedia(RECORDING_CAPTURE_OPTIONS);
  } catch (error) {
    return Promise.reject(error);
  }
}
