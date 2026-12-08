import { describe, expect, it } from "bun:test";
import { annotationEditor, dispatchPointer, pointerDrag, scaledPoint, testCanvasContext, type CanvasRectCall, type CanvasTextCall } from "./harness/canvas";
import { openScreenshotEditor, screenshotCanvas } from "./harness/screenshot";
import { clickButton, hasButton } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { exportPayload } from "./harness/export";

describe("widget screenshot geometry", () => {
  it("renders fixed-display-size resize handles at all four selection corners", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const fillRectCalls: CanvasRectCall[] = [];
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext([], fillRectCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });

    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 });

    const handles = fillRectCalls.slice(-4);
    expect(handles).toHaveLength(4);
    expect(handles.map(({ width, height }) => [width, height])).toEqual(Array(4).fill([10, 10]));
    expect(new Set(handles.map(({ x, y }) => `${x},${y}`)).size).toBe(4);
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    widget.unmount();
  });

  it("previews annotation moves with matching selection bounds before commit", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const fillRectCalls: CanvasRectCall[] = [];
    const strokeRectCalls: CanvasRectCall[] = [];
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext([], fillRectCalls, strokeRectCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 }, 33);

    dispatchPointer(canvas, "pointerdown", { x: 50, y: 40 }, 33);
    fillRectCalls.length = 0;
    strokeRectCalls.length = 0;
    dispatchPointer(canvas, "pointermove", { x: 70, y: 50 }, 33);
    expect(strokeRectCalls).toContainEqual({ x: 50 * canvas.width / 200, y: 30 * canvas.height / 100, width: 50 * canvas.width / 200, height: 40 * canvas.height / 100 });
    expect(Math.min(...fillRectCalls.slice(-4).map((call) => call.x))).toBe(50 * canvas.width / 200 - 9);
    expect(Math.min(...fillRectCalls.slice(-4).map((call) => call.y))).toBe(30 * canvas.height / 100 - 9);
    dispatchPointer(canvas, "pointerup", { x: 70, y: 50 }, 33);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect((await exportPayload()).screenshot.annotations[0]).toMatchObject({ kind: "rectangle", x: 50, y: 30, width: 50, height: 40 });
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    widget.unmount();
  });

  it("selects and moves a long two-point freehand stroke from its midpoint", async () => {
    const widget = await openScreenshotEditor();
    try {
      const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
      clickButton("Draw");
      pointerDrag(canvas, { x: 20, y: 50 }, [{ x: 180, y: 50 }], { x: 180, y: 50 }, 34);

      pointerDrag(canvas, { x: 100, y: 50 }, [{ x: 110, y: 60 }], { x: 120, y: 70 }, 35);
      clickButton("Save");
      await waitUntil(() => hasButton("Download screenshot"));

      expect((await exportPayload()).screenshot.annotations[0]).toEqual({
        id: expect.any(String),
        kind: "draw",
        points: [{ x: 40, y: 70 }, { x: 200, y: 70 }],
      });
    } finally {
      widget.unmount();
    }
  });

  it("keeps sparse draw and arrow hit tolerance fixed in display CSS pixels", async () => {
    for (const displayScale of [0.5, 2]) {
      for (const kind of ["Draw", "Arrow"] as const) {
        const widget = await openScreenshotEditor();
        const canvas = screenshotCanvas({ left: 0, top: 0, width: 200 * displayScale, height: 100 * displayScale });
        clickButton(kind);
        pointerDrag(canvas, scaledPoint({ x: 20, y: 30 }, displayScale), [scaledPoint({ x: 180, y: 30 }, displayScale)], scaledPoint({ x: 180, y: 30 }, displayScale), 36);

        const midpointX = 100 * displayScale;
        dispatchPointer(canvas, "pointerdown", { x: midpointX, y: 30 * displayScale + 19 }, 37);
        dispatchPointer(canvas, "pointermove", { x: midpointX + 10, y: 30 * displayScale + 19 }, 37);
        dispatchPointer(canvas, "pointerup", { x: midpointX + 10, y: 30 * displayScale + 19 }, 37);
        dispatchPointer(canvas, "pointerdown", { x: midpointX, y: 30 * displayScale + 17 }, 38);
        dispatchPointer(canvas, "pointermove", { x: midpointX + 10, y: 30 * displayScale + 17 }, 38);
        dispatchPointer(canvas, "pointerup", { x: midpointX + 10, y: 30 * displayScale + 17 }, 38);

        clickButton("Save");
        await waitUntil(() => hasButton("Download screenshot"));
        const annotation = (await exportPayload()).screenshot.annotations[0];
        const expectedShift = 10 / displayScale;
        if (kind === "Draw") expect(annotation.points).toEqual([{ x: 20 + expectedShift, y: 30 }, { x: 180 + expectedShift, y: 30 }]);
        else expect(annotation).toMatchObject({ kind: "arrow", x: 20 + expectedShift, y: 30, width: 160, height: 0 });
        widget.unmount();
      }
    }
  });

  it("rejects non-primary and non-left screenshot annotation starts in every tool mode", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    for (const tool of ["Select", "Draw", "Circle", "Rectangle", "Arrow", "Text"] as const) {
      clickButton(tool);
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 61, isPrimary: false, button: 0, clientX: 20, clientY: 20 }));
      dispatchPointer(canvas, "pointermove", { x: 80, y: 70 }, 61);
      dispatchPointer(canvas, "pointerup", { x: 80, y: 70 }, 61);
      canvas.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 62, isPrimary: true, button: 2, clientX: 20, clientY: 20 }));
      dispatchPointer(canvas, "pointermove", { x: 80, y: 70 }, 62);
      dispatchPointer(canvas, "pointerup", { x: 80, y: 70 }, 62);
      expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    }
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect((await exportPayload()).screenshot.annotations).toEqual([]);
    widget.unmount();
  });

  it("owns screenshot annotation drags by pointer and survives synchronous lost capture on release", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    const originalRelease = canvas.releasePointerCapture.bind(canvas);
    canvas.releasePointerCapture = (pointerId: number) => {
      originalRelease(pointerId);
      dispatchPointer(canvas, "lostpointercapture", { x: 80, y: 70 }, pointerId);
    };
    clickButton("Rectangle");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 20 }, 63);
    dispatchPointer(canvas, "pointerdown", { x: 120, y: 70 }, 64);
    dispatchPointer(canvas, "pointermove", { x: 180, y: 90 }, 64);
    dispatchPointer(canvas, "pointerup", { x: 180, y: 90 }, 64);
    dispatchPointer(canvas, "pointermove", { x: 70, y: 60 }, 63);
    dispatchPointer(canvas, "pointerup", { x: 80, y: 70 }, 63);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect((await exportPayload()).screenshot.annotations).toEqual([
      expect.objectContaining({ kind: "rectangle", x: 20, y: 20, width: 60, height: 50 }),
    ]);
    widget.unmount();
  });

  it("rolls back screenshot draw, box, and move previews on cancel or lost capture", async () => {
    for (const [tool, cancellation] of [["Draw", "pointercancel"], ["Rectangle", "lostpointercapture"]] as const) {
      const widget = await openScreenshotEditor();
      const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
      clickButton(tool);
      dispatchPointer(canvas, "pointerdown", { x: 20, y: 20 }, 65);
      dispatchPointer(canvas, "pointermove", { x: 80, y: 70 }, 65);
      dispatchPointer(canvas, cancellation, { x: 80, y: 70 }, 65);
      clickButton("Save");
      await waitUntil(() => hasButton("Download screenshot"));
      expect((await exportPayload()).screenshot.annotations).toEqual([]);
      widget.unmount();
    }

    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 80, y: 70 }], { x: 80, y: 70 }, 66);
    dispatchPointer(canvas, "pointerdown", { x: 50, y: 45 }, 67);
    dispatchPointer(canvas, "pointermove", { x: 100, y: 80 }, 67);
    dispatchPointer(canvas, "pointercancel", { x: 100, y: 80 }, 67);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect((await exportPayload()).screenshot.annotations[0]).toMatchObject({ kind: "rectangle", x: 20, y: 20, width: 60, height: 50 });
    widget.unmount();
  });

  it("resizes text, rectangle, negative-direction arrow, and freehand from all four corners", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });

    clickButton("Rectangle");
    pointerDrag(canvas, { x: 30, y: 20 }, [{ x: 80, y: 60 }], { x: 80, y: 60 });
    pointerDrag(canvas, { x: 80, y: 20 }, [{ x: 100, y: 10 }], { x: 100, y: 10 });

    clickButton("Arrow");
    pointerDrag(canvas, { x: 180, y: 80 }, [{ x: 140, y: 40 }], { x: 140, y: 40 });
    pointerDrag(canvas, { x: 140, y: 80 }, [{ x: 120, y: 100 }], { x: 120, y: 100 });

    clickButton("Draw");
    pointerDrag(canvas, { x: 20, y: 70 }, [{ x: 30, y: 80 }, { x: 40, y: 75 }], { x: 40, y: 75 });
    pointerDrag(canvas, { x: 40, y: 80 }, [{ x: 60, y: 90 }], { x: 60, y: 90 });

    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 105, clientY: 10 }));
    const editor = annotationEditor();
    editor.value = "Hi\nWide";
    editor.blur();
    pointerDrag(canvas, { x: 105, y: 10 }, [{ x: 85, y: 0 }], { x: 85, y: 0 });

    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const payload = await exportPayload();
    const annotations = payload.screenshot.annotations;
    const rectangle = annotations.find((item: { kind: string }) => item.kind === "rectangle");
    const arrow = annotations.find((item: { kind: string }) => item.kind === "arrow");
    const draw = annotations.find((item: { kind: string }) => item.kind === "draw");
    const text = annotations.find((item: { kind: string }) => item.kind === "text");

    expect(rectangle).toMatchObject({ x: 30, y: 10, width: 70, height: 50 });
    expect(rectangle.x).toBe(30);
    expect(rectangle.y + rectangle.height).toBe(60);
    expect(arrow).toMatchObject({ x: 180, y: 100, width: -60, height: -60 });
    expect(arrow.x + arrow.width).toBe(120);
    expect(arrow.y + arrow.height).toBe(40);
    expect(draw.points).toEqual([{ x: 20, y: 70 }, { x: 40, y: 90 }, { x: 60, y: 80 }]);
    expect(text.fontSize).toBeGreaterThan(18);
    expect(text.width).toBeGreaterThanOrEqual(48);
    expect(text.height).toBeGreaterThan(53.2);
    expect(text.x + text.width).toBeCloseTo(161);
    expect(text.y + text.height).toBeCloseTo(63.2);
    widget.unmount();
  });

  it("commits a resize as one undo step instead of adding pointermove history", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 20 }));
    const editor = annotationEditor();
    editor.value = "Undo resize";
    editor.blur();

    pointerDrag(canvas, { x: 40, y: 20 }, [{ x: 35, y: 15 }, { x: 25, y: 5 }], { x: 20, y: 0 });
    clickButton("Undo");
    clickButton("Undo");
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const payload = await exportPayload();
    expect(payload.screenshot.annotations).toEqual([]);
    widget.unmount();
  });

  it("uses the same proportional text transform for live preview and committed export", async () => {
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const fillTextCalls: CanvasTextCall[] = [];
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext(fillTextCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    dispatchPointer(canvas, "pointerdown", { x: 20, y: 20 }, 41);
    const editor = annotationEditor();
    editor.value = "Hi";
    editor.blur();

    dispatchPointer(canvas, "pointerdown", { x: 68, y: 51.6 }, 41);
    dispatchPointer(canvas, "pointermove", { x: 116, y: 83.2 }, 41);
    const previewText = fillTextCalls.at(-1)!;
    dispatchPointer(canvas, "pointerup", { x: 116, y: 83.2 }, 41);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const text = (await exportPayload()).screenshot.annotations[0];

    expect(text).toMatchObject({ kind: "text", x: 20, y: 20 });
    expect(text.fontSize).toBeCloseTo(36, 10);
    expect(text.width).toBeCloseTo(96, 10);
    expect(text.height / 31.6).toBeCloseTo(2, 10);
    expect(text.width / 48).toBeCloseTo(2, 10);
    expect(text.fontSize / 18).toBeCloseTo(2, 10);
    const committedText = fillTextCalls.at(-1)!;
    const previewScale = canvas.width / 200;
    expect(previewText.text).toBe("Hi");
    expect(previewText.x / previewScale).toBeCloseTo(committedText.x, 10);
    expect(previewText.y / previewScale).toBeCloseTo(committedText.y, 10);
    expect(committedText).toEqual({ text: "Hi", x: 36, y: 30 });
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    widget.unmount();
  });

  it("expands collapsed arrow and freehand axes while preserving direction and opposite anchors", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Arrow");
    pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 100, y: 20 }], { x: 100, y: 20 }, 11);
    pointerDrag(canvas, { x: 100, y: 20 }, [{ x: 120, y: 40 }], { x: 120, y: 40 }, 11);
    clickButton("Arrow");
    pointerDrag(canvas, { x: 170, y: 15 }, [{ x: 170, y: 75 }], { x: 170, y: 75 }, 12);
    pointerDrag(canvas, { x: 170, y: 75 }, [{ x: 150, y: 90 }], { x: 150, y: 90 }, 12);
    clickButton("Draw");
    pointerDrag(canvas, { x: 20, y: 80 }, [{ x: 50, y: 80 }, { x: 80, y: 80 }], { x: 80, y: 80 }, 13);
    pointerDrag(canvas, { x: 80, y: 80 }, [{ x: 100, y: 95 }], { x: 100, y: 95 }, 13);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const annotations = (await exportPayload()).screenshot.annotations;
    const arrows = annotations.filter((annotation: { kind: string }) => annotation.kind === "arrow");
    const draw = annotations.find((annotation: { kind: string }) => annotation.kind === "draw");

    expect(arrows[0]).toMatchObject({ x: 20, y: 20, width: 100, height: 20 });
    expect(arrows[1]).toMatchObject({ x: 170, y: 15, width: -20, height: 75 });
    expect(draw.points).toEqual([{ x: 20, y: 80 }, { x: 60, y: 87.5 }, { x: 100, y: 95 }]);
    widget.unmount();
  });

  it("keeps exact horizontal and vertical arrow and freehand resize axes degenerate", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Arrow");
    pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 100, y: 20 }], { x: 100, y: 20 }, 51);
    pointerDrag(canvas, { x: 100, y: 20 }, [{ x: 120, y: 20 }], { x: 120, y: 20 }, 51);
    clickButton("Arrow");
    pointerDrag(canvas, { x: 160, y: 15 }, [{ x: 160, y: 75 }], { x: 160, y: 75 }, 52);
    pointerDrag(canvas, { x: 160, y: 75 }, [{ x: 160, y: 90 }], { x: 160, y: 90 }, 52);
    clickButton("Draw");
    pointerDrag(canvas, { x: 20, y: 80 }, [{ x: 50, y: 80 }, { x: 80, y: 80 }], { x: 80, y: 80 }, 53);
    pointerDrag(canvas, { x: 80, y: 80 }, [{ x: 100, y: 80 }], { x: 100, y: 80 }, 53);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const annotations = (await exportPayload()).screenshot.annotations;
    const arrows = annotations.filter((annotation: { kind: string }) => annotation.kind === "arrow");
    const draw = annotations.find((annotation: { kind: string }) => annotation.kind === "draw");

    expect(arrows[0]).toMatchObject({ x: 20, y: 20, width: 100, height: 0 });
    expect(arrows[1]).toMatchObject({ x: 160, y: 15, width: 0, height: 75 });
    expect(draw.points).toEqual([{ x: 20, y: 80 }, { x: 60, y: 80 }, { x: 100, y: 80 }]);
    widget.unmount();
  });

  it("cancels resize without committing data or an undo entry", async () => {
    for (const cancellation of ["pointercancel", "lostpointercapture"] as const) {
      const widget = await openScreenshotEditor();
      const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
      clickButton("Rectangle");
      pointerDrag(canvas, { x: 40, y: 30 }, [{ x: 100, y: 70 }], { x: 100, y: 70 }, 29);
      dispatchPointer(canvas, "pointerdown", { x: 100, y: 70 }, 29);
      dispatchPointer(canvas, "pointermove", { x: 140, y: 90 }, 29);
      dispatchPointer(canvas, cancellation, { x: 140, y: 90 }, 29);
      clickButton("Undo");
      clickButton("Save");
      await waitUntil(() => hasButton("Download screenshot"));
      expect((await exportPayload()).screenshot.annotations).toEqual([]);
      widget.unmount();
    }
  });

  it("keeps opposite anchors for all handles at 0.5x and 2x display scales", async () => {
    const scenarios = [
      { handle: "nw", start: { x: 40, y: 30 }, end: { x: 20, y: 10 }, anchor: { x: 100, y: 70 } },
      { handle: "ne", start: { x: 100, y: 30 }, end: { x: 120, y: 10 }, anchor: { x: 40, y: 70 } },
      { handle: "se", start: { x: 100, y: 70 }, end: { x: 120, y: 90 }, anchor: { x: 40, y: 30 } },
      { handle: "sw", start: { x: 40, y: 70 }, end: { x: 20, y: 90 }, anchor: { x: 100, y: 30 } },
    ] as const;
    for (const displayScale of [0.5, 2]) {
      for (const scenario of scenarios) {
        const widget = await openScreenshotEditor();
        const canvas = screenshotCanvas({ left: 0, top: 0, width: 200 * displayScale, height: 100 * displayScale });
        clickButton("Rectangle");
        pointerDrag(canvas, scaledPoint({ x: 40, y: 30 }, displayScale), [scaledPoint({ x: 100, y: 70 }, displayScale)], scaledPoint({ x: 100, y: 70 }, displayScale), 73);
        pointerDrag(canvas, scaledPoint(scenario.start, displayScale), [scaledPoint(scenario.end, displayScale)], scaledPoint(scenario.end, displayScale), 73);
        clickButton("Save");
        await waitUntil(() => hasButton("Download screenshot"));
        const rectangle = (await exportPayload()).screenshot.annotations[0];
        const oppositeX = scenario.handle.includes("w") ? rectangle.x + rectangle.width : rectangle.x;
        const oppositeY = scenario.handle.includes("n") ? rectangle.y + rectangle.height : rectangle.y;
        expect(oppositeX).toBeCloseTo(scenario.anchor.x, 10);
        expect(oppositeY).toBeCloseTo(scenario.anchor.y, 10);
        expect(rectangle.width).toBe(80);
        expect(rectangle.height).toBe(60);
        widget.unmount();
      }
    }
  });

  it("clamps resized geometry to the minimum without moving the opposite anchor", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 100, height: 50 });
    clickButton("Rectangle");
    pointerDrag(canvas, { x: 20, y: 15 }, [{ x: 50, y: 35 }], { x: 50, y: 35 }, 88);
    pointerDrag(canvas, { x: 50, y: 35 }, [{ x: 15, y: 10 }], { x: 15, y: 10 }, 88);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    const rectangle = (await exportPayload()).screenshot.annotations[0];

    expect(rectangle).toMatchObject({ x: 40, y: 30, width: 8, height: 8 });
    widget.unmount();
  });
});
