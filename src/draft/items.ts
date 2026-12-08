import type { FeedbackElementComment, FeedbackPageContext, FeedbackSelectedElement, ScreenshotAnnotation, ViewportSelectionRect } from "../types";
import { samePage } from "../page-context";

export interface RecordingState {
  readonly id: string;
  readonly blob: Blob;
  readonly url: string;
  readonly contentType: string;
  readonly durationMs: number;
  readonly createdAt: string;
  readonly extension: string;
  readonly mimeType: string;
  readonly audioSources: Array<"microphone" | "display">;
  readonly microphoneCaptured: boolean;
  readonly displayAudioCaptured: boolean;
  readonly startedPage: FeedbackPageContext;
  readonly endedPage: FeedbackPageContext;
}

export interface ScreenshotState {
  readonly id: string;
  readonly blob: Blob;
  readonly url: string;
  readonly originalBlob: Blob;
  readonly originalUrl: string;
  readonly dataUrl: string;
  readonly width: number;
  readonly height: number;
  readonly contentType: string;
  readonly captureMode: "full" | "selection";
  readonly selectionRect?: ViewportSelectionRect;
  annotations: ScreenshotAnnotation[];
  readonly notes: string[];
  readonly page: FeedbackPageContext;
}

interface PersistedRecordingState extends Omit<RecordingState, "url"> {}

interface PersistedScreenshotState extends Omit<ScreenshotState, "url" | "originalUrl" | "dataUrl"> {}

export interface FeedbackDraft {
  readonly elementComments: FeedbackElementComment[];
  readonly recordings: PersistedRecordingState[];
  readonly screenshots: PersistedScreenshotState[];
  readonly activeRecordingId: string | null;
  readonly activeScreenshotId: string | null;
}

export function addCommentForElement(items: FeedbackElementComment[], element: FeedbackSelectedElement, page: FeedbackPageContext, comment: string) {
  const existing = items.find((item) => samePage(item.page, page) && sameElement(item.element, element));
  if (!existing) return [{ element, comments: [comment], page }, ...items];
  return items.map((item) => samePage(item.page, page) && sameElement(item.element, element) ? { ...item, comments: [...item.comments, comment] } : item);
}

export function appendCommentAtIndex(items: FeedbackElementComment[], elementIndex: number, comment: string) {
  return items.map((item, itemIndex) => itemIndex === elementIndex ? { ...item, comments: [...item.comments, comment] } : item);
}

export function updateElementComment(items: FeedbackElementComment[], elementIndex: number, commentIndex: number, comment: string) {
  return items.map((item, itemIndex) => {
    if (itemIndex !== elementIndex) return item;
    return {
      ...item,
      comments: item.comments.map((value, valueIndex) => valueIndex === commentIndex ? comment : value),
    };
  });
}

export function removeElementComment(items: FeedbackElementComment[], elementIndex: number, commentIndex: number) {
  return items.flatMap((item, itemIndex) => {
    if (itemIndex !== elementIndex) return [item];
    const comments = item.comments.filter((_, valueIndex) => valueIndex !== commentIndex);
    return comments.length > 0 ? [{ ...item, comments }] : [];
  });
}

export function elementDisplayName(element: FeedbackSelectedElement) {
  const visibleText = element.ariaLabel || element.text || element.nearbyText || element.placeholder || element.name;
  return compactText(visibleText) || "Selected area";
}

function compactText(value: string | undefined) {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function sameElement(a: FeedbackSelectedElement, b: FeedbackSelectedElement) {
  return a.selector === b.selector && a.humanLabel === b.humanLabel;
}

export function revokeScreenshot(state: ScreenshotState) {
  URL.revokeObjectURL(state.url);
  URL.revokeObjectURL(state.originalUrl);
}

export function revokeRecording(state: RecordingState) {
  URL.revokeObjectURL(state.url);
}
