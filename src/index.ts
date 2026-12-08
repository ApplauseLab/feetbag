import { gsap } from "gsap";
import {
  ArrowLeft,
  ArrowUpRight,
  Camera,
  Check,
  ChevronRight,
  Circle,
  Download,
  Ellipsis,
  Mic,
  MicOff,
  Monitor,
  MousePointer2,
  Move,
  Pencil,
  Plus,
  Pointer,
  RectangleHorizontal,
  Scan,
  Square,
  Trash2,
  Type,
  Undo2,
  Video,
  X,
} from "lucide";
import { feetbagLogo } from "./widget/logo";
import { resolveTheme, themeCss, type FeedbackWidgetThemeName } from "./widget/theme";
import { FeedbackDraftConflictError, openFeedbackDraft, type FeedbackDraftStore } from "./draft-store";
import { observePageNavigation } from "./page-navigation";

export type { FeedbackWidgetThemeName } from "./widget/theme";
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

type ExpandedItem =
  | { readonly kind: "screenshot" | "recording"; readonly id: string }
  | { readonly kind: "element"; readonly index: number };

interface PendingUndo {
  readonly message: string;
  readonly restore: () => void;
  readonly finalize: () => void;
  readonly timer: number;
}

const undoWindowMs = 6000;

function expandedItemKey(item: ExpandedItem) {
  return item.kind === "element" ? `element:${item.index}` : `${item.kind}:${item.id}`;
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

interface ViewportSelectionRect {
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

type FeedbackDisplayMediaOptions = DisplayMediaStreamOptions & {
  readonly preferCurrentTab?: boolean;
  readonly selfBrowserSurface?: "include" | "exclude";
  readonly surfaceSwitching?: "include" | "exclude";
};

const SCREENSHOT_CAPTURE_OPTIONS: FeedbackDisplayMediaOptions = {
  video: { displaySurface: "browser" },
  audio: false,
  preferCurrentTab: true,
  selfBrowserSurface: "include",
  surfaceSwitching: "exclude",
};

const RECORDING_CAPTURE_OPTIONS: FeedbackDisplayMediaOptions = {
  video: { displaySurface: "window" },
  audio: true,
  preferCurrentTab: false,
  selfBrowserSurface: "exclude",
  surfaceSwitching: "exclude",
};

const screenshotCaptureOwners = new Set<object>();
let sharedScreenCaptureStream: MediaStream | null = null;
let pendingScreenCapture: Promise<MediaStream> | null = null;
const SCREENSHOT_FRAME_TIMEOUT_MS = 1_000;

export interface MountedFeedbackWidget {
  readonly unmount: () => void;
}

interface RecordingState {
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

interface RecordingSession {
  readonly id: string;
  readonly displayStream: MediaStream;
  readonly microphoneStream: MediaStream | null;
  readonly generatedStream: MediaStream | null;
  readonly mixedStream: MediaStream | null;
  readonly outputStream: MediaStream;
  readonly overlay: RecordingAnnotationOverlay | null;
  readonly video: HTMLVideoElement | null;
  readonly recorder: MediaRecorder;
  readonly chunks: Blob[];
  readonly startedAt: number;
  readonly audioSources: Array<"microphone" | "display">;
  readonly microphoneCaptured: boolean;
  readonly displayAudioCaptured: boolean;
  readonly microphoneGain: GainNode | null;
  readonly audioContext: AudioContext | null;
  readonly audioNodes: AudioNode[];
  readonly stopOutput: () => void;
  readonly startedPage: FeedbackPageContext;
  endedAt: number | null;
  endedPage: FeedbackPageContext | null;
  stopRequested: boolean;
  finalized: boolean;
  cleaned: boolean;
  failed: boolean;
}

interface RecordingAnnotationOverlay {
  readonly width: number;
  readonly height: number;
  readonly remove: () => void;
  readonly updateElapsed: (durationMs: number) => void;
}

interface RecordingOutput {
  readonly stream: MediaStream;
  readonly generatedStream: MediaStream | null;
  readonly mixedStream: MediaStream | null;
  readonly video: HTMLVideoElement | null;
  readonly stop: () => void;
  readonly audioContext: AudioContext | null;
  readonly audioNodes: AudioNode[];
  readonly microphoneGain: GainNode | null;
  readonly audioSources: Array<"microphone" | "display">;
}

interface InlineTextEditor {
  readonly element: HTMLTextAreaElement;
  readonly reposition: () => void;
  readonly destroy: () => void;
}

interface ScreenshotState {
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

interface FeedbackDraft {
  readonly elementComments: FeedbackElementComment[];
  readonly recordings: PersistedRecordingState[];
  readonly screenshots: PersistedScreenshotState[];
  readonly activeRecordingId: string | null;
  readonly activeScreenshotId: string | null;
}

export type ScreenshotAnnotation =
  | { readonly id: string; readonly kind: "draw"; readonly points: Array<{ readonly x: number; readonly y: number }> }
  | { readonly id: string; readonly kind: "circle"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "rectangle"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "arrow"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "text"; readonly x: number; readonly y: number; readonly text: string; readonly width: number; readonly height: number; readonly fontSize: number };

type ResizeHandle = "nw" | "ne" | "se" | "sw";

const TEXT_BASE_FONT_SIZE = 18;

interface ZipFileEntry {
  readonly path: string;
  readonly blob: Blob;
}

interface FeedbackExportSnapshot {
  readonly payload: FeedbackReportPayload;
  readonly files: ZipFileEntry[];
}

interface ElementPickerOptions {
  readonly ignore: (target: EventTarget | null) => boolean;
  readonly onPick: (metadata: FeedbackSelectedElement) => void;
}

const styles = `
@font-face{font-family:"AFW Geist";src:local("Geist"),url("https://fonts.gstatic.com/s/geist/v5/gyByhwUxId8gMEwYGFWNOITddY4.woff2") format("woff2");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116}@font-face{font-family:"AFW Geist";src:local("Geist"),url("https://fonts.gstatic.com/s/geist/v5/gyByhwUxId8gMEwSGFWNOITddY4.woff2") format("woff2");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF}@font-face{font-family:"AFW Geist";src:local("Geist"),url("https://fonts.gstatic.com/s/geist/v5/gyByhwUxId8gMEwcGFWNOITd.woff2") format("woff2");font-style:normal;font-weight:100 900;font-display:swap;unicode-range:U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD}
.afw-root{position:fixed;right:20px;bottom:20px;z-index:2147483647;display:flex;flex-direction:column;align-items:flex-end;font:14px/1.45 "AFW Geist",Geist,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased;color:#171717}
.afw-root *{box-sizing:border-box}
.afw-trigger,.afw-button{border:0;border-radius:999px;background:#171717;color:white;cursor:pointer;font:inherit;font-weight:500;box-shadow:0 12px 28px rgba(0,0,0,.22)}
.afw-recording-timer{font-variant-numeric:tabular-nums}
.afw-trigger{padding:14px 18px}.afw-trigger-logo{display:block;width:56px;height:56px;padding:0;border-radius:13px;background:transparent}.afw-trigger-logo .afw-logo{display:block;width:100%;height:100%}.afw-trigger-close{display:grid;place-items:center;width:48px;height:48px;padding:0}.afw-trigger-close .afw-action-icon{width:20px;height:20px}.afw-button{padding:10px 14px}.afw-button.secondary{border:1px solid #d4d4d4;background:white;color:#171717;box-shadow:none}.afw-button.ghost{background:transparent;color:#525252;box-shadow:none}.afw-button:disabled{cursor:not-allowed;opacity:.5}
.afw-sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}.afw-action-icon{width:22px;height:22px;display:block;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.afw-panel{position:relative;width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 96px);overflow:auto;margin-bottom:12px;border:1px solid #e5e5e5;border-radius:24px;background:white;box-shadow:0 24px 60px rgba(0,0,0,.25)}
.afw-form{display:grid;gap:16px;padding:16px 16px 0}.afw-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}.afw-field{display:grid;gap:6px}.afw-field label{display:block;color:#171717;font-family:inherit;font-size:13px;font-weight:500;line-height:1.4;letter-spacing:normal;text-transform:none}.afw-field textarea,.afw-field input,.afw-field select{font-family:inherit;letter-spacing:normal;text-transform:none}.afw-field input,.afw-field textarea,.afw-field select{width:100%;border:1px solid #d4d4d4;border-radius:10px;background:white;padding:10px 11px;color:#171717;font:inherit}.afw-field textarea{min-height:88px;resize:vertical}.afw-actions{display:flex;flex-wrap:wrap;gap:8px}.afw-primary-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.afw-primary-actions .afw-button{display:flex;align-items:center;justify-content:center;min-width:0;min-height:40px;padding:9px 6px;font-size:12px;line-height:1.15;text-align:center;white-space:normal;box-shadow:none}.afw-box{border:1px dashed #d4d4d4;border-radius:14px;background:#fafafa;padding:12px;color:#525252}.afw-comment-actions{display:flex;flex-shrink:0;flex-wrap:wrap;gap:6px;justify-content:flex-end}.afw-comment-actions .afw-button{padding:6px 9px;font-size:12px}.afw-comment-actions .afw-icon-button{display:grid;place-items:center;width:30px;height:30px;padding:0}.afw-comment-actions .afw-icon-button .afw-action-icon{width:16px;height:16px}.afw-comment-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;border-top:1px solid #eee;padding-top:8px}.afw-comment-row:first-of-type{border-top:0;padding-top:0}.afw-comment-item{display:grid;gap:6px;border-top:1px solid #eee;padding-top:8px}.afw-comment-item:first-of-type{border-top:0;padding-top:0}.afw-comment-text{display:-webkit-box;flex:1;min-width:0;overflow:hidden;-webkit-box-orient:vertical;-webkit-line-clamp:3;white-space:pre-wrap;overflow-wrap:anywhere;color:#171717}.afw-small{font-size:12px;color:#737373}.afw-route{overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.afw-video{width:100%;border-radius:14px;background:black}.afw-screenshot-wrap{position:relative;overflow:hidden;border:1px solid #d4d4d4;border-radius:14px;background:#111}.afw-screenshot{display:block;width:100%;height:auto}.afw-annotation{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:crosshair}.afw-picker-help{margin-bottom:12px;border:1px solid #e5e5e5;border-radius:999px;background:white;padding:10px 14px;box-shadow:0 12px 28px rgba(0,0,0,.18)}
.afw-selection-overlay{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;cursor:crosshair;background:rgba(0,0,0,.72)}.afw-selection-help{position:fixed;left:50%;top:18px;transform:translateX(-50%);border-radius:999px;background:white;padding:10px 14px;color:#171717;font-weight:700;box-shadow:0 12px 28px rgba(0,0,0,.22)}.afw-selection-image{display:block;max-width:94vw;max-height:88vh;border:1px solid rgba(255,255,255,.5);box-shadow:0 24px 60px rgba(0,0,0,.35);user-select:none}.afw-selection-box{position:fixed;border:2px solid #2563eb;background:rgba(37,99,235,.14);box-shadow:0 0 0 9999px rgba(0,0,0,.24)}
.afw-page-annotation{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;background:rgba(15,23,42,.72);outline:3px solid #10b981;cursor:crosshair}.afw-page-annotation-stage{position:relative;max-width:94vw;max-height:88vh;box-shadow:0 24px 60px rgba(0,0,0,.35)}.afw-page-annotation-image{display:block;max-width:94vw;max-height:88vh;user-select:none}.afw-page-annotation-canvas{position:absolute;left:0;top:0;touch-action:none}.afw-page-annotation-toolbar{position:fixed;left:50%;top:14px;z-index:2147483647;display:flex;gap:6px;align-items:center;transform:translateX(-50%);border-radius:999px;background:white;padding:8px;box-shadow:0 12px 28px rgba(0,0,0,.22)}.afw-page-annotation-toolbar .afw-button{padding:7px 10px;font-size:12px;box-shadow:none}.afw-page-annotation-save{background:#10b981;color:white}.afw-page-annotation-cancel{position:fixed;right:16px;top:14px;z-index:2147483647}
.afw-recording-annotation{position:fixed;inset:0;z-index:2147483647;cursor:crosshair;pointer-events:none}.afw-recording-annotation-canvas{position:absolute;inset:0;width:100%;height:100%;touch-action:none;pointer-events:none}.afw-recording-annotation-toolbar{position:fixed;left:50%;bottom:18px;z-index:2147483647;display:flex;flex-wrap:wrap;justify-content:center;box-sizing:border-box;gap:6px;align-items:center;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;transform:translateX(-50%);border-radius:24px;background:white;padding:8px;box-shadow:0 12px 28px rgba(0,0,0,.22);pointer-events:auto}.afw-recording-annotation-toolbar .afw-button{padding:7px 10px;font-size:12px;box-shadow:none}.afw-recording-toolbar-handle{display:grid;place-items:center;border:0;border-radius:999px;background:#f5f5f5;color:#525252;cursor:grab;font:inherit;padding:7px 10px;touch-action:none}.afw-recording-toolbar-handle:active{cursor:grabbing}.afw-recording-stop{background:#dc2626;color:white}
.afw-inline-text-editor{position:absolute;z-index:2;box-sizing:border-box;min-width:48px;min-height:30px;overflow:hidden;resize:none;border:2px solid #ef4444;border-radius:8px;background:rgba(255,255,255,.94);padding:3px 6px;color:#111827;font-family:Inter,ui-sans-serif,system-ui,sans-serif;font-weight:700;line-height:1.2;outline:none;pointer-events:auto;white-space:pre}
.afw-icon-text{display:inline-flex;align-items:center;gap:7px}.afw-icon-text .afw-action-icon{width:17px;height:17px}.afw-glass{border:1px solid rgba(255,255,255,.48);background:rgba(255,255,255,.62);backdrop-filter:blur(18px);box-shadow:0 18px 48px rgba(0,0,0,.14)}.afw-capture-choice{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.afw-capture-choice .afw-button{display:flex;align-items:center;justify-content:center;min-height:40px;border-radius:12px;padding:8px;font-size:12px}.afw-capture-choice .afw-action-icon{width:17px;height:17px}.afw-page-annotation-toolbar .afw-action-icon{width:18px;height:18px}.afw-page-annotation-toolbar .afw-icon-button{padding:8px 10px}
.afw-action-copy{display:flex;gap:7px;align-items:center;justify-content:center;text-align:center}.afw-action-copy-label{font-size:12px;line-height:1.1}.afw-primary-actions .afw-icon-button{min-height:42px;padding:8px;border-radius:12px!important}.afw-primary-actions .afw-action-icon{width:17px;height:17px;flex:0 0 auto}.afw-recording-thumb{display:block;width:100%;height:100%;border-radius:13px;object-fit:cover;background:#111}
.afw-screenshot-wrap{display:grid;place-items:center;height:220px;max-height:30vh;background:#111}.afw-screenshot{width:100%;height:100%;object-fit:contain}
.afw-recording-notice{display:grid;gap:9px}.afw-recording-status{display:flex;gap:8px;align-items:center;white-space:nowrap}.afw-recording-error{border-color:#fecaca;background:#fef2f2;color:#991b1b}.afw-recording-timer{font-variant-numeric:tabular-nums;font-weight:800}
.afw-field label{margin:0}.afw-element-box{display:grid;gap:8px}.afw-capture-box{padding:8px}.afw-capture-box .afw-capture-choice{gap:8px}.afw-capture-box .afw-button{min-height:40px}
.afw-empty{padding:8px 4px;color:#737373;font-size:13px;text-align:center}.afw-items{display:grid;gap:14px}.afw-item-section{display:grid;gap:6px}.afw-section-title{color:#737373;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase}.afw-item-list{display:grid;overflow:hidden;border:1px solid #e5e5e5;border-radius:14px}.afw-item+.afw-item{border-top:1px solid #eee}
.afw-item-toggle{display:flex;align-items:center;gap:10px;width:100%;border:0;background:white;padding:8px 10px;color:inherit;font:inherit;text-align:left;cursor:pointer}.afw-item-toggle:hover,.afw-item.expanded .afw-item-toggle{background:#fafafa}.afw-item-toggle:focus-visible{outline:2px solid #171717;outline-offset:-2px}
.afw-item-media{display:grid;flex:0 0 auto;place-items:center;width:40px;height:40px;overflow:hidden;border-radius:8px;background:#f0f0f0;color:#525252}.afw-item-media img,.afw-item-media video{display:block;width:100%;height:100%;border-radius:0;object-fit:cover;background:#111}.afw-item-media .afw-action-icon{width:18px;height:18px}
.afw-item-text{display:grid;flex:1;gap:1px;min-width:0}.afw-item-title,.afw-item-summary{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.afw-item-title{font-weight:500}.afw-item-summary{color:#737373;font-size:12px}
.afw-item-chevron{flex:0 0 auto;color:#a3a3a3;transition:transform .15s ease}.afw-item-chevron .afw-action-icon{width:16px;height:16px}.afw-item.expanded .afw-item-chevron{transform:rotate(90deg)}
.afw-item-body{display:grid;gap:10px;padding:2px 10px 10px;background:#fafafa}.afw-item-body .afw-screenshot-wrap{height:180px;max-height:30vh;border:0;border-radius:10px;cursor:zoom-in}.afw-item-body .afw-video{display:block;max-height:220px;border-radius:10px}.afw-item-body .afw-comment-row,.afw-item-body .afw-comment-item{border-top:0;padding-top:0}
.afw-item-actions{display:flex;align-items:center;gap:8px;border-top:1px solid #ececec;padding-top:8px}.afw-item-body .afw-comment-actions{opacity:0;transition:opacity .12s ease}.afw-item-body .afw-comment-row:hover .afw-comment-actions,.afw-item-body .afw-comment-row:focus-within .afw-comment-actions{opacity:1}@media (hover:none){.afw-item-body .afw-comment-actions{opacity:1}}.afw-item-actions-end{display:flex;gap:2px;margin-left:auto}.afw-item-actions .afw-icon-button,.afw-comment-actions .afw-icon-button.ghost{display:grid;place-items:center;width:32px;height:32px;padding:0;border-radius:8px;color:#525252}.afw-item-actions .afw-icon-button:hover,.afw-comment-actions .afw-icon-button.ghost:hover{background:#ececec}.afw-item-actions .afw-action-icon{width:16px;height:16px}.afw-item-add{padding:6px 8px;font-size:12px}
.afw-footer{position:sticky;bottom:0;z-index:1;display:grid;gap:8px;margin:0 -16px;padding:12px 16px 16px;border-top:1px solid #eee;background:rgba(255,255,255,.96);backdrop-filter:blur(8px)}.afw-footer-actions{position:relative;display:flex;gap:8px}.afw-export{flex:1;border:1px solid #b9efc8;background:#ecfbf0;color:#0a0a0a;box-shadow:none}.afw-export:hover{background:#dff7e6}.afw-footer-actions .afw-icon-button{display:grid;place-items:center;width:42px;padding:0}.afw-footer-actions .afw-action-icon{width:18px;height:18px}
.afw-menu{position:absolute;right:0;bottom:calc(100% + 6px);display:grid;min-width:200px;padding:4px;border:1px solid #e5e5e5;border-radius:12px;background:white;box-shadow:0 12px 28px rgba(0,0,0,.14)}.afw-menu-item{border:0;border-radius:8px;background:transparent;padding:9px 10px;color:#171717;font:inherit;text-align:left;cursor:pointer}.afw-menu-item:hover{background:#f5f5f5}.afw-menu-item.danger{color:#b91c1c}
.afw-confirm{display:grid;gap:4px;border:1px solid #e5e5e5;border-radius:14px;background:white;padding:14px;box-shadow:0 12px 28px rgba(0,0,0,.1)}.afw-confirm-title{font-size:14px}.afw-confirm-text{color:#525252;font-size:13px}.afw-confirm-actions{display:flex;gap:8px;margin-top:10px}.afw-confirm-actions .afw-button{padding:8px 14px;border-radius:10px;font-size:12px;box-shadow:none}.afw-button.afw-danger{background:#dc2626;color:white}.afw-button.afw-danger:hover{background:#b91c1c}
.afw-undo{display:flex;align-items:center;justify-content:space-between;gap:8px;border-radius:10px;background:#171717;padding:6px 6px 6px 12px;color:white;font-size:13px}.afw-undo .afw-button{background:transparent;padding:6px 10px;color:white;font-size:12px;box-shadow:none}.afw-undo .afw-button:hover{background:rgba(255,255,255,.12)}
.afw-root{color:var(--afw-ink)}
[class*="afw-"]{--afw-ink:#1d1d1f;--afw-muted:#6e6e73;--afw-hairline:rgba(0,0,0,.09);--afw-focus:0 0 0 3px var(--afw-ring)}
.afw-trigger,.afw-button{border-radius:9px;background:var(--afw-strong);color:var(--afw-on-strong);transition:background-color .12s ease,box-shadow .12s ease,filter .12s ease,transform .12s ease}
.afw-trigger:focus-visible,.afw-button:focus-visible,.afw-menu-item:focus-visible{outline:0;box-shadow:var(--afw-focus)}
.afw-trigger{border-radius:13px;box-shadow:0 0 0 .5px rgba(0,0,0,.3),0 10px 24px rgba(0,0,0,.28),0 2px 6px rgba(0,0,0,.18)}
.afw-trigger:hover{transform:translateY(-1px)}.afw-trigger:active{transform:scale(.96)}
.afw-trigger.afw-trigger-logo{background:transparent}
.afw-trigger-close{width:56px;height:56px;background:var(--afw-tile);color:var(--afw-tile-ink)}
.afw-trigger-close .afw-action-icon{width:22px;height:22px;stroke-width:2.5;filter:var(--afw-tile-glow)}
.afw-panel{border:0;border-radius:16px;background:rgba(246,246,248,.84);-webkit-backdrop-filter:blur(30px) saturate(180%);backdrop-filter:blur(30px) saturate(180%);box-shadow:0 0 0 .5px rgba(0,0,0,.18),inset 0 0 0 .5px rgba(255,255,255,.6),0 24px 60px rgba(var(--afw-shadow-rgb),.26),0 6px 16px rgba(var(--afw-shadow-rgb),.1)}
.afw-form{gap:14px;padding:14px 14px 0}
.afw-button.secondary,.afw-item-list,.afw-menu,.afw-confirm{border:0;background:white;box-shadow:0 0 0 .5px rgba(0,0,0,.16),0 1px 2px rgba(0,0,0,.08)}
.afw-button.secondary:focus-visible{box-shadow:0 0 0 .5px rgba(0,0,0,.16),var(--afw-focus)}
.afw-button.secondary{color:var(--afw-ink)}.afw-button.secondary:hover{background:var(--afw-tint)}.afw-button.secondary:active{background:var(--afw-tint-strong)}
.afw-button.ghost{color:var(--afw-muted)}.afw-button.ghost:hover{background:rgba(0,0,0,.06)}
.afw-primary-actions{gap:8px}
.afw-primary-actions .afw-icon-button{min-height:38px;border-radius:9px!important;font-weight:500;color:var(--afw-ink)}
.afw-primary-actions .afw-action-icon,.afw-capture-choice .afw-action-icon{color:var(--afw-accent)}
.afw-capture-choice .afw-button{border-radius:9px}
.afw-box{border:0;border-radius:10px;background:rgba(0,0,0,.04);color:var(--afw-muted)}
.afw-capture-box{-webkit-backdrop-filter:none;backdrop-filter:none;box-shadow:none}
.afw-recording-error{background:#fef2f2;color:#991b1b}
.afw-empty,.afw-small,.afw-item-summary,.afw-section-title,.afw-confirm-text{color:var(--afw-muted)}
.afw-field label,.afw-comment-text,.afw-menu-item{color:var(--afw-ink)}
.afw-field input,.afw-field textarea,.afw-field select{border:0;border-radius:8px;box-shadow:0 0 0 .5px rgba(0,0,0,.2),inset 0 1px 1.5px rgba(0,0,0,.06);outline:0}
.afw-field input:focus,.afw-field textarea:focus,.afw-field select:focus{box-shadow:0 0 0 .5px var(--afw-accent),var(--afw-focus)}
.afw-item-list{border-radius:10px}.afw-item+.afw-item{border-top-color:var(--afw-hairline)}
.afw-item-toggle:hover,.afw-item.expanded .afw-item-toggle,.afw-item-body{background:var(--afw-wash)}
.afw-item-toggle:focus-visible{outline:2px solid var(--afw-accent)}
.afw-item-media{border-radius:6px;background:var(--afw-wash-strong);color:var(--afw-muted)}
.afw-item-actions{border-top-color:var(--afw-hairline)}
.afw-footer{margin:0 -14px;padding:12px 14px 14px;border-top:1px solid var(--afw-hairline);background:rgba(246,246,248,.72);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.afw-export,.afw-page-annotation-save{border:0;background:var(--afw-accent-fill);color:var(--afw-on-accent);font-weight:600;box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 0 0 .5px var(--afw-accent-edge),0 1px 3px rgba(var(--afw-shadow-rgb),.35)}
.afw-export{min-height:36px}
.afw-export:hover,.afw-page-annotation-save:hover{background:var(--afw-accent-fill);filter:brightness(1.06)}.afw-export:active,.afw-page-annotation-save:active{filter:brightness(.94)}
.afw-export:focus-visible,.afw-page-annotation-save:focus-visible{box-shadow:inset 0 1px 0 rgba(255,255,255,.28),0 0 0 .5px var(--afw-accent-edge),var(--afw-focus)}
.afw-menu{border-radius:10px;background:rgba(250,250,252,.92);-webkit-backdrop-filter:blur(24px) saturate(180%);backdrop-filter:blur(24px) saturate(180%);box-shadow:0 0 0 .5px rgba(0,0,0,.18),0 12px 32px rgba(var(--afw-shadow-rgb),.2)}
.afw-menu-item{border-radius:6px;padding:7px 10px}.afw-menu-item:hover{background:var(--afw-tint-strong)}.afw-menu-item.danger:hover{background:#dc2626;color:white}
.afw-confirm{border-radius:12px}.afw-confirm-actions .afw-button{border-radius:8px}
.afw-undo{background:var(--afw-strong);color:var(--afw-on-strong)}
.afw-button.afw-recording-stop{background:#dc2626;color:white}
.afw-picker-help,.afw-selection-help,.afw-page-annotation-toolbar,.afw-recording-annotation-toolbar{border:0;border-radius:14px;box-shadow:0 0 0 .5px rgba(0,0,0,.18),0 12px 32px rgba(var(--afw-shadow-rgb),.22)}
.afw-picker-help,.afw-selection-help{border-radius:10px;font-weight:500}
.afw-selection-overlay,.afw-page-annotation,.afw-page-annotation-toolbar,.afw-recording-annotation-toolbar{font:14px/1.45 "AFW Geist",Geist,Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.afw-recording-toolbar-handle{border-radius:8px}
.afw-page-annotation{outline-color:var(--afw-accent)}
.afw-selection-box{border-color:var(--afw-accent);background:var(--afw-selection)}
.afw-hover-box{position:fixed;z-index:2147483646;pointer-events:none;border:2px solid var(--afw-accent);border-radius:6px;background:var(--afw-selection)}
@media (max-width:520px){.afw-root{right:12px;bottom:12px}.afw-row{grid-template-columns:1fr}.afw-panel{width:calc(100vw - 24px)}.afw-recording-annotation-toolbar{width:calc(100vw - 16px);bottom:calc(8px + env(safe-area-inset-bottom));max-height:calc(100dvh - 16px - env(safe-area-inset-top) - env(safe-area-inset-bottom))}.afw-recording-annotation-toolbar .afw-button,.afw-recording-toolbar-handle{min-width:44px;min-height:44px}}
`;

export function mountFeedbackWidget(config: FeedbackWidgetConfig): MountedFeedbackWidget {
  if (config.enabled === false) return { unmount: () => undefined };

  const params = new URLSearchParams(window.location.search);
  const resolved = {
    projectKey: config.projectKey,
    environment: config.environment ?? inferEnvironment(),
    reviewSessionId: config.reviewSessionId ?? params.get("feedbackSession"),
    release: config.release ?? params.get("release"),
    triggerLabel: config.triggerLabel ?? "Feetbag",
    theme: resolveTheme(config.theme),
  };

  let open = false;
  let selecting = false;
  let selectedElement: FeedbackSelectedElement | null = null;
  let selectedElementPage: FeedbackPageContext | null = null;
  let elementComments: FeedbackElementComment[] = [];
  let recording = false;
  let recordingStarting = false;
  let recordingError: string | null = null;
  let screenshotError: string | null = null;
  let recordingStates: RecordingState[] = [];
  let screenshotStates: ScreenshotState[] = [];
  let activeRecordingId: string | null = null;
  let activeScreenshotId: string | null = null;
  let recordingSession: RecordingSession | null = null;
  let recordingTimer: number | null = null;
  let unmounted = false;
  let stopPicker: (() => void) | null = null;
  let cancelRecordingStartup: (() => void) | null = null;
  let lastExportSnapshot: FeedbackExportSnapshot | null = null;
  let addingCommentIndex: number | null = null;
  let editingComment: { readonly elementIndex: number; readonly commentIndex: number } | null = null;
  let expandedItem: ExpandedItem | null = null;
  let pendingUndo: PendingUndo | null = null;
  let footerMenuOpen = false;
  let itemSummaryIds = 0;
  let clearingFeedback = false;
  const widgetId = Math.random().toString(36).slice(2, 10);
  let screenshotNoteEditor: { readonly screenshotId: string; readonly noteIndex: number | null } | null = null;
  let showScreenshotChoices = false;
  let clearConfirmation = false;
  let draftHydrating = true;
  let draftChangedDuringHydration = false;
  let persistenceError: string | null = null;
  let draftStore: FeedbackDraftStore<FeedbackDraft> | null = null;
  let draftReady: Promise<void> | null = null;
  let panelOpenRendered = false;
  const teardownController = new AbortController();
  const screenshotCaptureOwner = {};
  const recordingPlayers = new Map<string, HTMLVideoElement>();
  const recordingThumbnails = new Map<string, HTMLVideoElement>();

  const style = document.createElement("style");
  style.textContent = styles + themeCss(resolved.theme);
  document.head.appendChild(style);

  const root = document.createElement("div");
  root.className = "afw-root";
  shieldWidgetEvents(root);
  showFullTextWhenTruncated(root);
  document.body.appendChild(root);

  function render() {
    const previousPanel = root.querySelector<HTMLElement>(".afw-panel");
    const previousPanelScrollTop = previousPanel?.scrollTop ?? 0;
    root.replaceChildren();
    if (selecting) root.append(node("div", { className: "afw-picker-help", text: "Click an element to attach it." }));
    if (open) {
      const shouldAnimate = !panelOpenRendered;
      const currentPanel = panel();
      root.append(currentPanel);
      if (shouldAnimate) animateIn(currentPanel, { y: 14, scale: 0.98 });
      else currentPanel.scrollTop = previousPanelScrollTop;
    }
    panelOpenRendered = open;
    const toggleOpen = () => {
      open = !open;
      footerMenuOpen = false;
      render();
    };
    const trigger = open ? iconButton("Close Feetbag", closeIcon(), toggleOpen, "afw-trigger afw-trigger-close") : iconButton(resolved.triggerLabel, feetbagLogo(resolved.theme), toggleOpen, "afw-trigger afw-trigger-logo");
    root.append(trigger);
  }

  function panel() {
    const section = node("section", { className: "afw-panel" });
    section.setAttribute("role", "dialog");
    section.setAttribute("aria-label", "Feedback capture");
    section.append(form());
    return section;
  }

  function form() {
    const formElement = node("form", { className: "afw-form" }) as HTMLFormElement;
    formElement.addEventListener("pointerdown", (event) => {
      if (!footerMenuOpen || (event.target instanceof Element && event.target.closest(".afw-menu, .afw-more"))) return;
      footerMenuOpen = false;
      formElement.querySelector(".afw-menu")?.remove();
      formElement.querySelector(".afw-more")?.setAttribute("aria-expanded", "false");
    });
    formElement.append(
      actions(),
    );
    if (selectedElement) formElement.append(elementBox());
    if (showScreenshotChoices) formElement.append(screenshotChoiceBox());
    if (screenshotError) formElement.append(node("div", { className: "afw-box afw-recording-error", text: screenshotError }));
    if (recordingError) formElement.append(node("div", { className: "afw-box afw-recording-error", text: recordingError }));
    if (persistenceError) formElement.append(node("div", { className: "afw-box afw-recording-error", text: persistenceError }));
    formElement.append(feedbackItems(), panelFooter());
    formElement.addEventListener("submit", (event) => {
      event.preventDefault();
      footerMenuOpen = false;
      const payload = feedbackPayload();
      lastExportSnapshot = feedbackExportSnapshot(payload);
      selectedElement = null;
      void exportFeedbackZip(lastExportSnapshot);
      render();
    });
    return formElement;
  }

  function panelFooter() {
    const itemCount = screenshotStates.length + recordingStates.length + elementComments.length;
    const menuItems = [
      ...(lastExportSnapshot ? [button("Export last ZIP again", "afw-menu-item", () => {
        footerMenuOpen = false;
        void exportFeedbackZip(lastExportSnapshot!);
        render();
      })] : []),
      ...(hasCommittedFeedback() ? [button("Clear feedback", "afw-menu-item danger", () => {
        footerMenuOpen = false;
        clearConfirmation = true;
        render();
      })] : []),
    ];
    const footerActions = node("div", { className: "afw-footer-actions" }, [
      button(itemCount > 0 ? `Export ${itemCount} item${itemCount === 1 ? "" : "s"}` : "Export feedback", "afw-button afw-export", undefined, "submit"),
    ]);
    if (menuItems.length > 0) {
      const more = iconButton("More options", moreIcon(), () => {
        footerMenuOpen = !footerMenuOpen;
        render();
      });
      more.classList.add("afw-more");
      more.setAttribute("aria-expanded", String(footerMenuOpen));
      footerActions.append(more);
      if (footerMenuOpen) footerActions.append(node("div", { className: "afw-menu" }, menuItems));
    }
    return node("div", { className: "afw-footer" }, [
      ...(pendingUndo ? [undoBar(pendingUndo.message)] : []),
      ...(clearConfirmation ? [clearFeedbackConfirmation()] : []),
      footerActions,
    ]);
  }

  function undoBar(message: string) {
    const undo = button("Undo", "afw-button", undoRemoval);
    undo.setAttribute("aria-label", "Undo removal");
    const bar = node("div", { className: "afw-undo" }, [node("span", { text: message }), undo]);
    bar.setAttribute("role", "status");
    return bar;
  }

  function clearFeedbackConfirmation() {
    const itemCount = screenshotStates.length + recordingStates.length + elementComments.length;
    const confirmation = node("div", { className: "afw-confirm" }, [
      node("strong", { className: "afw-confirm-title", text: "Clear all feedback?" }),
      node("div", { className: "afw-confirm-text", text: `${itemCount} item${itemCount === 1 ? "" : "s"} will be permanently removed. This can't be undone.` }),
      node("div", { className: "afw-confirm-actions" }, [
        button("Cancel", "afw-button secondary", () => {
          clearConfirmation = false;
          render();
        }),
        button("Clear all", "afw-button afw-danger", () => void clearFeedback()),
      ]),
    ]);
    confirmation.setAttribute("role", "alertdialog");
    confirmation.setAttribute("aria-label", "Clear all feedback?");
    return confirmation;
  }

  function actions() {
    const recordingFinishing = Boolean(recordingSession?.stopRequested);
    const recordingAction = actionIconButton(
      recording ? "Stop recording" : recordingStarting ? "Starting recording" : recordingFinishing ? "Finishing recording" : "Add recording",
      recording ? stopIcon() : recordingIcon(),
      recording ? stopRecording : () => void startRecording(),
    );
    recordingAction.disabled = recordingStarting || recordingFinishing;
    return node("div", { className: "afw-primary-actions" }, [
      actionIconButton("Add screenshot", screenshotIcon(), () => {
        showScreenshotChoices = !showScreenshotChoices;
        render();
      }),
      recordingAction,
      actionIconButton("Add element", cursorIcon(), () => startSelecting()),
    ]);
  }

  function screenshotChoiceBox() {
    const box = node("div", { className: "afw-box afw-glass afw-capture-box" }, [
      node("div", { className: "afw-capture-choice" }, [
        iconTextButton("Entire surface", monitorIcon(), "afw-button secondary", () => void captureScreenshot("full"), "Entire selected surface"),
        iconTextButton("Area", selectionIcon(), "afw-button secondary", () => void captureScreenshot("selection"), "Selected area"),
        iconTextButton("Back", backIcon(), "afw-button ghost", () => {
          showScreenshotChoices = false;
          render();
        }),
      ]),
    ]);
    animateIn(box, { y: -8, scale: 0.99 });
    return box;
  }

  function feedbackTitle() {
    if (elementComments.length > 0) return `${elementComments.length} commented element${elementComments.length === 1 ? "" : "s"}`;
    if (screenshotStates.length > 0 && recordingStates.length > 0) return "Screenshot and recording feedback";
    if (screenshotStates.length > 0) return "Screenshot feedback";
    if (recordingStates.length > 0) return "Recording feedback";
    return "Feedback";
  }

  function feedbackDescription() {
    const totalComments = elementComments.reduce((sum, item) => sum + item.comments.length, 0);
    const parts = [
      totalComments > 0 ? `${totalComments} component comment${totalComments === 1 ? "" : "s"}` : null,
      screenshotStates.length > 0 ? `${screenshotStates.length} screenshot${screenshotStates.length === 1 ? "" : "s"}${screenshotStates.some((item) => item.annotations.length > 0) ? " with annotations" : ""}` : null,
      recordingStates.length > 0 ? `${recordingStates.length} screen recording${recordingStates.length === 1 ? "" : "s"}` : null,
    ].filter(Boolean);
    return parts.length > 0 ? `Captured ${parts.join(", ")}.` : "No additional feedback details were entered.";
  }

  function elementBox() {
    if (!selectedElement) return node("div");
    const element = selectedElement;
    const comment = textarea("feedback-element-comment", "Comment for this element", "", false);
    return node("div", { className: "afw-box afw-element-box" }, [
      node("strong", { text: "New comment" }),
      node("div", { className: "afw-small", text: elementDisplayName(element) }),
      comment.field,
      node("div", { className: "afw-actions" }, [
        button("Add comment", "afw-button secondary", () => {
          const value = comment.control.value.trim();
          if (!value) return;
          elementComments = addCommentForElement(elementComments, element, selectedElementPage ?? pageContext(), value);
          const index = elementComments.findIndex((item) => samePage(item.page, selectedElementPage ?? pageContext()) && sameElement(item.element, element));
          expandedItem = index >= 0 ? { kind: "element", index } : null;
          addingCommentIndex = null;
          editingComment = null;
          selectedElement = null;
          selectedElementPage = null;
          commitFeedback();
        }),
        button("Cancel", "afw-button ghost", () => {
          selectedElement = null;
          selectedElementPage = null;
          render();
        }),
      ]),
    ]);
  }

  function feedbackItems() {
    const sections = [
      screenshotStates.length > 0 ? itemSection("Screenshots", screenshotStates.map((state, index) => screenshotItem(state, index))) : null,
      recordingStates.length > 0 ? itemSection("Recordings", recordingStates.map((state, index) => recordingItem(state, index))) : null,
      elementComments.length > 0 ? itemSection("Elements", elementComments.map((item, index) => elementItem(item, index))) : null,
    ].filter((section): section is HTMLElement => section !== null);
    if (sections.length === 0) return node("div", { className: "afw-empty", text: "Take a screenshot, record your screen, or pick an element to start." });
    return node("div", { className: "afw-items" }, sections);
  }

  function itemSection(title: string, items: HTMLElement[]) {
    return node("section", { className: "afw-item-section" }, [
      node("div", { className: "afw-section-title", text: `${title} · ${items.length}` }),
      node("div", { className: "afw-item-list" }, items),
    ]);
  }

  function feedbackItem(options: {
    readonly kind: ExpandedItem["kind"];
    readonly expanded: boolean;
    readonly title: string;
    readonly summary: string;
    readonly detail?: string;
    readonly media?: Node;
    readonly onToggle: () => void;
    readonly body: () => Node[];
  }) {
    const toggle = button("", "afw-item-toggle", options.onToggle);
    const summaryId = `afw-${widgetId}-summary-${++itemSummaryIds}`;
    toggle.setAttribute("aria-label", options.title);
    toggle.setAttribute("aria-describedby", summaryId);
    toggle.setAttribute("aria-expanded", String(options.expanded));
    if (options.detail) toggle.title = options.detail;
    toggle.append(
      ...(options.media ? [node("span", { className: "afw-item-media" }, [options.media])] : []),
      node("span", { className: "afw-item-text" }, [
        node("span", { className: "afw-item-title", text: options.title }),
        Object.assign(node("span", { className: "afw-item-summary", text: options.summary }), { id: summaryId }),
      ]),
      node("span", { className: "afw-item-chevron" }, [chevronIcon()]),
    );
    const item = node("div", { className: options.expanded ? "afw-item expanded" : "afw-item" }, [toggle]);
    item.dataset.kind = options.kind;
    if (options.expanded) item.append(node("div", { className: "afw-item-body" }, options.body()));
    return item;
  }

  function itemActions(start: HTMLElement[], end: HTMLElement[]) {
    return node("div", { className: "afw-item-actions" }, [
      ...start,
      node("div", { className: "afw-item-actions-end" }, end),
    ]);
  }

  function itemIconButton(label: string, icon: SVGSVGElement, onClick: () => void) {
    return iconButton(label, icon, onClick, "afw-button ghost afw-icon-button");
  }

  function isExpanded(target: ExpandedItem) {
    return expandedItem !== null && expandedItemKey(expandedItem) === expandedItemKey(target);
  }

  function toggleItem(target: ExpandedItem) {
    expandedItem = isExpanded(target) ? null : target;
    if (expandedItem?.kind === "screenshot") activeScreenshotId = expandedItem.id;
    if (expandedItem?.kind === "recording") activeRecordingId = expandedItem.id;
    addingCommentIndex = null;
    editingComment = null;
    screenshotNoteEditor = null;
    render();
  }

  function screenshotItem(state: ScreenshotState, index: number) {
    const target: ExpandedItem = { kind: "screenshot", id: state.id };
    const thumb = document.createElement("img");
    thumb.alt = "";
    thumb.src = state.url;
    return feedbackItem({
      kind: "screenshot",
      expanded: isExpanded(target),
      title: `Screenshot ${index + 1}`,
      summary: screenshotSummary(state),
      detail: `${state.captureMode === "selection" ? "Selected area" : "Entire surface"} · ${state.width}×${state.height}`,
      media: thumb,
      onToggle: () => toggleItem(target),
      body: () => {
        const image = document.createElement("img");
        image.className = "afw-screenshot";
        image.alt = "Captured screenshot";
        image.src = state.url;
        const preview = node("div", { className: "afw-screenshot-wrap" }, [image]);
        preview.title = "Open in editor";
        preview.addEventListener("click", () => void editScreenshot(state));
        const adding = screenshotNoteEditor?.screenshotId === state.id && screenshotNoteEditor.noteIndex === null;
        return [
          preview,
          ...state.notes.map((note, noteIndex) => screenshotNoteRow(state, note, noteIndex)),
          ...(adding ? [screenshotNoteForm(state)] : []),
          itemActions(
            adding ? [] : [iconTextButton("Add note", plusIcon(), "afw-button ghost afw-item-add", () => {
              screenshotNoteEditor = { screenshotId: state.id, noteIndex: null };
              render();
            })],
            [
              itemIconButton("Edit screenshot", editIcon(), () => void editScreenshot(state)),
              itemIconButton("Download screenshot", downloadIcon(), () => downloadScreenshot(state)),
              itemIconButton("Remove screenshot", trashIcon(), () => removeWithUndo("Screenshot removed", () => {
                screenshotStates = screenshotStates.filter((item) => item.id !== state.id);
                activeScreenshotId = screenshotStates[0]?.id ?? null;
                expandedItem = null;
              }, () => revokeScreenshot(state))),
            ],
          ),
        ];
      },
    });
  }

  function screenshotSummary(state: ScreenshotState) {
    const annotations = state.annotations.length > 0 ? `${state.annotations.length} annotation${state.annotations.length === 1 ? "" : "s"}` : "No annotations";
    const notes = state.notes.length > 0 ? `${state.notes.length} note${state.notes.length === 1 ? "" : "s"}` : null;
    return [annotations, notes].filter(Boolean).join(" · ");
  }

  function recordingItem(state: RecordingState, index: number) {
    const target: ExpandedItem = { kind: "recording", id: state.id };
    return feedbackItem({
      kind: "recording",
      expanded: isExpanded(target),
      title: `Recording ${index + 1}`,
      summary: formatDuration(state.durationMs),
      detail: `${Math.round(state.blob.size / 1024)} KB`,
      media: recordingThumbnail(state),
      onToggle: () => toggleItem(target),
      body: () => [
        recordingPlayer(state),
        itemActions([], [
          itemIconButton("Download recording", downloadIcon(), () => downloadRecording(state)),
          itemIconButton("Remove recording", trashIcon(), () => removeWithUndo("Recording removed", () => {
            recordingStates = recordingStates.filter((item) => item.id !== state.id);
            activeRecordingId = recordingStates[0]?.id ?? null;
            expandedItem = null;
          }, () => {
            releaseRecordingMedia(state.id);
            revokeRecording(state);
          })),
        ]),
      ],
    });
  }

  function elementItem(item: FeedbackElementComment, index: number) {
    const target: ExpandedItem = { kind: "element", index };
    const expanded = isExpanded(target);
    const count = `${item.comments.length} comment${item.comments.length === 1 ? "" : "s"}`;
    const [first] = item.comments;
    const summary = expanded || !first ? count : item.comments.length > 1 ? `${count} · ${first}` : first;
    return feedbackItem({
      kind: "element",
      expanded,
      title: elementDisplayName(item.element),
      summary,
      detail: item.page.route,
      onToggle: () => toggleItem(target),
      body: () => [
        ...item.comments.map((comment, commentIndex) => commentEditor(index, commentIndex, comment)),
        ...(addingCommentIndex === index ? [addCommentEditor(index)] : []),
        itemActions(
          addingCommentIndex === index ? [] : [iconTextButton("Add comment", plusIcon(), "afw-button ghost afw-item-add", () => {
            addingCommentIndex = index;
            editingComment = null;
            render();
          })],
          [itemIconButton("Remove element", trashIcon(), () => removeWithUndo("Element removed", () => {
            elementComments = elementComments.filter((_, itemIndex) => itemIndex !== index);
            expandedItem = null;
            addingCommentIndex = null;
            editingComment = null;
          }))],
        ),
      ],
    });
  }

  function removeElementCommentWithUndo(elementIndex: number, commentIndex: number) {
    removeWithUndo("Comment removed", () => {
      const before = elementComments.length;
      elementComments = removeElementComment(elementComments, elementIndex, commentIndex);
      if (elementComments.length !== before) expandedItem = null;
      editingComment = null;
    });
  }

  function removeScreenshotNoteWithUndo(state: ScreenshotState, noteIndex: number) {
    removeWithUndo("Note removed", () => {
      screenshotNoteEditor = null;
      screenshotStates = screenshotStates.map((item) => item.id === state.id ? { ...item, notes: item.notes.filter((_, index) => index !== noteIndex) } : item);
    });
  }

  function removeWithUndo(message: string, remove: () => void, finalize: () => void = () => undefined) {
    finalizePendingUndo();
    const before = { elementComments, screenshotStates, recordingStates, expandedItem, activeScreenshotId, activeRecordingId };
    remove();
    pendingUndo = {
      message,
      finalize,
      restore: () => {
        ({ elementComments, screenshotStates, recordingStates, expandedItem, activeScreenshotId, activeRecordingId } = before);
        addingCommentIndex = null;
        editingComment = null;
        screenshotNoteEditor = null;
      },
      timer: window.setTimeout(() => {
        finalizePendingUndo();
        root.querySelector(".afw-undo")?.remove();
      }, undoWindowMs),
    };
    persistDraft();
    render();
  }

  function finalizePendingUndo() {
    if (!pendingUndo) return;
    window.clearTimeout(pendingUndo.timer);
    const { finalize } = pendingUndo;
    pendingUndo = null;
    finalize();
  }

  function undoRemoval() {
    if (!pendingUndo || clearingFeedback) return;
    window.clearTimeout(pendingUndo.timer);
    pendingUndo.restore();
    pendingUndo = null;
    persistDraft();
    render();
  }

  function addCommentEditor(elementIndex: number) {
    const editor = textarea(`feedback-new-comment-${elementIndex}`, "Add comment to this element", "Add another note about this component", false);
    return node("div", { className: "afw-comment-item" }, [
      editor.field,
      node("div", { className: "afw-actions" }, [
        button("Add comment", "afw-button secondary", () => {
          const value = editor.control.value.trim();
          if (!value) return;
          elementComments = appendCommentAtIndex(elementComments, elementIndex, value);
          addingCommentIndex = null;
          commitFeedback();
        }),
        button("Cancel", "afw-button ghost", () => {
          addingCommentIndex = null;
          render();
        }),
      ]),
    ]);
  }

  function commentEditor(elementIndex: number, commentIndex: number, comment: string) {
    const canRemoveComment = (elementComments[elementIndex]?.comments.length ?? 0) > 1;
    const isEditing = editingComment?.elementIndex === elementIndex && editingComment.commentIndex === commentIndex;
    if (!isEditing) {
      return node("div", { className: "afw-comment-row" }, [
        node("div", { className: "afw-comment-text", text: comment }),
        node("div", { className: "afw-comment-actions" }, [
          iconButton("Edit", editIcon(), () => {
            editingComment = { elementIndex, commentIndex };
            addingCommentIndex = null;
            render();
          }, "afw-button ghost afw-icon-button"),
          ...(canRemoveComment ? [iconButton("Remove", trashIcon(), () => removeElementCommentWithUndo(elementIndex, commentIndex), "afw-button ghost afw-icon-button")] : []),
        ]),
      ]);
    }
    const editor = textarea(`feedback-comment-${elementIndex}-${commentIndex}`, `Comment ${commentIndex + 1}`, "", false);
    editor.control.value = comment;
    const body = node("div", { className: "afw-comment-item" }, [
      editor.field,
      node("div", { className: "afw-actions" }, [
        button("Save", "afw-button secondary", () => {
          const value = editor.control.value.trim();
          if (!value) return;
          elementComments = updateElementComment(elementComments, elementIndex, commentIndex, value);
          editingComment = null;
          commitFeedback();
        }),
        button("Cancel", "afw-button ghost", () => {
          editingComment = null;
          render();
        }),
        ...(canRemoveComment ? [button("Remove", "afw-button ghost", () => removeElementCommentWithUndo(elementIndex, commentIndex))] : []),
      ]),
    ]);
    return body;
  }

  function screenshotNoteRow(state: ScreenshotState, note: string, index: number) {
    const editing = screenshotNoteEditor?.screenshotId === state.id && screenshotNoteEditor.noteIndex === index;
    if (editing) return screenshotNoteForm(state, index, note);
    return node("div", { className: "afw-comment-row" }, [
      node("div", { className: "afw-comment-text", text: note }),
      node("div", { className: "afw-comment-actions" }, [
        iconButton("Edit", editIcon(), () => {
          screenshotNoteEditor = { screenshotId: state.id, noteIndex: index };
          render();
        }, "afw-button ghost afw-icon-button"),
        iconButton("Remove", trashIcon(), () => removeScreenshotNoteWithUndo(state, index), "afw-button ghost afw-icon-button"),
      ]),
    ]);
  }

  function screenshotNoteForm(state: ScreenshotState, noteIndex: number | null = null, value = "") {
    const editor = textarea(`feedback-screenshot-note-${state.id}`, noteIndex === null ? "New screenshot note" : `Screenshot note ${noteIndex + 1}`, "Add context for this screenshot", false);
    editor.control.value = value;
    return node("div", { className: "afw-comment-item" }, [
      editor.field,
      node("div", { className: "afw-actions" }, [
        button(noteIndex === null ? "Add" : "Save", "afw-button secondary", () => {
          const note = editor.control.value.trim();
          if (!note) return;
          const notes = noteIndex === null ? [...state.notes, note] : state.notes.map((item, index) => index === noteIndex ? note : item);
          screenshotNoteEditor = null;
          updateScreenshotNotes(state.id, notes);
        }),
        button("Cancel", "afw-button ghost", () => {
          screenshotNoteEditor = null;
          render();
        }),
        ...(noteIndex === null ? [] : [button("Remove", "afw-button ghost", () => removeScreenshotNoteWithUndo(state, noteIndex))]),
      ]),
    ]);
  }

  function recordingThumbnail(state: RecordingState) {
    let video = recordingThumbnails.get(state.id);
    if (!video) {
      video = document.createElement("video");
      video.className = "afw-recording-thumb";
      video.src = state.url;
      video.muted = true;
      video.playsInline = true;
      video.preload = "metadata";
      recordingThumbnails.set(state.id, video);
    }
    return video;
  }

  function recordingPlayer(state: RecordingState) {
    let video = recordingPlayers.get(state.id);
    if (!video) {
      video = document.createElement("video");
      video.className = "afw-video";
      video.controls = true;
      video.muted = false;
      video.playsInline = true;
      video.src = state.url;
      recordingPlayers.set(state.id, video);
    }
    return video;
  }

  function releaseRecordingMedia(id: string) {
    recordingPlayers.delete(id);
    recordingThumbnails.delete(id);
  }

  function releaseAllRecordingMedia() {
    recordingPlayers.clear();
    recordingThumbnails.clear();
  }

  function startSelecting() {
    stopPicker?.();
    showScreenshotChoices = false;
    selecting = true;
    open = false;
    render();
    stopPicker = startElementPicker({
      ignore: (target) => root.contains(target as Node),
      onPick: (metadata) => {
        const selectedPage = pageContext();
        selectedElement = elementComments.some((item) => samePage(item.page, selectedPage) && sameElement(item.element, metadata)) ? null : metadata;
        selectedElementPage = selectedElement ? selectedPage : null;
        if (selectedElement) expandedItem = null;
        selecting = false;
        open = true;
        render();
      },
    });
  }

  async function startRecording() {
    if (recording || recordingStarting || recordingSession) return;
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") {
      recordingError = "Screen recording is not supported by this browser.";
      render();
      return;
    }
    recordingStarting = true;
    recordingError = null;
    showScreenshotChoices = false;
    render();

    let displayStream: MediaStream | null = null;
    let microphoneStream: MediaStream | null = null;
    let output: RecordingOutput | null = null;
    let overlay: RecordingAnnotationOverlay | null = null;
    let recorder: MediaRecorder | null = null;
    let session: RecordingSession | null = null;
    let displayEnded = false;
    let startupCancelled = false;
    let outputStopped = false;
    let overlayRemoved = false;
    let recorderHandlersCleared = false;
    let audioContextClosed = false;
    const stoppedTracks = new Set<MediaStreamTrack>();
    const disconnectedNodes = new Set<AudioNode>();
    const cleanupStartup = () => {
      startupCancelled = true;
      if (!unmounted) root.style.display = "";
      if (session?.cleaned) return;
      if (recorder && !recorderHandlersCleared) {
        recorderHandlersCleared = true;
        clearRecorderHandlers(recorder);
      }
      if (overlay && !overlayRemoved) {
        overlayRemoved = true;
        overlay.remove();
      }
      if (output && !outputStopped) {
        outputStopped = true;
        output.stop();
        if (output.video) output.video.srcObject = null;
      }
      [output?.mixedStream, output?.generatedStream, microphoneStream, displayStream].forEach((stream) => stream?.getTracks().forEach((track) => {
        if (stoppedTracks.has(track)) return;
        stoppedTracks.add(track);
        track.stop();
      }));
      output?.audioNodes.forEach((node) => {
        if (disconnectedNodes.has(node)) return;
        disconnectedNodes.add(node);
        safelyDisconnect(node);
      });
      if (output?.audioContext && !audioContextClosed) {
        audioContextClosed = true;
        void output.audioContext.close().catch(() => undefined);
      }
      if (session) session.cleaned = true;
    };
    cancelRecordingStartup = cleanupStartup;
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia(RECORDING_CAPTURE_OPTIONS);
      const displayVideoTrack = liveDisplayVideoTrack(displayStream);
      let rejectDisplayEnded!: (reason: Error) => void;
      const displayEndedSignal = new Promise<never>((_, reject) => { rejectDisplayEnded = reject; });
      displayVideoTrack.addEventListener?.("ended", () => {
        displayEnded = true;
        if (session) requestRecordingStop(session);
        else rejectDisplayEnded(new Error("The shared display ended before recording started."));
      }, { once: true });
      if (startupCancelled || unmounted) throw new Error("Recording was cancelled.");
      const microphoneCapture = getMicrophoneCapture().then((stream) => {
        if (!stream || (!startupCancelled && !unmounted && !displayEnded)) return stream;
        stopStreams(stream);
        return null;
      });
      microphoneStream = await Promise.race([microphoneCapture, displayEndedSignal]);
      if (startupCancelled || unmounted || displayEnded) throw new Error("The shared display ended before recording started.");
      const format = selectRecordingFormat();
      output = await createRecordingOutput(displayStream, microphoneStream);
      liveDisplayVideoTrack(displayStream);
      if (startupCancelled || unmounted || displayEnded) throw new Error("The shared display ended before recording started.");
      overlay = createRecordingAnnotationOverlay({
        onStop: () => stopRecording(),
        microphoneAvailable: output.audioSources.includes("microphone"),
        displayAudioAvailable: output.audioSources.includes("display"),
        onMicrophoneEnabled: (enabled) => {
          const gain = recordingSession?.microphoneGain;
          if (gain) gain.gain.value = enabled ? 1 : 0;
          else tracksByKind(microphoneStream, "audio").forEach((track) => { track.enabled = enabled; });
        },
      });
      recorder = format.mimeType ? new MediaRecorder(output.stream, { mimeType: format.mimeType }) : new MediaRecorder(output.stream);
      liveDisplayVideoTrack(displayStream);
      if (startupCancelled || unmounted || displayEnded) throw new Error("The shared display ended before recording started.");
      const startedSession: RecordingSession = {
        id: `recording-session-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        displayStream,
        microphoneStream,
        generatedStream: output.generatedStream,
        mixedStream: output.mixedStream,
        outputStream: output.stream,
        overlay,
        video: output.video,
        recorder,
        chunks: [],
        startedAt: Date.now(),
        audioSources: output.audioSources,
        microphoneCaptured: output.audioSources.includes("microphone"),
        displayAudioCaptured: output.audioSources.includes("display"),
        microphoneGain: output.microphoneGain,
        audioContext: output.audioContext,
        audioNodes: output.audioNodes,
        stopOutput: output.stop,
        startedPage: pageContext(),
        endedAt: null,
        endedPage: null,
        stopRequested: false,
        finalized: false,
        cleaned: false,
        failed: false,
      };
      session = startedSession;
      recorder.ondataavailable = (event) => {
        if (!startedSession.finalized && event.data.size > 0) startedSession.chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (startedSession.finalized) return;
        startedSession.failed = true;
        recordingError = "The browser recorder failed. Try sharing the screen again.";
        requestRecordingStop(startedSession);
      };
      recorder.onstop = () => finalizeRecordingSession(startedSession);
      recorder.start();
      if (startedSession.finalized || displayEnded) throw new Error("The shared display ended before recording started.");
      root.style.display = "none";
      recordingSession = startedSession;
      if (cancelRecordingStartup === cleanupStartup) cancelRecordingStartup = null;
      recording = true;
      recordingStarting = false;
      startRecordingTimer(startedSession);
      render();
    } catch (error) {
      cleanupStartup();
      if (cancelRecordingStartup === cleanupStartup) cancelRecordingStartup = null;
      recordingStarting = false;
      if (!unmounted) {
        recordingError = recordingStartupError(error);
        render();
      }
    }
  }

  async function captureScreenshot(captureMode: "full" | "selection") {
    const capturedPage = pageContext();
    showScreenshotChoices = false;
    screenshotError = null;
    root.style.display = "none";
    try {
      await waitForVisualUpdate();
      const baseCapture = config.screenshotProvider ? await config.screenshotProvider() : await captureScreenStill(screenshotCaptureOwner, teardownController.signal);
      let selectionRect: ViewportSelectionRect | undefined;
      if (captureMode === "selection") {
        selectionRect = await selectScreenshotArea(baseCapture, teardownController.signal) ?? undefined;
        if (!selectionRect) return;
      }
      const capture = selectionRect ? await cropScreenshotCapture(baseCapture, selectionRect) : baseCapture;
      const dataUrl = await blobToDataUrl(capture.blob);
      const annotations = await annotateCaptureOnPage(capture, [], teardownController.signal);
      if (!annotations) return;
      const annotatedBlob = annotations.length > 0 ? await composeScreenshotBlob({
        id: "pending-screenshot",
        blob: capture.blob,
        url: "",
        originalBlob: capture.blob,
        originalUrl: "",
        dataUrl,
        width: capture.width,
        height: capture.height,
        contentType: capture.contentType || capture.blob.type || "image/png",
        captureMode,
        selectionRect,
         annotations: [],
         notes: [],
         page: capturedPage,
       }, annotations) : capture.blob;
      const nextState: ScreenshotState = {
        id: `screenshot-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        blob: annotatedBlob,
        url: URL.createObjectURL(annotatedBlob),
        originalBlob: capture.blob,
        originalUrl: URL.createObjectURL(capture.blob),
        dataUrl,
        width: capture.width,
        height: capture.height,
        contentType: annotatedBlob.type || capture.contentType || capture.blob.type || "image/png",
        captureMode,
        selectionRect,
        annotations,
        notes: [],
        page: capturedPage,
      };
      finalizePendingUndo();
      screenshotStates = [nextState, ...screenshotStates];
      activeScreenshotId = nextState.id;
      expandedItem = { kind: "screenshot", id: nextState.id };
      persistDraft();
    } catch (error) {
      if (!teardownController.signal.aborted) {
        screenshotError = error instanceof Error ? error.message : "Screenshot capture failed. Try sharing the screen again.";
      }
    } finally {
      root.style.display = "";
      if (unmounted) return;
      open = true;
      render();
    }
  }

  function stopRecording() {
    if (recordingSession) requestRecordingStop(recordingSession);
  }

  function requestRecordingStop(session: RecordingSession, discard = false) {
    if (session.finalized) return;
    if (session.stopRequested) {
      if (discard) {
        session.finalized = true;
        clearRecorderHandlers(session.recorder);
        cleanupRecordingSession(session);
      }
      return;
    }
    session.endedAt = Date.now();
    session.endedPage = pageContext();
    session.stopRequested = true;
    stopRecordingTimer();
    recording = false;
    if (!unmounted) root.style.display = "";
    session.overlay?.remove();
    if (!unmounted) render();
    if (discard) {
      session.finalized = true;
      clearRecorderHandlers(session.recorder);
      if (session.recorder.state !== "inactive") {
        try { session.recorder.stop(); } catch { /* Cleanup below owns all resources. */ }
      }
      cleanupRecordingSession(session);
      return;
    }
    if (session.recorder.state !== "inactive") {
      try {
        session.recorder.stop();
        return;
      } catch {
        recordingError = "The recording could not be stopped cleanly. No recording was added.";
      }
    }
    finalizeRecordingSession(session);
  }

  function finalizeRecordingSession(session: RecordingSession) {
    if (session.finalized) return;
    if (session.endedAt === null) {
      session.endedAt = Date.now();
      session.endedPage = pageContext();
    }
    session.finalized = true;
    clearRecorderHandlers(session.recorder);
    const chunks = session.chunks.filter((chunk) => chunk.size > 0);
    const durationMs = Math.max(0, session.endedAt - session.startedAt);
    cleanupRecordingSession(session);
    if (session.failed) {
      if (!unmounted) render();
      return;
    }
    if (unmounted || chunks.length === 0) {
      if (!unmounted) {
        recordingError = "The browser produced an empty recording. Nothing was added; try recording again.";
        render();
      }
      return;
    }
    const mimeType = authoritativeRecordingMimeType(session.recorder, chunks);
    const extension = recordingExtension(mimeType);
    if (!mimeType || !extension) {
      recordingError = "The browser did not identify a supported recording format. No recording was added; try a current Chromium browser.";
      render();
      return;
    }
    const blob = new Blob(chunks, { type: mimeType });
    if (blob.size === 0) {
      recordingError = "The browser produced an empty recording. Nothing was added; try recording again.";
      render();
      return;
    }
    const nextState: RecordingState = {
      id: `recording-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      blob,
      url: URL.createObjectURL(blob),
      contentType: mimeType,
      durationMs,
      createdAt: new Date().toISOString(),
      extension,
      mimeType,
      audioSources: session.audioSources,
      microphoneCaptured: session.microphoneCaptured,
      displayAudioCaptured: session.displayAudioCaptured,
      startedPage: session.startedPage,
      endedPage: session.endedPage!,
    };
    recordingStates = [nextState, ...recordingStates];
    activeRecordingId = nextState.id;
    expandedItem = { kind: "recording", id: nextState.id };
    recordingError = null;
    commitFeedback();
  }

  function cleanupRecordingSession(session: RecordingSession) {
    if (session.cleaned) return;
    session.cleaned = true;
    if (recordingSession === session) recordingSession = null;
    recording = false;
    stopRecordingTimer();
    if (!unmounted) root.style.display = "";
    session.stopOutput();
    session.overlay?.remove();
    stopStreams(session.outputStream, session.mixedStream, session.generatedStream, session.microphoneStream, session.displayStream);
    session.audioNodes.forEach((node) => safelyDisconnect(node));
    if (session.audioContext) void session.audioContext.close().catch(() => undefined);
    if (session.video) session.video.srcObject = null;
  }

  function startRecordingTimer(session: RecordingSession) {
    stopRecordingTimer();
    const update = () => {
      if (recordingSession !== session || session.finalized || unmounted) return;
      session.overlay?.updateElapsed(Date.now() - session.startedAt);
    };
    update();
    recordingTimer = window.setInterval(update, 1000);
  }

  function stopRecordingTimer() {
    if (recordingTimer === null) return;
    window.clearInterval(recordingTimer);
    recordingTimer = null;
  }

  function downloadRecording(state: RecordingState) {
    const index = recordingStates.findIndex((item) => item.id === state.id);
    downloadBlob(state.blob, `feedback-recording-${index + 1 || Date.now()}.${state.extension}`);
  }

  function downloadScreenshot(state: ScreenshotState) {
    downloadBlob(state.blob, `feedback-screenshot-${Date.now()}.png`);
  }

  function activeScreenshot() {
    return screenshotStates.find((item) => item.id === activeScreenshotId) ?? screenshotStates[0] ?? null;
  }

  async function editScreenshot(state: ScreenshotState) {
    root.style.display = "none";
    try {
      const annotations = await annotateCaptureOnPage({ blob: state.originalBlob, width: state.width, height: state.height, contentType: state.contentType }, state.annotations, teardownController.signal);
      if (!annotations) return;
      if (sameAnnotations(annotations, state.annotations)) return;
      await updateScreenshotAnnotations(state.id, annotations);
    } finally {
      root.style.display = "";
      open = true;
      render();
    }
  }

  function sameAnnotations(left: ScreenshotAnnotation[], right: ScreenshotAnnotation[]) {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  function screenshotPayload(item: ScreenshotState, index: number): NonNullable<FeedbackReportPayload["screenshot"]> {
    return {
      kind: "image",
      filename: `feedback-screenshot-${index + 1}.png`,
      originalFilename: item.annotations.length > 0 ? `feedback-screenshot-${index + 1}-original.png` : undefined,
      contentType: item.contentType,
      sizeBytes: item.blob.size,
      width: item.width,
      height: item.height,
      captureMode: item.captureMode,
      selectionRect: item.selectionRect,
      annotated: item.annotations.length > 0,
      annotationsCount: item.annotations.length,
      annotations: item.annotations,
      notes: item.notes,
      page: item.page,
    };
  }

  function recordingPayload(item: RecordingState, index: number): FeedbackReportPayload["recordings"][number] {
    return {
      kind: "video",
      filename: `feedback-recording-${index + 1}.${item.extension}`,
      contentType: item.contentType,
      sizeBytes: item.blob.size,
      durationMs: item.durationMs,
      createdAt: item.createdAt,
      audioSources: item.audioSources,
      microphoneCaptured: item.microphoneCaptured,
      displayAudioCaptured: item.displayAudioCaptured,
      mimeType: item.mimeType,
      startedPage: item.startedPage,
      endedPage: item.endedPage,
    };
  }

  function feedbackPayload(): FeedbackReportPayload {
    const active = activeScreenshot();
    const activeScreenshotIndex = active ? screenshotStates.findIndex((item) => item.id === active.id) : -1;
    const recordings = recordingStates.map((item, index) => recordingPayload(item, index));
    return {
      schemaVersion: 1,
      projectKey: resolved.projectKey,
      environment: resolved.environment,
      reviewSessionId: resolved.reviewSessionId,
      release: resolved.release,
      url: window.location.href,
      path: window.location.pathname || "/",
      page: pageContext(),
      type: "bug",
      priority: "medium",
      title: feedbackTitle(),
      description: feedbackDescription(),
      expectedBehavior: undefined,
      contact: undefined,
      selectedElement,
      elementComments,
      browser: browserMetadata(),
      recording: recordings[0] ?? null,
      recordings,
      screenshot: active ? screenshotPayload(active, activeScreenshotIndex) : null,
      screenshots: screenshotStates.map((item, index) => screenshotPayload(item, index)),
      createdAt: new Date().toISOString(),
    };
  }

  async function updateScreenshotAnnotations(id: string, annotations: ScreenshotAnnotation[]) {
    const state = screenshotStates.find((item) => item.id === id);
    if (!state) return;
    const blob = await composeScreenshotBlob(state, annotations);
    URL.revokeObjectURL(state.url);
    screenshotStates = screenshotStates.map((item) => item.id === id ? { ...item, blob, url: URL.createObjectURL(blob), contentType: blob.type || "image/png", annotations } : item);
    commitFeedback();
  }

  function updateScreenshotNotes(id: string, notes: string[]) {
    screenshotStates = screenshotStates.map((item) => item.id === id ? { ...item, notes } : item);
    commitFeedback();
  }

  function feedbackExportSnapshot(payload: FeedbackReportPayload): FeedbackExportSnapshot {
    const payloadJson = JSON.stringify(payload, null, 2);
    const files: ZipFileEntry[] = [
      { path: "feedback.json", blob: new Blob([payloadJson], { type: "application/json" }) },
      ...screenshotStates.flatMap((state, index) => screenshotFiles(state, index)),
      ...recordingStates.map((state, index) => ({ path: `recordings/feedback-recording-${index + 1}.${state.extension}`, blob: state.blob })),
    ];
    return { payload: JSON.parse(payloadJson) as FeedbackReportPayload, files };
  }

  async function exportFeedbackZip(snapshot: FeedbackExportSnapshot) {
    const zip = await createZip(snapshot.files);
    downloadBlob(zip, `feedback-${resolved.projectKey}-${resolved.reviewSessionId || "ad-hoc"}-${Date.now()}.zip`);
  }

  function screenshotFiles(state: ScreenshotState, index: number): ZipFileEntry[] {
    const files: ZipFileEntry[] = [{ path: `screenshots/feedback-screenshot-${index + 1}.png`, blob: state.blob }];
    if (state.annotations.length > 0) files.push({ path: `screenshots/feedback-screenshot-${index + 1}-original.png`, blob: state.originalBlob });
    return files;
  }

  function hasCommittedFeedback() {
    return elementComments.length > 0 || screenshotStates.length > 0 || recordingStates.length > 0;
  }

  function draftSnapshot(): FeedbackDraft {
    return {
      elementComments,
      recordings: recordingStates.map(({ url: _url, ...state }) => state),
      screenshots: screenshotStates.map(({ url: _url, originalUrl: _originalUrl, dataUrl: _dataUrl, ...state }) => state),
      activeRecordingId,
      activeScreenshotId,
    };
  }

  function persistDraft() {
    if (draftHydrating) {
      draftChangedDuringHydration = true;
      return;
    }
    if (!draftStore) return;
    void draftStore.save(draftSnapshot()).catch((error) => {
      if (unmounted || persistenceError) return;
      persistenceError = error instanceof FeedbackDraftConflictError
        ? "This feedback draft changed in another widget or tab. Your feedback is still here; export it before reopening."
        : "Feedback could not be saved in this browser. Keep this page open and export before leaving.";
      render();
    });
  }

  function commitFeedback() {
    finalizePendingUndo();
    persistDraft();
    render();
  }

  async function hydrateDraft() {
    try {
      const openedStore = await openFeedbackDraft<FeedbackDraft>({
        origin: window.location.origin,
        projectKey: resolved.projectKey,
        environment: resolved.environment,
        reviewSessionId: resolved.reviewSessionId,
      });
      const draft = await openedStore.load();
      if (unmounted) {
        if (draftChangedDuringHydration) await openedStore.save(draftSnapshot());
        return;
      }
      draftStore = openedStore;
      resolved.reviewSessionId = openedStore.reviewSessionId;
      if (draft && !draftChangedDuringHydration) {
        elementComments = draft.elementComments;
        recordingStates = draft.recordings.map((state) => ({ ...state, url: URL.createObjectURL(state.blob) }));
        screenshotStates = draft.screenshots.map((state) => ({
          ...state,
          url: URL.createObjectURL(state.blob),
          originalUrl: URL.createObjectURL(state.originalBlob),
          dataUrl: "",
        }));
        activeRecordingId = draft.activeRecordingId;
        activeScreenshotId = draft.activeScreenshotId;
        expandedItem = null;
      }
    } catch {
      if (unmounted) return;
      persistenceError = "Feedback storage is unavailable. Keep this page open and export before leaving.";
    } finally {
      if (!unmounted) {
        draftHydrating = false;
        if (draftChangedDuringHydration) persistDraft();
        render();
      }
    }
  }

  async function clearFeedback() {
    await draftReady;
    if (!draftStore) return;
    clearingFeedback = true;
    try {
      await draftStore.clear();
    } catch (error) {
      persistenceError = error instanceof FeedbackDraftConflictError
        ? "This feedback draft changed in another widget or tab. Reopen before clearing it; your feedback is still here."
        : "Feedback could not be cleared from browser storage.";
      render();
      return;
    } finally {
      clearingFeedback = false;
    }
    finalizePendingUndo();
    recordingStates.forEach(revokeRecording);
    releaseAllRecordingMedia();
    screenshotStates.forEach(revokeScreenshot);
    elementComments = [];
    recordingStates = [];
    screenshotStates = [];
    activeRecordingId = null;
    activeScreenshotId = null;
    expandedItem = null;
    footerMenuOpen = false;
    selectedElement = null;
    selectedElementPage = null;
    lastExportSnapshot = null;
    clearConfirmation = false;
    render();
  }

  render();
  draftReady = hydrateDraft();

  return {
    unmount() {
      if (unmounted) return;
      unmounted = true;
      teardownController.abort();
      stopPicker?.();
      stopRecordingTimer();
      cancelRecordingStartup?.();
      cancelRecordingStartup = null;
      if (recordingSession) requestRecordingStop(recordingSession, true);
      releaseSharedScreenCapture(screenshotCaptureOwner);
      finalizePendingUndo();
      recordingStates.forEach(revokeRecording);
      releaseAllRecordingMedia();
      screenshotStates.forEach(revokeScreenshot);
      root.remove();
      style.remove();
    },
  };
}

async function createRecordingOutput(displayStream: MediaStream, microphoneStream: MediaStream | null): Promise<RecordingOutput> {
  const audio = await createRecordingAudio(displayStream, microphoneStream);
  return recordingOutputWithVideo(displayStream, null, null, () => undefined, audio);
}

function recordingOutputWithVideo(videoStream: MediaStream, generatedStream: MediaStream | null, video: HTMLVideoElement | null, stop: () => void, audio: Omit<RecordingOutput, "stream" | "generatedStream" | "video" | "stop">): RecordingOutput {
  const videoTracks = tracksByKind(videoStream, "video");
  const audioTracks = tracksByKind(audio.mixedStream, "audio");
  return {
    ...audio,
    stream: mediaStreamFromTracks([...videoTracks, ...audioTracks]),
    generatedStream,
    video,
    stop,
  };
}

async function createRecordingAudio(displayStream: MediaStream, microphoneStream: MediaStream | null): Promise<Omit<RecordingOutput, "stream" | "generatedStream" | "video" | "stop">> {
  const displayTracks = tracksByKind(displayStream, "audio");
  const microphoneTracks = tracksByKind(microphoneStream, "audio");
  const sources: Array<"microphone" | "display"> = [];
  if (displayTracks.length > 0) sources.push("display");
  if (microphoneTracks.length > 0) sources.push("microphone");
  if (sources.length === 0) return { mixedStream: null, audioContext: null, audioNodes: [], microphoneGain: null, audioSources: [] };

  const AudioContextConstructor = window.AudioContext ?? (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (AudioContextConstructor) {
    let audioContext: AudioContext | null = null;
    const audioNodes: AudioNode[] = [];
    let provisionalMixedStream: MediaStream | null = null;
    try {
      audioContext = new AudioContextConstructor();
      if (audioContext.state === "suspended") await audioContext.resume();
      if (audioContext.state !== "running") throw new Error(`Audio context is ${audioContext.state}.`);
      const destination = audioContext.createMediaStreamDestination();
      provisionalMixedStream = destination.stream;
      audioNodes.push(destination);
      let microphoneGain: GainNode | null = null;
      if (displayTracks.length > 0) {
        const displaySource = audioContext.createMediaStreamSource(mediaStreamFromTracks(displayTracks));
        displaySource.connect(destination);
        audioNodes.push(displaySource);
      }
      if (microphoneTracks.length > 0) {
        const microphoneSource = audioContext.createMediaStreamSource(mediaStreamFromTracks(microphoneTracks));
        audioNodes.push(microphoneSource);
        microphoneGain = audioContext.createGain();
        microphoneGain.gain.value = 1;
        microphoneSource.connect(microphoneGain).connect(destination);
        audioNodes.push(microphoneGain);
      }
      return { mixedStream: destination.stream, audioContext, audioNodes, microphoneGain, audioSources: sources };
    } catch {
      audioNodes.forEach((node) => safelyDisconnect(node));
      stopStreams(provisionalMixedStream);
      if (audioContext) await audioContext.close().catch(() => undefined);
      // A single source is an explicit supported fallback when Web Audio cannot mix.
    }
  }
  const fallbackSource = displayTracks[0] ? "display" : "microphone";
  const fallbackTrack = displayTracks[0] ?? microphoneTracks[0]!;
  return {
    mixedStream: mediaStreamFromTracks([fallbackTrack]),
    audioContext: null,
    audioNodes: [],
    microphoneGain: null,
    audioSources: [fallbackSource],
  };
}

function selectRecordingFormat() {
  const candidates = [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=opus",
    "video/webm",
    "video/mp4;codecs=h264,aac",
    "video/mp4",
  ];
  const supports = MediaRecorder.isTypeSupported;
  const mimeType = typeof supports === "function" ? candidates.find((candidate) => supports.call(MediaRecorder, candidate)) ?? "" : "";
  return { mimeType };
}

function authoritativeRecordingMimeType(recorder: MediaRecorder, chunks: Blob[]) {
  const recorderType = typeof recorder.mimeType === "string" ? recorder.mimeType.trim() : "";
  if (recorderType) return recorderType;
  const chunkTypes = [...new Set(chunks.map((chunk) => chunk.type.trim()).filter(Boolean))];
  return chunkTypes.length === 1 ? chunkTypes[0]! : "";
}

function recordingExtension(mimeType: string) {
  const base = mimeType.toLowerCase().split(";", 1)[0];
  if (base === "video/webm") return "webm";
  if (base === "video/mp4") return "mp4";
  if (base === "video/ogg") return "ogv";
  if (base === "video/x-matroska") return "mkv";
  return null;
}

function liveDisplayVideoTrack(stream: MediaStream) {
  const track = tracksByKind(stream, "video").find((candidate) => candidate.readyState === "live");
  if (!track) throw new Error("The shared display has no live video track.");
  return track;
}

function clearRecorderHandlers(recorder: MediaRecorder) {
  recorder.ondataavailable = null;
  recorder.onerror = null;
  recorder.onstop = null;
}

function stopStreams(...streams: Array<MediaStream | null | undefined>) {
  const stopped = new Set<MediaStreamTrack>();
  streams.forEach((stream) => stream?.getTracks().forEach((track) => {
    if (stopped.has(track)) return;
    stopped.add(track);
    track.stop();
  }));
}

function safelyDisconnect(node: AudioNode) {
  try { node.disconnect(); } catch { /* A partially connected graph is still safe to clean. */ }
}

function recordingStartupError(error: unknown) {
  if (error instanceof DOMException && (error.name === "NotAllowedError" || error.name === "AbortError")) {
    return "Screen sharing was not started. Allow screen access and choose a surface to record.";
  }
  const detail = error instanceof Error ? error.message : "The browser could not start recording.";
  return `Recording could not start: ${detail}`;
}

function tracksByKind(stream: MediaStream | null, kind: "audio" | "video") {
  if (!stream) return [];
  const typedGetter = kind === "audio" ? stream.getAudioTracks : stream.getVideoTracks;
  if (typeof typedGetter === "function") return typedGetter.call(stream);
  return stream.getTracks().filter((track) => track.kind === kind);
}

function mediaStreamFromTracks(tracks: MediaStreamTrack[]) {
  if (typeof MediaStream !== "undefined") return new MediaStream(tracks);
  return { getTracks: () => tracks } as MediaStream;
}

function requestRecordingFrame(callback: FrameRequestCallback) {
  if (typeof window.requestAnimationFrame === "function") return window.requestAnimationFrame(callback);
  return window.setTimeout(() => callback(Date.now()), 16);
}

function cancelRecordingFrame(id: number) {
  if (typeof window.cancelAnimationFrame === "function") window.cancelAnimationFrame(id);
  else window.clearTimeout(id);
}

async function waitForVisualUpdate() {
  await new Promise((resolve) => requestRecordingFrame(() => resolve(undefined)));
  await new Promise((resolve) => requestRecordingFrame(() => resolve(undefined)));
}

function createRecordingAnnotationOverlay(options: { onStop: () => void; microphoneAvailable: boolean; displayAudioAvailable: boolean; onMicrophoneEnabled: (enabled: boolean) => void }): RecordingAnnotationOverlay {
  const width = Math.max(1, window.innerWidth);
  const height = Math.max(1, window.innerHeight);
  const overlay = node("div", { className: "afw-recording-annotation" }) as HTMLDivElement;
  const canvas = document.createElement("canvas");
  const toolbar = node("div", { className: "afw-recording-annotation-toolbar" });
  let annotations: ScreenshotAnnotation[] = [];
  let state: ScreenshotState = {
    id: "recording-annotation",
    blob: new Blob(),
    url: "",
    originalBlob: new Blob(),
    originalUrl: "",
    dataUrl: "",
    width,
    height,
    contentType: "image/png",
    captureMode: "full",
    annotations,
    notes: [],
    page: pageContext(),
  };
  let mode: "navigate" | "select" | "draw" | "circle" | "rectangle" | "arrow" | "text" = "navigate";
  let selectedId: string | null = null;
  let microphoneEnabled = options.microphoneAvailable;
  let elapsedMs = 0;
  const timer = node("span", { className: "afw-recording-timer", text: formatDuration(elapsedMs) });
  const displayAudioStatus = node("span", { className: "afw-small afw-recording-status", text: options.displayAudioAvailable ? "Display audio shared" : "No display audio" });
  let undoStack: ScreenshotAnnotation[][] = [];
  const pages = new Map<string, { annotations: ScreenshotAnnotation[]; undoStack: ScreenshotAnnotation[][] }>();
  let drag: null
    | { action: "draw"; pointerId: number; client: { x: number; y: number }; points: Array<{ x: number; y: number }> }
    | { action: "box"; pointerId: number; client: { x: number; y: number }; kind: "circle" | "rectangle" | "arrow"; start: { x: number; y: number }; point: { x: number; y: number } }
    | { action: "move" | "resize"; pointerId: number; id: string; handle?: ResizeHandle; clientStart: { x: number; y: number }; client: { x: number; y: number }; annotations: ScreenshotAnnotation[] } = null;
  let activeTextEditor: (InlineTextEditor & { readonly annotationId: string | null }) | null = null;
  let cleanupToolbarDrag: (() => void) | null = null;
  let scrollFrame: number | null = null;
  let toolbarPositioned = false;
  let removed = false;
  const onResize = () => {
    if (removed) return;
    const nextWidth = Math.max(1, window.innerWidth);
    const nextHeight = Math.max(1, window.innerHeight);
    canvas.width = nextWidth;
    canvas.height = nextHeight;
    state = { ...state, width: nextWidth, height: nextHeight };
    clampToolbarPosition();
    activeTextEditor?.reposition();
    renderOverlay();
  };
  const onScroll = () => {
    if (removed || scrollFrame !== null) return;
    scrollFrame = requestRecordingFrame(() => {
      scrollFrame = null;
      if (removed) return;
      activeTextEditor?.reposition();
      renderOverlay();
    });
  };
  const stopObservingNavigation = observePageNavigation(() => {
    if (removed) return;
    const page = pageContext();
    if (samePage(state.page, page)) return;
    cancelAnnotationDrag(undefined, false);
    activeTextEditor?.destroy();
    activeTextEditor = null;
    selectedId = null;
    cleanupToolbarDrag?.();
    pages.set(state.page.origin + state.page.route, { annotations, undoStack });
    const next = pages.get(page.origin + page.route);
    annotations = next?.annotations ?? [];
    undoStack = next?.undoStack ?? [];
    state = { ...state, page, annotations };
    renderOverlay();
  });

  canvas.className = "afw-recording-annotation-canvas";
  canvas.width = width;
  canvas.height = height;
  overlay.append(canvas, toolbar);
  shieldWidgetEvents(overlay);
  document.body.append(overlay);
  window.addEventListener("resize", onResize);
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("keydown", onKeyDown, true);
  renderToolbar();
  renderOverlay();

  canvas.addEventListener("dblclick", (event) => {
    if (mode !== "select" || activeTextEditor) return;
    const hit = findAnnotationAtPoint(annotations, recordingDocumentPoint(canvas, event), 1, 1);
    if (!hit || hit.kind !== "text") return;
    event.preventDefault();
    startTextEditor({ x: hit.x, y: hit.y }, hit);
  });

  canvas.addEventListener("pointerdown", (event) => {
    if (event.isPrimary === false || event.button !== 0) return;
    if (drag) return;
    const point = recordingDocumentPoint(canvas, event);
    const client = eventClientPoint(event);
    if (mode === "select") {
      const selected = annotations.find((annotation) => annotation.id === selectedId);
      const handle = selected && resizeHandleAtPoint(selected, point, 1, 1);
      if (selected && handle) {
        drag = { action: "resize", pointerId: event.pointerId, id: selected.id, handle, clientStart: client, client, annotations: [...annotations] };
      } else {
        const hit = findAnnotationAtPoint(annotations, point, 1, 1);
        selectedId = hit?.id ?? null;
        if (hit) drag = { action: "move", pointerId: event.pointerId, id: hit.id, clientStart: client, client, annotations: [...annotations] };
      }
      if (drag) canvas.setPointerCapture(event.pointerId);
      renderOverlay();
      return;
    }
    if (mode === "text") {
      if (!activeTextEditor) {
        event.preventDefault();
        startTextEditor(point);
      }
      return;
    }
    if (mode === "draw") drag = { action: "draw", pointerId: event.pointerId, client, points: [point] };
    if (mode === "circle" || mode === "rectangle" || mode === "arrow") drag = { action: "box", pointerId: event.pointerId, client, kind: mode, start: point, point };
    if (drag) canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const point = recordingDocumentPoint(canvas, event);
    const client = eventClientPoint(event);
    if (drag.action === "draw") drag = { ...drag, client, points: [...drag.points, point] };
    else if (drag.action === "box") drag = { ...drag, client, point };
    else drag = { ...drag, client };
    renderOverlay();
  });

  canvas.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const completedDrag = drag;
    drag = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (completedDrag.action === "move" || completedDrag.action === "resize") {
      const releaseClient = eventClientPoint(event);
      const dx = releaseClient.x - completedDrag.clientStart.x;
      const dy = releaseClient.y - completedDrag.clientStart.y;
      if (Math.hypot(dx, dy) >= 4) {
        const original = completedDrag.annotations.find((annotation) => annotation.id === completedDrag.id);
        if (original) {
          pushUndo();
          const transformed = completedDrag.action === "move"
            ? moveAnnotation(original, dx, dy)
            : resizeAnnotationFromHandle(original, completedDrag.handle!, dx, dy);
          annotations.splice(0, annotations.length, ...completedDrag.annotations.map((annotation) => annotation.id === completedDrag.id ? transformed : annotation));
        }
      }
      renderOverlay();
      return;
    }
    const lastPoint = completedDrag.action === "draw" ? completedDrag.points.at(-1)! : completedDrag.action === "box" ? completedDrag.point : null;
    if (!lastPoint) return;
    const releasePoint = pointWithClientDelta(lastPoint, completedDrag.client, eventClientPoint(event));
    if (completedDrag.action === "draw") {
      const points = samePoint(lastPoint, releasePoint) ? completedDrag.points : [...completedDrag.points, releasePoint];
      if (points.length < 2) return renderOverlay();
      pushUndo();
      annotations.push({ id: annotationId(), kind: "draw", points });
    }
    if (completedDrag.action === "box") {
      const annotation = boxAnnotation(completedDrag.kind, completedDrag.start, releasePoint);
      if (annotation) {
        pushUndo();
        annotations.push(annotation);
      }
    }
    renderOverlay();
  });

  canvas.addEventListener("pointercancel", cancelAnnotationDrag);
  canvas.addEventListener("lostpointercapture", cancelAnnotationDrag);

  function renderToolbar() {
    toolbar.replaceChildren(
      toolbarHandle(),
      toolButton("Navigate", navigateIcon(), "navigate"),
      toolButton("Select", cursorIcon(), "select"),
      toolButton("Draw", pencilIcon(), "draw"),
      toolButton("Circle", circleIcon(), "circle"),
      toolButton("Rectangle", rectangleIcon(), "rectangle"),
      toolButton("Arrow", arrowIcon(), "arrow"),
      toolButton("Text", textIcon(), "text"),
      iconButton("Undo", undoIcon(), () => undoAnnotation()),
      micButton(),
      displayAudioStatus,
      timer,
      iconButton("Stop recording", stopIcon(), options.onStop, "afw-button afw-recording-stop"),
    );
    refreshMode();
  }

  function toolbarHandle() {
    const handle = iconButton("Move recording toolbar", moveIcon(), undefined, "afw-recording-toolbar-handle");
    handle.addEventListener("pointerdown", (event) => {
      if (event.isPrimary === false || event.button !== 0) return;
      if (cleanupToolbarDrag) return;
      event.preventDefault();
      const rect = toolbar.getBoundingClientRect();
      const pointerId = event.pointerId;
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      const move = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        const left = clamp(moveEvent.clientX - offsetX, 8, Math.max(8, window.innerWidth - rect.width - 8));
        const top = clamp(moveEvent.clientY - offsetY, 8, Math.max(8, window.innerHeight - rect.height - 8));
        toolbar.style.left = `${left}px`;
        toolbar.style.top = `${top}px`;
        toolbar.style.right = "auto";
        toolbar.style.bottom = "auto";
        toolbar.style.transform = "none";
        toolbarPositioned = true;
      };
      const stop = (stopEvent?: PointerEvent) => {
        if (stopEvent && stopEvent.pointerId !== pointerId) return;
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", stop);
        handle.removeEventListener("pointercancel", stop);
        handle.removeEventListener("lostpointercapture", stop);
        cleanupToolbarDrag = null;
        if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      };
      cleanupToolbarDrag = () => stop();
      handle.setPointerCapture(pointerId);
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", stop);
      handle.addEventListener("pointercancel", stop);
      handle.addEventListener("lostpointercapture", stop);
    });
    return handle;
  }

  function clampToolbarPosition() {
    if (!toolbarPositioned) return;
    const rect = toolbar.getBoundingClientRect();
    const left = clamp(Number.parseFloat(toolbar.style.left) || rect.left, 8, Math.max(8, window.innerWidth - rect.width - 8));
    const top = clamp(Number.parseFloat(toolbar.style.top) || rect.top, 8, Math.max(8, window.innerHeight - rect.height - 8));
    toolbar.style.left = `${left}px`;
    toolbar.style.top = `${top}px`;
  }

  function cancelAnnotationDrag(event?: PointerEvent, shouldRender = true) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return false;
    const pointerId = drag.pointerId;
    drag = null;
    if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
    if (shouldRender) renderOverlay();
    return true;
  }

  function micButton() {
    const label = !options.microphoneAvailable ? "Mic unavailable" : microphoneEnabled ? "Mic on" : "Mic muted";
    const mic = iconTextButton(label, microphoneEnabled ? micIcon() : micOffIcon(), "afw-button secondary", () => toggleMicrophone(), label);
    mic.disabled = !options.microphoneAvailable;
    return mic;
  }

  function toggleMicrophone() {
    if (!options.microphoneAvailable) return;
    microphoneEnabled = !microphoneEnabled;
    options.onMicrophoneEnabled(microphoneEnabled);
    renderToolbar();
  }

  function toolButton(label: string, icon: SVGSVGElement, nextMode: typeof mode) {
    const tool = iconButton(label, icon, () => {
      cancelAnnotationDrag(undefined, false);
      if (mode === "select" && nextMode !== "select") selectedId = null;
      mode = nextMode;
      refreshMode();
      renderOverlay();
    });
    tool.dataset.recordingTool = nextMode;
    tool.className = mode === nextMode ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
    return tool;
  }

  function refreshMode() {
    canvas.style.pointerEvents = mode === "navigate" ? "none" : "auto";
    toolbar.querySelectorAll<HTMLButtonElement>("[data-recording-tool]").forEach((tool) => {
      tool.className = tool.dataset.recordingTool === mode ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
    });
  }

  function pushUndo() {
    undoStack = [...undoStack, [...annotations]];
  }

  function undoAnnotation() {
    const previous = undoStack.at(-1);
    if (!previous) return;
    undoStack = undoStack.slice(0, -1);
    annotations.splice(0, annotations.length, ...previous);
    selectedId = null;
    renderOverlay();
  }

  function startTextEditor(point: { x: number; y: number }, existing?: Extract<ScreenshotAnnotation, { kind: "text" }>) {
    if (activeTextEditor) return;
    selectedId = existing?.id ?? null;
    renderOverlay();
    const editor = createInlineTextEditor({
      parent: overlay,
      canvas,
      imageSize: () => {
        const rect = canvas.getBoundingClientRect();
        return { width: rect.width || canvas.width, height: rect.height || canvas.height };
      },
      x: point.x,
      y: point.y,
      position: () => ({ x: point.x - window.scrollX, y: point.y - window.scrollY }),
      fontSize: existing?.fontSize ?? TEXT_BASE_FONT_SIZE,
      value: existing?.text ?? "",
      onCommit: (value) => {
        activeTextEditor = null;
        if (existing) {
          mode = "select";
          refreshMode();
          const empty = !value.trim();
          if (!empty && value === existing.text) return renderOverlay();
          pushUndo();
          if (empty) {
            const next = annotations.filter((annotation) => annotation.id !== existing.id);
            annotations.splice(0, annotations.length, ...next);
            selectedId = null;
          } else {
            const geometry = textAnnotationGeometry(value, existing.fontSize);
            const next = annotations.map((annotation) => annotation.id === existing.id ? { ...existing, text: value, ...geometry } : annotation);
            annotations.splice(0, annotations.length, ...next);
          }
        } else if (value.trim()) {
          const geometry = textAnnotationGeometry(value, TEXT_BASE_FONT_SIZE);
          pushUndo();
          annotations.push({ id: annotationId(), kind: "text", x: point.x, y: point.y, text: value, ...geometry, fontSize: TEXT_BASE_FONT_SIZE });
        }
        renderOverlay();
      },
      onCancel: () => {
        activeTextEditor = null;
        if (existing) {
          mode = "select";
          refreshMode();
        }
        renderOverlay();
      },
    });
    activeTextEditor = Object.assign(editor, { annotationId: existing?.id ?? null });
    renderOverlay();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (isEditableEventTarget(event.target)) return;
    if (event.key === "Escape") {
      if (!drag && !selectedId) return;
      event.preventDefault();
      event.stopPropagation();
      cancelAnnotationDrag(undefined, false);
      selectedId = null;
      renderOverlay();
      return;
    }
    if (mode !== "select") return;
    if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
      event.preventDefault();
      event.stopPropagation();
      cancelAnnotationDrag(undefined, false);
      pushUndo();
      const next = annotations.filter((annotation) => annotation.id !== selectedId);
      annotations.splice(0, annotations.length, ...next);
      selectedId = null;
      renderOverlay();
    }
  }

  function renderOverlay() {
    if (removed) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / (rect.width || canvas.width);
    const scaleY = canvas.height / (rect.height || canvas.height);
    const manipulation = drag?.action === "move" || drag?.action === "resize" ? drag : null;
    const original = manipulation?.annotations.find((annotation) => annotation.id === manipulation.id);
    const dx = manipulation ? manipulation.client.x - manipulation.clientStart.x : 0;
    const dy = manipulation ? manipulation.client.y - manipulation.clientStart.y : 0;
    const preview = manipulation && original
      ? manipulation.action === "move" ? moveAnnotation(original, dx, dy) : resizeAnnotationFromHandle(original, manipulation.handle!, dx, dy)
      : null;
    for (const annotation of annotations) {
      if (annotation.id === activeTextEditor?.annotationId) continue;
      const displayed = annotation.id === preview?.id ? preview : annotation;
      renderAnnotation(ctx, offsetAnnotation(displayed, -window.scrollX, -window.scrollY), scaleX, scaleY);
    }
    if (drag?.action === "draw") renderAnnotation(ctx, offsetAnnotation({ id: "preview", kind: "draw", points: drag.points }, -window.scrollX, -window.scrollY), scaleX, scaleY);
    if (drag?.action === "box") {
      const preview = boxAnnotation(drag.kind, drag.start, drag.point, "preview");
      if (preview) renderAnnotation(ctx, offsetAnnotation(preview, -window.scrollX, -window.scrollY), scaleX, scaleY);
    }
    const selected = preview ?? annotations.find((annotation) => annotation.id === selectedId);
    if (selected && selected.id !== activeTextEditor?.annotationId) {
      renderSelection(ctx, offsetAnnotation(selected, -window.scrollX, -window.scrollY), scaleX, scaleY, scaleX, scaleY);
    }
  }

  return {
    width,
    height,
    remove: () => {
      if (removed) return;
      removed = true;
      stopObservingNavigation();
      pages.clear();
      activeTextEditor?.destroy();
      activeTextEditor = null;
      cleanupToolbarDrag?.();
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll);
      if (scrollFrame !== null) cancelRecordingFrame(scrollFrame);
      scrollFrame = null;
      overlay.remove();
    },
    updateElapsed: (durationMs) => {
      if (removed) return;
      elapsedMs = durationMs;
      timer.textContent = formatDuration(elapsedMs);
    },
  };
}

function recordingDocumentPoint(canvas: HTMLCanvasElement, event: MouseEvent | PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  return { x: event.clientX - rect.left + window.scrollX, y: event.clientY - rect.top + window.scrollY };
}

function samePoint(a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }) {
  return a.x === b.x && a.y === b.y;
}

function eventClientPoint(event: PointerEvent) {
  return { x: event.clientX, y: event.clientY };
}

function pointWithClientDelta(point: { readonly x: number; readonly y: number }, previousClient: { readonly x: number; readonly y: number }, client: { readonly x: number; readonly y: number }) {
  return { x: point.x + client.x - previousClient.x, y: point.y + client.y - previousClient.y };
}

function offsetAnnotation(annotation: ScreenshotAnnotation, offsetX: number, offsetY: number): ScreenshotAnnotation {
  if (annotation.kind === "draw") {
    return { ...annotation, points: annotation.points.map((point) => ({ x: point.x + offsetX, y: point.y + offsetY })) };
  }
  return { ...annotation, x: annotation.x + offsetX, y: annotation.y + offsetY };
}

function inferEnvironment() {
  const host = window.location.hostname;
  if (host.includes("localhost") || host.includes("127.0.0.1")) return "local";
  if (host.includes("staging")) return "staging";
  return "production";
}

function browserMetadata(): FeedbackReportPayload["browser"] {
  return {
    userAgent: navigator.userAgent,
    language: navigator.language,
    viewport: { width: window.innerWidth, height: window.innerHeight },
    screen: { width: window.screen.width, height: window.screen.height },
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

function pageContext(): FeedbackPageContext {
  return {
    title: document.title,
    origin: window.location.origin,
    route: `${window.location.pathname}${window.location.search}${window.location.hash}` || "/",
    pathname: window.location.pathname || "/",
    search: window.location.search,
    hash: window.location.hash,
    referrer: document.referrer,
  };
}

function addCommentForElement(items: FeedbackElementComment[], element: FeedbackSelectedElement, page: FeedbackPageContext, comment: string) {
  const existing = items.find((item) => samePage(item.page, page) && sameElement(item.element, element));
  if (!existing) return [{ element, comments: [comment], page }, ...items];
  return items.map((item) => samePage(item.page, page) && sameElement(item.element, element) ? { ...item, comments: [...item.comments, comment] } : item);
}

function appendCommentAtIndex(items: FeedbackElementComment[], elementIndex: number, comment: string) {
  return items.map((item, itemIndex) => itemIndex === elementIndex ? { ...item, comments: [...item.comments, comment] } : item);
}

function updateElementComment(items: FeedbackElementComment[], elementIndex: number, commentIndex: number, comment: string) {
  return items.map((item, itemIndex) => {
    if (itemIndex !== elementIndex) return item;
    return {
      ...item,
      comments: item.comments.map((value, valueIndex) => valueIndex === commentIndex ? comment : value),
    };
  });
}

function removeElementComment(items: FeedbackElementComment[], elementIndex: number, commentIndex: number) {
  return items.flatMap((item, itemIndex) => {
    if (itemIndex !== elementIndex) return [item];
    const comments = item.comments.filter((_, valueIndex) => valueIndex !== commentIndex);
    return comments.length > 0 ? [{ ...item, comments }] : [];
  });
}

function elementDisplayName(element: FeedbackSelectedElement) {
  const visibleText = element.ariaLabel || element.text || element.nearbyText || element.placeholder || element.name;
  return compactText(visibleText) || "Selected area";
}

function compactText(value: string | undefined) {
  return (value ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
}

function sameElement(a: FeedbackSelectedElement, b: FeedbackSelectedElement) {
  return a.selector === b.selector && a.humanLabel === b.humanLabel;
}

function samePage(a: FeedbackPageContext, b: FeedbackPageContext) {
  return a.origin === b.origin && a.route === b.route;
}

async function captureScreenStill(owner: object, signal?: AbortSignal): Promise<FeedbackScreenshotCapture> {
  const stream = await acquireSharedScreenCapture(owner, signal);
  const video = document.createElement("video");
  try {
    throwIfAborted(signal);
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    throwIfAborted(signal);
    if (!video.videoWidth || !video.videoHeight) {
      await new Promise<void>((resolve, reject) => {
        const onMetadata = () => {
          cleanup();
          resolve();
        };
        const onError = () => {
          cleanup();
          reject(new Error("Could not load screen capture metadata"));
        };
        const onAbort = () => {
          cleanup();
          reject(signal?.reason ?? new DOMException("Screenshot capture was cancelled", "AbortError"));
        };
        const cleanup = () => {
          video.removeEventListener("loadedmetadata", onMetadata);
          video.removeEventListener("error", onError);
          signal?.removeEventListener("abort", onAbort);
        };
        video.addEventListener("loadedmetadata", onMetadata, { once: true });
        video.addEventListener("error", onError, { once: true });
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
    await waitForFreshVideoFrames(video, signal);
    const width = video.videoWidth || window.innerWidth;
    const height = video.videoHeight || window.innerHeight;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Could not create screenshot canvas");
    ctx.drawImage(video, 0, 0, width, height);
    return { blob: await canvasToBlob(canvas), width, height, contentType: "image/png" };
  } finally {
    video.srcObject = null;
  }
}

async function waitForFreshVideoFrames(video: HTMLVideoElement, signal?: AbortSignal) {
  for (let index = 0; index < 2; index += 1) {
    await new Promise<void>((resolve, reject) => {
      throwIfAborted(signal);
      const displayTrack = tracksByKind(video.srcObject as MediaStream | null, "video")[0];
      let callbackId: number | null = null;
      let animationFrameId: number | null = null;
      let settled = false;
      const cleanup = () => {
        if (callbackId !== null) video.cancelVideoFrameCallback?.(callbackId);
        if (animationFrameId !== null) cancelAnimationFrame(animationFrameId);
        clearTimeout(timeoutId);
        signal?.removeEventListener("abort", onAbort);
        video.removeEventListener("error", onVideoError);
        displayTrack?.removeEventListener?.("ended", onTrackEnded);
      };
      const settle = (error?: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const onAbort = () => settle(signal?.reason ?? new DOMException("Screenshot capture was cancelled", "AbortError"));
      const onVideoError = () => settle(new Error("Screen capture video failed while waiting for a fresh frame"));
      const onTrackEnded = () => settle(new Error("The shared display ended while capturing a screenshot"));
      const timeoutId = setTimeout(() => settle(new Error("Timed out waiting for a fresh screen capture frame")), SCREENSHOT_FRAME_TIMEOUT_MS);
      signal?.addEventListener("abort", onAbort, { once: true });
      video.addEventListener("error", onVideoError, { once: true });
      displayTrack?.addEventListener?.("ended", onTrackEnded, { once: true });
      if (displayTrack?.readyState === "ended") return settle(new Error("The shared display ended while capturing a screenshot"));
      if (typeof video.requestVideoFrameCallback === "function") callbackId = video.requestVideoFrameCallback(() => settle());
      else animationFrameId = requestAnimationFrame(() => settle());
    });
  }
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Screenshot capture was cancelled", "AbortError");
}

async function acquireSharedScreenCapture(owner: object, signal?: AbortSignal) {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen capture is not supported by this browser");
  throwIfAborted(signal);
  screenshotCaptureOwners.add(owner);
  if (sharedScreenCaptureStream && !hasLiveVideoTrack(sharedScreenCaptureStream)) sharedScreenCaptureStream = null;
  if (!sharedScreenCaptureStream && !pendingScreenCapture) {
    const acquisition = navigator.mediaDevices.getDisplayMedia(SCREENSHOT_CAPTURE_OPTIONS).then((stream) => {
      tracksByKind(stream, "video").forEach((track) => {
        track.addEventListener?.("ended", () => {
          if (sharedScreenCaptureStream === stream && !hasLiveVideoTrack(stream)) sharedScreenCaptureStream = null;
        }, { once: true });
      });
      if (screenshotCaptureOwners.size === 0) {
        stream.getTracks().forEach((track) => track.stop());
      } else if (!hasLiveVideoTrack(stream)) {
        stream.getTracks().forEach((track) => track.stop());
        throw new Error("The selected screenshot surface has no live video track");
      } else {
        sharedScreenCaptureStream = stream;
      }
      return stream;
    });
    pendingScreenCapture = acquisition;
    void acquisition.finally(() => {
      if (pendingScreenCapture === acquisition) pendingScreenCapture = null;
    }).catch(() => undefined);
  }
  const acquisition = sharedScreenCaptureStream ? Promise.resolve(sharedScreenCaptureStream) : pendingScreenCapture!;
  return await promiseWithAbort(acquisition, signal);
}

function promiseWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  throwIfAborted(signal);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(signal.reason ?? new DOMException("Screenshot capture was cancelled", "AbortError"));
    };
    const cleanup = () => signal.removeEventListener("abort", onAbort);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then((value) => {
      cleanup();
      resolve(value);
    }, (error) => {
      cleanup();
      reject(error);
    });
  });
}

async function getMicrophoneCapture() {
  if (!navigator.mediaDevices?.getUserMedia) return null;
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  } catch {
    return null;
  }
}

function hasLiveVideoTrack(stream: MediaStream) {
  return tracksByKind(stream, "video").some((track) => track.readyState !== "ended");
}

function releaseSharedScreenCapture(owner: object) {
  screenshotCaptureOwners.delete(owner);
  if (screenshotCaptureOwners.size > 0) return;
  sharedScreenCaptureStream?.getTracks().forEach((track) => track.stop());
  sharedScreenCaptureStream = null;
}

async function selectScreenshotArea(capture: FeedbackScreenshotCapture, signal?: AbortSignal): Promise<ViewportSelectionRect | null> {
  let source: HTMLImageElement;
  try {
    source = await promiseWithAbort(imageFromBlob(capture.blob), signal);
  } catch (error) {
    if (signal?.aborted) return null;
    throw error;
  }
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    const help = node("div", { className: "afw-selection-help", text: "Drag on the screenshot to crop · Esc to cancel" });
    const image = document.createElement("img");
    const box = document.createElement("div");
    overlay.className = "afw-selection-overlay";
    image.className = "afw-selection-image";
    image.alt = "Captured screenshot for area selection";
    image.draggable = false;
    image.src = URL.createObjectURL(capture.blob);
    box.className = "afw-selection-box";
    overlay.append(image, help, box);
    document.body.append(overlay);

    let start: { x: number; y: number } | null = null;
    let activePointerId: number | null = null;
    let finished = false;

    function finish(value: ViewportSelectionRect | null) {
      if (finished) return;
      finished = true;
      document.removeEventListener("keydown", onKeyDown, true);
      signal?.removeEventListener("abort", onAbort);
      overlay.removeEventListener("pointerdown", onPointerDown);
      overlay.removeEventListener("pointermove", updateBox);
      overlay.removeEventListener("pointerup", onPointerUp);
      overlay.removeEventListener("pointercancel", onPointerCancel);
      overlay.removeEventListener("lostpointercapture", onLostPointerCapture);
      const pointerId = activePointerId;
      activePointerId = null;
      if (pointerId !== null) {
        try {
          if (overlay.hasPointerCapture(pointerId)) overlay.releasePointerCapture(pointerId);
        } catch {
          // Capture may already have been released by the browser.
        }
      }
      URL.revokeObjectURL(image.src);
      overlay.remove();
      resolve(value);
    }

    function updateBox(event: PointerEvent) {
      if (!start || event.pointerId !== activePointerId) return;
      const rect = normalizeRectWithinImage(start.x, start.y, event.clientX, event.clientY, image.getBoundingClientRect());
      Object.assign(box.style, {
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
      });
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") finish(null);
    }

    function onAbort() {
      finish(null);
    }

    function onPointerDown(event: PointerEvent) {
      if (activePointerId !== null) return;
      const imageRect = image.getBoundingClientRect();
      if (!pointInsideRect(event.clientX, event.clientY, imageRect)) return;
      activePointerId = event.pointerId;
      start = clampPointToRect(event.clientX, event.clientY, imageRect);
      overlay.setPointerCapture(event.pointerId);
      updateBox(event);
    }

    function onPointerUp(event: PointerEvent) {
      if (!start || event.pointerId !== activePointerId) return;
      const imageRect = image.getBoundingClientRect();
      const displayRect = normalizeRectWithinImage(start.x, start.y, event.clientX, event.clientY, imageRect);
      if (displayRect.width < 8 || displayRect.height < 8) return finish(null);
      const scaleX = source.naturalWidth / imageRect.width;
      const scaleY = source.naturalHeight / imageRect.height;
      finish({
        x: Math.round((displayRect.x - imageRect.left) * scaleX),
        y: Math.round((displayRect.y - imageRect.top) * scaleY),
        width: Math.round(displayRect.width * scaleX),
        height: Math.round(displayRect.height * scaleY),
      });
    }

    function onPointerCancel(event: PointerEvent) {
      if (event.pointerId === activePointerId) finish(null);
    }

    function onLostPointerCapture(event: PointerEvent) {
      if (event.pointerId === activePointerId) finish(null);
    }

    overlay.addEventListener("pointerdown", onPointerDown);
    overlay.addEventListener("pointermove", updateBox);
    overlay.addEventListener("pointerup", onPointerUp);
    overlay.addEventListener("pointercancel", onPointerCancel);
    overlay.addEventListener("lostpointercapture", onLostPointerCapture);
    document.addEventListener("keydown", onKeyDown, true);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function normalizeRectWithinImage(startX: number, startY: number, endX: number, endY: number, imageRect: DOMRect): ViewportSelectionRect {
  const end = clampPointToRect(endX, endY, imageRect);
  const x = Math.min(startX, end.x);
  const y = Math.min(startY, end.y);
  const width = Math.abs(end.x - startX);
  const height = Math.abs(end.y - startY);
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function pointInsideRect(x: number, y: number, rect: DOMRect) {
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

function clampPointToRect(x: number, y: number, rect: DOMRect) {
  return {
    x: Math.min(rect.right, Math.max(rect.left, x)),
    y: Math.min(rect.bottom, Math.max(rect.top, y)),
  };
}

async function cropScreenshotCapture(capture: FeedbackScreenshotCapture, rect: ViewportSelectionRect): Promise<FeedbackScreenshotCapture> {
  const image = await imageFromBlob(capture.blob);
  const sourceX = Math.max(0, Math.round(rect.x));
  const sourceY = Math.max(0, Math.round(rect.y));
  const sourceWidth = Math.max(1, Math.min(image.naturalWidth - sourceX, Math.round(rect.width)));
  const sourceHeight = Math.max(1, Math.min(image.naturalHeight - sourceY, Math.round(rect.height)));
  const canvas = document.createElement("canvas");
  canvas.width = sourceWidth;
  canvas.height = sourceHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create crop canvas");
  ctx.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, sourceWidth, sourceHeight);
  const blob = await canvasToBlob(canvas);
  return { blob, width: sourceWidth, height: sourceHeight, contentType: blob.type || capture.contentType || "image/png" };
}

function annotateCaptureOnPage(capture: FeedbackScreenshotCapture, initialAnnotations: ScreenshotAnnotation[] = [], signal?: AbortSignal): Promise<ScreenshotAnnotation[] | null> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve(null);
    const overlay = node("div", { className: "afw-page-annotation" }) as HTMLDivElement;
    const stage = node("div", { className: "afw-page-annotation-stage" }) as HTMLDivElement;
    const image = document.createElement("img");
    const canvas = document.createElement("canvas");
    const toolbar = node("div", { className: "afw-page-annotation-toolbar" });
    const cancel = button("Cancel", "afw-button secondary afw-page-annotation-cancel", () => finish(null));
    const imageUrl = URL.createObjectURL(capture.blob);
    const state: ScreenshotState = {
      id: "page-annotation",
      blob: capture.blob,
      url: "",
      originalBlob: capture.blob,
      originalUrl: "",
      dataUrl: "",
      width: capture.width,
      height: capture.height,
      contentType: capture.contentType || capture.blob.type || "image/png",
      captureMode: "full",
      annotations: initialAnnotations,
      notes: [],
      page: pageContext(),
    };
    let mode: "select" | "draw" | "circle" | "rectangle" | "arrow" | "text" = "draw";
    let selectedId: string | null = null;
    let undoStack: ScreenshotAnnotation[][] = [];
    let drag: null
      | { action: "draw"; pointerId: number; points: Array<{ x: number; y: number }> }
      | { action: "box"; pointerId: number; kind: "circle" | "rectangle" | "arrow"; start: { x: number; y: number } }
      | { action: "move"; pointerId: number; id: string; start: { x: number; y: number }; clientStart: { x: number; y: number }; annotations: ScreenshotAnnotation[] }
      | { action: "resize"; pointerId: number; id: string; handle: ResizeHandle; start: { x: number; y: number }; clientStart: { x: number; y: number }; annotations: ScreenshotAnnotation[] } = null;
    let activeTextEditor: (InlineTextEditor & { readonly annotationId: string | null }) | null = null;
    let toolbarPressActive = false;
    let toolbarRefreshPending = false;
    let finished = false;
    const onAbort = () => finish(null);
    const onResize = () => {
      resizeCanvas();
      activeTextEditor?.reposition();
      renderOverlay();
    };

    image.className = "afw-page-annotation-image";
    image.alt = "Captured screenshot to annotate";
    image.src = imageUrl;
    canvas.className = "afw-page-annotation-canvas";
    stage.append(image, canvas);
    overlay.append(stage, toolbar, cancel);
    document.body.append(overlay);
    signal?.addEventListener("abort", onAbort, { once: true });
    document.addEventListener("keydown", onKeyDown);
    image.addEventListener("load", () => {
      resizeCanvas();
      renderOverlay();
    });
    renderToolbar();

    canvas.addEventListener("dblclick", (event) => {
      const point = eventPointToImagePoint(canvas, state, event);
      const rect = canvas.getBoundingClientRect();
      const hit = findAnnotationAtPoint(state.annotations, point, rect.width / state.width, rect.height / state.height);
      if (!hit || hit.kind !== "text") return;
      event.preventDefault();
      startTextEditor({ x: hit.x, y: hit.y }, hit);
    });

    canvas.addEventListener("pointerdown", (event) => {
      if (event.isPrimary === false || event.button !== 0 || drag) return;
      const point = eventPointToImagePoint(canvas, state, event);
      const selected = state.annotations.find((annotation) => annotation.id === selectedId);
      const canvasRect = canvas.getBoundingClientRect();
      const handle = selected && resizeHandleAtPoint(selected, point, canvasRect.width / state.width, canvasRect.height / state.height);
      if (selected && handle) {
        drag = { action: "resize", pointerId: event.pointerId, id: selected.id, handle, start: point, clientStart: { x: event.clientX, y: event.clientY }, annotations: state.annotations };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      const hit = findAnnotationAtPoint(state.annotations, point, canvasRect.width / state.width, canvasRect.height / state.height);
      if (hit) {
        selectedId = hit.id;
        drag = { action: "move", pointerId: event.pointerId, id: hit.id, start: point, clientStart: { x: event.clientX, y: event.clientY }, annotations: state.annotations };
        canvas.setPointerCapture(event.pointerId);
        renderOverlay();
        return;
      }
      selectedId = null;
      if (mode === "text") {
        if (!activeTextEditor) {
          event.preventDefault();
          startTextEditor(point);
        }
        return;
      }
      if (mode === "draw") drag = { action: "draw", pointerId: event.pointerId, points: [point] };
      if (mode === "circle" || mode === "rectangle" || mode === "arrow") drag = { action: "box", pointerId: event.pointerId, kind: mode, start: point };
      if (drag) {
        canvas.setPointerCapture(event.pointerId);
      }
      renderOverlay();
    });

    canvas.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const point = eventPointToImagePoint(canvas, state, event);
      if (drag.action === "draw") drag = { ...drag, points: [...drag.points, point] };
      renderOverlay(point);
    });

    canvas.addEventListener("pointerup", (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const currentDrag = drag;
      const point = eventPointToImagePoint(canvas, state, event);
      drag = null;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
      if (currentDrag.action === "draw" && currentDrag.points.length > 1) {
        const annotation = { id: annotationId(), kind: "draw", points: currentDrag.points } as const;
        selectedId = annotation.id;
        pushUndo();
        state.annotations = [...state.annotations, annotation];
      }
      if (currentDrag.action === "box") {
        const annotation = boxAnnotation(currentDrag.kind, currentDrag.start, point);
        if (annotation) {
          selectedId = annotation.id;
          pushUndo();
          state.annotations = [...state.annotations, annotation];
        }
      }
      if (currentDrag.action === "move" || currentDrag.action === "resize") {
        const dx = point.x - currentDrag.start.x;
        const dy = point.y - currentDrag.start.y;
        const changed = Math.hypot(event.clientX - currentDrag.clientStart.x, event.clientY - currentDrag.clientStart.y) >= 4;
        if (changed) {
          pushUndo();
          state.annotations = currentDrag.annotations.map((annotation) => {
            if (annotation.id !== currentDrag.id) return annotation;
            return currentDrag.action === "move" ? moveAnnotation(annotation, dx, dy) : resizeAnnotationFromHandle(annotation, currentDrag.handle, dx, dy);
          });
        }
      }
      mode = "select";
      renderToolbar();
      renderOverlay();
    });
    canvas.addEventListener("pointercancel", cancelDrag);
    canvas.addEventListener("lostpointercapture", cancelDrag);

    window.addEventListener("resize", onResize);
    toolbar.addEventListener("pointerdown", () => {
      toolbarPressActive = true;
    });
    toolbar.addEventListener("mousedown", () => {
      toolbarPressActive = true;
    });
    toolbar.addEventListener("click", () => {
      toolbarPressActive = false;
      if (!toolbarRefreshPending) return;
      toolbarRefreshPending = false;
      if (!finished) renderToolbar();
    });
    toolbar.addEventListener("focusout", (event) => {
      if (!toolbarRefreshPending || event.relatedTarget instanceof Node && toolbar.contains(event.relatedTarget)) return;
      toolbarPressActive = false;
      toolbarRefreshPending = false;
      if (!finished) renderToolbar();
    });

    function renderToolbar() {
      toolbar.replaceChildren(
        toolButton("Select", cursorIcon(), "select"),
        toolButton("Draw", pencilIcon(), "draw"),
        toolButton("Circle", circleIcon(), "circle"),
        toolButton("Rectangle", rectangleIcon(), "rectangle"),
        toolButton("Arrow", arrowIcon(), "arrow"),
        toolButton("Text", textIcon(), "text"),
        iconButton("Undo", undoIcon(), () => undoAnnotation()),
        iconTextButton("Save", checkIcon(), "afw-button afw-page-annotation-save", () => finish(state.annotations)),
      );
    }

    function cancelDrag(event: PointerEvent) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const pointerId = drag.pointerId;
      drag = null;
      if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
      mode = "select";
      renderToolbar();
      renderOverlay();
    }

    function toolButton(label: string, icon: SVGSVGElement, nextMode: typeof mode) {
      const tool = iconButton(label, icon, () => {
        mode = nextMode;
        renderToolbar();
      });
      tool.className = mode === nextMode ? "afw-button afw-icon-button" : "afw-button secondary afw-icon-button";
      return tool;
    }

    function pushUndo() {
      undoStack = [...undoStack, state.annotations];
    }

    function undoAnnotation() {
      const previous = undoStack.at(-1);
      if (!previous) return;
      undoStack = undoStack.slice(0, -1);
      state.annotations = previous;
      selectedId = null;
      renderOverlay();
    }

    function startTextEditor(point: { x: number; y: number }, existing?: Extract<ScreenshotAnnotation, { kind: "text" }>) {
      if (activeTextEditor) return;
      selectedId = existing?.id ?? null;
      renderOverlay();
      const editor = createInlineTextEditor({
        parent: stage,
        canvas,
        imageSize: () => ({ width: state.width, height: state.height }),
        x: point.x,
        y: point.y,
        fontSize: existing?.fontSize ?? TEXT_BASE_FONT_SIZE,
        value: existing?.text ?? "",
        onCommit: (value, reason, nextFocus) => {
          activeTextEditor = null;
          mode = "select";
          toolbarRefreshPending = reason === "blur" && (toolbarPressActive || nextFocus instanceof Node && toolbar.contains(nextFocus));
          if (!toolbarRefreshPending) renderToolbar();
          if (existing) {
            const empty = !value.trim();
            if (!empty && value === existing.text) return renderOverlay();
            pushUndo();
            if (empty) {
              state.annotations = state.annotations.filter((annotation) => annotation.id !== existing.id);
              selectedId = null;
            } else {
              const geometry = textAnnotationGeometry(value, existing.fontSize);
              state.annotations = state.annotations.map((annotation) => annotation.id === existing.id ? { ...existing, text: value, ...geometry } : annotation);
            }
          } else if (value.trim()) {
            const geometry = textAnnotationGeometry(value, TEXT_BASE_FONT_SIZE);
            const annotation = { id: annotationId(), kind: "text", x: point.x, y: point.y, text: value, ...geometry, fontSize: TEXT_BASE_FONT_SIZE } as const;
            pushUndo();
            state.annotations = [...state.annotations, annotation];
            selectedId = annotation.id;
          }
          renderOverlay();
        },
        onCancel: () => {
          activeTextEditor = null;
          mode = "select";
          renderToolbar();
          renderOverlay();
        },
      });
      activeTextEditor = Object.assign(editor, { annotationId: existing?.id ?? null });
      renderOverlay();
    }

    function renderOverlay(previewPoint?: { x: number; y: number }) {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const scaleX = canvas.width / state.width;
      const scaleY = canvas.height / state.height;
      const resizing = drag?.action === "resize" ? drag : null;
      const moving = drag?.action === "move" ? drag : null;
      const original = resizing?.annotations.find((annotation) => annotation.id === resizing.id);
      const resizePreview = resizing && original && previewPoint ? resizeAnnotationFromHandle(
        original,
        resizing.handle,
        previewPoint.x - resizing.start.x,
        previewPoint.y - resizing.start.y,
      ) : null;
      const moveOriginal = moving?.annotations.find((annotation) => annotation.id === moving.id);
      const movePreview = moving && moveOriginal && previewPoint ? moveAnnotation(
        moveOriginal,
        previewPoint.x - moving.start.x,
        previewPoint.y - moving.start.y,
      ) : null;
      for (const annotation of state.annotations) {
        if (annotation.id !== activeTextEditor?.annotationId) renderAnnotation(ctx, annotation.id === resizePreview?.id ? resizePreview : annotation.id === movePreview?.id ? movePreview : annotation, scaleX, scaleY);
      }
      if (drag?.action === "draw") renderAnnotation(ctx, { id: "preview", kind: "draw", points: drag.points }, scaleX, scaleY);
      if (drag?.action === "box" && previewPoint) {
        const preview = boxAnnotation(drag.kind, drag.start, previewPoint, "preview");
        if (preview) renderAnnotation(ctx, preview, scaleX, scaleY);
      }
      const selected = resizePreview ?? movePreview ?? state.annotations.find((annotation) => annotation.id === selectedId);
      if (selected && selected.id !== activeTextEditor?.annotationId) renderSelection(ctx, selected, scaleX, scaleY);
    }

    function resizeCanvas() {
      const rect = image.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width));
      canvas.height = Math.max(1, Math.round(rect.height));
      canvas.style.width = `${canvas.width}px`;
      canvas.style.height = `${canvas.height}px`;
    }

    function onKeyDown(event: KeyboardEvent) {
      if (event.target instanceof HTMLTextAreaElement) return;
      if (event.key === "Escape") finish(null);
      if ((event.key === "Delete" || event.key === "Backspace") && selectedId) {
        event.preventDefault();
        pushUndo();
        state.annotations = state.annotations.filter((annotation) => annotation.id !== selectedId);
        selectedId = null;
        renderOverlay();
      }
    }

    function finish(annotations: ScreenshotAnnotation[] | null) {
      if (finished) return;
      finished = true;
      activeTextEditor?.destroy();
      activeTextEditor = null;
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
      signal?.removeEventListener("abort", onAbort);
      URL.revokeObjectURL(imageUrl);
      overlay.remove();
      resolve(annotations);
    }
  });
}

function boxAnnotation(kind: "circle" | "rectangle" | "arrow", start: { x: number; y: number }, end: { x: number; y: number }, id = annotationId()): ScreenshotAnnotation | null {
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

function imageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Could not load screenshot image"));
    };
    image.src = url;
  });
}

function createInlineTextEditor(options: {
  readonly parent: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  readonly imageSize: () => { readonly width: number; readonly height: number };
  readonly x: number;
  readonly y: number;
  readonly position?: () => { readonly x: number; readonly y: number };
  readonly fontSize: number;
  readonly value: string;
  readonly onCommit: (value: string, reason: "blur" | "shortcut", nextFocus: EventTarget | null) => void;
  readonly onCancel: () => void;
}): InlineTextEditor {
  const editor = document.createElement("textarea");
  let finished = false;
  editor.className = "afw-inline-text-editor";
  editor.setAttribute("aria-label", "Annotation text");
  editor.rows = 1;
  editor.spellcheck = true;
  editor.wrap = "off";
  editor.value = options.value;
  options.parent.append(editor);

  const reposition = () => {
    const canvasRect = options.canvas.getBoundingClientRect();
    const parentRect = options.parent.getBoundingClientRect();
    const displayWidth = canvasRect.width || options.canvas.width;
    const displayHeight = canvasRect.height || options.canvas.height;
    const imageSize = options.imageSize();
    const scaleX = displayWidth / imageSize.width;
    const scaleY = displayHeight / imageSize.height;
    const fontScale = Math.max(scaleX, scaleY);
    const textScale = options.fontSize / TEXT_BASE_FONT_SIZE;
    const geometry = textAnnotationGeometry(editor.value, options.fontSize);
    const position = options.position?.() ?? options;
    Object.assign(editor.style, {
      left: `${canvasRect.left - parentRect.left + position.x * scaleX}px`,
      top: `${canvasRect.top - parentRect.top + position.y * scaleY}px`,
      width: `${geometry.width * scaleX}px`,
      height: `${geometry.height * scaleY}px`,
      fontSize: `${options.fontSize * fontScale}px`,
      minWidth: "0",
      minHeight: "0",
      padding: `${3 * textScale * fontScale}px ${6 * textScale * fontScale}px`,
      borderWidth: `${2 * textScale * fontScale}px`,
      borderRadius: `${8 * textScale * fontScale}px`,
    });
  };

  const finish = (commit: boolean, reason: "blur" | "shortcut" = "blur", nextFocus: EventTarget | null = null) => {
    if (finished) return;
    finished = true;
    const value = editor.value;
    editor.remove();
    if (commit) options.onCommit(value, reason, nextFocus);
    else options.onCancel();
  };

  editor.addEventListener("input", reposition);
  editor.addEventListener("blur", (event) => finish(true, "blur", event.relatedTarget));
  editor.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      finish(false);
      return;
    }
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      finish(true, "shortcut");
    }
  });
  reposition();
  editor.focus();
  if (options.value) editor.select();

  return {
    element: editor,
    reposition,
    destroy: () => {
      finished = true;
      editor.remove();
    },
  };
}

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

async function composeScreenshotBlob(state: ScreenshotState, annotations: ScreenshotAnnotation[]) {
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

function renderAnnotation(ctx: CanvasRenderingContext2D, annotation: ScreenshotAnnotation, scaleX: number, scaleY: number) {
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

function renderSelection(ctx: CanvasRenderingContext2D, annotation: ScreenshotAnnotation, scaleX: number, scaleY: number, pixelScaleX = 1, pixelScaleY = 1) {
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

function eventPointToImagePoint(canvas: HTMLCanvasElement, state: ScreenshotState, event: MouseEvent | PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * state.width / rect.width,
    y: (event.clientY - rect.top) * state.height / rect.height,
  };
}

function findAnnotationAtPoint(annotations: ScreenshotAnnotation[], point: { x: number; y: number }, displayScaleX = 1, displayScaleY = 1) {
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

function resizeHandleAtPoint(annotation: ScreenshotAnnotation, point: { x: number; y: number }, scaleX: number, scaleY: number): ResizeHandle | null {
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

function moveAnnotation(annotation: ScreenshotAnnotation, dx: number, dy: number): ScreenshotAnnotation {
  if (annotation.kind === "draw") return { ...annotation, points: annotation.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) };
  return { ...annotation, x: annotation.x + dx, y: annotation.y + dy };
}

function resizeAnnotationFromHandle(annotation: ScreenshotAnnotation, handle: ResizeHandle, dx: number, dy: number): ScreenshotAnnotation {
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

function annotationBounds(annotation: ScreenshotAnnotation) {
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

function textAnnotationGeometry(value: string, fontSize = TEXT_BASE_FONT_SIZE) {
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

function annotationId() {
  return `annotation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function formatDuration(durationMs: number) {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

function revokeScreenshot(state: ScreenshotState) {
  URL.revokeObjectURL(state.url);
  URL.revokeObjectURL(state.originalUrl);
}

function revokeRecording(state: RecordingState) {
  URL.revokeObjectURL(state.url);
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return `data:${blob.type || "application/octet-stream"};base64,${window.btoa(binary)}`;
}

async function dataUrlToBlob(dataUrl: string, contentType: string) {
  const response = await fetch(dataUrl);
  return new Blob([await response.arrayBuffer()], { type: contentType });
}

async function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not export canvas"));
    }, "image/png");
  });
}

function startElementPicker(options: ElementPickerOptions): () => void {
  const hoverBox = document.createElement("div");
  hoverBox.className = "afw-hover-box";
  document.documentElement.appendChild(hoverBox);

  function onMove(event: MouseEvent) {
    if (options.ignore(event.target)) return;
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const rect = target.getBoundingClientRect();
    Object.assign(hoverBox.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  }

  function onClick(event: MouseEvent) {
    if (options.ignore(event.target)) return;
    const metadata = elementMetadata(event.target instanceof Element ? event.target : null);
    if (!metadata) return;
    event.preventDefault();
    event.stopPropagation();
    stop();
    options.onPick(metadata);
  }

  function stop() {
    hoverBox.remove();
    document.removeEventListener("mousemove", onMove, true);
    document.removeEventListener("click", onClick, true);
  }

  document.addEventListener("mousemove", onMove, true);
  document.addEventListener("click", onClick, true);
  return stop;
}

function elementMetadata(element: Element | null): FeedbackSelectedElement | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  const attributes = usefulAttributes(element);
  const text = (element.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 500);
  const humanLabel = elementHumanLabel(element, text);
  const viewportRect = `${Math.round(rect.width)}x${Math.round(rect.height)} at ${Math.round(rect.x)},${Math.round(rect.y)} in viewport`;
  return {
    tagName: element.tagName.toLowerCase(),
    humanLabel,
    text,
    ariaLabel: element.getAttribute("aria-label") || undefined,
    role: element.getAttribute("role") || undefined,
    id: element.id || undefined,
    className: typeof element.className === "string" ? element.className || undefined : undefined,
    name: element.getAttribute("name") || undefined,
    placeholder: element.getAttribute("placeholder") || undefined,
    attributes,
    selector: cssPath(element),
    ancestors: ancestorLabels(element),
    nearbyText: nearbyText(element),
    rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    visualContext: {
      viewportRect,
      scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY) },
      screenshotHint: `${humanLabel}; ${viewportRect}; page scrolled to ${Math.round(window.scrollX)},${Math.round(window.scrollY)}. Use the route and these coordinates to locate it in a screenshot or recording.`,
    },
  };
}

function elementHumanLabel(element: Element, text: string) {
  const tag = element.tagName.toLowerCase();
  const explicit = element.getAttribute("aria-label") || element.getAttribute("placeholder") || element.getAttribute("name") || element.id;
  const role = element.getAttribute("role");
  const base = [role || tag, explicit ? `"${explicit}"` : null].filter(Boolean).join(" ");
  if (base) return base;
  return text ? `${tag} "${text.slice(0, 80)}"` : tag;
}

function usefulAttributes(element: Element) {
  const names = ["id", "class", "role", "aria-label", "name", "placeholder", "type", "href", "title", "data-testid", "data-test", "data-cy"];
  const attrs: Record<string, string> = {};
  for (const name of names) {
    const value = element.getAttribute(name);
    if (value) attrs[name] = value.slice(0, 300);
  }
  return attrs;
}

function ancestorLabels(element: Element) {
  const labels: string[] = [];
  let current = element.parentElement;
  while (current && current !== document.body && labels.length < 5) {
    labels.push(elementHumanLabel(current, (current.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 80)));
    current = current.parentElement;
  }
  return labels;
}

function nearbyText(element: Element) {
  const parent = element.parentElement;
  const source = parent?.textContent || element.textContent || "";
  return source.trim().replace(/\s+/g, " ").slice(0, 700);
}

function cssPath(element: Element | null): string {
  if (!element || element === document.body) return "body";
  const parts: string[] = [];
  let current: Element | null = element;
  while (current && current.nodeType === Node.ELEMENT_NODE && current !== document.body) {
    const tag = current.tagName.toLowerCase();
    if (current.id) {
      parts.unshift(`${tag}#${current.id}`);
      break;
    }
    const siblings = Array.from(current.parentElement?.children ?? []).filter((item) => item.tagName === current?.tagName);
    const nth = siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(current) + 1})` : "";
    parts.unshift(`${tag}${nth}`);
    current = current.parentElement;
  }
  return parts.join(" > ");
}

function input(id: string, label: string, placeholder: string, required: boolean) {
  const control = document.createElement("input");
  control.id = id;
  control.placeholder = placeholder;
  control.required = required;
  return { control, field: field(id, label, control) };
}

function textarea(id: string, label: string, placeholder: string, required: boolean) {
  const control = document.createElement("textarea");
  control.id = id;
  control.placeholder = placeholder;
  control.required = required;
  return { control, field: field(id, label, control) };
}

function select(id: string, label: string, options: string[], value: string) {
  const control = document.createElement("select");
  control.id = id;
  for (const optionValue of options) {
    const option = document.createElement("option");
    option.value = optionValue;
    option.textContent = optionValue.replaceAll("_", " ");
    control.append(option);
  }
  control.value = value;
  return { control, field: field(id, label, control) };
}

function field(id: string, labelText: string, control: HTMLElement) {
  const label = document.createElement("label");
  label.htmlFor = id;
  label.textContent = labelText;
  return node("div", { className: "afw-field" }, [label, control]);
}

function animateIn(element: HTMLElement, from: gsap.TweenVars = {}) {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  gsap.fromTo(element, { autoAlpha: 0, ...from }, { autoAlpha: 1, y: 0, scale: 1, duration: 0.22, ease: "power2.out" });
}

function capitalize(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function shieldWidgetEvents(root: HTMLElement) {
  const eventTypes = ["pointerdown", "pointermove", "pointerup", "pointercancel", "gotpointercapture", "lostpointercapture", "mousedown", "mousemove", "mouseup", "click", "dblclick", "contextmenu", "touchstart", "touchmove", "touchend", "touchcancel"];
  for (const type of eventTypes) {
    root.addEventListener(type, (event) => {
      event.stopPropagation();
    });
  }
}

function showFullTextWhenTruncated(root: HTMLElement) {
  root.addEventListener("pointerover", (event) => {
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>(".afw-comment-text, .afw-item-title, .afw-item-summary") : null;
    if (!element) return;
    const truncated = element.scrollWidth > element.clientWidth || element.scrollHeight > element.clientHeight;
    if (truncated) element.title = element.textContent ?? "";
    else element.removeAttribute("title");
  });
}

function isEditableEventTarget(target: EventTarget | null) {
  return target instanceof Element && Boolean(target.closest("input,textarea,select,[contenteditable]:not([contenteditable='false'])"));
}

function button(text: string, className: string, onClick?: () => void, type: "button" | "submit" = "button") {
  const element = document.createElement("button");
  element.type = type;
  element.className = className;
  element.textContent = text;
  if (onClick) element.addEventListener("click", onClick);
  return element;
}

function iconButton(label: string, icon: SVGSVGElement, onClick?: () => void, className = "afw-button secondary afw-icon-button") {
  const element = button("", className, onClick);
  element.setAttribute("aria-label", label);
  element.title = label;
  element.append(icon, node("span", { className: "afw-sr-only", text: label }));
  return element;
}

function iconTextButton(label: string, icon: SVGSVGElement, className: string, onClick?: () => void, ariaLabel = label) {
  const element = button("", className, onClick);
  element.setAttribute("aria-label", ariaLabel);
  element.title = ariaLabel;
  element.append(node("span", { className: "afw-icon-text" }, [icon, node("span", { text: label })]));
  return element;
}

function actionIconButton(label: string, icon: SVGSVGElement, onClick?: () => void) {
  const element = button("", "afw-button secondary afw-icon-button", onClick);
  element.setAttribute("aria-label", label);
  element.title = label;
  element.append(node("span", { className: "afw-action-copy" }, [
    icon,
    node("span", { className: "afw-action-copy-label", text: capitalize(label.replace("Add ", "")) }),
  ]));
  return element;
}

function screenshotIcon() {
  return lucideIcon("camera", Camera);
}

function recordingIcon() {
  return lucideIcon("video", Video);
}

function stopIcon() {
  return lucideIcon("square", Square);
}

function monitorIcon() {
  return lucideIcon("monitor", Monitor);
}

function selectionIcon() {
  return lucideIcon("scan", Scan);
}

function backIcon() {
  return lucideIcon("arrow-left", ArrowLeft);
}

function editIcon() {
  return lucideIcon("pencil", Pencil);
}

function downloadIcon() {
  return lucideIcon("download", Download);
}

function moreIcon() {
  return lucideIcon("ellipsis", Ellipsis);
}

function closeIcon() {
  return lucideIcon("x", X);
}

function trashIcon() {
  return lucideIcon("trash-2", Trash2);
}

function plusIcon() {
  return lucideIcon("plus", Plus);
}

function chevronIcon() {
  return lucideIcon("chevron-right", ChevronRight);
}

function cursorIcon() {
  return lucideIcon("mouse-pointer-2", MousePointer2);
}

function navigateIcon() {
  return lucideIcon("pointer", Pointer);
}

function moveIcon() {
  return lucideIcon("move", Move);
}

function pencilIcon() {
  return lucideIcon("pencil", Pencil);
}

function circleIcon() {
  return lucideIcon("circle", Circle);
}

function rectangleIcon() {
  return lucideIcon("rectangle-horizontal", RectangleHorizontal);
}

function arrowIcon() {
  return lucideIcon("arrow-up-right", ArrowUpRight);
}

function textIcon() {
  return lucideIcon("type", Type);
}

function undoIcon() {
  return lucideIcon("undo-2", Undo2);
}

function micIcon() {
  return lucideIcon("mic", Mic);
}

function micOffIcon() {
  return lucideIcon("mic-off", MicOff);
}

function checkIcon() {
  return lucideIcon("check", Check);
}

type LucideIconNode = readonly (readonly [tag: string, attrs: Record<string, string | number | undefined>])[];

function lucideIcon(name: string, icon: LucideIconNode) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "afw-action-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("data-lucide", name);
  svg.setAttribute("aria-hidden", "true");
  for (const [tag, attrs] of icon) {
    const child = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [attribute, value] of Object.entries(attrs)) {
      if (value !== undefined) child.setAttribute(attribute, String(value));
    }
    svg.append(child);
  }
  return svg;
}

function node(tag: string, options: { className?: string; text?: string } = {}, children: Node[] = []) {
  const element = document.createElement(tag);
  if (options.className) element.className = options.className;
  if (options.text) element.textContent = options.text;
  element.append(...children);
  return element;
}

async function createZip(files: ZipFileEntry[]) {
  const encoder = new TextEncoder();
  const localParts: ArrayBuffer[] = [];
  const centralParts: ArrayBuffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.path);
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const crc = crc32(data);
    const localHeader = zipLocalHeader(name, crc, data.byteLength);
    localParts.push(localHeader, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
    centralParts.push(zipCentralHeader(name, crc, data.byteLength, offset));
    offset += localHeader.byteLength + data.byteLength;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.byteLength, 0);
  const end = zipEndRecord(files.length, centralSize, offset);
  return new Blob([...localParts, ...centralParts, end], { type: "application/zip" });
}

function zipLocalHeader(name: Uint8Array, crc: number, size: number) {
  const buffer = new ArrayBuffer(30 + name.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, 0x04034b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, 0, true);
  view.setUint32(14, crc, true);
  view.setUint32(18, size, true);
  view.setUint32(22, size, true);
  view.setUint16(26, name.byteLength, true);
  view.setUint16(28, 0, true);
  new Uint8Array(buffer, 30).set(name);
  return buffer;
}

function zipCentralHeader(name: Uint8Array, crc: number, size: number, offset: number) {
  const buffer = new ArrayBuffer(46 + name.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, 0x02014b50, true);
  view.setUint16(4, 20, true);
  view.setUint16(6, 20, true);
  view.setUint16(8, 0, true);
  view.setUint16(10, 0, true);
  view.setUint16(12, 0, true);
  view.setUint16(14, 0, true);
  view.setUint32(16, crc, true);
  view.setUint32(20, size, true);
  view.setUint32(24, size, true);
  view.setUint16(28, name.byteLength, true);
  view.setUint16(30, 0, true);
  view.setUint16(32, 0, true);
  view.setUint16(34, 0, true);
  view.setUint16(36, 0, true);
  view.setUint32(38, 0, true);
  view.setUint32(42, offset, true);
  new Uint8Array(buffer, 46).set(name);
  return buffer;
}

function zipEndRecord(fileCount: number, centralSize: number, centralOffset: number) {
  const buffer = new ArrayBuffer(22);
  const view = new DataView(buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(4, 0, true);
  view.setUint16(6, 0, true);
  view.setUint16(8, fileCount, true);
  view.setUint16(10, fileCount, true);
  view.setUint32(12, centralSize, true);
  view.setUint32(16, centralOffset, true);
  view.setUint16(20, 0, true);
  return buffer;
}

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) crc = crc32Table[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const crc32Table = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
