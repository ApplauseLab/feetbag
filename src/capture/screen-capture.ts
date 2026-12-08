import type { FeedbackScreenshotCapture } from "../types";
import { hasLiveVideoTrack, tracksByKind, type FeedbackDisplayMediaOptions } from "./streams";
import { canvasToBlob } from "./image";

const SCREENSHOT_CAPTURE_OPTIONS: FeedbackDisplayMediaOptions = {
  video: { displaySurface: "browser" },
  audio: false,
  preferCurrentTab: true,
  selfBrowserSurface: "include",
  surfaceSwitching: "exclude",
};

const screenshotCaptureOwners = new Set<object>();
let sharedScreenCaptureStream: MediaStream | null = null;
let pendingScreenCapture: Promise<MediaStream> | null = null;
const SCREENSHOT_FRAME_TIMEOUT_MS = 1_000;

export async function captureScreenStill(owner: object, signal?: AbortSignal): Promise<FeedbackScreenshotCapture> {
  const stream = await acquireSharedScreenCapture(owner, signal);
  const video = document.createElement("video");
  try {
    throwIfAborted(signal);
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    throwIfAborted(signal);
    if (!video.videoWidth || !video.videoHeight) {
      await new Promise<void>((resolve, reject) => {
        const onMetadata = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error("Could not load screen capture metadata"));
        };
        const onAbort = () => {
          cleanup();
          reject(signal?.reason ?? new DOMException("Screenshot capture was cancelled", "AbortError"));
        };
        const cleanup = () => {
          video.removeEventListener("loadedmetadata", onMetadata);
          video.removeEventListener("error", onError);
          signal?.removeEventListener("abort", onAbort);
        };
        video.addEventListener("loadedmetadata", onMetadata, { once: true });
        video.addEventListener("error", onError, { once: true });
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    await waitForFreshVideoFrames(video, signal);
    const width = video.videoWidth || window.innerWidth;
    const height = video.videoHeight || window.innerHeight;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not create screenshot canvas");
    ctx.drawImage(video, 0, 0, width, height);
    return { blob: await canvasToBlob(canvas), width, height, contentType: "image/png" };
  } finally {
    video.srcObject = null;
  }
}

async function waitForFreshVideoFrames(video: HTMLVideoElement, signal?: AbortSignal) {
  for (let index = 0; index < 2; index += 1) {
    await new Promise<void>((resolve, reject) => {
      throwIfAborted(signal);
      const displayTrack = tracksByKind(video.srcObject as MediaStream | null, "video")[0];
      let callbackId: number | null = null;
      let animationFrameId: number | null = null;
      let settled = false;
      const cleanup = () => {
        if (callbackId !== null) video.cancelVideoFrameCallback?.(callbackId);
        if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
        clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onAbort);
        video.removeEventListener("error", onVideoError);
        displayTrack?.removeEventListener?.("ended", onTrackEnded);
      };
      const settle = (error?: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const onAbort = () => settle(signal?.reason ?? new DOMException("Screenshot capture was cancelled", "AbortError"));
      const onVideoError = () => settle(new Error("Screen capture video failed while waiting for a fresh frame"));
      const onTrackEnded = () => settle(new Error("The shared display ended while capturing a screenshot"));
      const timeoutId = setTimeout(() => settle(new Error("Timed out waiting for a fresh screen capture frame")), SCREENSHOT_FRAME_TIMEOUT_MS);
      signal?.addEventListener("abort", onAbort, { once: true });
      video.addEventListener("error", onVideoError, { once: true });
      displayTrack?.addEventListener?.("ended", onTrackEnded, { once: true });
      if (displayTrack?.readyState === "ended") return settle(new Error("The shared display ended while capturing a screenshot"));
      if (typeof video.requestVideoFrameCallback === "function") callbackId = video.requestVideoFrameCallback(() => settle());
      else animationFrameId = requestAnimationFrame(() => settle());
    });
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Screenshot capture was cancelled", "AbortError");
}

async function acquireSharedScreenCapture(owner: object, signal?: AbortSignal) {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen capture is not supported by this browser");
  throwIfAborted(signal);
  screenshotCaptureOwners.add(owner);
  if (sharedScreenCaptureStream && !hasLiveVideoTrack(sharedScreenCaptureStream)) sharedScreenCaptureStream = null;
  if (!sharedScreenCaptureStream && !pendingScreenCapture) {
    const acquisition = navigator.mediaDevices.getDisplayMedia(SCREENSHOT_CAPTURE_OPTIONS).then((stream) => {
      tracksByKind(stream, "video").forEach((track) => {
        track.addEventListener?.("ended", () => {
          if (sharedScreenCaptureStream === stream && !hasLiveVideoTrack(stream)) sharedScreenCaptureStream = null;
        }, { once: true });
      });
      if (screenshotCaptureOwners.size === 0) {
        stream.getTracks().forEach((track) => track.stop());
      } else if (!hasLiveVideoTrack(stream)) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error("The selected screenshot surface has no live video track");
      } else {
        sharedScreenCaptureStream = stream;
      }
      return stream;
    });
    pendingScreenCapture = acquisition;
    void acquisition.finally(() => {
      if (pendingScreenCapture === acquisition) pendingScreenCapture = null;
    }).catch(() => undefined);
  }
  const acquisition = sharedScreenCaptureStream ? Promise.resolve(sharedScreenCaptureStream) : pendingScreenCapture!;
  return await promiseWithAbort(acquisition, signal);
}

export function promiseWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  throwIfAborted(signal);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(signal.reason ?? new DOMException("Screenshot capture was cancelled", "AbortError"));
    };
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then((value) => {
      cleanup();
      resolve(value);
    }, (error) => {
      cleanup();
      reject(error);
    });
  });
}

export function releaseSharedScreenCapture(owner: object) {
  screenshotCaptureOwners.delete(owner);
  if (screenshotCaptureOwners.size > 0) return;
  sharedScreenCaptureStream?.getTracks().forEach((track) => track.stop());
  sharedScreenCaptureStream = null;
}
