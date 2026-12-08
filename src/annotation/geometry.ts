import type { ScreenshotAnnotation } from "../types";

export type ResizeHandle = "nw" | "ne" | "se" | "sw";

export const TEXT_BASE_FONT_SIZE = 18;

export function samePoint(a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }) {
  return a.x === b.x && a.y === b.y;
}

export function eventClientPoint(event: PointerEvent) {
  return { x: event.clientX, y: event.clientY };
}

export function pointWithClientDelta(point: { readonly x: number; readonly y: number }, previousClient: { readonly x: number; readonly y: number }, client: { readonly x: number; readonly y: number }) {
  return { x: point.x + client.x - previousClient.x, y: point.y + client.y - previousClient.y };
}

export function offsetAnnotation(annotation: ScreenshotAnnotation, offsetX: number, offsetY: number): ScreenshotAnnotation {
  if (annotation.kind === "draw") {
    return { ...annotation, points: annotation.points.map((point) => ({ x: point.x + offsetX, y: point.y + offsetY })) };
  }
  return { ...annotation, x: annotation.x + offsetX, y: annotation.y + offsetY };
}

export function boxAnnotation(kind: "circle" | "rectangle" | "arrow", start: { x: number; y: number }, end: { x: number; y: number }, id = annotationId()): ScreenshotAnnotation | null {
  if (kind === "arrow") {
    if (Math.hypot(end.x - start.x, end.y - start.y) < 8) return null;
    return { id, kind, x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y };
  }
  const x = Math.min(start.x, end.x);
  const y = Math.min(start.y, end.y);
  const width = Math.abs(end.x - start.x);
  const height = Math.abs(end.y - start.y);
  if (width < 8 || height < 8) return null;
  return { id, kind, x, y, width, height };
}

export function findAnnotationAtPoint(annotations: ScreenshotAnnotation[], point: { x: number; y: number }, displayScaleX = 1, displayScaleY = 1) {
  return [...annotations].reverse().find((annotation) => annotationContainsPoint(annotation, point, displayScaleX, displayScaleY));
}

function annotationContainsPoint(annotation: ScreenshotAnnotation, point: { x: number; y: number }, displayScaleX = 1, displayScaleY = 1) {
  if (annotation.kind === "text") return point.x >= annotation.x && point.x <= annotation.x + annotation.width && point.y >= annotation.y && point.y <= annotation.y + annotation.height;
  if (annotation.kind === "circle" || annotation.kind === "rectangle") return point.x >= annotation.x && point.x <= annotation.x + annotation.width && point.y >= annotation.y && point.y <= annotation.y + annotation.height;
  const displayPoint = scalePoint(point, displayScaleX, displayScaleY);
  if (annotation.kind === "arrow") {
    return pointNearLine(displayPoint, scalePoint({ x: annotation.x, y: annotation.y }, displayScaleX, displayScaleY), scalePoint({ x: annotation.x + annotation.width, y: annotation.y + annotation.height }, displayScaleX, displayScaleY), 18);
  }
  const displayPoints = annotation.points.map((item) => scalePoint(item, displayScaleX, displayScaleY));
  if (displayPoints.length === 1) return pointNearLine(displayPoint, displayPoints[0]!, displayPoints[0]!, 18);
  return displayPoints.slice(1).some((end, index) => pointNearLine(displayPoint, displayPoints[index]!, end, 18));
}

function scalePoint(point: { x: number; y: number }, scaleX: number, scaleY: number) {
  return { x: point.x * scaleX, y: point.y * scaleY };
}

function pointNearLine(point: { x: number; y: number }, start: { x: number; y: number }, end: { x: number; y: number }, tolerance: number) {
  const lengthSquared = (end.x - start.x) ** 2 + (end.y - start.y) ** 2;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y) <= tolerance;
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)) / lengthSquared));
  const projection = { x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y) };
  return Math.hypot(point.x - projection.x, point.y - projection.y) <= tolerance;
}

export function resizeHandleAtPoint(annotation: ScreenshotAnnotation, point: { x: number; y: number }, scaleX: number, scaleY: number): ResizeHandle | null {
  const bounds = annotationBounds(annotation);
  const handles: Array<{ handle: ResizeHandle; x: number; y: number }> = [
    { handle: "nw", x: bounds.x, y: bounds.y },
    { handle: "ne", x: bounds.x + bounds.width, y: bounds.y },
    { handle: "se", x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { handle: "sw", x: bounds.x, y: bounds.y + bounds.height },
  ];
  return handles
    .map((handle) => ({
      handle: handle.handle,
      dx: Math.abs(point.x - handle.x) * scaleX,
      dy: Math.abs(point.y - handle.y) * scaleY,
    }))
    .filter(({ dx, dy }) => dx <= 10 && dy <= 10)
    .sort((a, b) => a.dx ** 2 + a.dy ** 2 - b.dx ** 2 - b.dy ** 2)[0]?.handle ?? null;
}

export function moveAnnotation(annotation: ScreenshotAnnotation, dx: number, dy: number): ScreenshotAnnotation {
  if (annotation.kind === "draw") return { ...annotation, points: annotation.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) };
  return { ...annotation, x: annotation.x + dx, y: annotation.y + dy };
}

export function resizeAnnotationFromHandle(annotation: ScreenshotAnnotation, handle: ResizeHandle, dx: number, dy: number): ScreenshotAnnotation {
  const bounds = annotationBounds(annotation);
  const west = handle === "nw" || handle === "sw";
  const north = handle === "nw" || handle === "ne";
  const anchor = { x: west ? bounds.x + bounds.width : bounds.x, y: north ? bounds.y + bounds.height : bounds.y };
  const dragged = {
    x: (west ? bounds.x : bounds.x + bounds.width) + dx,
    y: (north ? bounds.y : bounds.y + bounds.height) + dy,
  };

  if (annotation.kind === "text") {
    const originalVector = { x: west ? -bounds.width : bounds.width, y: north ? -bounds.height : bounds.height };
    const desiredVector = { x: dragged.x - anchor.x, y: dragged.y - anchor.y };
    const lengthSquared = originalVector.x ** 2 + originalVector.y ** 2;
    const requestedScale = lengthSquared > 0 ? (desiredVector.x * originalVector.x + desiredVector.y * originalVector.y) / lengthSquared : 1;
    const fontSize = Math.max(8, annotation.fontSize * requestedScale);
    const geometry = textAnnotationGeometry(annotation.text, fontSize);
    return {
      ...annotation,
      x: west ? anchor.x - geometry.width : anchor.x,
      y: north ? anchor.y - geometry.height : anchor.y,
      fontSize,
      ...geometry,
    };
  }

  const target = {
    x: west ? Math.min(dragged.x, anchor.x - 8) : anchor.x,
    y: north ? Math.min(dragged.y, anchor.y - 8) : anchor.y,
    width: west ? anchor.x - Math.min(dragged.x, anchor.x - 8) : Math.max(8, dragged.x - anchor.x),
    height: north ? anchor.y - Math.min(dragged.y, anchor.y - 8) : Math.max(8, dragged.y - anchor.y),
  };
  if (annotation.kind === "circle" || annotation.kind === "rectangle") return { ...annotation, ...target };

  const sourcePoints = annotation.kind === "draw" ? annotation.points : [
    { x: annotation.x, y: annotation.y },
    { x: annotation.x + annotation.width, y: annotation.y + annotation.height },
  ];
  const sourceCorner = { x: west ? bounds.x : bounds.x + bounds.width, y: north ? bounds.y : bounds.y + bounds.height };
  const sourceVector = { x: sourceCorner.x - anchor.x, y: sourceCorner.y - anchor.y };
  const targetVector = {
    x: clampedResizeVector(sourceVector.x, dragged.x - anchor.x, west ? -1 : 1),
    y: clampedResizeVector(sourceVector.y, dragged.y - anchor.y, north ? -1 : 1),
  };
  const transformed = sourcePoints.map((point, index) => {
    const order = sourcePoints.length > 1 ? index / (sourcePoints.length - 1) : 0;
    const xScale = resizePointScale(point.x - anchor.x, sourceVector.x, point.y - anchor.y, sourceVector.y, order);
    const yScale = resizePointScale(point.y - anchor.y, sourceVector.y, point.x - anchor.x, sourceVector.x, order);
    return { x: anchor.x + xScale * targetVector.x, y: anchor.y + yScale * targetVector.y };
  });
  if (annotation.kind === "draw") return { ...annotation, points: transformed };
  const [start, end] = transformed;
  if (!start || !end) return annotation;
  return { ...annotation, x: start.x, y: start.y, width: end.x - start.x, height: end.y - start.y };
}

function clampedResizeVector(source: number, desired: number, fallbackSign: -1 | 1) {
  if (source === 0 && desired === 0) return 0;
  const sign = source === 0 ? desired === 0 ? fallbackSign : Math.sign(desired) : Math.sign(source);
  return sign * Math.max(8, sign * desired);
}

function resizePointScale(primary: number, primaryVector: number, secondary: number, secondaryVector: number, fallback: number) {
  if (primaryVector !== 0) return primary / primaryVector;
  if (secondaryVector !== 0) return secondary / secondaryVector;
  return fallback;
}

export function annotationBounds(annotation: ScreenshotAnnotation) {
  if (annotation.kind === "arrow") {
    const endX = annotation.x + annotation.width;
    const endY = annotation.y + annotation.height;
    const x = Math.min(annotation.x, endX);
    const y = Math.min(annotation.y, endY);
    return { x, y, width: Math.abs(annotation.width), height: Math.abs(annotation.height) };
  }
  if (annotation.kind !== "draw") return { x: annotation.x, y: annotation.y, width: annotation.width, height: annotation.height };
  const xs = annotation.points.map((point) => point.x);
  const ys = annotation.points.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function annotationLabel(annotation: ScreenshotAnnotation, index: number) {
  if (annotation.kind === "text") return `Text ${index + 1}: ${annotation.text}`;
  if (annotation.kind === "circle") return `Circle ${index + 1}`;
  if (annotation.kind === "rectangle") return `Rectangle ${index + 1}`;
  if (annotation.kind === "arrow") return `Arrow ${index + 1}`;
  return `Drawing ${index + 1}`;
}

export function textAnnotationGeometry(value: string, fontSize = TEXT_BASE_FONT_SIZE) {
  const lines = value.split("\n");
  const scale = fontSize / TEXT_BASE_FONT_SIZE;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = document.createElement("canvas").getContext("2d");
  } catch {
    context = null;
  }
  if (context) context.font = `700 ${TEXT_BASE_FONT_SIZE}px Inter, ui-sans-serif, system-ui, sans-serif`;
  const longest = Math.max(0, ...lines.map((line) => context?.measureText(line).width ?? line.length * TEXT_BASE_FONT_SIZE * 0.58));
  return {
    width: Math.max(48, longest + 16) * scale,
    height: Math.max(30, lines.length * TEXT_BASE_FONT_SIZE * 1.2 + 10) * scale,
  };
}

export function annotationId() {
  return `annotation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
