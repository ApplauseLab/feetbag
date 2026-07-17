import { Window } from "happy-dom";
import { afterEach } from "bun:test";
import { IDBFactory } from "fake-indexeddb";

const NativeBlob = globalThis.Blob;
const defaultUrl = "https://staging.example.test/orders/new?feedbackSession=review-1&release=abc123";
const window = new Window({ url: defaultUrl });

export class TestMediaStreamTrack extends window.EventTarget {
  enabled = true;
  readyState: MediaStreamTrackState = "live";
  stopCalls = 0;

  constructor(readonly kind: "audio" | "video") {
    super();
  }

  stop() {
    this.stopCalls += 1;
    this.readyState = "ended";
  }

  end() {
    this.readyState = "ended";
    this.dispatchEvent(new window.Event("ended"));
  }
}

export class TestMediaStream {
  constructor(private readonly tracks: TestMediaStreamTrack[] = []) {}
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter((track) => track.kind === "audio"); }
  getVideoTracks() { return this.tracks.filter((track) => track.kind === "video"); }
}

class TestAudioNode {
  disconnectCalls = 0;
  connect(target: TestAudioNode) { return target; }
  disconnect() { this.disconnectCalls += 1; }
}

export class TestGainNode extends TestAudioNode {
  gain = { value: 1 };
}

export class TestAudioContext {
  static instances: TestAudioContext[] = [];
  static initialState: AudioContextState = "running";
  readonly nodes: TestAudioNode[] = [];
  readonly gains: TestGainNode[] = [];
  readonly generatedTracks: TestMediaStreamTrack[] = [];
  closeCalls = 0;
  resumeCalls = 0;
  state: AudioContextState;

  constructor() {
    this.state = TestAudioContext.initialState;
    TestAudioContext.instances.push(this);
  }

  async resume() {
    this.resumeCalls += 1;
    this.state = "running";
  }

  createMediaStreamDestination() {
    const track = new TestMediaStreamTrack("audio");
    this.generatedTracks.push(track);
    const node = Object.assign(new TestAudioNode(), { stream: new TestMediaStream([track]) });
    this.nodes.push(node);
    return node;
  }

  createMediaStreamSource() {
    const node = new TestAudioNode();
    this.nodes.push(node);
    return node;
  }

  createGain() {
    const node = new TestGainNode();
    this.nodes.push(node);
    this.gains.push(node);
    return node;
  }

  async close() {
    this.closeCalls += 1;
  }
}
class TestImage extends window.Image {
  override set src(value: string) {
    super.src = value;
    queueMicrotask(() => this.onload?.(new window.Event("load")));
  }

  override get src() {
    return super.src;
  }
}

Object.assign(globalThis, {
  window,
  document: window.document,
  Event: window.Event,
  MouseEvent: window.MouseEvent,
  PointerEvent: window.PointerEvent,
  KeyboardEvent: window.KeyboardEvent,
  HTMLElement: window.HTMLElement,
  HTMLInputElement: window.HTMLInputElement,
  HTMLTextAreaElement: window.HTMLTextAreaElement,
  HTMLSelectElement: window.HTMLSelectElement,
  HTMLFormElement: window.HTMLFormElement,
  HTMLCanvasElement: window.HTMLCanvasElement,
  MediaStream: TestMediaStream,
  Image: TestImage,
  Blob: NativeBlob,
  FileReader: window.FileReader,
  Node: window.Node,
  Element: window.Element,
  navigator: window.navigator,
  getComputedStyle: window.getComputedStyle.bind(window),
  indexedDB: new IDBFactory(),
});
Object.assign(window, { AudioContext: TestAudioContext });
Object.assign(globalThis, { AudioContext: TestAudioContext });

Object.assign(URL, {
  createObjectURL: () => "blob:feedback-test",
  revokeObjectURL: () => undefined,
});

const canvasPrototype = window.HTMLCanvasElement.prototype;
canvasPrototype.getContext = (() => ({
  beginPath: () => undefined,
  clearRect: () => undefined,
  closePath: () => undefined,
  drawImage: () => undefined,
  ellipse: () => undefined,
  fill: () => undefined,
  fillRect: () => undefined,
  fillText: () => undefined,
  lineTo: () => undefined,
  measureText: (value: string) => ({ width: value.length * 10 }),
  moveTo: () => undefined,
  quadraticCurveTo: () => undefined,
  restore: () => undefined,
  save: () => undefined,
  setLineDash: () => undefined,
  stroke: () => undefined,
  strokeRect: () => undefined,
})) as unknown as typeof canvasPrototype.getContext;
canvasPrototype.toBlob = ((callback: BlobCallback) => callback(new Blob(["composed-png"], { type: "image/png" }))) as typeof canvasPrototype.toBlob;

const defaultCreateObjectURL = URL.createObjectURL;
const defaultRevokeObjectURL = URL.revokeObjectURL;
const defaultCanvasDescriptors = new Map(["getContext", "toBlob", "captureStream", "toDataURL"].map((key) => [key, Object.getOwnPropertyDescriptor(canvasPrototype, key)]));
const defaultWindowDescriptors = new Map(["innerWidth", "innerHeight", "scrollX", "scrollY"].map((key) => [key, Object.getOwnPropertyDescriptor(window, key)]));
const defaultMediaDevicesDescriptor = Object.getOwnPropertyDescriptor(window.navigator, "mediaDevices");
const defaultPromptDescriptor = Object.getOwnPropertyDescriptor(window, "prompt");
const defaultGlobalDescriptors = new Map(["MediaRecorder", "MediaStream", "AudioContext", "webkitAudioContext"].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
const defaultWindowMediaDescriptors = new Map(["AudioContext", "webkitAudioContext"].map((key) => [key, Object.getOwnPropertyDescriptor(window, key)]));
const defaultRequestAnimationFrame = window.requestAnimationFrame;
const defaultCancelAnimationFrame = window.cancelAnimationFrame;
const defaultSetInterval = window.setInterval;
const defaultClearInterval = window.clearInterval;
const defaultSetTimeout = globalThis.setTimeout;

function restoreDescriptor(target: object, key: string, descriptor: PropertyDescriptor | undefined) {
  if (descriptor) Object.defineProperty(target, key, descriptor);
  else Reflect.deleteProperty(target, key);
}

afterEach(() => {
  URL.createObjectURL = defaultCreateObjectURL;
  URL.revokeObjectURL = defaultRevokeObjectURL;
  defaultCanvasDescriptors.forEach((descriptor, key) => restoreDescriptor(canvasPrototype, key, descriptor));
  defaultWindowDescriptors.forEach((descriptor, key) => restoreDescriptor(window, key, descriptor));
  restoreDescriptor(window.navigator, "mediaDevices", defaultMediaDevicesDescriptor);
  restoreDescriptor(window, "prompt", defaultPromptDescriptor);
  defaultGlobalDescriptors.forEach((descriptor, key) => restoreDescriptor(globalThis, key, descriptor));
  defaultWindowMediaDescriptors.forEach((descriptor, key) => restoreDescriptor(window, key, descriptor));
  window.requestAnimationFrame = defaultRequestAnimationFrame;
  window.cancelAnimationFrame = defaultCancelAnimationFrame;
  window.setInterval = defaultSetInterval;
  window.clearInterval = defaultClearInterval;
  globalThis.setTimeout = defaultSetTimeout;
  TestAudioContext.instances = [];
  TestAudioContext.initialState = "running";
  window.happyDOM.setURL(defaultUrl);
  document.body.replaceChildren();
  document.head.replaceChildren();
  Object.assign(globalThis, { indexedDB: new IDBFactory() });
});
