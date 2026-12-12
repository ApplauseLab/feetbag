import { observePageNavigation } from "../page-navigation.js";
import { applyTheme, type FeedbackWidgetThemeName } from "../widget/theme.js";
import type { FeedbackPageContext } from "../types.js";
import { pageContext, samePage } from "../page-context.js";
import { clamp, formatDuration, iconButton, iconTextButton, isEditableEventTarget, node, shieldWidgetEvents } from "../widget/dom.js";
import { cancelRecordingFrame, requestRecordingFrame } from "../widget/frames.js";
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
} from "../widget/icons.js";
import { createAnnotationCanvas, type AnnotationDocument, type AnnotationTool } from "./canvas.js";

export interface RecordingAnnotationOverlay {
  readonly width: number;
  readonly height: number;
  readonly remove: () => void;
  readonly updateElapsed: (durationMs: number) => void;
}

export function createRecordingAnnotationOverlay(options: { theme?: FeedbackWidgetThemeName; onStop: () => void; microphoneAvailable: boolean; displayAudioAvailable: boolean; onMicrophoneEnabled: (enabled: boolean) => void }): RecordingAnnotationOverlay {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  const overlay = node("div", { className: "afw-recording-annotation" }) as HTMLDivElement;
  const canvas = document.createElement("canvas");
  const toolbar = node("div", { className: "afw-recording-annotation-toolbar" });
  let page = pageContext();
  let microphoneEnabled = options.microphoneAvailable;
  let elapsedMs = 0;
  const timer = node("span", { className: "afw-recording-timer", text: formatDuration(elapsedMs) });
  const displayAudioStatus = node("span", { className: "afw-small afw-recording-status", text: options.displayAudioAvailable ? "Display audio shared" : "No display audio" });
  const pages = new Map<string, AnnotationDocument>();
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
    clampToolbarPosition();
    annotationCanvas.refresh();
  };
  const onScroll = () => {
    if (removed || scrollFrame !== null) return;
    scrollFrame = requestRecordingFrame(() => {
      scrollFrame = null;
      if (removed) return;
      annotationCanvas.refresh();
    });
  };
  const stopObservingNavigation = observePageNavigation(() => {
    if (removed) return;
    const nextPage = pageContext();
    if (samePage(page, nextPage)) return;
    cleanupToolbarDrag?.();
    const next = pages.get(pageKey(nextPage)) ?? { annotations: [], undoStack: [] };
    pages.set(pageKey(page), annotationCanvas.swap(next));
    page = nextPage;
  });
  const annotationCanvas = createAnnotationCanvas({
    canvas,
    tool: "navigate",
    manipulation: "select-tool",
    afterGesture: "keep-tool",
    view: {
      point: (event) => {
        const rect = canvas.getBoundingClientRect();
        return { x: event.clientX - rect.left + window.scrollX, y: event.clientY - rect.top + window.scrollY };
      },
      hitScale: () => ({ x: 1, y: 1 }),
      projection: () => {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / (rect.width || canvas.width);
        const scaleY = canvas.height / (rect.height || canvas.height);
        return { scaleX, scaleY, offsetX: -window.scrollX, offsetY: -window.scrollY, handleScaleX: scaleX, handleScaleY: scaleY };
      },
      motion: "client-delta",
      textEditor: {
        parent: overlay,
        imageSize: () => {
          const rect = canvas.getBoundingClientRect();
          return { width: rect.width || canvas.width, height: rect.height || canvas.height };
        },
        position: (point) => ({ x: point.x - window.scrollX, y: point.y - window.scrollY }),
      },
    },
    onToolChange: () => refreshMode(),
  });

  canvas.className = "afw-recording-annotation-canvas";
  canvas.width = width;
  canvas.height = height;
  overlay.append(canvas, toolbar);
  shieldWidgetEvents(overlay);
  applyTheme(overlay, options.theme);
  document.body.append(overlay);
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("keydown", onKeyDown, true);
  renderToolbar();
  annotationCanvas.refresh();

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
      iconButton("Undo", undoIcon(), () => annotationCanvas.undo()),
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

  function toolButton(label: string, icon: SVGSVGElement, tool: AnnotationTool) {
    const element = iconButton(label, icon, () => annotationCanvas.setTool(tool));
    element.dataset.recordingTool = tool;
    element.className = annotationCanvas.tool() === tool ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
    return element;
  }

  function refreshMode() {
    const tool = annotationCanvas.tool();
    canvas.style.pointerEvents = tool === "navigate" ? "none" : "auto";
    toolbar.querySelectorAll<HTMLButtonElement>("[data-recording-tool]").forEach((element) => {
      element.className = element.dataset.recordingTool === tool ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
    });
  }

  function onKeyDown(event: KeyboardEvent) {
    if (isEditableEventTarget(event.target)) return;
    const handled = event.key === "Escape"
      ? annotationCanvas.clearSelection()
      : (event.key === "Delete" || event.key === "Backspace") && annotationCanvas.tool() === "select" && annotationCanvas.deleteSelected();
    if (!handled) return;
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    width,
    height,
    remove: () => {
      if (removed) return;
      removed = true;
      stopObservingNavigation();
      pages.clear();
      annotationCanvas.destroy();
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

function pageKey(page: FeedbackPageContext) {
  return page.origin + page.route;
}
