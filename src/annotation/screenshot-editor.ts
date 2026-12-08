import type { FeedbackScreenshotCapture, ScreenshotAnnotation } from "../types";
import { button, iconButton, iconTextButton, node } from "../widget/dom";
import { arrowIcon, checkIcon, circleIcon, cursorIcon, pencilIcon, rectangleIcon, textIcon, undoIcon } from "../widget/icons";
import { createAnnotationCanvas, type AnnotationTool } from "./canvas";
import { eventPointToImagePoint } from "./render";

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
    const imageSize = { width: capture.width, height: capture.height };
    let toolbarPressActive = false;
    let toolbarRefreshPending = false;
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
      onToolChange: (_tool, change) => {
        // Rebuilding the toolbar while one of its buttons is being pressed would swallow that click.
        toolbarRefreshPending = change.reason === "text-commit" && change.trigger === "blur" && (toolbarPressActive || change.nextFocus instanceof Node && toolbar.contains(change.nextFocus));
        if (!toolbarRefreshPending) renderToolbar();
      },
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
        iconButton("Undo", undoIcon(), () => annotationCanvas.undo()),
        iconTextButton("Save", checkIcon(), "afw-button afw-page-annotation-save", () => finish(annotationCanvas.annotations())),
      );
    }

    function toolButton(label: string, icon: SVGSVGElement, tool: AnnotationTool) {
      const element = iconButton(label, icon, () => annotationCanvas.setTool(tool));
      element.className = annotationCanvas.tool() === tool ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
      return element;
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
