import { describe, expect, it } from "bun:test";
import { createFeedbackExport, type FeedbackExportContext, type FeedbackExportItems } from "../src/export/package";
import { imageExtension } from "../src/export/naming";
import type { ScreenshotState, RecordingState } from "../src/draft/items";

const page = { title: "Orders", origin: "https://example.test", route: "/orders", pathname: "/orders", search: "", hash: "", referrer: "" };
const context: FeedbackExportContext = {
  projectKey: "test", environment: "staging", reviewSessionId: "review", release: "abc",
  url: "https://example.test/orders", path: "/orders", page, createdAt: "2026-01-01T00:00:00.000Z",
  browser: { userAgent: "test", language: "en", viewport: { width: 800, height: 600 }, screen: { width: 800, height: 600 }, timezone: "UTC" },
};
const empty: FeedbackExportItems = { screenshots: [], recordings: [], elementComments: [], selectedElement: null, activeScreenshotId: null };

function screenshot(id: string, annotated = false): ScreenshotState {
  return {
    id, blob: new Blob([`composed-${id}`], { type: "image/png" }), originalBlob: new Blob([`original-${id}`]),
    url: "blob:preview", width: 800, height: 600,
    contentType: "image/png", captureMode: "full", page, notes: ["Initial note"],
    annotations: annotated ? [{ id: "annotation", kind: "rectangle", x: 5, y: 10, width: 20, height: 30 }] : [],
  };
}

describe("feedback export package", () => {
  it("exports an empty report with no attachments", async () => {
    const snapshot = createFeedbackExport(empty, context);
    expect(snapshot.payload).toMatchObject({ title: "Feedback", description: "No additional feedback details were entered.", screenshot: null, recording: null, screenshots: [], recordings: [] });
    expect(snapshot.files.map((file) => file.path)).toEqual(["feedback.json"]);
    expect(JSON.parse(await snapshot.files[0]!.blob.text())).toEqual(snapshot.payload);
  });

  it("uses the same filenames in metadata and attachments, with originals only for annotated screenshots", async () => {
    const screenshots = [screenshot("plain"), screenshot("marked", true)];
    const recording: RecordingState = {
      id: "recording", blob: new Blob(["video"], { type: "video/mp4" }), url: "blob:video",
      contentType: "video/mp4", mimeType: "video/mp4", extension: "mp4", durationMs: 1200,
      createdAt: context.createdAt, audioSources: ["microphone"], microphoneCaptured: true,
      displayAudioCaptured: false, startedPage: page, endedPage: page,
    };
    const snapshot = createFeedbackExport({ ...empty, screenshots, recordings: [recording], activeScreenshotId: "marked" }, context);
    const paths = snapshot.files.map((file) => file.path);
    expect(paths).toEqual(["feedback.json", "screenshots/feedback-screenshot-1.png", "screenshots/feedback-screenshot-2.png", "screenshots/feedback-screenshot-2-original.png", "recordings/feedback-recording-1.mp4"]);
    for (const shot of snapshot.payload.screenshots) {
      expect(paths).toContain(`screenshots/${shot.filename}`);
      if (shot.originalFilename) expect(paths).toContain(`screenshots/${shot.originalFilename}`);
    }
    expect(snapshot.payload.screenshot).toEqual(snapshot.payload.screenshots[1]!);
    expect(snapshot.payload.recording).toEqual(snapshot.payload.recordings[0]!);
    expect(snapshot.payload.title).toBe("Screenshot and recording feedback");
    expect(snapshot.files[3]!.blob).toBe(screenshots[1]!.originalBlob);
    expect(snapshot.files[4]!.blob).toBe(recording.blob);
  });

  it("falls back to the first screenshot if the active item is missing", () => {
    const snapshot = createFeedbackExport({ ...empty, screenshots: [screenshot("first")], activeScreenshotId: "missing" }, context);
    expect(snapshot.payload.screenshot?.filename).toBe("feedback-screenshot-1.png");
  });

  it("names provider screenshots from each file's actual type", () => {
    const provided = (id: string, type: string, annotated: boolean): ScreenshotState => {
      const original = new Blob([`original-${id}`], { type });
      const shot = screenshot(id, annotated);
      return { ...shot, originalBlob: original, blob: annotated ? shot.blob : original, contentType: annotated ? "image/png" : type };
    };
    const screenshots = [provided("jpeg", "image/jpeg", false), provided("webp", "image/webp", true), provided("svg", "image/svg+xml", false)];
    const snapshot = createFeedbackExport({ ...empty, screenshots }, context);
    expect(snapshot.files.map((file) => file.path).slice(1)).toEqual([
      "screenshots/feedback-screenshot-1.jpg", "screenshots/feedback-screenshot-2.png",
      "screenshots/feedback-screenshot-2-original.webp", "screenshots/feedback-screenshot-3.svg",
    ]);
    expect(snapshot.payload.screenshots.map((shot) => [shot.filename, shot.originalFilename, shot.contentType])).toEqual([
      ["feedback-screenshot-1.jpg", undefined, "image/jpeg"],
      ["feedback-screenshot-2.png", "feedback-screenshot-2-original.webp", "image/png"],
      ["feedback-screenshot-3.svg", undefined, "image/svg+xml"],
    ]);
  });

  it("names untyped Blobs from the stored content type, so an untyped annotated original is named png", () => {
    const declared = { ...screenshot("declared"), blob: new Blob(["jpeg"]), contentType: "image/jpeg" };
    // Capture stores the rendered PNG's type, so an untyped JPEG original from a provider cannot be identified.
    const annotatedJpeg = { ...screenshot("annotated", true), originalBlob: new Blob(["jpeg"]), contentType: "image/png" };
    const untyped = { ...screenshot("untyped"), blob: new Blob(["png"]), contentType: "" };
    const snapshot = createFeedbackExport({ ...empty, screenshots: [declared, annotatedJpeg, untyped] }, context);
    expect(snapshot.payload.screenshots.map((shot) => [shot.filename, shot.originalFilename, shot.contentType])).toEqual([
      ["feedback-screenshot-1.jpg", undefined, "image/jpeg"],
      ["feedback-screenshot-2.png", "feedback-screenshot-2-original.png", "image/png"],
      ["feedback-screenshot-3.png", undefined, ""],
    ]);
  });

  it("caps and sanitizes unknown image subtypes", () => {
    expect(imageExtension(`image/x-${"long".repeat(20)}`)).toBe("x-longlonglonglo");
    expect(imageExtension("image/vnd.ms-photo; q=1")).toBe("vnd-ms-photo");
    expect(imageExtension("application/octet-stream")).toBe("png");
  });

  it("retains the exported metadata and blobs after the source draft changes", async () => {
    const shot = screenshot("one", true);
    const items = { ...empty, screenshots: [shot] };
    const snapshot = createFeedbackExport(items, context);
    shot.notes.push("Later note");
    shot.annotations.length = 0;
    items.screenshots.length = 0;
    expect(snapshot.payload.screenshots[0]!.notes).toEqual(["Initial note"]);
    expect(snapshot.payload.screenshots[0]!.annotations).toHaveLength(1);
    expect(snapshot.files).toHaveLength(3);
    expect(await snapshot.files[1]!.blob.text()).toBe("composed-one");
    expect(JSON.parse(await snapshot.files[0]!.blob.text())).toEqual(snapshot.payload);
  });
});
