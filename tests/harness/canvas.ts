import { buttonLabel } from "./widget";
import { expect } from "bun:test";

export function setCanvasRect(canvas: HTMLCanvasElement, rect: { left: number; top: number; width: number; height: number }) {
  canvas.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect;
}

export function annotationEditor() {
  const editor = document.querySelector<HTMLTextAreaElement>(".afw-inline-text-editor");
  if (!editor) throw new Error("Annotation text editor not found");
  return editor;
}

export function activeTool(label: string) {
  const tool = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find((item) => buttonLabel(item) === label);
  return Boolean(tool && !tool.classList.contains("secondary"));
}

export interface CanvasTextCall {
  readonly text: string;
  readonly x: number;
  readonly y: number;
}

export interface CanvasRectCall {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function testCanvasContext(fillTextCalls: CanvasTextCall[] = [], fillRectCalls: CanvasRectCall[] = [], strokeRectCalls: CanvasRectCall[] = []) {
  return {
    beginPath: () => undefined,
    clearRect: () => undefined,
    closePath: () => undefined,
    drawImage: () => undefined,
    ellipse: () => undefined,
    fill: () => undefined,
    fillRect: (x: number, y: number, width: number, height: number) => fillRectCalls.push({ x, y, width, height }),
    fillText: (text: string, x: number, y: number) => fillTextCalls.push({ text, x, y }),
    lineTo: () => undefined,
    measureText: (value: string) => ({ width: value.length * 10 }),
    moveTo: () => undefined,
    quadraticCurveTo: () => undefined,
    restore: () => undefined,
    save: () => undefined,
    setLineDash: () => undefined,
    stroke: () => undefined,
    strokeRect: (x: number, y: number, width: number, height: number) => strokeRectCalls.push({ x, y, width, height }),
  };
}

export function pointerDrag(canvas: HTMLCanvasElement, start: { x: number; y: number }, moves: Array<{ x: number; y: number }>, end: { x: number; y: number }, pointerId = 7) {
  dispatchPointer(canvas, "pointerdown", start, pointerId);
  for (const point of moves) dispatchPointer(canvas, "pointermove", point, pointerId);
  dispatchPointer(canvas, "pointerup", end, pointerId);
}

export function dispatchPointer(target: Element, type: string, point: { x: number; y: number }, pointerId: number) {
  target.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: point.x, clientY: point.y, pointerId, isPrimary: true, button: 0 }));
}

export function setElementRect(element: Element, rect: { left: number; top: number; width: number; height: number }) {
  element.getBoundingClientRect = () => ({ ...rect, right: rect.left + rect.width, bottom: rect.top + rect.height, x: rect.left, y: rect.top, toJSON: () => ({}) }) as DOMRect;
}

export function scaledPoint(point: { x: number; y: number }, scale: number) {
  return { x: point.x * scale, y: point.y * scale };
}

export function recordingCanvas() {
  const canvas = document.querySelector<HTMLCanvasElement>(".afw-recording-annotation-canvas");
  if (!canvas) throw new Error("Recording annotation canvas not found");
  setCanvasRect(canvas, { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight });
  return canvas;
}

export function recordingCanvasCalls() {
  const strokeRects: CanvasRectCall[] = [];
  const dashedStrokeRects: CanvasRectCall[] = [];
  const fillRects: CanvasRectCall[] = [];
  const ellipses: Array<{ x: number; y: number; radiusX: number; radiusY: number }> = [];
  const moves: Array<{ x: number; y: number }> = [];
  const lines: Array<{ x: number; y: number }> = [];
  const text: CanvasTextCall[] = [];
  let clearCount = 0;
  let dashed = false;
  const context = {
    ...testCanvasContext(text, fillRects),
    clearRect: () => { clearCount += 1; },
    ellipse: (x: number, y: number, radiusX: number, radiusY: number) => ellipses.push({ x, y, radiusX, radiusY }),
    moveTo: (x: number, y: number) => moves.push({ x, y }),
    lineTo: (x: number, y: number) => lines.push({ x, y }),
    setLineDash: (segments: number[]) => { dashed = segments.length > 0; },
    strokeRect: (x: number, y: number, width: number, height: number) => {
      const rect = { x, y, width, height };
      strokeRects.push(rect);
      if (dashed) dashedStrokeRects.push(rect);
    },
  };
  return {
    context,
    strokeRects,
    dashedStrokeRects,
    fillRects,
    ellipses,
    moves,
    lines,
    text,
    get clearCount() { return clearCount; },
    hasAnnotationRender() {
      return strokeRects.length > 0 || ellipses.length > 0 || moves.length > 0 || lines.length > 0 || text.length > 0;
    },
    reset() {
      strokeRects.length = 0;
      dashedStrokeRects.length = 0;
      fillRects.length = 0;
      ellipses.length = 0;
      moves.length = 0;
      lines.length = 0;
      text.length = 0;
    },
  };
}

export function selectionBounds(calls: ReturnType<typeof recordingCanvasCalls>) {
  const outline = calls.dashedStrokeRects.at(-1);
  if (!outline) throw new Error("Selection outline not rendered");
  return { x: outline.x + 4, y: outline.y + 4, width: outline.width - 8, height: outline.height - 8 };
}

export function recordingAnnotationSnapshot(calls: ReturnType<typeof recordingCanvasCalls>, kind: "Draw" | "Circle" | "Rectangle" | "Arrow" | "Text"): Record<string, any> {
  const bounds = selectionBounds(calls);
  if (kind === "Rectangle") {
    const outline = calls.dashedStrokeRects.at(-1)!;
    const outlineIndex = calls.strokeRects.lastIndexOf(outline);
    return { bounds, rect: calls.strokeRects[outlineIndex - 1] };
  }
  if (kind === "Circle") return { bounds, ellipse: calls.ellipses.at(-1) };
  if (kind === "Arrow") return { bounds, start: calls.moves.at(-2), end: calls.lines.at(-3) };
  if (kind === "Draw") return { bounds, start: calls.moves.at(-1), points: [...calls.lines] };
  return { bounds, text: [...calls.text] };
}

export function expectRecordingGesture(calls: ReturnType<typeof recordingCanvasCalls>, kind: "Draw" | "Circle" | "Rectangle" | "Arrow", startX: number, startY: number, endX: number, endY: number) {
  if (kind === "Draw") {
    expect(calls.moves.at(-1)).toEqual({ x: startX, y: startY });
    expect(calls.lines.at(-1)).toEqual({ x: endX, y: endY });
  } else if (kind === "Circle") {
    expect(calls.ellipses.at(-1)).toEqual({ x: (startX + endX) / 2, y: (startY + endY) / 2, radiusX: (endX - startX) / 2, radiusY: (endY - startY) / 2 });
  } else if (kind === "Rectangle") {
    expect(calls.strokeRects.at(-1)).toEqual({ x: startX, y: startY, width: endX - startX, height: endY - startY });
  } else {
    expect(calls.moves.at(-2)).toEqual({ x: startX, y: startY });
    expect(calls.lines.at(-3)).toEqual({ x: endX, y: endY });
  }
}

export function scaledCanvasPoint(point: { x: number; y: number }, scale: number) {
  return { x: point.x * scale, y: point.y * scale };
}

export function scaledRect(rect: CanvasRectCall, scale: number): CanvasRectCall {
  return { x: rect.x * scale, y: rect.y * scale, width: rect.width * scale, height: rect.height * scale };
}

export function installIntervalHarness() {
  const originalSetInterval = window.setInterval;
  const originalClearInterval = window.clearInterval;
  const callbacks = new Map<number, TimerHandler>();
  let nextId = 0;
  window.setInterval = ((callback: TimerHandler) => {
    const id = ++nextId;
    callbacks.set(id, callback);
    return id;
  }) as typeof window.setInterval;
  window.clearInterval = ((id: number) => { callbacks.delete(id); }) as typeof window.clearInterval;
  return {
    tick() {
      callbacks.forEach((callback) => {
        if (typeof callback === "function") callback();
      });
    },
    restore() {
      callbacks.clear();
      window.setInterval = originalSetInterval;
      window.clearInterval = originalClearInterval;
    },
  };
}

export function installScrollFrameHarness() {
  const scrollXDescriptor = Object.getOwnPropertyDescriptor(window, "scrollX");
  const scrollYDescriptor = Object.getOwnPropertyDescriptor(window, "scrollY");
  const originalRequestAnimationFrame = window.requestAnimationFrame;
  const originalCancelAnimationFrame = window.cancelAnimationFrame;
  const frames = new Map<number, FrameRequestCallback>();
  let x = 0;
  let y = 0;
  let nextId = 0;
  let cancelled = 0;
  Object.defineProperties(window, {
    scrollX: { configurable: true, get: () => x },
    scrollY: { configurable: true, get: () => y },
  });
  window.requestAnimationFrame = (callback: FrameRequestCallback) => {
    const id = ++nextId;
    frames.set(id, callback);
    return id;
  };
  window.cancelAnimationFrame = (id: number) => {
    if (frames.delete(id)) cancelled += 1;
  };
  return {
    set(nextX: number, nextY: number, dispatch = true) {
      x = nextX;
      y = nextY;
      if (dispatch) window.dispatchEvent(new Event("scroll"));
    },
    flush() {
      const pending = [...frames.values()];
      frames.clear();
      pending.forEach((callback) => callback(performance.now()));
    },
    peek() {
      const callback = frames.values().next().value;
      if (!callback) throw new Error("No animation frame pending");
      return callback;
    },
    get pending() { return frames.size; },
    get cancelled() { return cancelled; },
    restore() {
      frames.clear();
      window.requestAnimationFrame = originalRequestAnimationFrame;
      window.cancelAnimationFrame = originalCancelAnimationFrame;
      if (scrollXDescriptor) Object.defineProperty(window, "scrollX", scrollXDescriptor);
      else Reflect.deleteProperty(window, "scrollX");
      if (scrollYDescriptor) Object.defineProperty(window, "scrollY", scrollYDescriptor);
      else Reflect.deleteProperty(window, "scrollY");
    },
  };
}
