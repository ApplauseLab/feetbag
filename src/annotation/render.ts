import type { ScreenshotAnnotation } from "../types";
import type { ScreenshotState } from "../draft/items";
import { canvasToBlob, imageFromBlob } from "../capture/image";
import { annotationBounds, TEXT_BASE_FONT_SIZE } from "./geometry";

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  ctx.lineTo(x + radius, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function renderScreenshotAnnotations(canvas: HTMLCanvasElement, state: ScreenshotState, selectedId: string | null) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const scaleX = canvas.width / state.width;
  const scaleY = canvas.height / state.height;
  for (const annotation of state.annotations) renderAnnotation(ctx, annotation, scaleX, scaleY);
  const selected = state.annotations.find((annotation) => annotation.id === selectedId);
  if (selected) renderSelection(ctx, selected, scaleX, scaleY);
}

export async function composeScreenshotBlob(state: ScreenshotState, annotations: ScreenshotAnnotation[]) {
  const image = await imageFromBlob(state.originalBlob);
  const canvas = document.createElement("canvas");
  canvas.width = state.width;
  canvas.height = state.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create screenshot composition canvas");
  ctx.drawImage(image, 0, 0, state.width, state.height);
  for (const annotation of annotations) renderAnnotation(ctx, annotation, 1, 1);
  return canvasToBlob(canvas);
}

export function renderAnnotation(ctx: CanvasRenderingContext2D, annotation: ScreenshotAnnotation, scaleX: number, scaleY: number) {
  if (annotation.kind === "draw") {
    if (annotation.points.length < 2) return;
    ctx.strokeStyle = "#f97316";
    ctx.lineWidth = 4 * Math.max(scaleX, scaleY);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    const [firstPoint, ...rest] = annotation.points;
    if (!firstPoint) return;
    ctx.moveTo(firstPoint.x * scaleX, firstPoint.y * scaleY);
    for (const point of rest) ctx.lineTo(point.x * scaleX, point.y * scaleY);
    ctx.stroke();
    return;
  }
  if (annotation.kind === "circle") {
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 5 * Math.max(scaleX, scaleY);
    ctx.beginPath();
    ctx.ellipse((annotation.x + annotation.width / 2) * scaleX, (annotation.y + annotation.height / 2) * scaleY, annotation.width * scaleX / 2, annotation.height * scaleY / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
    return;
  }
  if (annotation.kind === "rectangle") {
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 5 * Math.max(scaleX, scaleY);
    ctx.strokeRect(annotation.x * scaleX, annotation.y * scaleY, annotation.width * scaleX, annotation.height * scaleY);
    return;
  }
  if (annotation.kind === "arrow") {
    renderArrow(ctx, annotation, scaleX, scaleY);
    return;
  }
  const textScale = annotation.fontSize / TEXT_BASE_FONT_SIZE;
  const fontScale = Math.max(scaleX, scaleY);
  ctx.font = `700 ${annotation.fontSize * fontScale}px Inter, ui-sans-serif, system-ui, sans-serif`;
  ctx.textBaseline = "top";
  ctx.fillStyle = "rgba(255,255,255,.94)";
  roundRect(ctx, annotation.x * scaleX, annotation.y * scaleY, annotation.width * scaleX, annotation.height * scaleY, 8 * textScale * Math.max(scaleX, scaleY));
  ctx.fill();
  ctx.strokeStyle = "#ef4444";
  ctx.lineWidth = 2 * textScale * Math.max(scaleX, scaleY);
  roundRect(ctx, annotation.x * scaleX, annotation.y * scaleY, annotation.width * scaleX, annotation.height * scaleY, 8 * textScale * Math.max(scaleX, scaleY));
  ctx.stroke();
  ctx.fillStyle = "#111827";
  const lineHeight = annotation.fontSize * 1.2 * fontScale;
  annotation.text.split("\n").forEach((line, index) => {
    ctx.fillText(line, (annotation.x + 8 * textScale) * scaleX, (annotation.y + 5 * textScale) * scaleY + index * lineHeight);
  });
}

function renderArrow(ctx: CanvasRenderingContext2D, annotation: Extract<ScreenshotAnnotation, { kind: "arrow" }>, scaleX: number, scaleY: number) {
  const start = { x: annotation.x * scaleX, y: annotation.y * scaleY };
  const end = { x: (annotation.x + annotation.width) * scaleX, y: (annotation.y + annotation.height) * scaleY };
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const headLength = 18 * Math.max(scaleX, scaleY);
  ctx.strokeStyle = "#ef4444";
  ctx.fillStyle = "#ef4444";
  ctx.lineWidth = 5 * Math.max(scaleX, scaleY);
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(end.x, end.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(end.x, end.y);
  ctx.lineTo(end.x - headLength * Math.cos(angle - Math.PI / 6), end.y - headLength * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(end.x - headLength * Math.cos(angle + Math.PI / 6), end.y - headLength * Math.sin(angle + Math.PI / 6));
  ctx.closePath();
  ctx.fill();
}

export function renderSelection(ctx: CanvasRenderingContext2D, annotation: ScreenshotAnnotation, scaleX: number, scaleY: number, pixelScaleX = 1, pixelScaleY = 1) {
  const bounds = annotationBounds(annotation);
  const x = bounds.x * scaleX;
  const y = bounds.y * scaleY;
  const width = bounds.width * scaleX;
  const height = bounds.height * scaleY;
  ctx.save();
  const pixelScale = Math.max(pixelScaleX, pixelScaleY);
  ctx.setLineDash([6 * pixelScale, 4 * pixelScale]);
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 2 * pixelScale;
  ctx.strokeRect(x - 4 * pixelScaleX, y - 4 * pixelScaleY, width + 8 * pixelScaleX, height + 8 * pixelScaleY);
  ctx.setLineDash([]);
  ctx.fillStyle = "#2563eb";
  ctx.strokeStyle = "white";
  ctx.lineWidth = 2 * pixelScale;
  const handleWidth = 10 * pixelScaleX;
  const handleHeight = 10 * pixelScaleY;
  const handles = [
    { x: x - 4 * pixelScaleX, y: y - 4 * pixelScaleY },
    { x: x + width + 4 * pixelScaleX, y: y - 4 * pixelScaleY },
    { x: x + width + 4 * pixelScaleX, y: y + height + 4 * pixelScaleY },
    { x: x - 4 * pixelScaleX, y: y + height + 4 * pixelScaleY },
  ];
  for (const handle of handles) {
    ctx.fillRect(handle.x - handleWidth / 2, handle.y - handleHeight / 2, handleWidth, handleHeight);
    ctx.strokeRect(handle.x - handleWidth / 2, handle.y - handleHeight / 2, handleWidth, handleHeight);
  }
  ctx.restore();
}

export function eventPointToImagePoint(canvas: HTMLCanvasElement, state: ScreenshotState, event: MouseEvent | PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * state.width / rect.width,
    y: (event.clientY - rect.top) * state.height / rect.height,
  };
}
