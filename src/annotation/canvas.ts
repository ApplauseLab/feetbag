import type { ScreenshotAnnotation } from "../types";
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

type Point = { readonly x: number; readonly y: number };
type TextAnnotation = Extract<ScreenshotAnnotation, { kind: "text" }>;

/** `navigate` leaves pointer input to whatever is underneath the canvas. */
export type AnnotationTool = "navigate" | "select" | "draw" | "circle" | "rectangle" | "arrow" | "text";

export type AnnotationToolChange =
  | { readonly reason: "tool" | "gesture" | "text-cancel" }
  | { readonly reason: "text-commit"; readonly trigger: "blur" | "shortcut"; readonly nextFocus: EventTarget | null };

/** The annotations being edited together with the history that undo walks back through. */
export interface AnnotationDocument {
  readonly annotations: ScreenshotAnnotation[];
  readonly undoStack: ScreenshotAnnotation[][];
}

/** How annotation space relates to the canvas the annotations are edited on. */
export interface AnnotationCanvasView {
  /** Maps a pointer event to annotation space. */
  readonly point: (event: MouseEvent) => Point;
  /** Display pixels per annotation unit, so hit tolerances stay constant on screen. */
  readonly hitScale: () => Point;
  /** How annotation space is drawn onto the canvas bitmap. */
  readonly projection: () => {
    readonly scaleX: number;
    readonly scaleY: number;
    readonly offsetX: number;
    readonly offsetY: number;
    readonly handleScaleX: number;
    readonly handleScaleY: number;
  };
  /**
   * `mapped` reads every position from the pointer. `client-delta` measures movement on screen instead,
   * so a view that scrolls underneath an active gesture does not drag the annotation with it.
   */
  readonly motion: "mapped" | "client-delta";
  readonly textEditor: {
    readonly parent: HTMLElement;
    readonly imageSize: () => { readonly width: number; readonly height: number };
    readonly position?: (point: Point) => Point;
  };
}

export interface AnnotationCanvasOptions {
  readonly canvas: HTMLCanvasElement;
  readonly view: AnnotationCanvasView;
  readonly tool: AnnotationTool;
  readonly annotations?: ScreenshotAnnotation[];
  /** Whether existing annotations can be picked up with any tool or only with the select tool. */
  readonly manipulation: "any-tool" | "select-tool";
  /** Whether a finished gesture selects its result and returns to the select tool, or keeps the tool for the next one. */
  readonly afterGesture: "select-result" | "keep-tool";
  readonly onToolChange: (tool: AnnotationTool, change: AnnotationToolChange) => void;
}

export interface AnnotationCanvas {
  readonly annotations: () => ScreenshotAnnotation[];
  readonly tool: () => AnnotationTool;
  readonly setTool: (tool: AnnotationTool) => void;
  readonly undo: () => void;
  /** Removes the selected annotation. Returns false when nothing is selected. */
  readonly deleteSelected: () => boolean;
  /** Abandons the active gesture and selection. Returns false when there was neither. */
  readonly clearSelection: () => boolean;
  /** Replaces what is being edited, abandoning any gesture in progress, and returns what was there. */
  readonly swap: (next: AnnotationDocument) => AnnotationDocument;
  /** Redraws after the view changed size or position. */
  readonly refresh: () => void;
  readonly destroy: () => void;
}

interface Sample {
  readonly point: Point;
  readonly client: Point;
}

type Drag =
  | { readonly action: "draw"; readonly pointerId: number; readonly last: Sample; readonly points: Point[] }
  | { readonly action: "box"; readonly pointerId: number; readonly kind: "circle" | "rectangle" | "arrow"; readonly start: Point; readonly last: Sample }
  | { readonly action: "move" | "resize"; readonly pointerId: number; readonly id: string; readonly handle?: ResizeHandle; readonly start: Sample; readonly last: Sample; readonly annotations: ScreenshotAnnotation[] };

export function createAnnotationCanvas(options: AnnotationCanvasOptions): AnnotationCanvas {
  const { canvas, view } = options;
  let annotations = options.annotations ?? [];
  let undoStack: ScreenshotAnnotation[][] = [];
  let tool = options.tool;
  let selectedId: string | null = null;
  let drag: Drag | null = null;
  let activeTextEditor: (InlineTextEditor & { readonly annotationId: string | null }) | null = null;
  let destroyed = false;

  canvas.addEventListener("dblclick", (event) => {
    if (!manipulates() || activeTextEditor) return;
    const scale = view.hitScale();
    const hit = findAnnotationAtPoint(annotations, view.point(event), scale.x, scale.y);
    if (!hit || hit.kind !== "text") return;
    event.preventDefault();
    startTextEditor({ x: hit.x, y: hit.y }, hit);
  });

  canvas.addEventListener("pointerdown", (event) => {
    if (event.isPrimary === false || event.button !== 0 || drag) return;
    const sample = sampleOf(event);
    if (manipulates()) {
      const scale = view.hitScale();
      const selected = annotations.find((annotation) => annotation.id === selectedId);
      const handle = selected && resizeHandleAtPoint(selected, sample.point, scale.x, scale.y);
      if (selected && handle) {
        drag = { action: "resize", pointerId: event.pointerId, id: selected.id, handle, start: sample, last: sample, annotations };
      } else {
        const hit = findAnnotationAtPoint(annotations, sample.point, scale.x, scale.y);
        selectedId = hit?.id ?? null;
        if (hit) drag = { action: "move", pointerId: event.pointerId, id: hit.id, start: sample, last: sample, annotations };
      }
      if (drag || tool === "select") {
        if (drag) canvas.setPointerCapture(event.pointerId);
        render();
        return;
      }
    }
    if (tool === "text") {
      if (!activeTextEditor) {
        event.preventDefault();
        startTextEditor(sample.point);
      }
      return;
    }
    if (tool === "draw") drag = { action: "draw", pointerId: event.pointerId, last: sample, points: [sample.point] };
    if (tool === "circle" || tool === "rectangle" || tool === "arrow") drag = { action: "box", pointerId: event.pointerId, kind: tool, start: sample.point, last: sample };
    if (drag) canvas.setPointerCapture(event.pointerId);
    render();
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const last = sampleOf(event);
    drag = drag.action === "draw" ? { ...drag, last, points: [...drag.points, last.point] } : { ...drag, last };
    render();
  });

  canvas.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const completed = drag;
    const release = sampleOf(event);
    drag = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (completed.action === "move" || completed.action === "resize") {
      const original = completed.annotations.find((annotation) => annotation.id === completed.id);
      const intended = Math.hypot(release.client.x - completed.start.client.x, release.client.y - completed.start.client.y) >= 4;
      if (original && intended) {
        const transformed = transform(completed, original, release);
        pushUndo();
        annotations = completed.annotations.map((annotation) => annotation.id === completed.id ? transformed : annotation);
      }
    } else {
      const end = view.motion === "mapped" ? release.point : pointWithClientDelta(completed.last.point, completed.last.client, release.client);
      if (completed.action === "draw") {
        const points = view.motion === "mapped" || samePoint(completed.last.point, end) ? completed.points : [...completed.points, end];
        if (points.length > 1) commit({ id: annotationId(), kind: "draw", points });
      }
      if (completed.action === "box") {
        const annotation = boxAnnotation(completed.kind, completed.start, end);
        if (annotation) commit(annotation);
      }
    }
    finishGesture();
  });

  canvas.addEventListener("pointercancel", abandonGesture);
  canvas.addEventListener("lostpointercapture", abandonGesture);

  function manipulates() {
    return tool === "select" || options.manipulation === "any-tool";
  }

  function sampleOf(event: PointerEvent): Sample {
    return { point: view.point(event), client: eventClientPoint(event) };
  }

  function transform(manipulation: Extract<Drag, { action: "move" | "resize" }>, original: ScreenshotAnnotation, to: Sample) {
    const from = manipulation.start;
    const dx = view.motion === "mapped" ? to.point.x - from.point.x : to.client.x - from.client.x;
    const dy = view.motion === "mapped" ? to.point.y - from.point.y : to.client.y - from.client.y;
    return manipulation.action === "move" ? moveAnnotation(original, dx, dy) : resizeAnnotationFromHandle(original, manipulation.handle!, dx, dy);
  }

  function commit(annotation: ScreenshotAnnotation) {
    pushUndo();
    annotations = [...annotations, annotation];
    if (options.afterGesture === "select-result") selectedId = annotation.id;
  }

  function finishGesture() {
    if (options.afterGesture === "select-result") changeTool("select", { reason: "gesture" });
    render();
  }

  function abandonGesture(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    releaseDrag();
    finishGesture();
  }

  function releaseDrag() {
    if (!drag) return false;
    const pointerId = drag.pointerId;
    drag = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    return true;
  }

  function changeTool(next: AnnotationTool, change: AnnotationToolChange) {
    tool = next;
    options.onToolChange(tool, change);
  }

  function pushUndo() {
    undoStack = [...undoStack, annotations];
  }

  function startTextEditor(point: Point, existing?: TextAnnotation) {
    if (activeTextEditor) return;
    selectedId = existing?.id ?? null;
    render();
    const position = view.textEditor.position;
    const returnsToSelect = Boolean(existing) || options.afterGesture === "select-result";
    const editor = createInlineTextEditor({
      parent: view.textEditor.parent,
      canvas,
      imageSize: view.textEditor.imageSize,
      x: point.x,
      y: point.y,
      position: position && (() => position(point)),
      fontSize: existing?.fontSize ?? TEXT_BASE_FONT_SIZE,
      value: existing?.text ?? "",
      onCommit: (value, trigger, nextFocus) => {
        activeTextEditor = null;
        if (returnsToSelect) changeTool("select", { reason: "text-commit", trigger, nextFocus });
        if (existing) {
          const empty = !value.trim();
          if (!empty && value === existing.text) return render();
          pushUndo();
          if (empty) {
            annotations = annotations.filter((annotation) => annotation.id !== existing.id);
            selectedId = null;
          } else {
            const geometry = textAnnotationGeometry(value, existing.fontSize);
            annotations = annotations.map((annotation) => annotation.id === existing.id ? { ...existing, text: value, ...geometry } : annotation);
          }
        } else if (value.trim()) {
          const geometry = textAnnotationGeometry(value, TEXT_BASE_FONT_SIZE);
          commit({ id: annotationId(), kind: "text", x: point.x, y: point.y, text: value, ...geometry, fontSize: TEXT_BASE_FONT_SIZE });
        }
        render();
      },
      onCancel: () => {
        activeTextEditor = null;
        if (returnsToSelect) changeTool("select", { reason: "text-cancel" });
        render();
      },
    });
    activeTextEditor = Object.assign(editor, { annotationId: existing?.id ?? null });
    render();
  }

  function render() {
    if (destroyed) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const { scaleX, scaleY, offsetX, offsetY, handleScaleX, handleScaleY } = view.projection();
    const draw = (annotation: ScreenshotAnnotation) => renderAnnotation(ctx, offsetAnnotation(annotation, offsetX, offsetY), scaleX, scaleY);
    const manipulation = drag?.action === "move" || drag?.action === "resize" ? drag : null;
    const original = manipulation?.annotations.find((annotation) => annotation.id === manipulation.id);
    const preview = manipulation && original ? transform(manipulation, original, manipulation.last) : null;
    for (const annotation of annotations) {
      if (annotation.id !== activeTextEditor?.annotationId) draw(annotation.id === preview?.id ? preview : annotation);
    }
    if (drag?.action === "draw") draw({ id: "preview", kind: "draw", points: drag.points });
    if (drag?.action === "box") {
      const box = boxAnnotation(drag.kind, drag.start, drag.last.point, "preview");
      if (box) draw(box);
    }
    const selected = preview ?? annotations.find((annotation) => annotation.id === selectedId);
    if (selected && selected.id !== activeTextEditor?.annotationId) {
      renderSelection(ctx, offsetAnnotation(selected, offsetX, offsetY), scaleX, scaleY, handleScaleX, handleScaleY);
    }
  }

  return {
    annotations: () => annotations,
    tool: () => tool,
    setTool: (next) => {
      releaseDrag();
      if (options.manipulation === "select-tool" && tool === "select" && next !== "select") selectedId = null;
      changeTool(next, { reason: "tool" });
      render();
    },
    undo: () => {
      const previous = undoStack.at(-1);
      if (!previous) return;
      undoStack = undoStack.slice(0, -1);
      annotations = previous;
      selectedId = null;
      render();
    },
    deleteSelected: () => {
      if (!selectedId) return false;
      releaseDrag();
      pushUndo();
      annotations = annotations.filter((annotation) => annotation.id !== selectedId);
      selectedId = null;
      render();
      return true;
    },
    clearSelection: () => {
      if (!drag && !selectedId) return false;
      releaseDrag();
      selectedId = null;
      render();
      return true;
    },
    swap: (next) => {
      const previous = { annotations, undoStack };
      releaseDrag();
      activeTextEditor?.destroy();
      activeTextEditor = null;
      selectedId = null;
      ({ annotations, undoStack } = next);
      render();
      return previous;
    },
    refresh: () => {
      activeTextEditor?.reposition();
      render();
    },
    destroy: () => {
      destroyed = true;
      activeTextEditor?.destroy();
      activeTextEditor = null;
    },
  };
}
