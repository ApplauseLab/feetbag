import type { FeedbackWidgetThemeName } from "./widget/theme.js";

export type FeedbackType = "bug" | "ux_feedback" | "feature_request" | "question";
export type FeedbackPriority = "high" | "medium" | "low";

export interface FeedbackSelectedElement {
  readonly tagName: string;
  readonly humanLabel: string;
  readonly text: string;
  readonly ariaLabel?: string;
  readonly role?: string;
  readonly id?: string;
  readonly className?: string;
  readonly name?: string;
  readonly placeholder?: string;
  readonly attributes: Record<string, string>;
  readonly selector: string;
  readonly ancestors: string[];
  readonly nearbyText: string;
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly visualContext: {
    readonly viewportRect: string;
    readonly scroll: { readonly x: number; readonly y: number };
    readonly screenshotHint: string;
  };
}

export interface FeedbackElementComment {
  readonly element: FeedbackSelectedElement;
  readonly comments: string[];
  readonly page: FeedbackPageContext;
}

export interface FeedbackPageContext {
  readonly title: string;
  readonly origin: string;
  readonly route: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
  readonly referrer: string;
}

export interface FeedbackWidgetConfig {
  readonly projectKey: string;
  readonly environment?: string;
  readonly reviewSessionId?: string | null;
  readonly release?: string | null;
  readonly enabled?: boolean;
  readonly triggerLabel?: string;
  /** Brand theme: logo and colours. Defaults to DEFAULT_THEME. */
  readonly theme?: FeedbackWidgetThemeName;
  readonly screenshotProvider?: () => Promise<FeedbackScreenshotCapture>;
}

export interface FeedbackScreenshotCapture {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
  readonly contentType?: string;
}

export interface ViewportSelectionRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FeedbackReportPayload {
  readonly schemaVersion: 1;
  readonly projectKey: string;
  readonly environment: string;
  readonly reviewSessionId: string | null;
  readonly release: string | null;
  readonly url: string;
  readonly path: string;
  readonly page: FeedbackPageContext;
  readonly type: FeedbackType;
  readonly priority: FeedbackPriority;
  readonly title: string;
  readonly description: string;
  readonly expectedBehavior?: string;
  readonly contact?: string;
  readonly selectedElement: FeedbackSelectedElement | null;
  readonly elementComments: FeedbackElementComment[];
  readonly browser: {
    readonly userAgent: string;
    readonly language: string;
    readonly viewport: { readonly width: number; readonly height: number };
    readonly screen: { readonly width: number; readonly height: number };
    readonly timezone: string;
  };
  readonly recording: null | {
    readonly kind: "video";
    readonly filename: string;
    readonly contentType: string;
    readonly sizeBytes: number;
    readonly durationMs: number;
    readonly audioSources?: Array<"microphone" | "display">;
    readonly microphoneCaptured?: boolean;
    readonly displayAudioCaptured?: boolean;
    readonly mimeType?: string;
    readonly startedPage: FeedbackPageContext;
    readonly endedPage: FeedbackPageContext;
  };
  readonly recordings: Array<{
    readonly kind: "video";
    readonly filename: string;
    readonly contentType: string;
    readonly sizeBytes: number;
    readonly durationMs: number;
    readonly createdAt: string;
    readonly audioSources?: Array<"microphone" | "display">;
    readonly microphoneCaptured?: boolean;
    readonly displayAudioCaptured?: boolean;
    readonly mimeType?: string;
    readonly startedPage: FeedbackPageContext;
    readonly endedPage: FeedbackPageContext;
  }>;
  readonly screenshot: null | {
    readonly kind: "image";
    readonly filename: string;
    readonly originalFilename?: string;
    readonly contentType: string;
    readonly sizeBytes: number;
    readonly width: number;
    readonly height: number;
    readonly captureMode: "full" | "selection";
    readonly selectionRect?: ViewportSelectionRect;
    readonly annotated: boolean;
    readonly annotationsCount: number;
    readonly annotations: ScreenshotAnnotation[];
    readonly notes: string[];
    readonly page: FeedbackPageContext;
  };
  readonly screenshots: Array<{
    readonly kind: "image";
    readonly filename: string;
    readonly originalFilename?: string;
    readonly contentType: string;
    readonly sizeBytes: number;
    readonly width: number;
    readonly height: number;
    readonly captureMode: "full" | "selection";
    readonly selectionRect?: ViewportSelectionRect;
    readonly annotated: boolean;
    readonly annotationsCount: number;
    readonly annotations: ScreenshotAnnotation[];
    readonly notes: string[];
    readonly page: FeedbackPageContext;
  }>;
  readonly createdAt: string;
}

export interface MountedFeedbackWidget {
  readonly unmount: () => void;
}

export type ScreenshotAnnotation =
  | { readonly id: string; readonly kind: "draw"; readonly points: Array<{ readonly x: number; readonly y: number }> }
  | { readonly id: string; readonly kind: "circle"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "rectangle"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "arrow"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "text"; readonly x: number; readonly y: number; readonly text: string; readonly width: number; readonly height: number; readonly fontSize: number };
