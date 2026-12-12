import type { FeedbackScreenshotCapture, ViewportSelectionRect } from "../types.js";
import { node } from "../widget/dom.js";
import { applyTheme, type FeedbackWidgetThemeName } from "../widget/theme.js";
import { promiseWithAbort } from "./abort.js";
import { canvasToBlob, imageFromBlob } from "./image.js";

export async function selectScreenshotArea(capture: FeedbackScreenshotCapture, signal?: AbortSignal, theme?: FeedbackWidgetThemeName): Promise<ViewportSelectionRect | null> {
  let source: HTMLImageElement;
  try {
    source = await promiseWithAbort(imageFromBlob(capture.blob), signal);
  } catch (error) {
    if (signal?.aborted) return null;
    throw error;
  }
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    applyTheme(overlay, theme);
    const help = node("div", { className: "afw-selection-help", text: "Drag on the screenshot to crop · Esc to cancel" });
    const image = document.createElement("img");
    const box = document.createElement("div");
    overlay.className = "afw-selection-overlay";
    image.className = "afw-selection-image";
    image.alt = "Captured screenshot for area selection";
    image.draggable = false;
    image.src = URL.createObjectURL(capture.blob);
    box.className = "afw-selection-box";
    overlay.append(image, help, box);
    document.body.append(overlay);

    let start: { x: number; y: number } | null = null;
    let activePointerId: number | null = null;
    let finished = false;

    function finish(value: ViewportSelectionRect | null) {
      if (finished) return;
      finished = true;
      document.removeEventListener("keydown", onKeyDown, true);
      signal?.removeEventListener("abort", onAbort);
      overlay.removeEventListener("pointerdown", onPointerDown);
      overlay.removeEventListener("pointermove", updateBox);
      overlay.removeEventListener("pointerup", onPointerUp);
      overlay.removeEventListener("pointercancel", onPointerCancel);
      overlay.removeEventListener("lostpointercapture", onLostPointerCapture);
      const pointerId = activePointerId;
      activePointerId = null;
      if (pointerId !== null) {
        try {
          if (overlay.hasPointerCapture(pointerId)) overlay.releasePointerCapture(pointerId);
        } catch {
          // Capture may already have been released by the browser.
        }
      }
      URL.revokeObjectURL(image.src);
      overlay.remove();
      resolve(value);
    }

    function updateBox(event: PointerEvent) {
      if (!start || event.pointerId !== activePointerId) return;
      const rect = normalizeRectWithinImage(start.x, start.y, event.clientX, event.clientY, image.getBoundingClientRect());
      Object.assign(box.style, {
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") finish(null);
    }

    function onAbort() {
      finish(null);
    }

    function onPointerDown(event: PointerEvent) {
      if (activePointerId !== null) return;
      const imageRect = image.getBoundingClientRect();
      if (!pointInsideRect(event.clientX, event.clientY, imageRect)) return;
      activePointerId = event.pointerId;
      start = clampPointToRect(event.clientX, event.clientY, imageRect);
      overlay.setPointerCapture(event.pointerId);
      updateBox(event);
    }

    function onPointerUp(event: PointerEvent) {
      if (!start || event.pointerId !== activePointerId) return;
      const imageRect = image.getBoundingClientRect();
      const displayRect = normalizeRectWithinImage(start.x, start.y, event.clientX, event.clientY, imageRect);
      if (displayRect.width < 8 || displayRect.height < 8) return finish(null);
      const scaleX = source.naturalWidth / imageRect.width;
      const scaleY = source.naturalHeight / imageRect.height;
      finish({
        x: Math.round((displayRect.x - imageRect.left) * scaleX),
        y: Math.round((displayRect.y - imageRect.top) * scaleY),
        width: Math.round(displayRect.width * scaleX),
        height: Math.round(displayRect.height * scaleY),
      });
    }

    function onPointerCancel(event: PointerEvent) {
      if (event.pointerId === activePointerId) finish(null);
    }

    function onLostPointerCapture(event: PointerEvent) {
      if (event.pointerId === activePointerId) finish(null);
    }

    overlay.addEventListener("pointerdown", onPointerDown);
    overlay.addEventListener("pointermove", updateBox);
    overlay.addEventListener("pointerup", onPointerUp);
    overlay.addEventListener("pointercancel", onPointerCancel);
    overlay.addEventListener("lostpointercapture", onLostPointerCapture);
    document.addEventListener("keydown", onKeyDown, true);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function normalizeRectWithinImage(startX: number, startY: number, endX: number, endY: number, imageRect: DOMRect): ViewportSelectionRect {
  const end = clampPointToRect(endX, endY, imageRect);
  const x = Math.min(startX, end.x);
  const y = Math.min(startY, end.y);
  const width = Math.abs(end.x - startX);
  const height = Math.abs(end.y - startY);
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function pointInsideRect(x: number, y: number, rect: DOMRect) {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function clampPointToRect(x: number, y: number, rect: DOMRect) {
  return {
    x: Math.min(rect.right, Math.max(rect.left, x)),
    y: Math.min(rect.bottom, Math.max(rect.top, y)),
  };
}

export async function cropScreenshotCapture(capture: FeedbackScreenshotCapture, rect: ViewportSelectionRect): Promise<FeedbackScreenshotCapture> {
  const image = await imageFromBlob(capture.blob);
  const sourceX = Math.max(0, Math.round(rect.x));
  const sourceY = Math.max(0, Math.round(rect.y));
  const sourceWidth = Math.max(1, Math.min(image.naturalWidth - sourceX, Math.round(rect.width)));
  const sourceHeight = Math.max(1, Math.min(image.naturalHeight - sourceY, Math.round(rect.height)));
  const canvas = document.createElement("canvas");
  canvas.width = sourceWidth;
  canvas.height = sourceHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create crop canvas");
  ctx.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
  const blob = await canvasToBlob(canvas);
  return { blob, width: sourceWidth, height: sourceHeight, contentType: blob.type || capture.contentType || "image/png" };
}
