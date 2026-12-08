import { describe, expect, it } from "bun:test";
import { activeTool, annotationEditor, dispatchPointer, pointerDrag, recordingCanvas, recordingCanvasCalls, setCanvasRect, setElementRect, testCanvasContext, type CanvasTextCall } from "./harness/canvas";
import { mountFeedbackWidget } from "../src/index";
import { buttonLabels, clickButton, feedbackItemCount, hasButton, openRecording } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { TestAudioContext } from "./setup";
import { installRecordingHarness } from "./harness/recording";

describe("widget recording gestures", () => {
  it("starts recordings in navigate mode and only captures pointers while annotating", async () => {
    const originalGetDisplayMedia = navigator.mediaDevices?.getDisplayMedia;
    const originalGetUserMedia = navigator.mediaDevices?.getUserMedia;
    const audioTrack = { enabled: true, kind: "audio", readyState: "live", stop: () => undefined };
    Object.assign(navigator, {
      mediaDevices: {
        getDisplayMedia: async () => ({ getTracks: () => [{ kind: "video", readyState: "live", stop: () => undefined }] }),
        getUserMedia: async () => ({ getTracks: () => [audioTrack] }),
      },
    });
    class FakeMediaRecorder extends EventTarget {
      state = "inactive";
      ondataavailable: ((event: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;

      start() {
        this.state = "recording";
      }

      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["recording"], { type: "video/webm" }) });
        this.onstop?.();
      }
    }
    const originalMediaRecorder = globalThis.MediaRecorder;
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const fillTextCalls: CanvasTextCall[] = [];
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext(fillTextCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    Object.assign(globalThis, { MediaRecorder: FakeMediaRecorder });

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add recording");
    await waitUntil(() => hasButton("Navigate"));
    const canvas = document.querySelector<HTMLCanvasElement>(".afw-recording-annotation-canvas");
    expect(canvas?.style.pointerEvents).toBe("none");

    let promptCalls = 0;
    window.prompt = () => {
      promptCalls += 1;
      return "unexpected";
    };
    clickButton("Text");
    setCanvasRect(canvas!, { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
    canvas?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 30, clientY: 40 }));
    const textEditor = annotationEditor();
    textEditor.value = "Recording text";
    const resizedWidth = originalWidth + 200;
    const resizedHeight = originalHeight + 100;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: resizedWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: resizedHeight });
    setCanvasRect(canvas!, { left: 0, top: 0, width: resizedWidth, height: resizedHeight });
    window.dispatchEvent(new Event("resize"));
    expect(canvas?.width).toBe(resizedWidth);
    expect(canvas?.height).toBe(resizedHeight);
    expect(textEditor.style.left).toBe("30px");
    expect(textEditor.style.top).toBe("40px");
    textEditor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", metaKey: true }));
    expect(promptCalls).toBe(0);
    expect(activeTool("Text")).toBe(true);
    expect(fillTextCalls.some((call) => call.text === "Recording text" && call.x === 38 && call.y === 45)).toBe(true);

    clickButton("Draw");
    expect(canvas?.style.pointerEvents).toBe("auto");
    clickButton("Navigate");
    expect(canvas?.style.pointerEvents).toBe("none");
    expect(buttonLabels()).toContain("Mic on");
    clickButton("Mic on");
    expect(TestAudioContext.instances.at(-1)?.gains[0]?.gain.value).toBe(0);
    expect(buttonLabels()).toContain("Mic muted");
    clickButton("Mic muted");
    expect(TestAudioContext.instances.at(-1)?.gains[0]?.gain.value).toBe(1);
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar");
    const handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle");
    dispatchPointer(handle!, "pointerdown", { x: 20, y: 20 }, 61);
    dispatchPointer(handle!, "pointermove", { x: 80, y: 90 }, 61);
    dispatchPointer(handle!, "pointerup", { x: 80, y: 90 }, 61);
    expect(toolbar?.style.transform).toBe("none");
    expect(toolbar?.style.left).toBe("60px");
    expect(toolbar?.style.top).toBe("70px");
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);

    Object.assign(globalThis, { MediaRecorder: originalMediaRecorder });
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    Object.assign(navigator, { mediaDevices: { getDisplayMedia: originalGetDisplayMedia, getUserMedia: originalGetUserMedia } });
    widget.unmount();
  });

  it("keeps a recording text editor focused after canvas pointerdown", async () => {
    const harness = installRecordingHarness();
    const widget = await openRecording();
    const canvas = document.querySelector<HTMLCanvasElement>(".afw-recording-annotation-canvas");
    if (!canvas) throw new Error("Recording annotation canvas not found");
    setCanvasRect(canvas, { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
    clickButton("Text");
    const pointerdown = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 30, clientY: 40 });

    canvas.dispatchEvent(pointerdown);

    expect(pointerdown.defaultPrevented).toBe(true);
    const editor = annotationEditor();
    expect(document.activeElement).toBe(editor);
    editor.value = "Recording text";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector(".afw-inline-text-editor")).toBe(editor);
    expect(editor.value).toBe("Recording text");
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    widget.unmount();
    harness.restore();
  });

  it("owns recording annotation gestures by pointer and ignores foreign move and release", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 301);
    dispatchPointer(canvas, "pointerdown", { x: 120, y: 130 }, 302);
    dispatchPointer(canvas, "pointermove", { x: 70, y: 80 }, 301);
    const rendersAfterOwnerMove = calls.strokeRects.length;
    dispatchPointer(canvas, "pointermove", { x: 170, y: 180 }, 302);
    dispatchPointer(canvas, "pointerup", { x: 170, y: 180 }, 302);
    expect(calls.strokeRects.length).toBe(rendersAfterOwnerMove);
    dispatchPointer(canvas, "pointerup", { x: 70, y: 80 }, 301);
    expect(calls.strokeRects.at(-1)).toEqual({ x: 20, y: 30, width: 50, height: 50 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("cancels recording annotation previews without committing or adding Undo history", async () => {
    for (const cancellation of ["pointercancel", "lostpointercapture"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 10, y: 10 }, [{ x: 40, y: 40 }], { x: 40, y: 40 }, 311);
      dispatchPointer(canvas, "pointerdown", { x: 60, y: 60 }, 312);
      dispatchPointer(canvas, "pointermove", { x: 100, y: 100 }, 312);
      dispatchPointer(canvas, cancellation, { x: 100, y: 100 }, 312);
      expect(calls.strokeRects.at(-1)).toEqual({ x: 10, y: 10, width: 30, height: 30 });
      calls.reset();
      clickButton("Undo");
      expect(calls.strokeRects).toEqual([]);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("commits normally when releasePointerCapture synchronously emits lostpointercapture", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    const originalRelease = canvas.releasePointerCapture.bind(canvas);
    canvas.releasePointerCapture = (pointerId: number) => {
      originalRelease(pointerId);
      dispatchPointer(canvas, "lostpointercapture", { x: 70, y: 80 }, pointerId);
    };
    clickButton("Circle");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 30 }, 321);
    dispatchPointer(canvas, "pointermove", { x: 70, y: 80 }, 321);
    dispatchPointer(canvas, "pointerup", { x: 170, y: 180 }, 321);
    expect(calls.ellipses.at(-1)).toEqual({ x: 95, y: 105, radiusX: 75, radiusY: 75 });
    calls.reset();
    clickButton("Undo");
    expect(calls.ellipses).toEqual([]);
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("shields recording canvas, editor, toolbar, manipulation, and double-click events from host bubble handlers", async () => {
    const harness = installRecordingHarness();
    const widget = await openRecording();
    const canvas = recordingCanvas();
    const eventTypes = ["pointerdown", "pointermove", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture", "mousemove", "touchmove", "touchcancel", "click", "dblclick", "contextmenu"] as const;
    const leaked: string[] = [];
    const local: string[] = [];
    const onHostEvent = (event: Event) => leaked.push(event.type);
    eventTypes.forEach((type) => {
      document.addEventListener(type, onHostEvent);
      window.addEventListener(type, onHostEvent);
    });

    try {
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 391);
      clickButton("Select");
      pointerDrag(canvas, { x: 50, y: 40 }, [{ x: 60, y: 45 }], { x: 65, y: 50 }, 392);
      pointerDrag(canvas, { x: 95, y: 70 }, [{ x: 105, y: 80 }], { x: 110, y: 85 }, 393);
      clickButton("Text");
      dispatchPointer(canvas, "pointerdown", { x: 130, y: 40 }, 394);
      const editor = annotationEditor();
      dispatchPointer(editor, "pointerdown", { x: 135, y: 45 }, 395);
      dispatchPointer(editor, "pointerup", { x: 135, y: 45 }, 395);
      editor.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      editor.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true }));
      editor.value = "Shielded";
      editor.blur();
      clickButton("Select");
      canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 135, clientY: 45 }));
      annotationEditor().dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      const handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
      const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
      dispatchPointer(handle, "pointerdown", { x: 20, y: 20 }, 396);
      dispatchPointer(handle, "gotpointercapture", { x: 20, y: 20 }, 396);
      dispatchPointer(handle, "pointermove", { x: 40, y: 40 }, 396);
      dispatchPointer(handle, "pointerup", { x: 40, y: 40 }, 396);
      const toolbarLeft = toolbar.style.left;
      dispatchPointer(handle, "pointerdown", { x: 40, y: 40 }, 397);
      dispatchPointer(handle, "lostpointercapture", { x: 40, y: 40 }, 397);
      dispatchPointer(handle, "pointermove", { x: 80, y: 80 }, 397);
      expect(toolbar.style.left).toBe(toolbarLeft);
      dispatchPointer(canvas, "pointerdown", { x: 65, y: 50 }, 398);
      dispatchPointer(canvas, "gotpointercapture", { x: 65, y: 50 }, 398);
      dispatchPointer(canvas, "lostpointercapture", { x: 65, y: 50 }, 398);
      dispatchPointer(canvas, "pointercancel", { x: 65, y: 50 }, 398);
      for (const type of ["mousemove", "touchmove", "touchcancel"] as const) {
        canvas.addEventListener(type, () => local.push(type));
        canvas.dispatchEvent(new Event(type, { bubbles: true }));
      }

      expect(leaked).toEqual([]);
      expect(local).toEqual(["mousemove", "touchmove", "touchcancel"]);
    } finally {
      eventTypes.forEach((type) => {
        document.removeEventListener(type, onHostEvent);
        window.removeEventListener(type, onHostEvent);
      });
      widget.unmount();
      harness.restore();
    }
  });

  it("clears recording selection on every tool change and only owns deletion after reselecting", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 398);
    clickButton("Select");
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 398);
    dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 398);
    const input = document.body.appendChild(document.createElement("input"));
    const select = document.body.appendChild(document.createElement("select"));
    const editable = document.body.appendChild(document.createElement("div"));
    editable.contentEditable = "true";
    const editableChild = editable.appendChild(document.createElement("span"));
    const hostKeys: string[] = [];
    const onHostKey = (event: KeyboardEvent) => hostKeys.push(event.key);
    document.addEventListener("keydown", onHostKey);
    window.addEventListener("keydown", onHostKey);
    for (const [target, key] of [[input, "Delete"], [select, "Backspace"], [editableChild, "Delete"]] as const) {
      target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key }));
    }
    for (const tool of ["Navigate", "Draw", "Circle", "Rectangle", "Arrow", "Text"] as const) {
      clickButton("Select");
      dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 399);
      dispatchPointer(canvas, "pointermove", { x: 60, y: 50 }, 399);
      calls.reset();
      clickButton(tool);
      expect(canvas.hasPointerCapture(399)).toBe(false);
      expect(calls.fillRects).toEqual([]);
      expect(calls.strokeRects.at(-1)).toEqual({ x: 30, y: 20, width: 50, height: 40 });
      const hostKeyCount = hostKeys.length;
      const toolDelete = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" });
      document.body.dispatchEvent(toolDelete);
      expect(toolDelete.defaultPrevented).toBe(false);
      expect(hostKeys.length).toBeGreaterThan(hostKeyCount);
      clickButton("Select");
      const unselectedBackspace = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Backspace" });
      document.body.dispatchEvent(unselectedBackspace);
      expect(unselectedBackspace.defaultPrevented).toBe(false);
    }
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 400);
    dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 400);
    const hostKeyCount = hostKeys.length;
    const deleteKey = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" });
    document.body.dispatchEvent(deleteKey);
    expect(deleteKey.defaultPrevented).toBe(true);
    expect(hostKeys).toHaveLength(hostKeyCount);
    document.removeEventListener("keydown", onHostKey);
    window.removeEventListener("keydown", onHostKey);
    input.remove();
    select.remove();
    editable.remove();
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("cancels every active recording gesture before every representative tool switch", async () => {
    for (const action of ["draw", "box", "move", "resize"] as const) {
      for (const destination of ["Navigate", "Select", "Draw", "Text"] as const) {
        const currentTool = action === "draw" ? "Draw" : action === "box" ? "Rectangle" : "Select";
        if (destination === currentTool) continue;
        const harness = installRecordingHarness();
        const calls = recordingCanvasCalls();
        const originalGetContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
        let widget: ReturnType<typeof mountFeedbackWidget> | undefined;
        try {
          widget = await openRecording();
          const canvas = recordingCanvas();
          if (action === "draw") clickButton("Draw");
          else if (action === "box") clickButton("Rectangle");
          else {
            clickButton("Rectangle");
            pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 620);
            clickButton("Select");
            dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 621);
            dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 621);
          }

          const pointerId = action === "draw" ? 622 : action === "box" ? 623 : action === "move" ? 624 : 625;
          const start = action === "resize" ? { x: 30, y: 20 } : { x: 50, y: 40 };
          dispatchPointer(canvas, "pointerdown", start, pointerId);
          dispatchPointer(canvas, "pointermove", { x: 100, y: 90 }, pointerId);
          calls.reset();

          clickButton(destination);

          expect(canvas.hasPointerCapture(pointerId)).toBe(false);
          expect(calls.fillRects).toEqual([]);
          if (action === "draw" || action === "box") expect(calls.hasAnnotationRender()).toBe(false);
          else expect(calls.strokeRects.at(-1)).toEqual({ x: 30, y: 20, width: 50, height: 40 });

          dispatchPointer(canvas, "pointerup", { x: 140, y: 130 }, pointerId);
          calls.reset();
          window.dispatchEvent(new Event("resize"));
          if (action === "draw" || action === "box") expect(calls.hasAnnotationRender()).toBe(false);
          else expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });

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

  it("cancels every recording annotation drag kind on Escape before pointer release", async () => {
    for (const action of ["draw", "box", "move", "resize"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      const pointerId = action === "draw" ? 601 : action === "box" ? 602 : action === "move" ? 603 : 604;

      if (action === "draw") clickButton("Draw");
      else if (action === "box") clickButton("Rectangle");
      else {
        clickButton("Rectangle");
        pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 600);
        clickButton("Select");
        dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 605);
        dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 605);
      }

      const start = action === "resize" ? { x: 30, y: 20 } : { x: 50, y: 40 };
      dispatchPointer(canvas, "pointerdown", start, pointerId);
      dispatchPointer(canvas, "pointermove", { x: 100, y: 90 }, pointerId);
      calls.reset();
      const escape = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" });
      document.body.dispatchEvent(escape);
      expect(escape.defaultPrevented).toBe(true);
      expect(canvas.hasPointerCapture(pointerId)).toBe(false);
      expect(calls.fillRects).toEqual([]);
      dispatchPointer(canvas, "pointerup", { x: 140, y: 130 }, pointerId);
      calls.reset();
      window.dispatchEvent(new Event("resize"));
      if (action === "draw" || action === "box") expect(calls.hasAnnotationRender()).toBe(false);
      else expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });

      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("cancels active recording transforms before keyboard deletion and records one Undo step", async () => {
    for (const action of ["move", "resize"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 610);
      clickButton("Select");
      dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 611);
      dispatchPointer(canvas, "pointerup", { x: 50, y: 40 }, 611);

      const pointerId = action === "move" ? 612 : 613;
      const start = action === "move" ? { x: 50, y: 40 } : { x: 30, y: 20 };
      dispatchPointer(canvas, "pointerdown", start, pointerId);
      dispatchPointer(canvas, "pointermove", { x: 100, y: 90 }, pointerId);
      const deletion = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Delete" });
      document.body.dispatchEvent(deletion);
      expect(deletion.defaultPrevented).toBe(true);
      expect(canvas.hasPointerCapture(pointerId)).toBe(false);
      dispatchPointer(canvas, "pointerup", { x: 140, y: 130 }, pointerId);
      calls.reset();
      window.dispatchEvent(new Event("resize"));
      expect(calls.strokeRects).toEqual([]);

      clickButton("Undo");
      expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);

      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });

  it("rejects right-click and secondary-pointer starts on the recording canvas and toolbar", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 501, isPrimary: true, button: 2, clientX: 20, clientY: 20 }));
    dispatchPointer(canvas, "pointermove", { x: 80, y: 60 }, 501);
    dispatchPointer(canvas, "pointerup", { x: 80, y: 60 }, 501);
    canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 502, isPrimary: false, button: 0, clientX: 20, clientY: 20 }));
    dispatchPointer(canvas, "pointermove", { x: 80, y: 60 }, 502);
    dispatchPointer(canvas, "pointerup", { x: 80, y: 60 }, 502);
    expect(calls.strokeRects).toEqual([]);
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
    const handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    setElementRect(toolbar, { left: 100, top: 100, width: 300, height: 60 });
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 503, isPrimary: true, button: 2, clientX: 120, clientY: 120 }));
    dispatchPointer(handle, "pointermove", { x: 300, y: 300 }, 503);
    handle.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 504, isPrimary: false, button: 0, clientX: 120, clientY: 120 }));
    dispatchPointer(handle, "pointermove", { x: 300, y: 300 }, 504);
    expect(toolbar.style.left).toBe("");
    pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 505);
    expect(calls.strokeRects).toContainEqual({ x: 20, y: 20, width: 60, height: 40 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("selects and manipulates the topmost overlapping recording annotation", async () => {
    const harness = installRecordingHarness();
    const calls = recordingCanvasCalls();
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openRecording();
    const canvas = recordingCanvas();
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 506);
    clickButton("Circle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 507);
    clickButton("Select");
    calls.reset();
    pointerDrag(canvas, { x: 50, y: 40 }, [{ x: 70, y: 50 }], { x: 70, y: 50 }, 508);
    expect(calls.strokeRects).toContainEqual({ x: 30, y: 20, width: 50, height: 40 });
    expect(calls.ellipses).toContainEqual({ x: 75, y: 50, radiusX: 25, radiusY: 20 });
    widget.unmount();
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    harness.restore();
  });

  it("ignores foreign selection pointers and cancels manipulation without history", async () => {
    for (const cancellation of ["pointercancel", "lostpointercapture"] as const) {
      const harness = installRecordingHarness();
      const calls = recordingCanvasCalls();
      const originalGetContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => calls.context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      const widget = await openRecording();
      const canvas = recordingCanvas();
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 441);
      clickButton("Select");
      dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 442);
      dispatchPointer(canvas, "pointermove", { x: 150, y: 140 }, 999);
      dispatchPointer(canvas, "pointerup", { x: 150, y: 140 }, 999);
      dispatchPointer(canvas, "pointermove", { x: 70, y: 50 }, 442);
      dispatchPointer(canvas, cancellation, { x: 70, y: 50 }, 442);
      calls.reset();
      clickButton("Undo");
      expect(calls.hasAnnotationRender()).toBe(false);
      widget.unmount();
      HTMLCanvasElement.prototype.getContext = originalGetContext;
      harness.restore();
    }
  });
});
