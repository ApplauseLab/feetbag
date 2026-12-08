import { mountFeedbackWidget } from "../../src/index";
import { clickButton, hasButton } from "./widget";
import { waitUntil } from "./wait";
import { setCanvasRect } from "./canvas";
import { TestMediaStream, TestMediaStreamTrack } from "../setup";

let screenshotEditorSequence = 0;

export async function openScreenshotEditor() {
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

export function screenshotCanvas(rect: { left: number; top: number; width: number; height: number }) {
  const canvas = document.querySelector<HTMLCanvasElement>(".afw-page-annotation-canvas");
  if (!canvas) throw new Error("Screenshot annotation canvas not found");
  setCanvasRect(canvas, rect);
  return canvas;
}

export async function openAreaSelection() {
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

export function areaSelectionElements() {
  const overlay = document.querySelector<HTMLElement>(".afw-selection-overlay");
  const image = document.querySelector<HTMLImageElement>(".afw-selection-image");
  if (!overlay || !image) throw new Error("Area selection UI not found");
  return { overlay, image };
}

export function installScreenshotHarness(acquire: () => Promise<MediaStream>, autoFrames = true) {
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
