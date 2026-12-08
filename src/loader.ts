import type { FeedbackWidgetConfig, MountedFeedbackWidget } from "./index";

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
} from "./index";

export interface LiveFeedbackWidgetConfig extends FeedbackWidgetConfig {
  readonly channel?: string;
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
}

interface FeetbagRuntimeModule {
  readonly mountFeedbackWidget: (config: FeedbackWidgetConfig) => MountedFeedbackWidget;
}

const defaultChannel = "staging";
const defaultManifestBaseUrl = "https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/channels";

export function mountFeedbackWidget(config: LiveFeedbackWidgetConfig): MountedFeedbackWidget {
  let disposed = false;
  let mounted: MountedFeedbackWidget | null = null;

  void loadRuntime(config)
    .then((runtime) => {
      if (disposed) return;
      mounted = runtime.mountFeedbackWidget(config);
      if (disposed) mounted.unmount();
    })
    .catch((error) => {
      config.onLoadError?.(error);
      if (typeof console !== "undefined") console.warn("Feetbag failed to load", error);
    });

  return {
    unmount() {
      disposed = true;
      mounted?.unmount();
      mounted = null;
    },
  };
}

async function loadRuntime(config: LiveFeedbackWidgetConfig): Promise<FeetbagRuntimeModule> {
  const runtimeUrl = config.runtimeUrl ?? (await fetchManifest(config)).runtimeUrl;
  const importUrl = config.runtimeLoadMode === "fetch" ? await runtimeBlobUrl(runtimeUrl, config) : runtimeUrl;
  const runtime = await import(/* @vite-ignore */ importUrl) as Partial<FeetbagRuntimeModule>;
  if (typeof runtime.mountFeedbackWidget !== "function") throw new Error(`Feetbag runtime is missing mountFeedbackWidget: ${runtimeUrl}`);
  return runtime as FeetbagRuntimeModule;
}

async function runtimeBlobUrl(runtimeUrl: string, config: LiveFeedbackWidgetConfig) {
  if (typeof fetch !== "function") throw new Error("Feetbag runtime fetch requires fetch");
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") throw new Error("Feetbag runtime fetch requires URL.createObjectURL");
  const response = await fetch(runtimeUrl, config.runtimeRequestInit);
  if (!response.ok) throw new Error(`Feetbag runtime request failed: ${response.status}`);
  return URL.createObjectURL(new Blob([await response.text()], { type: "text/javascript" }));
}

async function fetchManifest(config: LiveFeedbackWidgetConfig): Promise<RuntimeManifest> {
  if (typeof fetch !== "function") throw new Error("Feetbag live loading requires fetch");

  const timeoutMs = config.loadTimeoutMs ?? 8000;
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timeout = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const response = await fetch(config.manifestUrl ?? defaultManifestUrl(config.channel), {
      cache: "no-store",
      signal: controller?.signal,
      ...config.manifestRequestInit,
    });
    if (!response.ok) throw new Error(`Feetbag manifest request failed: ${response.status}`);
    const manifest = await response.json() as Partial<RuntimeManifest>;
    if (!manifest.version || !manifest.runtimeUrl) throw new Error("Feetbag manifest is missing version or runtimeUrl");
    return { version: manifest.version, runtimeUrl: manifest.runtimeUrl };
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function defaultManifestUrl(channel = defaultChannel) {
  return `${defaultManifestBaseUrl}/${encodeURIComponent(channel)}.json`;
}
