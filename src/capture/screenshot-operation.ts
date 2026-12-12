import type { FeedbackScreenshotCapture, ScreenshotAnnotation, ViewportSelectionRect } from "../types.js";
import type { PersistedScreenshotState, ScreenshotState } from "../draft/items.js";
import type { FeedbackWidgetThemeName } from "../widget/theme.js";
import { pageContext } from "../page-context.js";
import { waitForVisualUpdate } from "../widget/frames.js";
import { captureScreenStill, releaseSharedScreenCapture } from "./screen-capture.js";
import { cropScreenshotCapture, selectScreenshotArea } from "./area-selection.js";
import { composeScreenshotBlob } from "../annotation/render.js";
import { annotateCaptureOnPage } from "../annotation/screenshot-editor.js";

export type ScreenshotCaptureMode = "full" | "selection";

export interface ScreenshotOperationsOptions {
  readonly theme?: FeedbackWidgetThemeName;
  readonly provider?: () => Promise<FeedbackScreenshotCapture>;
  readonly hide: () => void;
  readonly show: () => void;
  readonly current: (id: string) => ScreenshotState | undefined;
  readonly onCaptured: (screenshot: PersistedScreenshotState) => void;
  readonly onEdited: (original: ScreenshotState, blob: Blob, annotations: ScreenshotAnnotation[]) => void;
  readonly onError: (message: string | null) => void;
  readonly onSettled: () => void;
}

export interface ScreenshotOperations {
  /** capture and edit return false when another operation already owns the hidden surface or the operations are disposed. */
  capture(mode: ScreenshotCaptureMode): boolean;
  edit(screenshot: ScreenshotState): boolean;
  cancel(): void;
  dispose(): void;
}

export function createScreenshotOperations(options: ScreenshotOperationsOptions): ScreenshotOperations {
  const captureOwner = {};
  let operation: AbortController | null = null;
  let disposed = false;

  // Only one screenshot interaction owns the hidden surface at a time. Abort also
  // invalidates uncancellable provider/composition promises before they commit.
  function begin() {
    if (disposed || operation) return null;
    operation = new AbortController();
    return operation;
  }

  function finish(finished: AbortController) {
    if (operation !== finished) return;
    operation = null;
    if (finished.signal.aborted || disposed) return;
    options.show();
    options.onSettled();
  }

  async function capture(signal: AbortSignal, captureMode: ScreenshotCaptureMode) {
    const capturedPage = pageContext();
    options.onError(null);
    options.hide();
    await waitForVisualUpdate();
    if (signal.aborted) return;
    const baseCapture = options.provider ? await options.provider() : await captureScreenStill(captureOwner, signal);
    if (signal.aborted) return;
    let selectionRect: ViewportSelectionRect | undefined;
    if (captureMode === "selection") {
      selectionRect = await selectScreenshotArea(baseCapture, signal, options.theme) ?? undefined;
      if (!selectionRect || signal.aborted) return;
    }
    const capture = selectionRect ? await cropScreenshotCapture(baseCapture, selectionRect) : baseCapture;
    if (signal.aborted) return;
    const annotations = await annotateCaptureOnPage(capture, [], signal, options.theme);
    if (!annotations || signal.aborted) return;
    const annotatedBlob = annotations.length > 0 ? await composeScreenshotBlob(capture, annotations) : capture.blob;
    if (signal.aborted) return;
    options.onCaptured({
      id: `screenshot-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      blob: annotatedBlob,
      originalBlob: capture.blob,
      width: capture.width,
      height: capture.height,
      contentType: annotatedBlob.type || capture.contentType || capture.blob.type || "image/png",
      captureMode,
      selectionRect,
      annotations,
      notes: [],
      page: capturedPage,
    });
  }

  async function edit(signal: AbortSignal, screenshot: ScreenshotState) {
    options.hide();
    const annotations = await annotateCaptureOnPage({ blob: screenshot.originalBlob, width: screenshot.width, height: screenshot.height, contentType: screenshot.contentType }, screenshot.annotations, signal, options.theme);
    if (!annotations || signal.aborted || sameAnnotations(annotations, screenshot.annotations)) return;
    // Re-read after annotation so the replacement targets the state committed now, not at edit start.
    const original = options.current(screenshot.id);
    if (!original) return;
    const blob = await composeScreenshotBlob({ blob: original.originalBlob, width: original.width, height: original.height }, annotations);
    if (signal.aborted) return;
    options.onEdited(original, blob, annotations);
  }

  function run(task: (signal: AbortSignal) => Promise<void>, failure: string) {
    const started = begin();
    if (!started) return false;
    void task(started.signal).catch((error: unknown) => {
      if (!started.signal.aborted) options.onError(error instanceof Error ? error.message : failure);
    }).finally(() => finish(started));
    return true;
  }

  function cancel() {
    operation?.abort();
    operation = null;
    options.show();
  }

  return {
    capture: (mode) => run((signal) => capture(signal, mode), "Screenshot capture failed. Try sharing the screen again."),
    edit: (screenshot) => run((signal) => edit(signal, screenshot), "Screenshot editing failed. Try again."),
    cancel,
    dispose() {
      if (disposed) return;
      disposed = true;
      cancel();
      releaseSharedScreenCapture(captureOwner);
    },
  };
}

function sameAnnotations(left: ScreenshotAnnotation[], right: ScreenshotAnnotation[]) {
  return JSON.stringify(left) === JSON.stringify(right);
}
