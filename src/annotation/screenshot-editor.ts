import type { FeedbackScreenshotCapture, ScreenshotAnnotation } from "../types";
import { pageContext } from "../page-context";
import type { ScreenshotState } from "../draft/items";
import { button, iconButton, iconTextButton, node } from "../widget/dom";
import { arrowIcon, checkIcon, circleIcon, cursorIcon, pencilIcon, rectangleIcon, textIcon, undoIcon } from "../widget/icons";
import {
  annotationId,
  boxAnnotation,
  findAnnotationAtPoint,
  moveAnnotation,
  resizeAnnotationFromHandle,
  resizeHandleAtPoint,
  TEXT_BASE_FONT_SIZE,
  textAnnotationGeometry,
  type ResizeHandle,
} from "./geometry";
import { eventPointToImagePoint, renderAnnotation, renderSelection } from "./render";
import { createInlineTextEditor, type InlineTextEditor } from "./text-editor";

export function annotateCaptureOnPage(capture: FeedbackScreenshotCapture, initialAnnotations: ScreenshotAnnotation[] = [], signal?: AbortSignal): Promise<ScreenshotAnnotation[] | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(null);
    const overlay = node("div", { className: "afw-page-annotation" }) as HTMLDivElement;
    const stage = node("div", { className: "afw-page-annotation-stage" }) as HTMLDivElement;
    const image = document.createElement("img");
    const canvas = document.createElement("canvas");
    const toolbar = node("div", { className: "afw-page-annotation-toolbar" });
    const cancel = button("Cancel", "afw-button secondary afw-page-annotation-cancel", () => finish(null));
    const imageUrl = URL.createObjectURL(capture.blob);
    const state: ScreenshotState = {
      id: "page-annotation",
      blob: capture.blob,
      url: "",
      originalBlob: capture.blob,
      originalUrl: "",
      dataUrl: "",
      width: capture.width,
      height: capture.height,
      contentType: capture.contentType || capture.blob.type || "image/png",
      captureMode: "full",
      annotations: initialAnnotations,
      notes: [],
      page: pageContext(),
    };
    let mode: "select" | "draw" | "circle" | "rectangle" | "arrow" | "text" = "draw";
    let selectedId: string | null = null;
    let undoStack: ScreenshotAnnotation[][] = [];
    let drag: null
      | { action: "draw"; pointerId: number; points: Array<{ x: number; y: number }> }
      | { action: "box"; pointerId: number; kind: "circle" | "rectangle" | "arrow"; start: { x: number; y: number } }
      | { action: "move"; pointerId: number; id: string; start: { x: number; y: number }; clientStart: { x: number; y: number }; annotations: ScreenshotAnnotation[] }
      | { action: "resize"; pointerId: number; id: string; handle: ResizeHandle; start: { x: number; y: number }; clientStart: { x: number; y: number }; annotations: ScreenshotAnnotation[] } = null;
    let activeTextEditor: (InlineTextEditor & { readonly annotationId: string | null }) | null = null;
    let toolbarPressActive = false;
    let toolbarRefreshPending = false;
    let finished = false;
    const onAbort = () => finish(null);
    const onResize = () => {
      resizeCanvas();
      activeTextEditor?.reposition();
      renderOverlay();
    };

    image.className = "afw-page-annotation-image";
    image.alt = "Captured screenshot to annotate";
    image.src = imageUrl;
    canvas.className = "afw-page-annotation-canvas";
    stage.append(image, canvas);
    overlay.append(stage, toolbar, cancel);
    document.body.append(overlay);
    signal?.addEventListener("abort", onAbort, { once: true });
    document.addEventListener("keydown", onKeyDown);
    image.addEventListener("load", () => {
      resizeCanvas();
      renderOverlay();
    });
    renderToolbar();

    canvas.addEventListener("dblclick", (event) => {
      const point = eventPointToImagePoint(canvas, state, event);
      const rect = canvas.getBoundingClientRect();
      const hit = findAnnotationAtPoint(state.annotations, point, rect.width / state.width, rect.height / state.height);
      if (!hit || hit.kind !== "text") return;
      event.preventDefault();
      startTextEditor({ x: hit.x, y: hit.y }, hit);
    });

    canvas.addEventListener("pointerdown", (event) => {
      if (event.isPrimary === false || event.button !== 0 || drag) return;
      const point = eventPointToImagePoint(canvas, state, event);
      const selected = state.annotations.find((annotation) => annotation.id === selectedId);
      const canvasRect = canvas.getBoundingClientRect();
      const handle = selected && resizeHandleAtPoint(selected, point, canvasRect.width / state.width, canvasRect.height / state.height);
      if (selected && handle) {
        drag = { action: "resize", pointerId: event.pointerId, id: selected.id, handle, start: point, clientStart: { x: event.clientX, y: event.clientY }, annotations: state.annotations };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      const hit = findAnnotationAtPoint(state.annotations, point, canvasRect.width / state.width, canvasRect.height / state.height);
      if (hit) {
        selectedId = hit.id;
        drag = { action: "move", pointerId: event.pointerId, id: hit.id, start: point, clientStart: { x: event.clientX, y: event.clientY }, annotations: state.annotations };
        canvas.setPointerCapture(event.pointerId);
        renderOverlay();
        return;
      }
      selectedId = null;
      if (mode === "text") {
        if (!activeTextEditor) {
          event.preventDefault();
          startTextEditor(point);
        }
        return;
      }
      if (mode === "draw") drag = { action: "draw", pointerId: event.pointerId, points: [point] };
      if (mode === "circle" || mode === "rectangle" || mode === "arrow") drag = { action: "box", pointerId: event.pointerId, kind: mode, start: point };
      if (drag) {
        canvas.setPointerCapture(event.pointerId);
      }
      renderOverlay();
    });

    canvas.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const point = eventPointToImagePoint(canvas, state, event);
      if (drag.action === "draw") drag = { ...drag, points: [...drag.points, point] };
      renderOverlay(point);
    });

    canvas.addEventListener("pointerup", (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const currentDrag = drag;
      const point = eventPointToImagePoint(canvas, state, event);
      drag = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      if (currentDrag.action === "draw" && currentDrag.points.length > 1) {
        const annotation = { id: annotationId(), kind: "draw", points: currentDrag.points } as const;
        selectedId = annotation.id;
        pushUndo();
        state.annotations = [...state.annotations, annotation];
      }
      if (currentDrag.action === "box") {
        const annotation = boxAnnotation(currentDrag.kind, currentDrag.start, point);
        if (annotation) {
          selectedId = annotation.id;
          pushUndo();
          state.annotations = [...state.annotations, annotation];
        }
      }
      if (currentDrag.action === "move" || currentDrag.action === "resize") {
        const dx = point.x - currentDrag.start.x;
        const dy = point.y - currentDrag.start.y;
        const changed = Math.hypot(event.clientX - currentDrag.clientStart.x, event.clientY - currentDrag.clientStart.y) >= 4;
        if (changed) {
          pushUndo();
          state.annotations = currentDrag.annotations.map((annotation) => {
            if (annotation.id !== currentDrag.id) return annotation;
            return currentDrag.action === "move" ? moveAnnotation(annotation, dx, dy) : resizeAnnotationFromHandle(annotation, currentDrag.handle, dx, dy);
          });
        }
      }
      mode = "select";
      renderToolbar();
      renderOverlay();
    });
    canvas.addEventListener("pointercancel", cancelDrag);
    canvas.addEventListener("lostpointercapture", cancelDrag);

    window.addEventListener("resize", onResize);
    toolbar.addEventListener("pointerdown", () => {
      toolbarPressActive = true;
    });
    toolbar.addEventListener("mousedown", () => {
      toolbarPressActive = true;
    });
    toolbar.addEventListener("click", () => {
      toolbarPressActive = false;
      if (!toolbarRefreshPending) return;
      toolbarRefreshPending = false;
      if (!finished) renderToolbar();
    });
    toolbar.addEventListener("focusout", (event) => {
      if (!toolbarRefreshPending || event.relatedTarget instanceof Node && toolbar.contains(event.relatedTarget)) return;
      toolbarPressActive = false;
      toolbarRefreshPending = false;
      if (!finished) renderToolbar();
    });

    function renderToolbar() {
      toolbar.replaceChildren(
        toolButton("Select", cursorIcon(), "select"),
        toolButton("Draw", pencilIcon(), "draw"),
        toolButton("Circle", circleIcon(), "circle"),
        toolButton("Rectangle", rectangleIcon(), "rectangle"),
        toolButton("Arrow", arrowIcon(), "arrow"),
        toolButton("Text", textIcon(), "text"),
        iconButton("Undo", undoIcon(), () => undoAnnotation()),
        iconTextButton("Save", checkIcon(), "afw-button afw-page-annotation-save", () => finish(state.annotations)),
      );
    }

    function cancelDrag(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const pointerId = drag.pointerId;
      drag = null;
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      mode = "select";
      renderToolbar();
      renderOverlay();
    }

    function toolButton(label: string, icon: SVGSVGElement, nextMode: typeof mode) {
      const tool = iconButton(label, icon, () => {
        mode = nextMode;
        renderToolbar();
      });
      tool.className = mode === nextMode ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
      return tool;
    }

    function pushUndo() {
      undoStack = [...undoStack, state.annotations];
    }

    function undoAnnotation() {
      const previous = undoStack.at(-1);
      if (!previous) return;
      undoStack = undoStack.slice(0, -1);
      state.annotations = previous;
      selectedId = null;
      renderOverlay();
    }

    function startTextEditor(point: { x: number; y: number }, existing?: Extract<ScreenshotAnnotation, { kind: "text" }>) {
      if (activeTextEditor) return;
      selectedId = existing?.id ?? null;
      renderOverlay();
      const editor = createInlineTextEditor({
        parent: stage,
        canvas,
        imageSize: () => ({ width: state.width, height: state.height }),
        x: point.x,
        y: point.y,
        fontSize: existing?.fontSize ?? TEXT_BASE_FONT_SIZE,
        value: existing?.text ?? "",
        onCommit: (value, reason, nextFocus) => {
          activeTextEditor = null;
          mode = "select";
          toolbarRefreshPending = reason === "blur" && (toolbarPressActive || nextFocus instanceof Node && toolbar.contains(nextFocus));
          if (!toolbarRefreshPending) renderToolbar();
          if (existing) {
            const empty = !value.trim();
            if (!empty && value === existing.text) return renderOverlay();
            pushUndo();
            if (empty) {
              state.annotations = state.annotations.filter((annotation) => annotation.id !== existing.id);
              selectedId = null;
            } else {
              const geometry = textAnnotationGeometry(value, existing.fontSize);
              state.annotations = state.annotations.map((annotation) => annotation.id === existing.id ? { ...existing, text: value, ...geometry } : annotation);
            }
          } else if (value.trim()) {
            const geometry = textAnnotationGeometry(value, TEXT_BASE_FONT_SIZE);
            const annotation = { id: annotationId(), kind: "text", x: point.x, y: point.y, text: value, ...geometry, fontSize: TEXT_BASE_FONT_SIZE } as const;
            pushUndo();
            state.annotations = [...state.annotations, annotation];
            selectedId = annotation.id;
          }
          renderOverlay();
        },
        onCancel: () => {
          activeTextEditor = null;
          mode = "select";
          renderToolbar();
          renderOverlay();
        },
      });
      activeTextEditor = Object.assign(editor, { annotationId: existing?.id ?? null });
      renderOverlay();
    }

    function renderOverlay(previewPoint?: { x: number; y: number }) {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const scaleX = canvas.width / state.width;
      const scaleY = canvas.height / state.height;
      const resizing = drag?.action === "resize" ? drag : null;
      const moving = drag?.action === "move" ? drag : null;
      const original = resizing?.annotations.find((annotation) => annotation.id === resizing.id);
      const resizePreview = resizing && original && previewPoint ? resizeAnnotationFromHandle(
        original,
        resizing.handle,
        previewPoint.x - resizing.start.x,
        previewPoint.y - resizing.start.y,
      ) : null;
      const moveOriginal = moving?.annotations.find((annotation) => annotation.id === moving.id);
      const movePreview = moving && moveOriginal && previewPoint ? moveAnnotation(
        moveOriginal,
        previewPoint.x - moving.start.x,
        previewPoint.y - moving.start.y,
      ) : null;
      for (const annotation of state.annotations) {
        if (annotation.id !== activeTextEditor?.annotationId) renderAnnotation(ctx, annotation.id === resizePreview?.id ? resizePreview : annotation.id === movePreview?.id ? movePreview : annotation, scaleX, scaleY);
      }
      if (drag?.action === "draw") renderAnnotation(ctx, { id: "preview", kind: "draw", points: drag.points }, scaleX, scaleY);
      if (drag?.action === "box" && previewPoint) {
        const preview = boxAnnotation(drag.kind, drag.start, previewPoint, "preview");
        if (preview) renderAnnotation(ctx, preview, scaleX, scaleY);
      }
      const selected = resizePreview ?? movePreview ?? state.annotations.find((annotation) => annotation.id === selectedId);
      if (selected && selected.id !== activeTextEditor?.annotationId) renderSelection(ctx, selected, scaleX, scaleY);
    }

    function resizeCanvas() {
      const rect = image.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width));
      canvas.height = Math.max(1, Math.round(rect.height));
      canvas.style.width = `${canvas.width}px`;
      canvas.style.height = `${canvas.height}px`;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "Escape") finish(null);
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault();
        pushUndo();
        state.annotations = state.annotations.filter((annotation) => annotation.id !== selectedId);
        selectedId = null;
        renderOverlay();
      }
    }

    function finish(annotations: ScreenshotAnnotation[] | null) {
      if (finished) return;
      finished = true;
      activeTextEditor?.destroy();
      activeTextEditor = null;
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      signal?.removeEventListener("abort", onAbort);
      URL.revokeObjectURL(imageUrl);
      overlay.remove();
      resolve(annotations);
    }
  });
}
