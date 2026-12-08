import { describe, expect, it } from "bun:test";
import {
  annotationBounds,
  boxAnnotation,
  findAnnotationAtPoint,
  moveAnnotation,
  resizeAnnotationFromHandle,
  resizeHandleAtPoint,
} from "../src/annotation/geometry";
import type { ScreenshotAnnotation } from "../src/index";

const rectangle: ScreenshotAnnotation = { id: "rectangle", kind: "rectangle", x: 100, y: 100, width: 80, height: 40 };
const arrow: ScreenshotAnnotation = { id: "arrow", kind: "arrow", x: 200, y: 200, width: -100, height: 0 };
const drawing: ScreenshotAnnotation = { id: "drawing", kind: "draw", points: [{ x: 10, y: 30 }, { x: 40, y: 10 }, { x: 25, y: 50 }] };

describe("annotation geometry", () => {
  it("normalizes a box dragged up and left, and keeps an arrow's direction", () => {
    expect(boxAnnotation("rectangle", { x: 90, y: 70 }, { x: 30, y: 20 }, "box")).toEqual({ id: "box", kind: "rectangle", x: 30, y: 20, width: 60, height: 50 });
    expect(boxAnnotation("arrow", { x: 90, y: 70 }, { x: 30, y: 20 }, "arrow")).toEqual({ id: "arrow", kind: "arrow", x: 90, y: 70, width: -60, height: -50 });
  });

  it("drops gestures too small to be intentional", () => {
    expect(boxAnnotation("circle", { x: 10, y: 10 }, { x: 60, y: 15 })).toBeNull();
    expect(boxAnnotation("arrow", { x: 10, y: 10 }, { x: 14, y: 14 })).toBeNull();
  });

  it("bounds arrows drawn backwards and freehand strokes", () => {
    expect(annotationBounds(arrow)).toEqual({ x: 100, y: 200, width: 100, height: 0 });
    expect(annotationBounds(drawing)).toEqual({ x: 10, y: 10, width: 30, height: 40 });
  });

  it("hits the topmost annotation under the pointer", () => {
    const overlapping: ScreenshotAnnotation = { ...rectangle, id: "on-top", x: 150 };

    expect(findAnnotationAtPoint([rectangle, overlapping], { x: 160, y: 120 })?.id).toBe("on-top");
    expect(findAnnotationAtPoint([rectangle, overlapping], { x: 110, y: 120 })?.id).toBe("rectangle");
    expect(findAnnotationAtPoint([rectangle, overlapping], { x: 90, y: 120 })).toBeUndefined();
  });

  it("measures line hit tolerance in display pixels", () => {
    expect(findAnnotationAtPoint([arrow], { x: 150, y: 215 })?.id).toBe("arrow");
    expect(findAnnotationAtPoint([arrow], { x: 150, y: 225 })).toBeUndefined();
    expect(findAnnotationAtPoint([arrow], { x: 150, y: 225 }, 0.5, 0.5)?.id).toBe("arrow");
    expect(findAnnotationAtPoint([drawing], { x: 25, y: 20 })?.id).toBe("drawing");
  });

  it("moves every kind of annotation without changing its size", () => {
    expect(moveAnnotation(rectangle, 5, -10)).toEqual({ ...rectangle, x: 105, y: 90 });
    expect(annotationBounds(moveAnnotation(drawing, 5, -10))).toEqual({ x: 15, y: 0, width: 30, height: 40 });
  });

  it("picks the nearest resize handle within reach", () => {
    expect(resizeHandleAtPoint(rectangle, { x: 178, y: 138 }, 1, 1)).toBe("se");
    expect(resizeHandleAtPoint(rectangle, { x: 102, y: 101 }, 1, 1)).toBe("nw");
    expect(resizeHandleAtPoint(rectangle, { x: 140, y: 120 }, 1, 1)).toBeNull();
    expect(resizeHandleAtPoint(rectangle, { x: 195, y: 155 }, 0.5, 0.5)).toBe("se");
  });

  it("resizes a box from a corner while the opposite corner stays put", () => {
    expect(annotationBounds(resizeAnnotationFromHandle(rectangle, "se", 20, 10))).toEqual({ x: 100, y: 100, width: 100, height: 50 });
    expect(annotationBounds(resizeAnnotationFromHandle(rectangle, "nw", -20, -10))).toEqual({ x: 80, y: 90, width: 100, height: 50 });
  });
});
