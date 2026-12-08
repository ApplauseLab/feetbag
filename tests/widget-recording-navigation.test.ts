import { describe, expect, it } from "bun:test";
import { installRecordingHarness } from "./harness/recording";
import { annotationEditor, dispatchPointer, pointerDrag, recordingCanvas, recordingCanvasCalls } from "./harness/canvas";
import { clickButton, hasButton, openRecording } from "./harness/widget";
import { waitUntil } from "./harness/wait";

describe("widget recording navigation", () => {
  it("scopes recording annotations and Undo to routes across SPA links, replacement, Back/Forward, and hashes", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    window.history.replaceState(null, "", "/products");
    const setTraversalUrl = window.history.replaceState.bind(window.history);
    const widget = await openRecording();
    try {
      const canvas = recordingCanvas();
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 701);
      clickButton("Navigate");
      const link = document.createElement("a");
      link.href = "/cake-requests";
      link.addEventListener("click", (event) => {
        event.preventDefault();
        window.history.pushState(null, "", link.href);
      });
      document.body.append(link);
      calls.reset();
      let clears = calls.clearCount;
      link.click();
      expect(calls.clearCount).toBeGreaterThan(clears);
      expect(calls.hasAnnotationRender()).toBe(false);
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      clickButton("Circle");
      pointerDrag(canvas, { x: 120, y: 100 }, [{ x: 180, y: 140 }], { x: 180, y: 140 }, 702);

      // Deliver the URL + popstate contract; real Back/Forward is checked in the browser.
      setTraversalUrl(null, "", "/products");
      calls.reset();
      window.dispatchEvent(new Event("popstate"));
      expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });
      expect(calls.ellipses).toEqual([]);
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      setTraversalUrl(null, "", "/cake-requests");
      calls.reset();
      window.dispatchEvent(new Event("popstate"));
      expect(calls.ellipses).toContainEqual({ x: 150, y: 120, radiusX: 30, radiusY: 20 });
      expect(calls.strokeRects).toEqual([]);

      calls.reset();
      clears = calls.clearCount;
      window.history.replaceState(null, "", "/cake-requests?view=board");
      expect(calls.clearCount).toBeGreaterThan(clears);
      expect(calls.hasAnnotationRender()).toBe(false);
      window.history.replaceState(null, "", "/cake-requests");
      expect(calls.ellipses.length).toBeGreaterThan(0);
      calls.reset();
      clears = calls.clearCount;
      window.location.hash = "#/details";
      window.dispatchEvent(new Event("hashchange"));
      expect(calls.clearCount).toBeGreaterThan(clears);
      expect(calls.hasAnnotationRender()).toBe(false);
      window.location.hash = "";
      window.dispatchEvent(new Event("hashchange"));
      expect(calls.ellipses.length).toBeGreaterThan(0);
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      expect(harness.recorders).toHaveLength(1);
      expect(harness.recorders[0]!.state).toBe("recording");
      expect(harness.recorders[0]!.stopCalls).toBe(0);
      expect(hasButton("Stop recording")).toBe(true);
    } finally {
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("cancels unfinished recording gestures, editors, and selections on route changes", async () => {
    for (const action of ["draw", "box", "move", "resize", "text", "edit"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      window.history.replaceState(null, "", "/products");
      const widget = await openRecording();
      try {
        const canvas = recordingCanvas();
        if (action === "edit") {
          clickButton("Text");
          dispatchPointer(canvas, "pointerdown", { x: 30, y: 20 }, 710);
          annotationEditor().value = "Original";
          annotationEditor().blur();
          clickButton("Select");
          canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 40, clientY: 30 }));
          annotationEditor().value = "Uncommitted";
        } else if (action === "text") {
          clickButton("Text");
          dispatchPointer(canvas, "pointerdown", { x: 30, y: 20 }, 710);
          annotationEditor().value = "Uncommitted";
        } else {
          if (action === "move" || action === "resize") {
            clickButton("Rectangle");
            pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 710);
            clickButton("Select");
            dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 711);
            dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 711);
          } else clickButton(action === "draw" ? "Draw" : "Rectangle");
          dispatchPointer(canvas, "pointerdown", action === "resize" ? { x: 30, y: 20 } : { x: 50, y: 40 }, 712);
          dispatchPointer(canvas, "pointermove", { x: 100, y: 90 }, 712);
        }
        const editor = document.querySelector(".afw-inline-text-editor");
        calls.reset();
        const clears = calls.clearCount;
        window.history.pushState(null, "", "/cake-requests");
        expect(calls.clearCount).toBeGreaterThan(clears);
        expect(calls.hasAnnotationRender()).toBe(false);
        expect(canvas.hasPointerCapture(712)).toBe(false);
        expect(editor?.isConnected ?? false).toBe(false);
        dispatchPointer(canvas, "pointerup", { x: 140, y: 130 }, 712);
        calls.reset();
        window.history.pushState(null, "", "/products");
        expect(calls.fillRects).toEqual([]);
        if (action === "edit") expect(calls.text.map((call) => call.text)).toEqual(["Original"]);
        else if (action === "move" || action === "resize") expect(calls.strokeRects).toEqual([{ x: 30, y: 20, width: 50, height: 40 }]);
        else expect(calls.hasAnnotationRender()).toBe(false);
      } finally {
        widget.unmount();
        HTMLCanvasElement.prototype.getContext = originalGetContext;
        harness.restore();
      }
    }
  });

  it("leaves same-route edits intact and cleans recording navigation hooks on stop and unmount", async () => {
    const originalPush = window.history.pushState;
    const originalReplace = window.history.replaceState;
    const harness = installRecordingHarness();
    const widget = await openRecording();
    try {
      clickButton("Text");
      dispatchPointer(recordingCanvas(), "pointerdown", { x: 30, y: 20 }, 720);
      const editor = annotationEditor();
      editor.value = "Still editing";
      window.history.replaceState({ hostState: true }, "", window.location.href);
      window.history.pushState(null, "", window.location.href);
      expect(editor.isConnected).toBe(true);
      expect(editor.value).toBe("Still editing");
      clickButton("Stop recording");
      expect(window.history.pushState).toBe(originalPush);
      expect(window.history.replaceState).toBe(originalReplace);
      clickButton("Add recording");
      await waitUntil(() => hasButton("Stop recording"));
      widget.unmount();
      expect(window.history.pushState).toBe(originalPush);
      expect(window.history.replaceState).toBe(originalReplace);
    } finally {
      widget.unmount();
      harness.restore();
    }
  });
});
