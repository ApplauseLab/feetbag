import { describe, expect, it } from "bun:test";
import { installRecordingHarness } from "./harness/recording";
import { annotationEditor, dispatchPointer, expectRecordingGesture, installScrollFrameHarness, pointerDrag, recordingCanvas, recordingCanvasCalls, scaledCanvasPoint, scaledRect, setCanvasRect } from "./harness/canvas";
import { clickButton, openRecording } from "./harness/widget";

describe("widget recording coordinates", () => {
  it("pins header and footer recording annotations to independent document positions", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 10, y: 20 }, [{ x: 40, y: 60 }], { x: 40, y: 60 }, 101);
    expect(calls.strokeRects.at(-1)).toEqual({ x: 10, y: 20, width: 30, height: 40 });

    scroll.set(0, 500);
    scroll.flush();
    expect(calls.strokeRects.at(-1)).toEqual({ x: 10, y: -480, width: 30, height: 40 });
    pointerDrag(canvas, { x: 50, y: 100 }, [{ x: 90, y: 150 }], { x: 90, y: 150 }, 102);
    expect(calls.strokeRects.slice(-2)).toEqual([
      { x: 10, y: -480, width: 30, height: 40 },
      { x: 50, y: 100, width: 40, height: 50 },
    ]);

    scroll.set(0, 0);
    scroll.flush();
    expect(calls.strokeRects.slice(-2)).toEqual([
      { x: 10, y: 20, width: 30, height: 40 },
      { x: 50, y: 600, width: 40, height: 50 },
    ]);
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("stores every recording annotation tool in document CSS pixels", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    scroll.set(25, 300);
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();

    clickButton("Draw");
    pointerDrag(canvas, { x: 10, y: 20 }, [{ x: 30, y: 40 }], { x: 30, y: 40 }, 111);
    clickButton("Circle");
    pointerDrag(canvas, { x: 20, y: 30 }, [{ x: 60, y: 70 }], { x: 60, y: 70 }, 112);
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 40 }, [{ x: 80, y: 90 }], { x: 80, y: 90 }, 113);
    clickButton("Arrow");
    pointerDrag(canvas, { x: 40, y: 50 }, [{ x: 90, y: 100 }], { x: 90, y: 100 }, 114);
    clickButton("Text");
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 60 }, 115);
    const editor = annotationEditor();
    editor.value = "Page text";
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));

    calls.reset();
    scroll.set(0, 0);
    scroll.flush();
    expect(calls.moves).toContainEqual({ x: 35, y: 320 });
    expect(calls.lines).toContainEqual({ x: 55, y: 340 });
    expect(calls.ellipses).toContainEqual({ x: 65, y: 350, radiusX: 20, radiusY: 20 });
    expect(calls.strokeRects).toContainEqual({ x: 55, y: 340, width: 50, height: 50 });
    expect(calls.moves).toContainEqual({ x: 65, y: 350 });
    expect(calls.lines).toContainEqual({ x: 115, y: 400 });
    expect(calls.text).toContainEqual({ text: "Page text", x: 83, y: 365 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("keeps box previews and active text editors pinned while scrolling", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 121);
    dispatchPointer(canvas, "pointermove", { x: 70, y: 80 }, 121);
    scroll.set(0, 40);
    scroll.flush();
    expect(calls.strokeRects.at(-1)).toEqual({ x: 20, y: -10, width: 50, height: 50 });
    dispatchPointer(canvas, "pointerup", { x: 70, y: 80 }, 121);

    clickButton("Text");
    dispatchPointer(canvas, "pointerdown", { x: 30, y: 90 }, 122);
    const editor = annotationEditor();
    expect(editor.style.top).toBe("90px");
    scroll.set(0, 75);
    scroll.flush();
    expect(editor.style.left).toBe("30px");
    expect(editor.style.top).toBe("55px");
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("keeps every active recording gesture continuous through scroll, release, resize, and undo", async () => {
    for (const kind of ["Draw", "Circle", "Rectangle", "Arrow", "Text"] as const) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton(kind);

      if (kind === "Text") {
        dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 201);
        const editor = annotationEditor();
        editor.value = "Pinned text";
        expect(editor.style.top).toBe("30px");
        scroll.set(0, 40);
        scroll.flush();
        expect(editor.style.top).toBe("-10px");
        editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));
      } else {
        dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 201);
        dispatchPointer(canvas, "pointermove", { x: 70, y: 80 }, 201);
        expectRecordingGesture(calls, kind, 20, 30, 70, 80);
        scroll.set(0, 40);
        scroll.flush();
        expectRecordingGesture(calls, kind, 20, -10, 70, 40);
        dispatchPointer(canvas, "pointerup", { x: 170, y: 180 }, 201);
        expectRecordingGesture(calls, kind, 20, -10, 170, 140);
      }

      window.dispatchEvent(new Event("resize"));
      if (kind === "Text") expect(calls.text.at(-1)).toEqual({ text: "Pinned text", x: 28, y: -5 });
      else expectRecordingGesture(calls, kind, 20, -10, 170, 140);
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });

  it("uses a distinct freehand release point with document scroll and backing-scale conversion", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    scroll.set(25, 100);
    const widget = await openRecording();
    const canvas = recordingCanvas();
    const rect = { left: 10, top: 20, width: canvas.width / 2, height: canvas.height / 2 };
    setCanvasRect(canvas, rect);
    clickButton("Draw");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 40 }, 331);
    dispatchPointer(canvas, "pointerup", { x: 40, y: 60 }, 331);
    expect(calls.moves.at(-1)).toEqual({ x: 20, y: 40 });
    expect(calls.lines.at(-1)).toEqual({ x: 60, y: 80 });

    calls.reset();
    scroll.set(0, 0);
    scroll.flush();
    expect(calls.moves.at(-1)).toEqual({ x: 70, y: 240 });
    expect(calls.lines.at(-1)).toEqual({ x: 110, y: 280 });

    calls.reset();
    scroll.set(25, 100);
    scroll.flush();
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 70 }, 332);
    dispatchPointer(canvas, "pointermove", { x: 80, y: 100 }, 332);
    calls.reset();
    dispatchPointer(canvas, "pointerup", { x: 80, y: 100 }, 332);
    expect(calls.lines).toHaveLength(2);
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("uses client deltas for quick release, unsampled release movement, and scroll-only release", async () => {
    for (const kind of ["Draw", "Circle", "Rectangle", "Arrow"] as const) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton(kind);

      dispatchPointer(canvas, "pointerdown", { x: 10, y: 20 }, 351);
      dispatchPointer(canvas, "pointerup", { x: 40, y: 60 }, 351);
      expectRecordingGesture(calls, kind, 10, 20, 40, 60);
      clickButton("Undo");

      calls.reset();
      dispatchPointer(canvas, "pointerdown", { x: 10, y: 20 }, 352);
      dispatchPointer(canvas, "pointermove", { x: 30, y: 40 }, 352);
      dispatchPointer(canvas, "pointerup", { x: 50, y: 70 }, 352);
      expectRecordingGesture(calls, kind, 10, 20, 50, 70);
      clickButton("Undo");

      calls.reset();
      dispatchPointer(canvas, "pointerdown", { x: 10, y: 120 }, 353);
      dispatchPointer(canvas, "pointermove", { x: 30, y: 140 }, 353);
      scroll.set(0, 100);
      scroll.flush();
      expectRecordingGesture(calls, kind, 10, 20, 30, 40);
      calls.reset();
      dispatchPointer(canvas, "pointerup", { x: 30, y: 140 }, 353);
      expectRecordingGesture(calls, kind, 10, 20, 30, 40);
      if (kind === "Draw") expect(calls.lines).toHaveLength(1);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });

  it("aligns all recording tools, previews, text, and scroll at 0.5x and 2x backing scales", async () => {
    for (const backingScale of [0.5, 2]) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      scroll.set(25, 300);
      const widget = await openRecording();
      const canvas = recordingCanvas();
      const rect = { left: 11, top: 17, width: canvas.width / backingScale, height: canvas.height / backingScale };
      setCanvasRect(canvas, rect);
      const client = (x: number, y: number) => ({ x: rect.left + x, y: rect.top + y });

      clickButton("Draw");
      pointerDrag(canvas, client(10, 20), [client(30, 40)], client(30, 40), 211);
      clickButton("Circle");
      pointerDrag(canvas, client(20, 30), [client(60, 70)], client(160, 170), 212);
      clickButton("Rectangle");
      dispatchPointer(canvas, "pointerdown", client(30, 40), 213);
      dispatchPointer(canvas, "pointermove", client(80, 90), 213);
      expect(calls.strokeRects.at(-1)).toEqual(scaledRect({ x: 30, y: 40, width: 50, height: 50 }, backingScale));
      dispatchPointer(canvas, "pointerup", client(180, 190), 213);
      clickButton("Arrow");
      pointerDrag(canvas, client(40, 50), [client(90, 100)], client(190, 200), 214);
      clickButton("Text");
      dispatchPointer(canvas, "pointerdown", client(50, 60), 215);
      const editor = annotationEditor();
      expect(editor.style.left).toBe(`${rect.left + 50}px`);
      expect(editor.style.top).toBe(`${rect.top + 60}px`);
      editor.value = "Scaled text";
      editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));

      calls.reset();
      scroll.set(0, 0);
      scroll.flush();
      expect(calls.moves).toContainEqual(scaledCanvasPoint({ x: 35, y: 320 }, backingScale));
      expect(calls.lines).toContainEqual(scaledCanvasPoint({ x: 55, y: 340 }, backingScale));
      expect(calls.ellipses).toContainEqual({ x: 115 * backingScale, y: 400 * backingScale, radiusX: 70 * backingScale, radiusY: 70 * backingScale });
      expect(calls.strokeRects).toContainEqual(scaledRect({ x: 55, y: 340, width: 150, height: 150 }, backingScale));
      expect(calls.moves).toContainEqual(scaledCanvasPoint({ x: 65, y: 350 }, backingScale));
      expect(calls.lines).toContainEqual(scaledCanvasPoint({ x: 215, y: 500 }, backingScale));
      expect(calls.text).toContainEqual({ text: "Scaled text", x: 83 * backingScale, y: 365 * backingScale });
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });

  it("keeps selected recording transforms page-pinned and fixed-display at 0.5x and 2x backing scales", async () => {
    for (const backingScale of [0.5, 2]) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      setCanvasRect(canvas, { left: 0, top: 0, width: canvas.width / backingScale, height: canvas.height / backingScale });
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 40, y: 30 }, [{ x: 100, y: 70 }], { x: 100, y: 70 }, 431);
      clickButton("Select");
      dispatchPointer(canvas, "pointerdown", { x: 60, y: 50 }, 432);
      dispatchPointer(canvas, "pointermove", { x: 80, y: 60 }, 432);
      scroll.set(0, 100);
      scroll.flush();
      expect(calls.strokeRects).toContainEqual(scaledRect({ x: 60, y: -60, width: 60, height: 40 }, backingScale));
      dispatchPointer(canvas, "pointerup", { x: 90, y: 65 }, 432);
      scroll.set(0, 0);
      scroll.flush();
      expect(calls.strokeRects).toContainEqual(scaledRect({ x: 70, y: 45, width: 60, height: 40 }, backingScale));
      dispatchPointer(canvas, "pointerdown", { x: 130, y: 85 }, 433);
      dispatchPointer(canvas, "pointermove", { x: 150, y: 105 }, 433);
      scroll.set(0, 50);
      scroll.flush();
      dispatchPointer(canvas, "pointerup", { x: 160, y: 115 }, 433);
      scroll.set(0, 0);
      scroll.flush();
      expect(calls.strokeRects).toContainEqual(scaledRect({ x: 70, y: 45, width: 90, height: 70 }, backingScale));
      expect(calls.fillRects.slice(-4).map(({ width, height }) => [width, height])).toEqual(Array(4).fill([10 * backingScale, 10 * backingScale]));
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });

  it("keeps document placement through undo and viewport resize", async () => {
    const harness = installRecordingHarness();
    const scroll = installScrollFrameHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    scroll.set(0, 100);
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 20, y: 50 }, [{ x: 60, y: 90 }], { x: 60, y: 90 }, 131);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth + 200 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight + 100 });
    setCanvasRect(canvas, { left: 0, top: 0, width: originalWidth + 200, height: originalHeight + 100 });
    window.dispatchEvent(new Event("resize"));
    scroll.set(0, 0);
    scroll.flush();
    expect(calls.strokeRects.at(-1)).toEqual({ x: 20, y: 150, width: 40, height: 40 });

    calls.reset();
    clickButton("Undo");
    expect(calls.strokeRects).toEqual([]);
    widget.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    scroll.restore();
    harness.restore();
  });

  it("coalesces scroll repaints and blocks late repaint after stop or unmount", async () => {
    for (const cleanup of ["stop", "unmount"] as const) {
      const harness = installRecordingHarness();
      const scroll = installScrollFrameHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const paintsBeforeScroll = calls.clearCount;
      scroll.set(0, 10, false);
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("scroll"));
      expect(scroll.pending).toBe(1);
      expect(calls.clearCount).toBe(paintsBeforeScroll);
      const lateFrame = scroll.peek();

      if (cleanup === "stop") clickButton("Stop recording");
      else widget.unmount();
      const paintsAfterCleanup = calls.clearCount;
      expect(scroll.cancelled).toBe(1);
      lateFrame(performance.now());
      window.dispatchEvent(new Event("scroll"));
      expect(calls.clearCount).toBe(paintsAfterCleanup);
      expect(scroll.pending).toBe(0);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      scroll.restore();
      harness.restore();
    }
  });
});
