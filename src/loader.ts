import type { FeedbackWidgetConfig, MountedFeedbackWidget } from "./index.js";
import { feetbagRuntimeProtocol } from "./protocol.js";

export type {
  FeedbackElementComment,
  FeedbackPageContext,
  FeedbackPriority,
  FeedbackReportPayload,
  FeedbackScreenshotCapture,
  FeedbackSelectedElement,
  FeedbackType,
  FeedbackWidgetThemeName,
  MountedFeedbackWidget,
  ScreenshotAnnotation,
} from "./index.js";

export interface LiveFeedbackWidgetConfig extends FeedbackWidgetConfig {
  readonly manifestUrl?: string;
  readonly manifestRequestInit?: RequestInit;
  readonly runtimeUrl?: string;
  readonly runtimeRequestInit?: RequestInit;
  readonly runtimeLoadMode?: "import" | "fetch";
  readonly loadTimeoutMs?: number;
  readonly onLoadError?: (error: unknown) => void;
}

interface RuntimeManifest {
  readonly version: string;
  readonly runtimeUrl: string;
  readonly protocol?: number;
}

interface FeetbagRuntimeModule {
  readonly mountFeedbackWidget: (config: FeedbackWidgetConfig) => MountedFeedbackWidget;
  readonly feetbagRuntimeProtocol?: unknown;
}

const supportedProtocols: readonly number[] = Object.freeze([feetbagRuntimeProtocol]);

/** The selected runtime implements a loader contract this installed package cannot drive. */
export class FeetbagRuntimeIncompatibleError extends Error {
  override readonly name = "FeetbagRuntimeIncompatibleError";
  readonly supportedProtocols: readonly number[] = Object.freeze([...supportedProtocols]);

  /** `source` is the full manifest/runtime URL; the message carries only a redacted form. */
  constructor(readonly runtimeProtocol: unknown, readonly source: string) {
    super(`Feetbag runtime protocol ${typeof runtimeProtocol === "string" ? JSON.stringify(runtimeProtocol) : String(runtimeProtocol)} from ${redactedSource(source)} is not supported by this loader (supports ${supportedProtocols.join(", ")}). Upgrade @applauselab/feetbag, or point manifestUrl/runtimeUrl at a channel that serves a compatible runtime.`);
  }
}

// Sources may be presigned (credentials in the query) or multi-megabyte data: URLs.
function redactedSource(source: string) {
  let url: URL | undefined;
  try { url = new URL(source, globalThis.location?.href); } catch { /* keep the unparsed path below */ }
  const shown = !url ? source.split(/[?#]/)[0]! : /^https?:$/.test(url.protocol) ? url.origin + url.pathname : url.protocol;
  return shown.length > 200 ? `${shown.slice(0, 200)}…` : shown;
}

export function mountFeedbackWidget(config: LiveFeedbackWidgetConfig): MountedFeedbackWidget {
  if (config.enabled === false) return { unmount: () => undefined };
  let disposed = false;
  let mounted: MountedFeedbackWidget | null = null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException("Feetbag runtime loading timed out", "TimeoutError")), config.loadTimeoutMs ?? 8000);

  void loadRuntime(config, controller.signal)
    .then((runtime) => {
      if (disposed || controller.signal.aborted) return;
      mounted = runtime.mountFeedbackWidget(config);
      if (disposed) mounted.unmount();
    })
    .catch((error) => {
      if (disposed) return;
      config.onLoadError?.(error);
      if (typeof console !== "undefined") console.warn("Feetbag failed to load", error);
    })
    .finally(() => clearTimeout(timeout));

  return {
    unmount() {
      disposed = true;
      clearTimeout(timeout);
      controller.abort();
      mounted?.unmount();
      mounted = null;
    },
  };
}

async function loadRuntime(config: LiveFeedbackWidgetConfig, signal: AbortSignal): Promise<FeetbagRuntimeModule> {
  const runtimeUrl = config.runtimeUrl ?? (await fetchManifest(config, signal)).runtimeUrl;
  signal.throwIfAborted();
  const blobUrl = config.runtimeLoadMode === "fetch" ? await runtimeBlobUrl(runtimeUrl, config, signal) : null;
  try {
    signal.throwIfAborted();
    const importUrl = blobUrl ?? runtimeUrl;
    // Native import cannot be cancelled, but a timed-out/disposed load must never mount later.
    const runtime = await abortable(import(/* @vite-ignore */ importUrl), signal) as Partial<FeetbagRuntimeModule>;
    // Runtimes published before the export existed implement protocol 1.
    assertSupportedProtocol(runtime.feetbagRuntimeProtocol === undefined ? 1 : runtime.feetbagRuntimeProtocol, runtimeUrl);
    if (typeof runtime.mountFeedbackWidget !== "function") throw new Error(`Feetbag runtime is missing mountFeedbackWidget: ${runtimeUrl}`);
    return runtime as FeetbagRuntimeModule;
  } finally {
    if (blobUrl) URL.revokeObjectURL(blobUrl);
  }
}

async function runtimeBlobUrl(runtimeUrl: string, config: LiveFeedbackWidgetConfig, signal: AbortSignal) {
  if (typeof fetch !== "function") throw new Error("Feetbag runtime fetch requires fetch");
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") throw new Error("Feetbag runtime fetch requires URL.createObjectURL");
  const source = await withRequestSignal(signal, config.runtimeRequestInit, async (init) => {
    const response = await fetch(runtimeUrl, init);
    if (!response.ok) throw new Error(`Feetbag runtime request failed: ${response.status}`);
    const source = await response.text();
    init.signal!.throwIfAborted();
    return source;
  });
  // Allocate only after the cancellable request settles. Otherwise its abort race
  // can discard an already-created URL before loadRuntime can own/revoke it.
  signal.throwIfAborted();
  return URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
}

async function fetchManifest(config: LiveFeedbackWidgetConfig, signal: AbortSignal): Promise<RuntimeManifest> {
  const manifestUrl = config.manifestUrl;
  if (!manifestUrl?.trim()) throw new Error("Feetbag live loading requires manifestUrl or runtimeUrl pointing to your own host");
  if (typeof fetch !== "function") throw new Error("Feetbag live loading requires fetch");

  return withRequestSignal(signal, { cache: "no-store", ...config.manifestRequestInit }, async (init) => {
    const response = await fetch(manifestUrl, init);
    if (!response.ok) throw new Error(`Feetbag manifest request failed: ${response.status}`);
    const manifest = await response.json() as Partial<RuntimeManifest>;
    if (!manifest.version || !manifest.runtimeUrl) throw new Error("Feetbag manifest is missing version or runtimeUrl");
    if (manifest.protocol !== undefined && typeof manifest.protocol !== "number") throw new Error("Feetbag manifest protocol must be a number");
    // Optional early refusal before any runtime code is requested; the runtime export stays authoritative.
    if (manifest.protocol !== undefined) assertSupportedProtocol(manifest.protocol, manifestUrl);
    return { version: manifest.version, runtimeUrl: manifest.runtimeUrl };
  });
}

function assertSupportedProtocol(protocol: unknown, source: string) {
  if (!supportedProtocols.includes(protocol as number)) throw new FeetbagRuntimeIncompatibleError(protocol, source);
}

/** Caller cancellation and widget ownership both apply; neither can override the other. */
async function withRequestSignal<T>(owner: AbortSignal, init: RequestInit | undefined, request: (init: RequestInit & { signal: AbortSignal }) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const signals = [owner, init?.signal].filter((signal): signal is AbortSignal => Boolean(signal));
  const listeners = signals.map(signal => {
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    return () => signal.removeEventListener("abort", abort);
  });
  try {
    controller.signal.throwIfAborted();
    return await abortable(request({ ...init, signal: controller.signal }), controller.signal);
  } finally {
    listeners.forEach(remove => remove());
  }
}

function abortable<T>(operation: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
