import type { FeedbackScreenshotCapture, ScreenshotAnnotation } from "../types.js";
import { button, iconButton, iconTextButton, node } from "../widget/dom.js";
import { arrowIcon, checkIcon, circleIcon, cursorIcon, pencilIcon, rectangleIcon, textIcon, undoIcon } from "../widget/icons.js";
import { createAnnotationCanvas, type AnnotationTool } from "./canvas.js";
import { eventPointToImagePoint } from "./render.js";
import { applyTheme, type FeedbackWidgetThemeName } from "../widget/theme.js";

export function annotateCaptureOnPage(capture: FeedbackScreenshotCapture, initialAnnotations: readonly ScreenshotAnnotation[] = [], signal?: AbortSignal, theme?: FeedbackWidgetThemeName): Promise<ScreenshotAnnotation[] | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(null);
    const overlay = node("div", { className: "afw-page-annotation" }) as HTMLDivElement;
    applyTheme(overlay, theme);
    const stage = node("div", { className: "afw-page-annotation-stage" }) as HTMLDivElement;
    const image = document.createElement("img");
    const canvas = document.createElement("canvas");
    const toolbar = node("div", { className: "afw-page-annotation-toolbar" });
    const cancel = button("Cancel", "afw-button secondary afw-page-annotation-cancel", () => finish(null));
    const imageUrl = URL.createObjectURL(capture.blob);
    const imageSize = { width: capture.width, height: capture.height };
    let finished = false;
    const displayScale = () => {
      const rect = canvas.getBoundingClientRect();
      return { x: rect.width / imageSize.width, y: rect.height / imageSize.height };
    };
    const annotationCanvas = createAnnotationCanvas({
      canvas,
      tool: "draw",
      annotations: initialAnnotations,
      manipulation: "any-tool",
      afterGesture: "select-result",
      view: {
        point: (event) => eventPointToImagePoint(canvas, imageSize, event),
        hitScale: displayScale,
        projection: () => ({ scaleX: canvas.width / imageSize.width, scaleY: canvas.height / imageSize.height, offsetX: 0, offsetY: 0, handleScaleX: 1, handleScaleY: 1 }),
        motion: "mapped",
        textEditor: { parent: stage, imageSize: () => imageSize },
      },
      onToolChange: () => refreshTools(),
    });
    const onAbort = () => finish(null);
    const onResize = () => {
      resizeCanvas();
      annotationCanvas.refresh();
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
    image.addEventListener("load", onResize);
    renderToolbar();

    window.addEventListener("resize", onResize);
    function renderToolbar() {
      toolbar.replaceChildren(
        toolButton("Select", cursorIcon(), "select"),
        toolButton("Draw", pencilIcon(), "draw"),
        toolButton("Circle", circleIcon(), "circle"),
        toolButton("Rectangle", rectangleIcon(), "rectangle"),
        toolButton("Arrow", arrowIcon(), "arrow"),
        toolButton("Text", textIcon(), "text"),
        iconButton("Undo", undoIcon(), () => annotationCanvas.undo()),
        iconTextButton("Save", checkIcon(), "afw-button afw-page-annotation-save", () => finish([...annotationCanvas.annotations()])),
      );
      refreshTools();
    }

    function toolButton(label: string, icon: SVGSVGElement, tool: AnnotationTool) {
      const element = iconButton(label, icon, () => annotationCanvas.setTool(tool));
      element.dataset.annotationTool = tool;
      return element;
    }

    // Tool buttons are restyled in place: rebuilding them while one is being pressed would swallow that click.
    function refreshTools() {
      const active = annotationCanvas.tool();
      toolbar.querySelectorAll<HTMLButtonElement>("[data-annotation-tool]").forEach((element) => {
        element.className = element.dataset.annotationTool === active ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
      });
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
      if ((event.key === "Delete" || event.key === "Backspace") && annotationCanvas.deleteSelected()) event.preventDefault();
    }

    function finish(annotations: ScreenshotAnnotation[] | null) {
      if (finished) return;
      finished = true;
      annotationCanvas.destroy();
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      signal?.removeEventListener("abort", onAbort);
      URL.revokeObjectURL(imageUrl);
      overlay.remove();
      resolve(annotations);
    }
  });
}
