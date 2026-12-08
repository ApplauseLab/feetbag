import { observePageNavigation } from "../page-navigation";
import type { ScreenshotAnnotation } from "../types";
import { pageContext, samePage } from "../page-context";
import type { ScreenshotState } from "../draft/items";
import { clamp, formatDuration, iconButton, iconTextButton, isEditableEventTarget, node, shieldWidgetEvents } from "../widget/dom";
import { cancelRecordingFrame, requestRecordingFrame } from "../widget/frames";
import {
  arrowIcon,
  circleIcon,
  cursorIcon,
  micIcon,
  micOffIcon,
  moveIcon,
  navigateIcon,
  pencilIcon,
  rectangleIcon,
  stopIcon,
  textIcon,
  undoIcon,
} from "../widget/icons";
import {
  annotationId,
  boxAnnotation,
  eventClientPoint,
  findAnnotationAtPoint,
  moveAnnotation,
  offsetAnnotation,
  pointWithClientDelta,
  resizeAnnotationFromHandle,
  resizeHandleAtPoint,
  samePoint,
  TEXT_BASE_FONT_SIZE,
  textAnnotationGeometry,
  type ResizeHandle,
} from "./geometry";
import { renderAnnotation, renderSelection } from "./render";
import { createInlineTextEditor, type InlineTextEditor } from "./text-editor";

export interface RecordingAnnotationOverlay {
  readonly width: number;
  readonly height: number;
  readonly remove: () => void;
  readonly updateElapsed: (durationMs: number) => void;
}

export function createRecordingAnnotationOverlay(options: { onStop: () => void; microphoneAvailable: boolean; displayAudioAvailable: boolean; onMicrophoneEnabled: (enabled: boolean) => void }): RecordingAnnotationOverlay {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  const overlay = node("div", { className: "afw-recording-annotation" }) as HTMLDivElement;
  const canvas = document.createElement("canvas");
  const toolbar = node("div", { className: "afw-recording-annotation-toolbar" });
  let annotations: ScreenshotAnnotation[] = [];
  let state: ScreenshotState = {
    id: "recording-annotation",
    blob: new Blob(),
    url: "",
    originalBlob: new Blob(),
    originalUrl: "",
    dataUrl: "",
    width,
    height,
    contentType: "image/png",
    captureMode: "full",
    annotations,
    notes: [],
    page: pageContext(),
  };
  let mode: "navigate" | "select" | "draw" | "circle" | "rectangle" | "arrow" | "text" = "navigate";
  let selectedId: string | null = null;
  let microphoneEnabled = options.microphoneAvailable;
  let elapsedMs = 0;
  const timer = node("span", { className: "afw-recording-timer", text: formatDuration(elapsedMs) });
  const displayAudioStatus = node("span", { className: "afw-small afw-recording-status", text: options.displayAudioAvailable ? "Display audio shared" : "No display audio" });
  let undoStack: ScreenshotAnnotation[][] = [];
  const pages = new Map<string, { annotations: ScreenshotAnnotation[]; undoStack: ScreenshotAnnotation[][] }>();
  let drag: null
    | { action: "draw"; pointerId: number; client: { x: number; y: number }; points: Array<{ x: number; y: number }> }
    | { action: "box"; pointerId: number; client: { x: number; y: number }; kind: "circle" | "rectangle" | "arrow"; start: { x: number; y: number }; point: { x: number; y: number } }
    | { action: "move" | "resize"; pointerId: number; id: string; handle?: ResizeHandle; clientStart: { x: number; y: number }; client: { x: number; y: number }; annotations: ScreenshotAnnotation[] } = null;
  let activeTextEditor: (InlineTextEditor & { readonly annotationId: string | null }) | null = null;
  let cleanupToolbarDrag: (() => void) | null = null;
  let scrollFrame: number | null = null;
  let toolbarPositioned = false;
  let removed = false;
  const onResize = () => {
    if (removed) return;
    const nextWidth = Math.max(1, window.innerWidth);
    const nextHeight = Math.max(1, window.innerHeight);
    canvas.width = nextWidth;
    canvas.height = nextHeight;
    state = { ...state, width: nextWidth, height: nextHeight };
    clampToolbarPosition();
    activeTextEditor?.reposition();
    renderOverlay();
  };
  const onScroll = () => {
    if (removed || scrollFrame !== null) return;
    scrollFrame = requestRecordingFrame(() => {
      scrollFrame = null;
      if (removed) return;
      activeTextEditor?.reposition();
      renderOverlay();
    });
  };
  const stopObservingNavigation = observePageNavigation(() => {
    if (removed) return;
    const page = pageContext();
    if (samePage(state.page, page)) return;
    cancelAnnotationDrag(undefined, false);
    activeTextEditor?.destroy();
    activeTextEditor = null;
    selectedId = null;
    cleanupToolbarDrag?.();
    pages.set(state.page.origin + state.page.route, { annotations, undoStack });
    const next = pages.get(page.origin + page.route);
    annotations = next?.annotations ?? [];
    undoStack = next?.undoStack ?? [];
    state = { ...state, page, annotations };
    renderOverlay();
  });

  canvas.className = "afw-recording-annotation-canvas";
  canvas.width = width;
  canvas.height = height;
  overlay.append(canvas, toolbar);
  shieldWidgetEvents(overlay);
  document.body.append(overlay);
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("keydown", onKeyDown, true);
  renderToolbar();
  renderOverlay();

  canvas.addEventListener("dblclick", (event) => {
    if (mode !== "select" || activeTextEditor) return;
    const hit = findAnnotationAtPoint(annotations, recordingDocumentPoint(canvas, event), 1, 1);
    if (!hit || hit.kind !== "text") return;
    event.preventDefault();
    startTextEditor({ x: hit.x, y: hit.y }, hit);
  });

  canvas.addEventListener("pointerdown", (event) => {
    if (event.isPrimary === false || event.button !== 0) return;
    if (drag) return;
    const point = recordingDocumentPoint(canvas, event);
    const client = eventClientPoint(event);
    if (mode === "select") {
      const selected = annotations.find((annotation) => annotation.id === selectedId);
      const handle = selected && resizeHandleAtPoint(selected, point, 1, 1);
      if (selected && handle) {
        drag = { action: "resize", pointerId: event.pointerId, id: selected.id, handle, clientStart: client, client, annotations: [...annotations] };
      } else {
        const hit = findAnnotationAtPoint(annotations, point, 1, 1);
        selectedId = hit?.id ?? null;
        if (hit) drag = { action: "move", pointerId: event.pointerId, id: hit.id, clientStart: client, client, annotations: [...annotations] };
      }
      if (drag) canvas.setPointerCapture(event.pointerId);
      renderOverlay();
      return;
    }
    if (mode === "text") {
      if (!activeTextEditor) {
        event.preventDefault();
        startTextEditor(point);
      }
      return;
    }
    if (mode === "draw") drag = { action: "draw", pointerId: event.pointerId, client, points: [point] };
    if (mode === "circle" || mode === "rectangle" || mode === "arrow") drag = { action: "box", pointerId: event.pointerId, client, kind: mode, start: point, point };
    if (drag) canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const point = recordingDocumentPoint(canvas, event);
    const client = eventClientPoint(event);
    if (drag.action === "draw") drag = { ...drag, client, points: [...drag.points, point] };
    else if (drag.action === "box") drag = { ...drag, client, point };
    else drag = { ...drag, client };
    renderOverlay();
  });

  canvas.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const completedDrag = drag;
    drag = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (completedDrag.action === "move" || completedDrag.action === "resize") {
      const releaseClient = eventClientPoint(event);
      const dx = releaseClient.x - completedDrag.clientStart.x;
      const dy = releaseClient.y - completedDrag.clientStart.y;
      if (Math.hypot(dx, dy) >= 4) {
        const original = completedDrag.annotations.find((annotation) => annotation.id === completedDrag.id);
        if (original) {
          pushUndo();
          const transformed = completedDrag.action === "move"
            ? moveAnnotation(original, dx, dy)
            : resizeAnnotationFromHandle(original, completedDrag.handle!, dx, dy);
          annotations.splice(0, annotations.length, ...completedDrag.annotations.map((annotation) => annotation.id === completedDrag.id ? transformed : annotation));
        }
      }
      renderOverlay();
      return;
    }
    const lastPoint = completedDrag.action === "draw" ? completedDrag.points.at(-1)! : completedDrag.action === "box" ? completedDrag.point : null;
    if (!lastPoint) return;
    const releasePoint = pointWithClientDelta(lastPoint, completedDrag.client, eventClientPoint(event));
    if (completedDrag.action === "draw") {
      const points = samePoint(lastPoint, releasePoint) ? completedDrag.points : [...completedDrag.points, releasePoint];
      if (points.length < 2) return renderOverlay();
      pushUndo();
      annotations.push({ id: annotationId(), kind: "draw", points });
    }
    if (completedDrag.action === "box") {
      const annotation = boxAnnotation(completedDrag.kind, completedDrag.start, releasePoint);
      if (annotation) {
        pushUndo();
        annotations.push(annotation);
      }
    }
    renderOverlay();
  });

  canvas.addEventListener("pointercancel", cancelAnnotationDrag);
  canvas.addEventListener("lostpointercapture", cancelAnnotationDrag);

  function renderToolbar() {
    toolbar.replaceChildren(
      toolbarHandle(),
      toolButton("Navigate", navigateIcon(), "navigate"),
      toolButton("Select", cursorIcon(), "select"),
      toolButton("Draw", pencilIcon(), "draw"),
      toolButton("Circle", circleIcon(), "circle"),
      toolButton("Rectangle", rectangleIcon(), "rectangle"),
      toolButton("Arrow", arrowIcon(), "arrow"),
      toolButton("Text", textIcon(), "text"),
      iconButton("Undo", undoIcon(), () => undoAnnotation()),
      micButton(),
      displayAudioStatus,
      timer,
      iconButton("Stop recording", stopIcon(), options.onStop, "afw-button afw-recording-stop"),
    );
    refreshMode();
  }

  function toolbarHandle() {
    const handle = iconButton("Move recording toolbar", moveIcon(), undefined, "afw-recording-toolbar-handle");
    handle.addEventListener("pointerdown", (event) => {
      if (event.isPrimary === false || event.button !== 0) return;
      if (cleanupToolbarDrag) return;
      event.preventDefault();
      const rect = toolbar.getBoundingClientRect();
      const pointerId = event.pointerId;
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      const move = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        const left = clamp(moveEvent.clientX - offsetX, 8, Math.max(8, window.innerWidth - rect.width - 8));
        const top = clamp(moveEvent.clientY - offsetY, 8, Math.max(8, window.innerHeight - rect.height - 8));
        toolbar.style.left = `${left}px`;
        toolbar.style.top = `${top}px`;
        toolbar.style.right = "auto";
        toolbar.style.bottom = "auto";
        toolbar.style.transform = "none";
        toolbarPositioned = true;
      };
      const stop = (stopEvent?: PointerEvent) => {
        if (stopEvent && stopEvent.pointerId !== pointerId) return;
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", stop);
        handle.removeEventListener("pointercancel", stop);
        handle.removeEventListener("lostpointercapture", stop);
        cleanupToolbarDrag = null;
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      };
      cleanupToolbarDrag = () => stop();
      handle.setPointerCapture(pointerId);
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", stop);
      handle.addEventListener("pointercancel", stop);
      handle.addEventListener("lostpointercapture", stop);
    });
    return handle;
  }

  function clampToolbarPosition() {
    if (!toolbarPositioned) return;
    const rect = toolbar.getBoundingClientRect();
    const left = clamp(Number.parseFloat(toolbar.style.left) || rect.left, 8, Math.max(8, window.innerWidth - rect.width - 8));
    const top = clamp(Number.parseFloat(toolbar.style.top) || rect.top, 8, Math.max(8, window.innerHeight - rect.height - 8));
    toolbar.style.left = `${left}px`;
    toolbar.style.top = `${top}px`;
  }

  function cancelAnnotationDrag(event?: PointerEvent, shouldRender = true) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return false;
    const pointerId = drag.pointerId;
    drag = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    if (shouldRender) renderOverlay();
    return true;
  }

  function micButton() {
    const label = !options.microphoneAvailable ? "Mic unavailable" : microphoneEnabled ? "Mic on" : "Mic muted";
    const mic = iconTextButton(label, microphoneEnabled ? micIcon() : micOffIcon(), "afw-button secondary", () => toggleMicrophone(), label);
    mic.disabled = !options.microphoneAvailable;
    return mic;
  }

  function toggleMicrophone() {
    if (!options.microphoneAvailable) return;
    microphoneEnabled = !microphoneEnabled;
    options.onMicrophoneEnabled(microphoneEnabled);
    renderToolbar();
  }

  function toolButton(label: string, icon: SVGSVGElement, nextMode: typeof mode) {
    const tool = iconButton(label, icon, () => {
      cancelAnnotationDrag(undefined, false);
      if (mode === "select" && nextMode !== "select") selectedId = null;
      mode = nextMode;
      refreshMode();
      renderOverlay();
    });
    tool.dataset.recordingTool = nextMode;
    tool.className = mode === nextMode ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
    return tool;
  }

  function refreshMode() {
    canvas.style.pointerEvents = mode === "navigate" ? "none" : "auto";
    toolbar.querySelectorAll<HTMLButtonElement>("[data-recording-tool]").forEach((tool) => {
      tool.className = tool.dataset.recordingTool === mode ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
    });
  }

  function pushUndo() {
    undoStack = [...undoStack, [...annotations]];
  }

  function undoAnnotation() {
    const previous = undoStack.at(-1);
    if (!previous) return;
    undoStack = undoStack.slice(0, -1);
    annotations.splice(0, annotations.length, ...previous);
    selectedId = null;
    renderOverlay();
  }

  function startTextEditor(point: { x: number; y: number }, existing?: Extract<ScreenshotAnnotation, { kind: "text" }>) {
    if (activeTextEditor) return;
    selectedId = existing?.id ?? null;
    renderOverlay();
    const editor = createInlineTextEditor({
      parent: overlay,
      canvas,
      imageSize: () => {
        const rect = canvas.getBoundingClientRect();
        return { width: rect.width || canvas.width, height: rect.height || canvas.height };
      },
      x: point.x,
      y: point.y,
      position: () => ({ x: point.x - window.scrollX, y: point.y - window.scrollY }),
      fontSize: existing?.fontSize ?? TEXT_BASE_FONT_SIZE,
      value: existing?.text ?? "",
      onCommit: (value) => {
        activeTextEditor = null;
        if (existing) {
          mode = "select";
          refreshMode();
          const empty = !value.trim();
          if (!empty && value === existing.text) return renderOverlay();
          pushUndo();
          if (empty) {
            const next = annotations.filter((annotation) => annotation.id !== existing.id);
            annotations.splice(0, annotations.length, ...next);
            selectedId = null;
          } else {
            const geometry = textAnnotationGeometry(value, existing.fontSize);
            const next = annotations.map((annotation) => annotation.id === existing.id ? { ...existing, text: value, ...geometry } : annotation);
            annotations.splice(0, annotations.length, ...next);
          }
        } else if (value.trim()) {
          const geometry = textAnnotationGeometry(value, TEXT_BASE_FONT_SIZE);
          pushUndo();
          annotations.push({ id: annotationId(), kind: "text", x: point.x, y: point.y, text: value, ...geometry, fontSize: TEXT_BASE_FONT_SIZE });
        }
        renderOverlay();
      },
      onCancel: () => {
        activeTextEditor = null;
        if (existing) {
          mode = "select";
          refreshMode();
        }
        renderOverlay();
      },
    });
    activeTextEditor = Object.assign(editor, { annotationId: existing?.id ?? null });
    renderOverlay();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (isEditableEventTarget(event.target)) return;
    if (event.key === "Escape") {
      if (!drag && !selectedId) return;
      event.preventDefault();
      event.stopPropagation();
      cancelAnnotationDrag(undefined, false);
      selectedId = null;
      renderOverlay();
      return;
    }
    if (mode !== "select") return;
    if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
      event.preventDefault();
      event.stopPropagation();
      cancelAnnotationDrag(undefined, false);
      pushUndo();
      const next = annotations.filter((annotation) => annotation.id !== selectedId);
      annotations.splice(0, annotations.length, ...next);
      selectedId = null;
      renderOverlay();
    }
  }

  function renderOverlay() {
    if (removed) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || canvas.width);
    const scaleY = canvas.height / (rect.height || canvas.height);
    const manipulation = drag?.action === "move" || drag?.action === "resize" ? drag : null;
    const original = manipulation?.annotations.find((annotation) => annotation.id === manipulation.id);
    const dx = manipulation ? manipulation.client.x - manipulation.clientStart.x : 0;
    const dy = manipulation ? manipulation.client.y - manipulation.clientStart.y : 0;
    const preview = manipulation && original
      ? manipulation.action === "move" ? moveAnnotation(original, dx, dy) : resizeAnnotationFromHandle(original, manipulation.handle!, dx, dy)
      : null;
    for (const annotation of annotations) {
      if (annotation.id === activeTextEditor?.annotationId) continue;
      const displayed = annotation.id === preview?.id ? preview : annotation;
      renderAnnotation(ctx, offsetAnnotation(displayed, -window.scrollX, -window.scrollY), scaleX, scaleY);
    }
    if (drag?.action === "draw") renderAnnotation(ctx, offsetAnnotation({ id: "preview", kind: "draw", points: drag.points }, -window.scrollX, -window.scrollY), scaleX, scaleY);
    if (drag?.action === "box") {
      const preview = boxAnnotation(drag.kind, drag.start, drag.point, "preview");
      if (preview) renderAnnotation(ctx, offsetAnnotation(preview, -window.scrollX, -window.scrollY), scaleX, scaleY);
    }
    const selected = preview ?? annotations.find((annotation) => annotation.id === selectedId);
    if (selected && selected.id !== activeTextEditor?.annotationId) {
      renderSelection(ctx, offsetAnnotation(selected, -window.scrollX, -window.scrollY), scaleX, scaleY, scaleX, scaleY);
    }
  }

  return {
    width,
    height,
    remove: () => {
      if (removed) return;
      removed = true;
      stopObservingNavigation();
      pages.clear();
      activeTextEditor?.destroy();
      activeTextEditor = null;
      cleanupToolbarDrag?.();
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      if (scrollFrame !== null) cancelRecordingFrame(scrollFrame);
      scrollFrame = null;
      overlay.remove();
    },
    updateElapsed: (durationMs) => {
      if (removed) return;
      elapsedMs = durationMs;
      timer.textContent = formatDuration(elapsedMs);
    },
  };
}

function recordingDocumentPoint(canvas: HTMLCanvasElement, event: MouseEvent | PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left + window.scrollX, y: event.clientY - rect.top + window.scrollY };
}
