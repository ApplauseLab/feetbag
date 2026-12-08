import { describe, expect, it } from "bun:test";
import { installRecordingHarness } from "./harness/recording";
import { activeTool, annotationEditor, dispatchPointer, installScrollFrameHarness, pointerDrag, recordingAnnotationSnapshot, recordingCanvas, recordingCanvasCalls } from "./harness/canvas";
import { clickButton, hasButton, openRecording } from "./harness/widget";
import { mountFeedbackWidget } from "../src/index";

describe("widget recording selection", () => {
  it("renders four recording selection handles and previews moves through the exact unsampled commit", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 401);
    clickButton("Select");
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 402);
    calls.reset();
    dispatchPointer(canvas, "pointermove", { x: 65, y: 50 }, 402);
    expect(calls.fillRects.slice(-4).map(({ width, height }) => [width, height])).toEqual(Array(4).fill([10, 10]));
    expect(calls.strokeRects).toContainEqual({ x: 45, y: 30, width: 50, height: 40 });
    dispatchPointer(canvas, "pointerup", { x: 75, y: 55 }, 402);
    expect(calls.strokeRects).toContainEqual({ x: 55, y: 35, width: 50, height: 40 });
    calls.reset();
    clickButton("Undo");
    expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("resizes every recording annotation kind from every anchored corner", async () => {
    const handles = ["nw", "ne", "se", "sw"] as const;
    for (const kind of ["Draw", "Circle", "Rectangle", "Arrow", "Text"] as const) {
      for (const handle of handles) {
        const harness = installRecordingHarness();
        const calls = recordingCanvasCalls();
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
        let widget: ReturnType<typeof mountFeedbackWidget> | undefined;
        try {
          widget = await openRecording();
          const canvas = recordingCanvas();
          clickButton(kind);
          if (kind === "Text") {
            dispatchPointer(canvas, "pointerdown", { x: 40, y: 30 }, 410);
            const editor = annotationEditor();
            editor.value = "Line one\nLine two";
            editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));
          } else if (kind === "Arrow") {
            pointerDrag(canvas, { x: 100, y: 70 }, [{ x: 40, y: 30 }], { x: 40, y: 30 }, 410);
          } else {
            pointerDrag(canvas, { x: 40, y: 30 }, [{ x: 70, y: 50 }, { x: 100, y: 70 }], { x: 100, y: 70 }, 410);
          }
          clickButton("Select");
          dispatchPointer(canvas, "pointerdown", { x: 60, y: 45 }, 411);
          dispatchPointer(canvas, "pointerup", { x: 60, y: 45 }, 411);
          calls.reset();
          window.dispatchEvent(new Event("resize"));
          const before = recordingAnnotationSnapshot(calls, kind);
          const start = handle === "nw" ? { x: before.bounds.x, y: before.bounds.y }
            : handle === "ne" ? { x: before.bounds.x + before.bounds.width, y: before.bounds.y }
              : handle === "se" ? { x: before.bounds.x + before.bounds.width, y: before.bounds.y + before.bounds.height }
                : { x: before.bounds.x, y: before.bounds.y + before.bounds.height };
          const delta = { x: handle.includes("w") ? -20 : 20, y: handle.includes("n") ? -15 : 15 };
          dispatchPointer(canvas, "pointerdown", start, 412);
          calls.reset();
          dispatchPointer(canvas, "pointermove", { x: start.x + delta.x, y: start.y + delta.y }, 412);
          const preview = recordingAnnotationSnapshot(calls, kind);
          calls.reset();
          dispatchPointer(canvas, "pointerup", { x: start.x + delta.x, y: start.y + delta.y }, 412);
          const committed = recordingAnnotationSnapshot(calls, kind);
          expect(committed).toEqual(preview);
          expect(handle.includes("w") ? committed.bounds.x + committed.bounds.width : committed.bounds.x)
            .toBeCloseTo(handle.includes("w") ? before.bounds.x + before.bounds.width : before.bounds.x, 8);
          expect(handle.includes("n") ? committed.bounds.y + committed.bounds.height : committed.bounds.y)
            .toBeCloseTo(handle.includes("n") ? before.bounds.y + before.bounds.height : before.bounds.y, 8);
          if (kind !== "Text") {
            expect(committed.bounds.width).toBeCloseTo(before.bounds.width + 20, 8);
            expect(committed.bounds.height).toBeCloseTo(before.bounds.height + 15, 8);
          } else {
            expect(committed.bounds.width).toBeGreaterThan(before.bounds.width);
            expect(committed.bounds.height).toBeGreaterThan(before.bounds.height);
          }
          if (kind === "Arrow") {
            expect(committed.start.x).toBeGreaterThan(committed.end.x);
            expect(committed.start.y).toBeGreaterThan(committed.end.y);
          }
          calls.reset();
          clickButton("Undo");
          dispatchPointer(canvas, "pointerdown", { x: 60, y: 45 }, 413);
          calls.reset();
          dispatchPointer(canvas, "pointerup", { x: 60, y: 45 }, 413);
          expect(recordingAnnotationSnapshot(calls, kind)).toEqual(before);
          calls.reset();
          clickButton("Undo");
          expect(calls.hasAnnotationRender()).toBe(false);
        } finally {
          widget?.unmount();
          HTMLCanvasElement.prototype.getContext = originalGetContext;
          harness.restore();
        }
      }
    }
  });

  it("edits, cancels, deletes, restores, and keyboard-deletes recording text in Select mode", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Text");
    dispatchPointer(canvas, "pointerdown", { x: 40, y: 50 }, 421);
    let editor = annotationEditor();
    editor.value = "Original\ntext";
    editor.blur();
    clickButton("Select");
    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 45, clientY: 55 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Original\ntext");
    expect(editor.style.top).toBe("50px");
    scroll.set(0, 20);
    scroll.flush();
    expect(editor.style.top).toBe("30px");
    scroll.set(0, 0);
    scroll.flush();
    editor.value = "Changed";
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    expect(activeTool("Select")).toBe(true);
    expect(calls.text.at(-1)?.text).toBe("text");
    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 45, clientY: 55 }));
    editor = annotationEditor();
    editor.value = " \n ";
    editor.blur();
    calls.reset();
    clickButton("Undo");
    expect(calls.text.map((call) => call.text)).toContain("Original");
    dispatchPointer(canvas, "pointerdown", { x: 45, y: 55 }, 422);
    dispatchPointer(canvas, "pointerup", { x: 45, y: 55 }, 422);
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Delete" }));
    calls.reset();
    clickButton("Undo");
    expect(calls.text.map((call) => call.text)).toContain("Original");
    document.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    expect(hasButton("Stop recording")).toBe(true);
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });
});
