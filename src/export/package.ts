import type { FeedbackElementComment, FeedbackReportPayload, FeedbackSelectedElement } from "../types.js";
import type { RecordingState, ScreenshotState } from "../draft/items.js";
import type { ZipFileEntry } from "./zip.js";
import { imageExtension } from "./naming.js";

export interface FeedbackExportSnapshot {
  readonly payload: FeedbackReportPayload;
  readonly files: ZipFileEntry[];
}

export interface FeedbackExportItems {
  readonly elementComments: readonly FeedbackElementComment[];
  readonly screenshots: readonly ScreenshotState[];
  readonly recordings: readonly RecordingState[];
  readonly activeScreenshotId: string | null;
  readonly selectedElement: FeedbackSelectedElement | null;
}

export type FeedbackExportContext = Pick<FeedbackReportPayload,
  "projectKey" | "environment" | "reviewSessionId" | "release" | "url" | "path" | "page" | "browser" | "createdAt"
>;

/** Freeze the report and its attachments together, so re-export survives later edits or removals. */
export function createFeedbackExport(items: FeedbackExportItems, context: FeedbackExportContext): FeedbackExportSnapshot {
  const { screenshots, recordings, elementComments } = items;
  const files: ZipFileEntry[] = [];
  const screenshotPayloads = screenshots.map((item, index): NonNullable<FeedbackReportPayload["screenshot"]> => {
    // Annotated renders are PNG while originals keep the provider's type, so each file is named from its own Blob.
    const contentType = item.blob.type || item.contentType;
    const filename = `feedback-screenshot-${index + 1}.${imageExtension(contentType)}`;
    const originalFilename = item.annotations.length > 0
      ? `feedback-screenshot-${index + 1}-original.${imageExtension(item.originalBlob.type || contentType)}` : undefined;
    files.push({ path: `screenshots/${filename}`, blob: item.blob });
    if (originalFilename) files.push({ path: `screenshots/${originalFilename}`, blob: item.originalBlob });
    return {
      kind: "image", filename, originalFilename,
      contentType, sizeBytes: item.blob.size,
      width: item.width, height: item.height, captureMode: item.captureMode,
      selectionRect: item.selectionRect, annotated: item.annotations.length > 0,
      annotationsCount: item.annotations.length, annotations: item.annotations,
      notes: item.notes, page: item.page,
    };
  });
  const recordingPayloads = recordings.map((item, index): FeedbackReportPayload["recordings"][number] => {
    const filename = `feedback-recording-${index + 1}.${item.extension}`;
    files.push({ path: `recordings/${filename}`, blob: item.blob });
    return {
      kind: "video", filename, contentType: item.contentType, sizeBytes: item.blob.size,
      durationMs: item.durationMs, createdAt: item.createdAt, audioSources: item.audioSources,
      microphoneCaptured: item.microphoneCaptured, displayAudioCaptured: item.displayAudioCaptured,
      mimeType: item.mimeType, startedPage: item.startedPage, endedPage: item.endedPage,
    };
  });
  const activeIndex = screenshots.findIndex((item) => item.id === items.activeScreenshotId);
  const payload: FeedbackReportPayload = {
    schemaVersion: 1,
    ...context,
    type: "bug", priority: "medium",
    title: feedbackTitle(items), description: feedbackDescription(items),
    expectedBehavior: undefined, contact: undefined,
    selectedElement: items.selectedElement, elementComments: [...elementComments],
    recording: recordingPayloads[0] ?? null, recordings: recordingPayloads,
    screenshot: screenshotPayloads[activeIndex >= 0 ? activeIndex : 0] ?? null,
    screenshots: screenshotPayloads,
  };
  const json = JSON.stringify(payload, null, 2);
  return {
    payload: JSON.parse(json) as FeedbackReportPayload,
    files: [{ path: "feedback.json", blob: new Blob([json], { type: "application/json" }) }, ...files],
  };
}

function feedbackTitle({ elementComments, screenshots, recordings }: FeedbackExportItems) {
  if (elementComments.length > 0) return `${elementComments.length} commented element${elementComments.length === 1 ? "" : "s"}`;
  if (screenshots.length > 0 && recordings.length > 0) return "Screenshot and recording feedback";
  if (screenshots.length > 0) return "Screenshot feedback";
  if (recordings.length > 0) return "Recording feedback";
  return "Feedback";
}

function feedbackDescription({ elementComments, screenshots, recordings }: FeedbackExportItems) {
  const totalComments = elementComments.reduce((sum, item) => sum + item.comments.length, 0);
  const parts = [
    totalComments > 0 ? `${totalComments} component comment${totalComments === 1 ? "" : "s"}` : null,
    screenshots.length > 0 ? `${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"}${screenshots.some((item) => item.annotations.length > 0) ? " with annotations" : ""}` : null,
    recordings.length > 0 ? `${recordings.length} screen recording${recordings.length === 1 ? "" : "s"}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `Captured ${parts.join(", ")}.` : "No additional feedback details were entered.";
}
