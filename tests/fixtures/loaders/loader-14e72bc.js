// src/loader.ts
var defaultChannel = "staging";
var defaultManifestBaseUrl = "https://d468mdgbtgv4w.cloudfront.net/channels";
function mountFeedbackWidget(config) {
  if (config.enabled === false)
    return { unmount: () => {
      return;
    } };
  let disposed = false;
  let mounted = null;
  const controller = new AbortController;
  const timeout = setTimeout(() => controller.abort(new DOMException("Feetbag runtime loading timed out", "TimeoutError")), config.loadTimeoutMs ?? 8000);
  loadRuntime(config, controller.signal).then((runtime) => {
    if (disposed || controller.signal.aborted)
      return;
    mounted = runtime.mountFeedbackWidget(config);
    if (disposed)
      mounted.unmount();
  }).catch((error) => {
    if (disposed)
      return;
    config.onLoadError?.(error);
    if (typeof console !== "undefined")
      console.warn("Feetbag failed to load", error);
  }).finally(() => clearTimeout(timeout));
  return {
    unmount() {
      disposed = true;
      clearTimeout(timeout);
      controller.abort();
      mounted?.unmount();
      mounted = null;
    }
  };
}
async function loadRuntime(config, signal) {
  const runtimeUrl = config.runtimeUrl ?? (await fetchManifest(config, signal)).runtimeUrl;
  signal.throwIfAborted();
  const blobUrl = config.runtimeLoadMode === "fetch" ? await runtimeBlobUrl(runtimeUrl, config, signal) : null;
  try {
    signal.throwIfAborted();
    const importUrl = blobUrl ?? runtimeUrl;
    const runtime = await abortable(import(importUrl), signal);
    if (typeof runtime.mountFeedbackWidget !== "function")
      throw new Error(`Feetbag runtime is missing mountFeedbackWidget: ${runtimeUrl}`);
    return runtime;
  } finally {
    if (blobUrl)
      URL.revokeObjectURL(blobUrl);
  }
}
async function runtimeBlobUrl(runtimeUrl, config, signal) {
  if (typeof fetch !== "function")
    throw new Error("Feetbag runtime fetch requires fetch");
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function")
    throw new Error("Feetbag runtime fetch requires URL.createObjectURL");
  const source = await withRequestSignal(signal, config.runtimeRequestInit, async (init) => {
    const response = await fetch(runtimeUrl, init);
    if (!response.ok)
      throw new Error(`Feetbag runtime request failed: ${response.status}`);
    const source2 = await response.text();
    init.signal.throwIfAborted();
    return source2;
  });
  signal.throwIfAborted();
  return URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
}
async function fetchManifest(config, signal) {
  if (typeof fetch !== "function")
    throw new Error("Feetbag live loading requires fetch");
  return withRequestSignal(signal, { cache: "no-store", ...config.manifestRequestInit }, async (init) => {
    const response = await fetch(config.manifestUrl ?? defaultManifestUrl(config.channel), init);
    if (!response.ok)
      throw new Error(`Feetbag manifest request failed: ${response.status}`);
    const manifest = await response.json();
    if (!manifest.version || !manifest.runtimeUrl)
      throw new Error("Feetbag manifest is missing version or runtimeUrl");
    return { version: manifest.version, runtimeUrl: manifest.runtimeUrl };
  });
}
async function withRequestSignal(owner, init, request) {
  const controller = new AbortController;
  const signals = [owner, init?.signal].filter((signal) => Boolean(signal));
  const listeners = signals.map((signal) => {
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted)
      abort();
    else
      signal.addEventListener("abort", abort, { once: true });
    return () => signal.removeEventListener("abort", abort);
  });
  try {
    controller.signal.throwIfAborted();
    return await abortable(request({ ...init, signal: controller.signal }), controller.signal);
  } finally {
    listeners.forEach((remove) => remove());
  }
}
function abortable(operation, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    };
    if (signal.aborted)
      abort();
    else
      signal.addEventListener("abort", abort, { once: true });
    operation.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}
function defaultManifestUrl(channel = defaultChannel) {
  return `${defaultManifestBaseUrl}/${encodeURIComponent(channel)}.json`;
}
export {
  mountFeedbackWidget
};
