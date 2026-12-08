import { describe, expect, it } from "bun:test";
import { createAnnotationCanvas, type AnnotationCanvasOptions, type AnnotationTool } from "../src/annotation/canvas";
import type { ScreenshotAnnotation } from "../src/index";

const rectangle: ScreenshotAnnotation = { id: "rectangle", kind: "rectangle", x: 100, y: 100, width: 80, height: 40 };
const note: ScreenshotAnnotation = { id: "note", kind: "text", x: 300, y: 300, text: "Before", width: 80, height: 32, fontSize: 18 };

describe("annotation canvas", () => {
  describe("editing a still image", () => {
    it("turns a drag into a shape, selects it, and returns to the select tool", () => {
      const editor = imageEditor({ tool: "rectangle" });

      drag(editor.canvas, { x: 10, y: 10 }, { x: 60, y: 40 });

      expect(shapes(editor)).toEqual([{ kind: "rectangle", x: 20, y: 20, width: 100, height: 60 }]);
      expect(editor.annotations.tool()).toBe("select");
      expect(editor.toolChanges).toEqual(["select"]);
      expect(editor.annotations.deleteSelected()).toBe(true);
      expect(editor.annotations.annotations()).toEqual([]);
    });

    it("ignores a gesture too small to be a shape but still leaves the drawing tool", () => {
      const editor = imageEditor({ tool: "circle" });

      drag(editor.canvas, { x: 10, y: 10 }, { x: 12, y: 12 });

      expect(editor.annotations.annotations()).toEqual([]);
      expect(editor.annotations.tool()).toBe("select");
    });

    it("moves an existing annotation with any tool, measured in image pixels", () => {
      const editor = imageEditor({ tool: "draw", annotations: [rectangle] });

      drag(editor.canvas, { x: 60, y: 60 }, { x: 70, y: 65 });

      expect(editor.annotations.annotations()).toEqual([{ ...rectangle, x: 120, y: 110 }]);
    });

    it("resizes the selected annotation from its corner handle", () => {
      const editor = imageEditor({ tool: "select", annotations: [rectangle] });
      click(editor.canvas, { x: 60, y: 60 });

      drag(editor.canvas, { x: 90, y: 70 }, { x: 100, y: 80 });

      expect(editor.annotations.annotations()).toEqual([{ ...rectangle, width: 100, height: 60 }]);
    });

    it("treats a press without real movement as a selection, not a move", () => {
      const editor = imageEditor({ tool: "select", annotations: [rectangle] });

      drag(editor.canvas, { x: 60, y: 60 }, { x: 61, y: 61 });

      expect(editor.annotations.annotations()).toEqual([rectangle]);
      expect(editor.annotations.deleteSelected()).toBe(true);
    });

    it("undoes each change in turn and stops at the initial annotations", () => {
      const editor = imageEditor({ tool: "arrow", annotations: [rectangle] });
      drag(editor.canvas, { x: 150, y: 150 }, { x: 190, y: 150 });
      drag(editor.canvas, { x: 60, y: 60 }, { x: 70, y: 60 });
      expect(editor.annotations.annotations()).toHaveLength(2);

      editor.annotations.undo();
      expect(editor.annotations.annotations()[0]).toEqual(rectangle);
      editor.annotations.undo();
      editor.annotations.undo();

      expect(editor.annotations.annotations()).toEqual([rectangle]);
    });

    it("abandons a cancelled gesture without adding anything", () => {
      const editor = imageEditor({ tool: "draw" });
      pointer(editor.canvas, "pointerdown", { x: 10, y: 10 });
      pointer(editor.canvas, "pointermove", { x: 40, y: 40 });

      pointer(editor.canvas, "pointercancel", { x: 40, y: 40 });
      pointer(editor.canvas, "pointerup", { x: 40, y: 40 });

      expect(editor.annotations.annotations()).toEqual([]);
      expect(editor.annotations.tool()).toBe("select");
    });

    it("ends a shape where the pointer is released, even without a final move", () => {
      const editor = imageEditor({ tool: "rectangle" });
      pointer(editor.canvas, "pointerdown", { x: 10, y: 10 });
      pointer(editor.canvas, "pointermove", { x: 30, y: 30 });

      pointer(editor.canvas, "pointerup", { x: 60, y: 40 });

      expect(shapes(editor)).toEqual([{ kind: "rectangle", x: 20, y: 20, width: 100, height: 60 }]);
    });

    it("does not turn a click with the draw tool into a stroke", () => {
      const editor = imageEditor({ tool: "draw" });

      click(editor.canvas, { x: 40, y: 40 });

      expect(editor.annotations.annotations()).toEqual([]);
    });

    it("measures the click-versus-drag threshold on screen, not in image pixels", () => {
      const editor = imageEditor({ tool: "select", annotations: [rectangle] });

      drag(editor.canvas, { x: 60, y: 60 }, { x: 63, y: 60 });

      expect(editor.annotations.annotations()).toEqual([rectangle]);
    });

    it("keeps the selection when another tool is picked, and drops it on a click elsewhere", () => {
      const editor = imageEditor({ tool: "select", annotations: [rectangle, note] });
      click(editor.canvas, { x: 60, y: 60 });
      editor.annotations.setTool("draw");
      expect(editor.annotations.deleteSelected()).toBe(true);

      click(editor.canvas, { x: 160, y: 155 });
      click(editor.canvas, { x: 20, y: 20 });

      expect(editor.annotations.deleteSelected()).toBe(false);
      expect(editor.annotations.annotations()).toEqual([note]);
    });

    it("leaves history alone when text is committed unchanged", () => {
      const editor = imageEditor({ tool: "rectangle", annotations: [note] });
      drag(editor.canvas, { x: 10, y: 10 }, { x: 60, y: 40 });
      editor.canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 160, clientY: 155 }));

      editor.parent.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));
      editor.annotations.undo();

      expect(editor.annotations.annotations()).toEqual([note]);
    });

    it("clears the selection on undo", () => {
      const editor = imageEditor({ tool: "rectangle", annotations: [rectangle] });
      drag(editor.canvas, { x: 150, y: 100 }, { x: 190, y: 140 });
      click(editor.canvas, { x: 60, y: 60 });

      editor.annotations.undo();

      expect(editor.annotations.deleteSelected()).toBe(false);
      expect(editor.annotations.annotations()).toEqual([rectangle]);
    });

    it("abandons a move when the shape is deleted or undone mid-drag", () => {
      const editor = imageEditor({ tool: "draw", annotations: [rectangle] });
      pointer(editor.canvas, "pointerdown", { x: 60, y: 60 });
      pointer(editor.canvas, "pointermove", { x: 80, y: 80 });

      expect(editor.annotations.deleteSelected()).toBe(true);
      pointer(editor.canvas, "pointerup", { x: 80, y: 80 });

      expect(editor.annotations.annotations()).toEqual([]);
      expect(editor.annotations.tool()).toBe("select");
      editor.annotations.undo();
      expect(editor.annotations.annotations()).toEqual([rectangle]);
    });

    it("opens only text annotations for editing on double click", () => {
      const editor = imageEditor({ tool: "select", annotations: [rectangle] });

      editor.canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 60, clientY: 60 }));

      expect(editor.parent.querySelector("textarea")).toBeNull();
    });

    it("keeps the chosen tool when a selection is deleted outside a gesture", () => {
      const editor = imageEditor({ tool: "select", annotations: [rectangle] });
      click(editor.canvas, { x: 60, y: 60 });
      editor.annotations.setTool("draw");

      expect(editor.annotations.deleteSelected()).toBe(true);

      expect(editor.annotations.tool()).toBe("draw");
    });

    it("draws a pressed annotation unchanged until the pointer moves", () => {
      const stroke: ScreenshotAnnotation = { id: "stroke", kind: "draw", points: [{ x: 100, y: 100 }, { x: 104, y: 200 }] };
      const editor = imageEditor({ tool: "select", annotations: [stroke] });
      const lines = recordLines(editor.canvas);
      click(editor.canvas, { x: 50, y: 75 });

      lines.length = 0;
      pointer(editor.canvas, "pointerdown", { x: 52, y: 100 });
      expect(lines).toEqual([[50, 50], [52, 100]]);

      lines.length = 0;
      pointer(editor.canvas, "pointermove", { x: 60, y: 110 });
      expect(lines).not.toEqual([[50, 50], [52, 100]]);
    });

    it("adds typed text where the canvas was clicked", () => {
      const editor = imageEditor({ tool: "text" });
      click(editor.canvas, { x: 50, y: 40 });
      const input = editor.parent.querySelector("textarea")!;

      input.value = "Looks off";
      input.dispatchEvent(new Event("blur"));

      expect(shapes(editor)).toEqual([expect.objectContaining({ kind: "text", x: 100, y: 80, text: "Looks off", fontSize: 18 })]);
      expect(editor.parent.querySelector("textarea")).toBeNull();
      expect(editor.toolChanges).toEqual(["select"]);
    });

    it("edits text on double click and removes it when the text is emptied", () => {
      const editor = imageEditor({ tool: "draw", annotations: [note] });
      editor.canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 160, clientY: 155 }));
      const input = editor.parent.querySelector("textarea")!;
      expect(input.value).toBe("Before");

      input.value = "  ";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true }));

      expect(editor.annotations.annotations()).toEqual([]);
      editor.annotations.undo();
      expect(editor.annotations.annotations()).toEqual([note]);
    });

    it("discards text when editing is cancelled", () => {
      const editor = imageEditor({ tool: "text" });
      click(editor.canvas, { x: 50, y: 40 });
      const input = editor.parent.querySelector("textarea")!;

      input.value = "Never mind";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));

      expect(editor.annotations.annotations()).toEqual([]);
      expect(editor.toolChanges).toEqual(["select"]);
    });
  });

  describe("annotating a live page", () => {
    it("keeps the drawing tool after a gesture and leaves the result unselected", () => {
      const overlay = pageOverlay({ tool: "rectangle" });

      drag(overlay.canvas, { x: 10, y: 10 }, { x: 60, y: 40 });
      drag(overlay.canvas, { x: 100, y: 100 }, { x: 160, y: 140 });

      expect(shapes(overlay)).toEqual([
        { kind: "rectangle", x: 10, y: 10, width: 50, height: 30 },
        { kind: "rectangle", x: 100, y: 100, width: 60, height: 40 },
      ]);
      expect(overlay.annotations.tool()).toBe("rectangle");
      expect(overlay.toolChanges).toEqual([]);
      expect(overlay.annotations.deleteSelected()).toBe(false);
    });

    it("only picks annotations up with the select tool", () => {
      const overlay = pageOverlay({ tool: "arrow", annotations: [rectangle] });

      drag(overlay.canvas, { x: 120, y: 120 }, { x: 120, y: 220 });
      expect(overlay.annotations.annotations()[0]).toEqual(rectangle);
      expect(shapes(overlay)[1]).toEqual({ kind: "arrow", x: 120, y: 120, width: 0, height: 100 });

      overlay.annotations.setTool("select");
      drag(overlay.canvas, { x: 170, y: 110 }, { x: 190, y: 140 });
      expect(overlay.annotations.annotations()[0]).toEqual({ ...rectangle, x: 120, y: 130 });
    });

    it("does not drag an annotation along when the page scrolls under a held pointer", () => {
      const overlay = pageOverlay({ tool: "select", annotations: [rectangle] });
      pointer(overlay.canvas, "pointerdown", { x: 110, y: 110 });
      pointer(overlay.canvas, "pointermove", { x: 130, y: 110 });

      overlay.scroll.y = 500;
      pointer(overlay.canvas, "pointerup", { x: 130, y: 110 });

      expect(overlay.annotations.annotations()).toEqual([{ ...rectangle, x: 120 }]);
    });

    it("moves from where the drag started even if the annotations changed meanwhile", () => {
      const overlay = pageOverlay({ tool: "rectangle", annotations: [rectangle] });
      drag(overlay.canvas, { x: 300, y: 100 }, { x: 360, y: 140 });
      overlay.annotations.setTool("select");
      pointer(overlay.canvas, "pointerdown", { x: 110, y: 110 });
      pointer(overlay.canvas, "pointermove", { x: 130, y: 110 });

      overlay.annotations.undo();
      pointer(overlay.canvas, "pointerup", { x: 130, y: 110 });

      expect(shapes(overlay)).toEqual([
        { kind: "rectangle", x: 120, y: 100, width: 80, height: 40 },
        { kind: "rectangle", x: 300, y: 100, width: 60, height: 40 },
      ]);
    });

    it("only opens text for editing with the select tool", () => {
      const overlay = pageOverlay({ tool: "draw", annotations: [note] });

      overlay.canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 320, clientY: 310 }));
      expect(overlay.parent.querySelector("textarea")).toBeNull();

      overlay.annotations.setTool("select");
      overlay.canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 320, clientY: 310 }));
      expect(overlay.parent.querySelector("textarea")!.value).toBe("Before");
    });

    it("drops the selection when another tool is picked", () => {
      const overlay = pageOverlay({ tool: "select", annotations: [rectangle] });
      click(overlay.canvas, { x: 110, y: 110 });

      overlay.annotations.setTool("draw");

      expect(overlay.toolChanges).toEqual(["draw"]);
      expect(overlay.annotations.deleteSelected()).toBe(false);
      expect(overlay.annotations.annotations()).toEqual([rectangle]);
    });

    it("keeps new text unselected with the text tool still active", () => {
      const overlay = pageOverlay({ tool: "text" });
      click(overlay.canvas, { x: 50, y: 40 });
      const input = overlay.parent.querySelector("textarea")!;

      input.value = "Here";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true }));

      expect(shapes(overlay)).toEqual([expect.objectContaining({ kind: "text", x: 50, y: 40, text: "Here" })]);
      expect(overlay.annotations.tool()).toBe("text");
      expect(overlay.toolChanges).toEqual([]);
    });

    it("reports whether there was a selection or gesture to clear", () => {
      const overlay = pageOverlay({ tool: "select", annotations: [rectangle] });
      expect(overlay.annotations.clearSelection()).toBe(false);

      click(overlay.canvas, { x: 110, y: 110 });

      expect(overlay.annotations.clearSelection()).toBe(true);
      expect(overlay.annotations.deleteSelected()).toBe(false);
    });

    it("swaps in another set of annotations with its own undo history", () => {
      const overlay = pageOverlay({ tool: "rectangle" });
      drag(overlay.canvas, { x: 10, y: 10 }, { x: 60, y: 40 });
      pointer(overlay.canvas, "pointerdown", { x: 200, y: 200 });

      const first = overlay.annotations.swap({ annotations: [], undoStack: [] });
      pointer(overlay.canvas, "pointerup", { x: 260, y: 260 });
      overlay.annotations.undo();

      expect(first.annotations).toHaveLength(1);
      expect(overlay.annotations.annotations()).toEqual([]);

      overlay.annotations.swap(first);
      overlay.annotations.undo();
      expect(overlay.annotations.annotations()).toEqual([]);
    });
  });

  it("stops drawing once destroyed and closes an open text editor", () => {
    const editor = imageEditor({ tool: "text" });
    click(editor.canvas, { x: 50, y: 40 });
    let draws = 0;
    editor.canvas.getContext = (() => {
      draws += 1;
      return null;
    }) as unknown as HTMLCanvasElement["getContext"];

    editor.annotations.destroy();
    editor.annotations.refresh();

    expect(editor.parent.querySelector("textarea")).toBeNull();
    expect(draws).toBe(0);
  });
});

type Harness = ReturnType<typeof mount>;

/** A 400×300 image shown at half size, edited the way the screenshot editor does. */
function imageEditor(options: Pick<AnnotationCanvasOptions, "tool" | "annotations">) {
  return mount(options, { manipulation: "any-tool", afterGesture: "select-result" }, (canvas, parent) => ({
    point: (event) => ({ x: event.clientX * 2, y: event.clientY * 2 }),
    hitScale: () => ({ x: 0.5, y: 0.5 }),
    projection: () => ({ scaleX: 0.5, scaleY: 0.5, offsetX: 0, offsetY: 0, handleScaleX: 1, handleScaleY: 1 }),
    motion: "mapped",
    textEditor: { parent, imageSize: () => ({ width: 400, height: 300 }) },
  }));
}

/** A viewport-sized canvas over a scrollable page, edited the way the recording overlay does. */
function pageOverlay(options: Pick<AnnotationCanvasOptions, "tool" | "annotations">) {
  const scroll = { x: 0, y: 0 };
  const harness = mount(options, { manipulation: "select-tool", afterGesture: "keep-tool" }, (canvas, parent) => ({
    point: (event) => ({ x: event.clientX + scroll.x, y: event.clientY + scroll.y }),
    hitScale: () => ({ x: 1, y: 1 }),
    projection: () => ({ scaleX: 1, scaleY: 1, offsetX: -scroll.x, offsetY: -scroll.y, handleScaleX: 1, handleScaleY: 1 }),
    motion: "client-delta",
    textEditor: { parent, imageSize: () => ({ width: 200, height: 150 }), position: (point) => ({ x: point.x - scroll.x, y: point.y - scroll.y }) },
  }));
  return { ...harness, scroll };
}

function mount(
  options: Pick<AnnotationCanvasOptions, "tool" | "annotations">,
  policy: Pick<AnnotationCanvasOptions, "manipulation" | "afterGesture">,
  view: (canvas: HTMLCanvasElement, parent: HTMLElement) => AnnotationCanvasOptions["view"],
) {
  const parent = document.createElement("div");
  const canvas = document.createElement("canvas");
  canvas.width = 200;
  canvas.height = 150;
  parent.append(canvas);
  document.body.replaceChildren(parent);
  const toolChanges: AnnotationTool[] = [];
  const annotations = createAnnotationCanvas({
    ...options,
    ...policy,
    canvas,
    view: view(canvas, parent),
    onToolChange: (tool) => void toolChanges.push(tool),
  });
  return { canvas, parent, annotations, toolChanges };
}

function shapes(harness: Harness) {
  return harness.annotations.annotations().map(({ id: _id, ...shape }) => shape);
}

function drag(canvas: HTMLCanvasElement, from: { x: number; y: number }, to: { x: number; y: number }) {
  pointer(canvas, "pointerdown", from);
  pointer(canvas, "pointermove", to);
  pointer(canvas, "pointerup", to);
}

function click(canvas: HTMLCanvasElement, at: { x: number; y: number }) {
  pointer(canvas, "pointerdown", at);
  pointer(canvas, "pointerup", at);
}

function pointer(canvas: HTMLCanvasElement, type: string, point: { x: number; y: number }) {
  canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: point.x, clientY: point.y, pointerId: 3, isPrimary: true, button: 0 }));
}

/** Records where the freehand strokes of each redraw go, in canvas pixels. */
function recordLines(canvas: HTMLCanvasElement) {
  const lines: Array<[number, number]> = [];
  const context = new Proxy({}, {
    get: (_target, property) => property === "moveTo" || property === "lineTo"
      ? (x: number, y: number) => void lines.push([x, y])
      : () => undefined,
    set: () => true,
  });
  canvas.getContext = (() => context) as unknown as HTMLCanvasElement["getContext"];
  return lines;
}
