import { gsap } from "gsap";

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
  };
  readonly recordings: Array<{
    readonly kind: "video";
    readonly filename: string;
    readonly contentType: string;
    readonly sizeBytes: number;
    readonly durationMs: number;
    readonly createdAt: string;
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
  }>;
  readonly createdAt: string;
}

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
}

export type ScreenshotAnnotation =
  | { readonly id: string; readonly kind: "draw"; readonly points: Array<{ readonly x: number; readonly y: number }> }
  | { readonly id: string; readonly kind: "circle"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "rectangle"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "arrow"; readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly id: string; readonly kind: "text"; readonly x: number; readonly y: number; readonly text: string; readonly width: number; readonly height: number; readonly fontSize: number };

interface ZipFileEntry {
  readonly path: string;
  readonly blob: Blob;
}

interface ElementPickerOptions {
  readonly ignore: (target: EventTarget | null) => boolean;
  readonly onPick: (metadata: FeedbackSelectedElement) => void;
}

const styles = `
.afw-root{position:fixed;right:20px;bottom:20px;z-index:2147483647;display:flex;flex-direction:column;align-items:flex-end;font:14px/1.4 Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#171717}
.afw-root *{box-sizing:border-box}
.afw-trigger,.afw-button{border:0;border-radius:999px;background:#171717;color:white;cursor:pointer;font:inherit;font-weight:700;box-shadow:0 12px 28px rgba(0,0,0,.22)}
.afw-trigger{padding:14px 18px}.afw-button{padding:10px 14px}.afw-button.secondary{border:1px solid #d4d4d4;background:white;color:#171717;box-shadow:none}.afw-button.ghost{background:transparent;color:#525252;box-shadow:none}.afw-button:disabled{cursor:not-allowed;opacity:.5}
.afw-sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}.afw-action-icon{width:22px;height:22px;display:block;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.afw-primary-actions .afw-icon-button{min-height:54px;padding:12px}
.afw-panel{position:relative;width:min(440px,calc(100vw - 32px));max-height:calc(100vh - 96px);overflow:auto;margin-bottom:12px;border:1px solid #e5e5e5;border-radius:24px;background:white;box-shadow:0 24px 60px rgba(0,0,0,.25)}
.afw-form{display:grid;gap:14px;padding:18px}.afw-row{display:grid;grid-template-columns:1fr 1fr;gap:12px}.afw-field{display:grid;gap:6px}.afw-field label{font-size:13px;font-weight:700}.afw-field input,.afw-field textarea,.afw-field select{width:100%;border:1px solid #d4d4d4;border-radius:10px;background:white;padding:10px 11px;color:#171717;font:inherit}.afw-field textarea{min-height:88px;resize:vertical}.afw-actions{display:flex;flex-wrap:wrap;gap:8px}.afw-primary-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.afw-primary-actions .afw-button{display:flex;align-items:center;justify-content:center;min-width:0;min-height:40px;padding:9px 6px;font-size:12px;line-height:1.15;text-align:center;white-space:normal;box-shadow:none}.afw-box{border:1px dashed #d4d4d4;border-radius:14px;background:#fafafa;padding:12px;color:#525252}.afw-comments{display:grid;gap:8px}.afw-comment{display:grid;gap:10px;border:1px solid #e5e5e5;border-radius:12px;padding:10px}.afw-comment-head{display:flex;align-items:flex-start;justify-content:space-between;gap:10px}.afw-comment-title{display:grid;gap:2px;min-width:0}.afw-comment-actions{display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end}.afw-comment-actions .afw-button{padding:6px 9px;font-size:12px}.afw-comment-row{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;border-top:1px solid #eee;padding-top:8px}.afw-comment-row:first-of-type{border-top:0;padding-top:0}.afw-comment-item{display:grid;gap:6px;border-top:1px solid #eee;padding-top:8px}.afw-comment-item:first-of-type{border-top:0;padding-top:0}.afw-comment-text{min-width:0;white-space:pre-wrap;color:#171717}.afw-small{font-size:12px;color:#737373}.afw-route{overflow-wrap:anywhere;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}.afw-video{width:100%;border-radius:14px;background:black}.afw-screenshot-wrap{position:relative;overflow:hidden;border:1px solid #d4d4d4;border-radius:14px;background:#111}.afw-screenshot{display:block;width:100%;height:auto}.afw-annotation{position:absolute;inset:0;width:100%;height:100%;touch-action:none;cursor:crosshair}.afw-picker-help{margin-bottom:12px;border:1px solid #e5e5e5;border-radius:999px;background:white;padding:10px 14px;box-shadow:0 12px 28px rgba(0,0,0,.18)}
.afw-selection-overlay{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;cursor:crosshair;background:rgba(0,0,0,.72)}.afw-selection-help{position:fixed;left:50%;top:18px;transform:translateX(-50%);border-radius:999px;background:white;padding:10px 14px;color:#171717;font-weight:700;box-shadow:0 12px 28px rgba(0,0,0,.22)}.afw-selection-image{display:block;max-width:94vw;max-height:88vh;border:1px solid rgba(255,255,255,.5);box-shadow:0 24px 60px rgba(0,0,0,.35);user-select:none}.afw-selection-box{position:fixed;border:2px solid #2563eb;background:rgba(37,99,235,.14);box-shadow:0 0 0 9999px rgba(0,0,0,.24)}
.afw-page-annotation{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;background:rgba(15,23,42,.72);outline:3px solid #10b981;cursor:crosshair}.afw-page-annotation-stage{position:relative;max-width:94vw;max-height:88vh;box-shadow:0 24px 60px rgba(0,0,0,.35)}.afw-page-annotation-image{display:block;max-width:94vw;max-height:88vh;user-select:none}.afw-page-annotation-canvas{position:absolute;left:0;top:0;touch-action:none}.afw-page-annotation-toolbar{position:fixed;left:50%;top:14px;z-index:2147483647;display:flex;gap:6px;align-items:center;transform:translateX(-50%);border-radius:999px;background:white;padding:8px;box-shadow:0 12px 28px rgba(0,0,0,.22)}.afw-page-annotation-toolbar .afw-button{padding:7px 10px;font-size:12px;box-shadow:none}.afw-page-annotation-save{background:#10b981;color:white}.afw-page-annotation-cancel{position:fixed;right:16px;top:14px;z-index:2147483647}
.afw-icon-text{display:inline-flex;align-items:center;gap:7px}.afw-icon-text .afw-action-icon{width:17px;height:17px}.afw-screenshot-tabs{display:flex;gap:8px;align-items:center;overflow:hidden}.afw-screenshot-tab{width:44px;height:44px;padding:0!important;border-radius:16px!important}.afw-screenshot-more{opacity:.72}.afw-glass{border:1px solid rgba(255,255,255,.48);background:rgba(255,255,255,.62);backdrop-filter:blur(18px);box-shadow:0 18px 48px rgba(0,0,0,.14)}.afw-capture-choice{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.afw-capture-choice .afw-button{display:grid;place-items:center;gap:7px;min-height:82px;border-radius:20px}.afw-capture-choice .afw-action-icon{width:30px;height:30px}.afw-page-annotation-toolbar .afw-action-icon{width:18px;height:18px}.afw-page-annotation-toolbar .afw-icon-button{padding:8px 10px}
.afw-action-copy{display:grid;gap:8px;place-items:center;text-align:center}.afw-action-copy-label{font-size:12px;line-height:1.1;text-transform:uppercase;letter-spacing:.08em}.afw-primary-actions .afw-icon-button{min-height:76px;border-radius:26px!important}.afw-screenshot-tabs .afw-screenshot-tab{display:grid;place-items:center;border:1px solid #d4d4d4!important;background:#fff!important;color:#171717!important;box-shadow:none!important}.afw-screenshot-tabs .afw-screenshot-tab:not(.secondary){border-color:#171717!important;box-shadow:inset 0 0 0 1px #171717!important}.afw-screenshot-tabs .afw-action-icon{width:20px;height:20px}
.afw-screenshot-wrap{display:grid;place-items:center;height:220px;max-height:30vh;background:#111}.afw-screenshot{width:100%;height:100%;object-fit:contain}
@media (max-width:520px){.afw-root{right:12px;bottom:12px}.afw-row{grid-template-columns:1fr}.afw-panel{width:calc(100vw - 24px)}}
`;

export function mountFeedbackWidget(config: FeedbackWidgetConfig): MountedFeedbackWidget {
  if (config.enabled === false) return { unmount: () => undefined };

  const params = new URLSearchParams(window.location.search);
  const resolved = {
    projectKey: config.projectKey,
    environment: config.environment ?? inferEnvironment(),
    reviewSessionId: config.reviewSessionId ?? params.get("feedbackSession"),
    release: config.release ?? params.get("release"),
    triggerLabel: config.triggerLabel ?? "Send feedback",
  };

  let open = false;
  let selecting = false;
  let selectedElement: FeedbackSelectedElement | null = null;
  let elementComments: FeedbackElementComment[] = [];
  let recording = false;
  let recordingStates: RecordingState[] = [];
  let screenshotStates: ScreenshotState[] = [];
  let activeScreenshotId: string | null = null;
  let mediaRecorder: MediaRecorder | null = null;
  let stopPicker: (() => void) | null = null;
  let lastPayload: FeedbackReportPayload | null = null;
  let addingCommentIndex: number | null = null;
  let editingComment: { readonly elementIndex: number; readonly commentIndex: number } | null = null;
  let replacingElementIndex: number | null = null;
  let showScreenshotChoices = false;

  const style = document.createElement("style");
  style.textContent = styles;
  document.head.appendChild(style);

  const root = document.createElement("div");
  root.className = "afw-root";
  document.body.appendChild(root);

  function render() {
    root.replaceChildren();
    if (selecting) root.append(node("div", { className: "afw-picker-help", text: "Click an element to attach it." }));
    if (open) {
      const currentPanel = panel();
      root.append(currentPanel);
      animateIn(currentPanel, { y: 14, scale: 0.98 });
    }
    root.append(button(open ? "Close feedback" : resolved.triggerLabel, "afw-trigger", () => {
      open = !open;
      render();
    }));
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
    formElement.append(
      actions(),
    );
    if (selectedElement) formElement.append(elementBox());
    if (showScreenshotChoices) formElement.append(screenshotChoiceBox());
    if (elementComments.length > 0) formElement.append(commentsBox());
    if (screenshotStates.length > 0) formElement.append(screenshotBox());
    if (recordingStates.length > 0) formElement.append(recordingsBox());
    if (lastPayload) formElement.append(button("Export last ZIP again", "afw-button secondary", () => void exportFeedbackZip(lastPayload!)));
    formElement.append(button("Export feedback", "afw-button", undefined, "submit"));
    formElement.addEventListener("submit", (event) => {
      event.preventDefault();
      const payload = feedbackPayload();
      lastPayload = payload;
      selectedElement = null;
      void exportFeedbackZip(payload);
      render();
    });
    return formElement;
  }

  function actions() {
    return node("div", { className: "afw-primary-actions" }, [
      actionIconButton("Add element", cursorIcon(), () => startSelecting()),
      actionIconButton("Add screenshot", screenshotIcon(), () => {
        showScreenshotChoices = !showScreenshotChoices;
        render();
      }),
      actionIconButton(recording ? "Stop recording" : "Add recording", recording ? stopIcon() : recordingIcon(), recording ? stopRecording : startRecording),
    ]);
  }

  function screenshotChoiceBox() {
    const box = node("div", { className: "afw-box afw-glass" }, [
      node("div", { className: "afw-capture-choice" }, [
        iconTextButton("Full", monitorIcon(), "afw-button secondary", () => void captureScreenshot("full"), "Full screenshot"),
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
    const comment = textarea("feedback-element-comment", "Comment for this element", "What is confusing, broken, or requested for this element?", false);
    return node("div", { className: "afw-box" }, [
      node("strong", { text: "Selected area" }),
      node("div", { className: "afw-small", text: elementDisplayName(element) }),
      comment.field,
      node("div", { className: "afw-actions" }, [
        button("Add comment", "afw-button secondary", () => {
          const value = comment.control.value.trim();
          if (!value) return;
          elementComments = addCommentForElement(elementComments, element, value);
          selectedElement = null;
          render();
        }),
        button("Cancel", "afw-button ghost", () => {
          selectedElement = null;
          render();
        }),
      ]),
    ]);
  }

  function commentsBox() {
    const totalComments = elementComments.reduce((sum, item) => sum + item.comments.length, 0);
    return node("div", { className: "afw-comments" }, [
      node("strong", { text: `${totalComments} comment${totalComments === 1 ? "" : "s"} on ${elementComments.length} element${elementComments.length === 1 ? "" : "s"}` }),
      ...elementComments.map((item, index) => node("div", { className: "afw-comment" }, [
        node("div", { className: "afw-comment-head" }, [
          node("div", { className: "afw-comment-title" }, [
            node("strong", { text: elementDisplayName(item.element) }),
            node("span", { className: "afw-small", text: `${item.comments.length} comment${item.comments.length === 1 ? "" : "s"}` }),
          ]),
          node("div", { className: "afw-comment-actions" }, [
            button("Add", "afw-button secondary", () => {
              addingCommentIndex = index;
              editingComment = null;
              render();
            }),
            button("Change area", "afw-button ghost", () => startSelecting(index)),
            button("Remove area", "afw-button ghost", () => {
              if (!confirmRemoval("Remove this commented area?")) return;
              elementComments = elementComments.filter((_, itemIndex) => itemIndex !== index);
              addingCommentIndex = null;
              editingComment = null;
              render();
            }),
          ]),
        ]),
        ...item.comments.map((comment, commentIndex) => commentEditor(index, commentIndex, comment)),
        ...(addingCommentIndex === index ? [addCommentEditor(index)] : []),
      ])),
    ]);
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
          render();
        }),
        button("Cancel", "afw-button ghost", () => {
          addingCommentIndex = null;
          render();
        }),
      ]),
    ]);
  }

  function commentEditor(elementIndex: number, commentIndex: number, comment: string) {
    const isEditing = editingComment?.elementIndex === elementIndex && editingComment.commentIndex === commentIndex;
    if (!isEditing) {
      return node("div", { className: "afw-comment-row" }, [
        node("div", { className: "afw-comment-text", text: comment }),
        node("div", { className: "afw-comment-actions" }, [
          button("Edit", "afw-button ghost", () => {
            editingComment = { elementIndex, commentIndex };
            addingCommentIndex = null;
            render();
          }),
          button("Remove", "afw-button ghost", () => {
            if (!confirmRemoval("Remove this comment?")) return;
            elementComments = removeElementComment(elementComments, elementIndex, commentIndex);
            editingComment = null;
            render();
          }),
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
          render();
        }),
        button("Cancel", "afw-button ghost", () => {
          editingComment = null;
          render();
        }),
        button("Remove", "afw-button ghost", () => {
          if (!confirmRemoval("Remove this comment?")) return;
          elementComments = removeElementComment(elementComments, elementIndex, commentIndex);
          editingComment = null;
          render();
        }),
      ]),
    ]);
    return body;
  }

  function screenshotBox() {
    const current = activeScreenshot();
    if (!current) return node("div");
    const image = document.createElement("img");
    const stateForRender = current;
    image.className = "afw-screenshot";
    image.alt = "Captured screenshot";
    image.src = stateForRender.url;
    return node("div", { className: "afw-comments" }, [
      node("strong", { text: `${screenshotStates.length} screenshot${screenshotStates.length === 1 ? "" : "s"}` }),
      screenshotTabs(stateForRender.id),
      node("strong", { text: "Screenshot" }),
      node("div", { className: "afw-small", text: `${stateForRender.captureMode === "selection" ? "Selected area" : "Full screenshot"} · ${stateForRender.width}x${stateForRender.height}${stateForRender.annotations.length > 0 ? ` · ${stateForRender.annotations.length} annotation${stateForRender.annotations.length === 1 ? "" : "s"}` : " · no annotations"}` }),
      node("div", { className: "afw-screenshot-wrap" }, [image]),
      screenshotNotesBox(stateForRender),
      node("div", { className: "afw-actions" }, [
        iconTextButton("Edit", editIcon(), "afw-button secondary", () => void editScreenshot(stateForRender), "Edit screenshot"),
        iconTextButton("Download", downloadIcon(), "afw-button secondary", downloadScreenshot, "Download screenshot"),
        iconTextButton("Remove", trashIcon(), "afw-button ghost", () => {
          if (!confirmRemoval("Remove this screenshot and its notes?")) return;
          revokeScreenshot(stateForRender);
          screenshotStates = screenshotStates.filter((item) => item.id !== stateForRender.id);
          activeScreenshotId = screenshotStates[0]?.id ?? null;
          render();
        }),
      ]),
    ]);
  }

  function screenshotTabs(activeId: string) {
    const maxVisible = 5;
    const visible = screenshotStates.slice(0, maxVisible);
    return node("div", { className: "afw-screenshot-tabs" }, [
      ...visible.map((item, index) => {
        const tab = iconButton(`Screenshot ${index + 1}`, screenshotIcon(), () => {
          activeScreenshotId = item.id;
          render();
        });
        tab.className = item.id === activeId ? "afw-button afw-icon-button afw-screenshot-tab" : "afw-button secondary afw-icon-button afw-screenshot-tab";
        return tab;
      }),
      ...(screenshotStates.length > maxVisible ? [moreScreenshotButton(activeId, maxVisible)] : []),
    ]);
  }

  function moreScreenshotButton(activeId: string, maxVisible: number) {
    const more = iconButton(`${screenshotStates.length - maxVisible} more screenshots`, chevronIcon(), () => {
      const activeIndex = screenshotStates.findIndex((item) => item.id === activeId);
      const nextIndex = activeIndex >= maxVisible ? (activeIndex + 1) % screenshotStates.length : maxVisible;
      const next = screenshotStates[nextIndex];
      if (next) activeScreenshotId = next.id;
      render();
    });
    more.className = "afw-button secondary afw-icon-button afw-screenshot-tab afw-screenshot-more";
    return more;
  }

  function screenshotNotesBox(state: ScreenshotState) {
    return node("div", { className: "afw-comment" }, [
      node("div", { className: "afw-comment-head" }, [
        node("div", { className: "afw-comment-title" }, [
          node("strong", { text: "Screenshot notes" }),
          node("span", { className: "afw-small", text: `${state.notes.length} note${state.notes.length === 1 ? "" : "s"}` }),
        ]),
        node("div", { className: "afw-comment-actions" }, [
          button("Add note", "afw-button secondary", () => {
            const value = window.prompt("Screenshot note")?.trim();
            if (!value) return;
            updateScreenshotNotes(state.id, [...state.notes, value]);
          }),
        ]),
      ]),
      ...state.notes.map((note, index) => node("div", { className: "afw-comment-row" }, [
        node("div", { className: "afw-comment-text", text: note }),
        node("div", { className: "afw-comment-actions" }, [
          button("Edit", "afw-button ghost", () => {
            const value = window.prompt("Screenshot note", note)?.trim();
            if (!value) return;
            updateScreenshotNotes(state.id, state.notes.map((item, itemIndex) => itemIndex === index ? value : item));
          }),
          button("Remove", "afw-button ghost", () => {
            if (!confirmRemoval("Remove this screenshot note?")) return;
            updateScreenshotNotes(state.id, state.notes.filter((_, itemIndex) => itemIndex !== index));
          }),
        ]),
      ])),
    ]);
  }

  function recordingsBox() {
    return node("div", { className: "afw-comments" }, [
      node("strong", { text: `${recordingStates.length} recording${recordingStates.length === 1 ? "" : "s"}` }),
      ...recordingStates.map((state, index) => recordingBox(state, index)),
    ]);
  }

  function recordingBox(state: RecordingState, index: number) {
    const video = document.createElement("video");
    video.className = "afw-video";
    video.controls = true;
    video.src = state.url;
    return node("div", { className: "afw-comment" }, [
      node("div", { className: "afw-comment-head" }, [
        node("div", { className: "afw-comment-title" }, [
          node("strong", { text: `Recording ${index + 1}` }),
          node("span", { className: "afw-small", text: `${formatDuration(state.durationMs)} · ${Math.round(state.blob.size / 1024)} KB` }),
        ]),
        node("div", { className: "afw-comment-actions" }, [
          button("Download", "afw-button ghost", () => downloadRecording(state)),
          button("Remove", "afw-button ghost", () => {
            if (!confirmRemoval("Remove this recording?")) return;
            revokeRecording(state);
            recordingStates = recordingStates.filter((item) => item.id !== state.id);
            render();
          }),
        ]),
      ]),
      video,
    ]);
  }

  function startSelecting(replaceIndex: number | null = null) {
    stopPicker?.();
    replacingElementIndex = replaceIndex;
    selecting = true;
    open = false;
    render();
    stopPicker = startElementPicker({
      ignore: (target) => root.contains(target as Node),
      onPick: (metadata) => {
        if (replacingElementIndex !== null) {
          elementComments = elementComments.map((item, index) => index === replacingElementIndex ? { ...item, element: metadata } : item);
          replacingElementIndex = null;
          selectedElement = null;
        } else {
          selectedElement = elementComments.some((item) => sameElement(item.element, metadata)) ? null : metadata;
        }
        selecting = false;
        open = true;
        render();
      },
    });
  }

  async function startRecording() {
    if (!navigator.mediaDevices?.getDisplayMedia || typeof MediaRecorder === "undefined") return;
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    const chunks: Blob[] = [];
    const startedAt = Date.now();
    mediaRecorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    mediaRecorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    mediaRecorder.onstop = () => {
      const blob = new Blob(chunks, { type: "video/webm" });
      stream.getTracks().forEach((track) => track.stop());
      recordingStates = [{
        id: `recording-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        blob,
        url: URL.createObjectURL(blob),
        contentType: blob.type || "video/webm",
        durationMs: Math.max(0, Date.now() - startedAt),
        createdAt: new Date().toISOString(),
      }, ...recordingStates];
      recording = false;
      render();
    };
    mediaRecorder.start();
    recording = true;
    render();
  }

  async function captureScreenshot(captureMode: "full" | "selection") {
    showScreenshotChoices = false;
    root.style.display = "none";
    try {
      const baseCapture = config.screenshotProvider ? await config.screenshotProvider() : await captureScreenStill();
      let selectionRect: ViewportSelectionRect | undefined;
      if (captureMode === "selection") {
        selectionRect = await selectScreenshotArea(baseCapture) ?? undefined;
        if (!selectionRect) return;
      }
      const capture = selectionRect ? await cropScreenshotCapture(baseCapture, selectionRect) : baseCapture;
      const dataUrl = await blobToDataUrl(capture.blob);
      const annotations = await annotateCaptureOnPage(capture);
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
      };
      screenshotStates = [nextState, ...screenshotStates];
      activeScreenshotId = nextState.id;
    } finally {
      root.style.display = "";
      open = true;
      render();
    }
  }

  function stopRecording() {
    if (mediaRecorder && mediaRecorder.state !== "inactive") mediaRecorder.stop();
    mediaRecorder = null;
    recording = false;
    render();
  }

  function downloadRecording(state: RecordingState) {
    const index = recordingStates.findIndex((item) => item.id === state.id);
    downloadBlob(state.blob, `feedback-recording-${index + 1 || Date.now()}.webm`);
  }

  function downloadScreenshot() {
    const current = activeScreenshot();
    if (!current) return;
    downloadBlob(current.blob, `feedback-screenshot-${Date.now()}.png`);
  }

  function activeScreenshot() {
    return screenshotStates.find((item) => item.id === activeScreenshotId) ?? screenshotStates[0] ?? null;
  }

  async function editScreenshot(state: ScreenshotState) {
    root.style.display = "none";
    try {
      const annotations = await annotateCaptureOnPage({ blob: state.originalBlob, width: state.width, height: state.height, contentType: state.contentType }, state.annotations);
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
    };
  }

  function recordingPayload(item: RecordingState, index: number): FeedbackReportPayload["recordings"][number] {
    return {
      kind: "video",
      filename: `feedback-recording-${index + 1}.webm`,
      contentType: item.contentType,
      sizeBytes: item.blob.size,
      durationMs: item.durationMs,
      createdAt: item.createdAt,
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
    render();
  }

  function updateScreenshotNotes(id: string, notes: string[]) {
    screenshotStates = screenshotStates.map((item) => item.id === id ? { ...item, notes } : item);
    render();
  }

  async function exportFeedbackZip(payload: FeedbackReportPayload) {
    const files: ZipFileEntry[] = [
      { path: "feedback.json", blob: new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }) },
      ...screenshotStates.flatMap((state, index) => screenshotFiles(state, index)),
      ...recordingStates.map((state, index) => ({ path: `recordings/feedback-recording-${index + 1}.webm`, blob: state.blob })),
    ];
    const zip = await createZip(files);
    downloadBlob(zip, `feedback-${resolved.projectKey}-${resolved.reviewSessionId || "ad-hoc"}-${Date.now()}.zip`);
  }

  function screenshotFiles(state: ScreenshotState, index: number): ZipFileEntry[] {
    const files: ZipFileEntry[] = [{ path: `screenshots/feedback-screenshot-${index + 1}.png`, blob: state.blob }];
    if (state.annotations.length > 0) files.push({ path: `screenshots/feedback-screenshot-${index + 1}-original.png`, blob: state.originalBlob });
    return files;
  }

  render();

  return {
    unmount() {
      stopPicker?.();
      if (mediaRecorder && mediaRecorder.state !== "inactive") mediaRecorder.stop();
      recordingStates.forEach(revokeRecording);
      screenshotStates.forEach(revokeScreenshot);
      root.remove();
      style.remove();
    },
  };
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

function addCommentForElement(items: FeedbackElementComment[], element: FeedbackSelectedElement, comment: string) {
  const existing = items.find((item) => sameElement(item.element, element));
  if (!existing) return [{ element, comments: [comment] }, ...items];
  return items.map((item) => sameElement(item.element, element) ? { ...item, comments: [...item.comments, comment] } : item);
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

async function captureScreenStill(): Promise<FeedbackScreenshotCapture> {
  if (!navigator.mediaDevices?.getDisplayMedia) throw new Error("Screen capture is not supported by this browser");
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    await new Promise((resolve) => requestAnimationFrame(resolve));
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
    stream.getTracks().forEach((track) => track.stop());
  }
}

async function selectScreenshotArea(capture: FeedbackScreenshotCapture): Promise<ViewportSelectionRect | null> {
  const source = await imageFromBlob(capture.blob);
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

    function finish(value: ViewportSelectionRect | null) {
      URL.revokeObjectURL(image.src);
      overlay.remove();
      document.removeEventListener("keydown", onKeyDown, true);
      resolve(value);
    }

    function updateBox(event: PointerEvent) {
      if (!start) return;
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

    overlay.addEventListener("pointerdown", (event) => {
      const imageRect = image.getBoundingClientRect();
      if (!pointInsideRect(event.clientX, event.clientY, imageRect)) return;
      start = clampPointToRect(event.clientX, event.clientY, imageRect);
      overlay.setPointerCapture(event.pointerId);
      updateBox(event);
    });
    overlay.addEventListener("pointermove", updateBox);
    overlay.addEventListener("pointerup", (event) => {
      if (!start) return finish(null);
      const imageRect = image.getBoundingClientRect();
      const displayRect = normalizeRectWithinImage(start.x, start.y, event.clientX, event.clientY, imageRect);
      overlay.releasePointerCapture(event.pointerId);
      if (displayRect.width < 8 || displayRect.height < 8) return finish(null);
      const scaleX = source.naturalWidth / imageRect.width;
      const scaleY = source.naturalHeight / imageRect.height;
      finish({
        x: Math.round((displayRect.x - imageRect.left) * scaleX),
        y: Math.round((displayRect.y - imageRect.top) * scaleY),
        width: Math.round(displayRect.width * scaleX),
        height: Math.round(displayRect.height * scaleY),
      });
    });
    document.addEventListener("keydown", onKeyDown, true);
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

function annotateCaptureOnPage(capture: FeedbackScreenshotCapture, initialAnnotations: ScreenshotAnnotation[] = []): Promise<ScreenshotAnnotation[] | null> {
  return new Promise((resolve) => {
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
    };
    let mode: "select" | "draw" | "circle" | "rectangle" | "arrow" | "text" = "draw";
    let selectedId: string | null = null;
    let undoStack: ScreenshotAnnotation[][] = [];
    let drag: null | { action: "draw"; points: Array<{ x: number; y: number }> } | { action: "box"; kind: "circle" | "rectangle" | "arrow"; start: { x: number; y: number } } | { action: "move" | "resize"; id: string; start: { x: number; y: number }; annotations: ScreenshotAnnotation[] } = null;
    const onResize = () => {
      resizeCanvas();
      renderOverlay();
    };

    image.className = "afw-page-annotation-image";
    image.alt = "Captured screenshot to annotate";
    image.src = imageUrl;
    canvas.className = "afw-page-annotation-canvas";
    stage.append(image, canvas);
    overlay.append(stage, toolbar, cancel);
    document.body.append(overlay);
    document.addEventListener("keydown", onKeyDown);
    image.addEventListener("load", () => {
      resizeCanvas();
      renderOverlay();
    });
    renderToolbar();

    canvas.addEventListener("dblclick", (event) => {
      const point = eventPointToImagePoint(canvas, state, event);
      const hit = findAnnotationAtPoint(state.annotations, point);
      if (!hit || hit.kind !== "text") return;
      const value = window.prompt("Annotation text", hit.text)?.trim();
      if (!value) return;
      pushUndo();
      state.annotations = state.annotations.map((annotation) => annotation.id === hit.id ? { ...hit, text: value, width: textAnnotationWidth(value, hit.fontSize), height: textAnnotationHeight(hit.fontSize) } : annotation);
      renderOverlay();
    });

    canvas.addEventListener("pointerdown", (event) => {
      const point = eventPointToImagePoint(canvas, state, event);
      const selected = state.annotations.find((annotation) => annotation.id === selectedId);
      if (selected && pointOnResizeHandle(selected, point)) {
        drag = { action: "resize", id: selected.id, start: point, annotations: state.annotations };
        canvas.setPointerCapture(event.pointerId);
        return;
      }
      const hit = findAnnotationAtPoint(state.annotations, point);
      if (hit) {
        selectedId = hit.id;
        drag = { action: "move", id: hit.id, start: point, annotations: state.annotations };
        canvas.setPointerCapture(event.pointerId);
        renderOverlay();
        return;
      }
      selectedId = null;
      if (mode === "text") {
        const value = window.prompt("Annotation text")?.trim();
        if (!value) return;
        pushUndo();
        state.annotations = [...state.annotations, { id: annotationId(), kind: "text", x: point.x, y: point.y, text: value, width: textAnnotationWidth(value), height: textAnnotationHeight(), fontSize: 18 }];
        mode = "select";
        renderToolbar();
        renderOverlay();
        return;
      }
      if (mode === "draw") drag = { action: "draw", points: [point] };
      if (mode === "circle" || mode === "rectangle" || mode === "arrow") drag = { action: "box", kind: mode, start: point };
      if (drag) canvas.setPointerCapture(event.pointerId);
      renderOverlay();
    });

    canvas.addEventListener("pointermove", (event) => {
      if (!drag) return;
      const point = eventPointToImagePoint(canvas, state, event);
      if (drag.action === "draw") drag = { ...drag, points: [...drag.points, point] };
      renderOverlay(point);
    });

    canvas.addEventListener("pointerup", (event) => {
      if (!drag) return;
      const point = eventPointToImagePoint(canvas, state, event);
      canvas.releasePointerCapture(event.pointerId);
      if (drag.action === "draw" && drag.points.length > 1) {
        const annotation = { id: annotationId(), kind: "draw", points: drag.points } as const;
        selectedId = annotation.id;
        pushUndo();
        state.annotations = [...state.annotations, annotation];
      }
      if (drag.action === "box") {
        const annotation = boxAnnotation(drag.kind, drag.start, point);
        if (annotation) {
          selectedId = annotation.id;
          pushUndo();
          state.annotations = [...state.annotations, annotation];
        }
      }
      if (drag.action === "move" || drag.action === "resize") {
        const currentDrag = drag;
        const dx = point.x - drag.start.x;
        const dy = point.y - drag.start.y;
        pushUndo();
        state.annotations = currentDrag.annotations.map((annotation) => {
          if (annotation.id !== currentDrag.id) return annotation;
          return currentDrag.action === "move" ? moveAnnotation(annotation, dx, dy) : resizeAnnotationFromDelta(annotation, dx, dy);
        });
      }
      drag = null;
      mode = "select";
      renderToolbar();
      renderOverlay();
    });

    window.addEventListener("resize", onResize);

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

    function renderOverlay(previewPoint?: { x: number; y: number }) {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const scaleX = canvas.width / state.width;
      const scaleY = canvas.height / state.height;
      for (const annotation of state.annotations) renderAnnotation(ctx, annotation, scaleX, scaleY);
      if (drag?.action === "draw") renderAnnotation(ctx, { id: "preview", kind: "draw", points: drag.points }, scaleX, scaleY);
      if (drag?.action === "box" && previewPoint) {
        const preview = boxAnnotation(drag.kind, drag.start, previewPoint, "preview");
        if (preview) renderAnnotation(ctx, preview, scaleX, scaleY);
      }
      const selected = state.annotations.find((annotation) => annotation.id === selectedId);
      if (selected) renderSelection(ctx, selected, scaleX, scaleY);
    }

    function resizeCanvas() {
      const rect = image.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width));
      canvas.height = Math.max(1, Math.round(rect.height));
      canvas.style.width = `${canvas.width}px`;
      canvas.style.height = `${canvas.height}px`;
    }

    function onKeyDown(event: KeyboardEvent) {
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
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onResize);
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

function sizeAnnotationCanvas(image: HTMLImageElement, canvas: HTMLCanvasElement) {
  const rect = image.getBoundingClientRect();
  canvas.width = Math.max(1, Math.round(rect.width));
  canvas.height = Math.max(1, Math.round(rect.height));
}

function attachDrawing(canvas: HTMLCanvasElement, state: ScreenshotState, onStroke: (annotation: ScreenshotAnnotation) => void) {
  let drawing = false;
  let points: Array<{ x: number; y: number }> = [];
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.lineWidth = 4;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#f97316";

  function point(event: PointerEvent) {
    return eventPointToImagePoint(canvas, state, event);
  }

  canvas.addEventListener("pointerdown", (event) => {
    const hitPoint = eventPointToImagePoint(canvas, state, event);
    if (findAnnotationAtPoint(state.annotations, hitPoint)) return;
    drawing = true;
    canvas.setPointerCapture(event.pointerId);
    const start = point(event);
    points = [start];
    ctx.beginPath();
    const display = imagePointToCanvasPoint(canvas, state, start);
    ctx.moveTo(display.x, display.y);
  });
  canvas.addEventListener("pointermove", (event) => {
    if (!drawing) return;
    const next = point(event);
    points = [...points, next];
    const display = imagePointToCanvasPoint(canvas, state, next);
    ctx.lineTo(display.x, display.y);
    ctx.stroke();
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!drawing) return;
    drawing = false;
    canvas.releasePointerCapture(event.pointerId);
    if (points.length > 1) onStroke({ id: annotationId(), kind: "draw", points });
  });
}

function attachBoxAnnotation(canvas: HTMLCanvasElement, state: ScreenshotState, kind: "circle" | "rectangle" | "arrow", onAnnotation: (annotation: ScreenshotAnnotation) => void) {
  let start: { x: number; y: number } | null = null;

  function point(event: PointerEvent) {
    return eventPointToImagePoint(canvas, state, event);
  }

  canvas.addEventListener("pointerdown", (event) => {
    const hitPoint = eventPointToImagePoint(canvas, state, event);
    if (findAnnotationAtPoint(state.annotations, hitPoint)) return;
    start = point(event);
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!start) return;
    const startPoint = start;
    const end = point(event);
    canvas.releasePointerCapture(event.pointerId);
    const x = Math.min(startPoint.x, end.x);
    const y = Math.min(startPoint.y, end.y);
    const width = Math.abs(end.x - startPoint.x);
    const height = Math.abs(end.y - startPoint.y);
    start = null;
    if (kind === "arrow") {
      if (Math.hypot(end.x - startPoint.x, end.y - startPoint.y) < 8) return;
      onAnnotation({ id: annotationId(), kind, x: startPoint.x, y: startPoint.y, width: end.x - startPoint.x, height: end.y - startPoint.y });
      return;
    }
    if (width < 8 || height < 8) return;
    onAnnotation({ id: annotationId(), kind, x, y, width, height });
  });
}

function attachTextAnnotation(canvas: HTMLCanvasElement, state: ScreenshotState, onText: (annotation: ScreenshotAnnotation) => void) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const drawingCtx = ctx;

  function place(event: MouseEvent | PointerEvent) {
    const hitPoint = eventPointToImagePoint(canvas, state, event);
    if (findAnnotationAtPoint(state.annotations, hitPoint)) return;
    const text = window.prompt("Annotation text");
    const value = text?.trim();
    if (!value) return;
    const point = eventPointToImagePoint(canvas, state, event);
    drawingCtx.font = "700 18px Inter, ui-sans-serif, system-ui, sans-serif";
    drawingCtx.textBaseline = "top";
    const paddingX = 8;
    const paddingY = 5;
    const metrics = drawingCtx.measureText(value);
    const width = metrics.width + paddingX * 2;
    const height = 30;
    onText({ id: annotationId(), kind: "text", x: point.x, y: point.y, text: value, width, height, fontSize: 18 });
  }

  canvas.addEventListener("click", place);
}

function attachSelectionInteraction(canvas: HTMLCanvasElement, state: ScreenshotState, selectedId: string | null, onSelect: (id: string | null) => void, onChange: (annotations: ScreenshotAnnotation[]) => void) {
  let drag: null | { id: string; action: "move" | "resize"; start: { x: number; y: number }; annotations: ScreenshotAnnotation[] } = null;

  canvas.addEventListener("dblclick", (event) => {
    const point = eventPointToImagePoint(canvas, state, event);
    const hit = findAnnotationAtPoint(state.annotations, point);
    if (!hit || hit.kind !== "text") return;
    const value = window.prompt("Annotation text", hit.text)?.trim();
    if (!value) return;
    onChange(state.annotations.map((annotation) => annotation.id === hit.id ? { ...hit, text: value, width: textAnnotationWidth(value, hit.fontSize), height: textAnnotationHeight(hit.fontSize) } : annotation));
  });

  canvas.addEventListener("pointerdown", (event) => {
    const point = eventPointToImagePoint(canvas, state, event);
    const selected = state.annotations.find((annotation) => annotation.id === selectedId);
    if (selected && pointOnResizeHandle(selected, point)) {
      drag = { id: selected.id, action: "resize", start: point, annotations: state.annotations };
      canvas.setPointerCapture(event.pointerId);
      event.stopImmediatePropagation();
      return;
    }
    const hit = findAnnotationAtPoint(state.annotations, point);
    if (!hit) {
      if (selectedId) onSelect(null);
      return;
    }
    onSelect(hit.id);
    drag = { id: hit.id, action: "move", start: point, annotations: state.annotations };
    canvas.setPointerCapture(event.pointerId);
    event.stopImmediatePropagation();
  });

  canvas.addEventListener("pointerup", (event) => {
    if (!drag) return;
    const end = eventPointToImagePoint(canvas, state, event);
    canvas.releasePointerCapture(event.pointerId);
    const dx = end.x - drag.start.x;
    const dy = end.y - drag.start.y;
    const annotations = drag.annotations.map((annotation) => {
      if (annotation.id !== drag?.id) return annotation;
      if (drag.action === "move") return moveAnnotation(annotation, dx, dy);
      return resizeAnnotationFromDelta(annotation, dx, dy);
    });
    drag = null;
    onChange(annotations);
  });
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
  const fontScale = Math.max(scaleX, scaleY);
  ctx.font = `700 ${annotation.fontSize * fontScale}px Inter, ui-sans-serif, system-ui, sans-serif`;
  ctx.textBaseline = "top";
  ctx.fillStyle = "rgba(255,255,255,.94)";
  roundRect(ctx, annotation.x * scaleX, annotation.y * scaleY, annotation.width * scaleX, annotation.height * scaleY, 8 * Math.max(scaleX, scaleY));
  ctx.fill();
  ctx.strokeStyle = "#ef4444";
  ctx.lineWidth = 2 * Math.max(scaleX, scaleY);
  roundRect(ctx, annotation.x * scaleX, annotation.y * scaleY, annotation.width * scaleX, annotation.height * scaleY, 8 * Math.max(scaleX, scaleY));
  ctx.stroke();
  ctx.fillStyle = "#111827";
  ctx.fillText(annotation.text, (annotation.x + 8) * scaleX, (annotation.y + 5) * scaleY);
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

function renderSelection(ctx: CanvasRenderingContext2D, annotation: ScreenshotAnnotation, scaleX: number, scaleY: number) {
  const bounds = annotationBounds(annotation);
  const x = bounds.x * scaleX;
  const y = bounds.y * scaleY;
  const width = bounds.width * scaleX;
  const height = bounds.height * scaleY;
  ctx.save();
  ctx.setLineDash([6, 4]);
  ctx.strokeStyle = "#2563eb";
  ctx.lineWidth = 2;
  ctx.strokeRect(x - 4, y - 4, width + 8, height + 8);
  ctx.setLineDash([]);
  ctx.fillStyle = "#2563eb";
  ctx.strokeStyle = "white";
  ctx.lineWidth = 2;
  const handleSize = 10;
  ctx.fillRect(x + width + 4 - handleSize / 2, y + height + 4 - handleSize / 2, handleSize, handleSize);
  ctx.strokeRect(x + width + 4 - handleSize / 2, y + height + 4 - handleSize / 2, handleSize, handleSize);
  ctx.restore();
}

function eventPointToImagePoint(canvas: HTMLCanvasElement, state: ScreenshotState, event: MouseEvent | PointerEvent) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * state.width / rect.width,
    y: (event.clientY - rect.top) * state.height / rect.height,
  };
}

function imagePointToCanvasPoint(canvas: HTMLCanvasElement, state: ScreenshotState, point: { x: number; y: number }) {
  return { x: point.x * canvas.width / state.width, y: point.y * canvas.height / state.height };
}

function findAnnotationAtPoint(annotations: ScreenshotAnnotation[], point: { x: number; y: number }) {
  return [...annotations].reverse().find((annotation) => annotationContainsPoint(annotation, point));
}

function annotationContainsPoint(annotation: ScreenshotAnnotation, point: { x: number; y: number }) {
  if (annotation.kind === "text") return point.x >= annotation.x && point.x <= annotation.x + annotation.width && point.y >= annotation.y && point.y <= annotation.y + annotation.height;
  if (annotation.kind === "circle" || annotation.kind === "rectangle") return point.x >= annotation.x && point.x <= annotation.x + annotation.width && point.y >= annotation.y && point.y <= annotation.y + annotation.height;
  if (annotation.kind === "arrow") return pointNearLine(point, { x: annotation.x, y: annotation.y }, { x: annotation.x + annotation.width, y: annotation.y + annotation.height }, 18);
  return annotation.points.some((item) => Math.hypot(item.x - point.x, item.y - point.y) < 18);
}

function pointNearLine(point: { x: number; y: number }, start: { x: number; y: number }, end: { x: number; y: number }, tolerance: number) {
  const lengthSquared = (end.x - start.x) ** 2 + (end.y - start.y) ** 2;
  if (lengthSquared === 0) return Math.hypot(point.x - start.x, point.y - start.y) <= tolerance;
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * (end.x - start.x) + (point.y - start.y) * (end.y - start.y)) / lengthSquared));
  const projection = { x: start.x + t * (end.x - start.x), y: start.y + t * (end.y - start.y) };
  return Math.hypot(point.x - projection.x, point.y - projection.y) <= tolerance;
}

function pointOnResizeHandle(annotation: ScreenshotAnnotation, point: { x: number; y: number }) {
  const bounds = annotationBounds(annotation);
  const handle = { x: bounds.x + bounds.width, y: bounds.y + bounds.height };
  return Math.abs(point.x - handle.x) <= 18 && Math.abs(point.y - handle.y) <= 18;
}

function moveAnnotation(annotation: ScreenshotAnnotation, dx: number, dy: number): ScreenshotAnnotation {
  if (annotation.kind === "draw") return { ...annotation, points: annotation.points.map((point) => ({ x: point.x + dx, y: point.y + dy })) };
  return { ...annotation, x: annotation.x + dx, y: annotation.y + dy };
}

function resizeAnnotation(annotation: ScreenshotAnnotation, scaleX: number, scaleY: number): ScreenshotAnnotation {
  if (annotation.kind === "arrow") return { ...annotation, width: resizeSigned(annotation.width, scaleX), height: resizeSigned(annotation.height, scaleY) };
  if (annotation.kind === "circle" || annotation.kind === "rectangle") return { ...annotation, width: Math.max(8, annotation.width * scaleX), height: Math.max(8, annotation.height * scaleY) };
  if (annotation.kind === "text") {
    const fontSize = Math.max(8, annotation.fontSize * Math.max(scaleX, scaleY));
    return { ...annotation, fontSize, width: textAnnotationWidth(annotation.text, fontSize), height: textAnnotationHeight(fontSize) };
  }
  const bounds = annotationBounds(annotation);
  return {
    ...annotation,
    points: annotation.points.map((point) => ({
      x: bounds.x + (point.x - bounds.x) * scaleX,
      y: bounds.y + (point.y - bounds.y) * scaleY,
    })),
  };
}

function resizeAnnotationFromDelta(annotation: ScreenshotAnnotation, dx: number, dy: number): ScreenshotAnnotation {
  const bounds = annotationBounds(annotation);
  const scaleX = Math.max(0.2, (bounds.width + dx) / Math.max(1, bounds.width));
  const scaleY = Math.max(0.2, (bounds.height + dy) / Math.max(1, bounds.height));
  return resizeAnnotation(annotation, scaleX, scaleY);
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

function resizeSigned(value: number, scale: number) {
  const resized = value * scale;
  if (Math.abs(resized) >= 8) return resized;
  return resized < 0 ? -8 : 8;
}

function annotationLabel(annotation: ScreenshotAnnotation, index: number) {
  if (annotation.kind === "text") return `Text ${index + 1}: ${annotation.text}`;
  if (annotation.kind === "circle") return `Circle ${index + 1}`;
  if (annotation.kind === "rectangle") return `Rectangle ${index + 1}`;
  if (annotation.kind === "arrow") return `Arrow ${index + 1}`;
  return `Drawing ${index + 1}`;
}

function textAnnotationWidth(value: string, fontSize = 18) {
  return Math.max(48, value.length * fontSize * 0.58 + 16);
}

function textAnnotationHeight(fontSize = 18) {
  return fontSize + 12;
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
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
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
  Object.assign(hoverBox.style, { position: "fixed", zIndex: "2147483646", pointerEvents: "none", border: "2px solid #f59e0b", background: "rgba(245,158,11,.16)", borderRadius: "6px" });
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

function confirmRemoval(message: string) {
  return typeof window.confirm === "function" ? window.confirm(message) : true;
}

function button(text: string, className: string, onClick?: () => void, type: "button" | "submit" = "button") {
  const element = document.createElement("button");
  element.type = type;
  element.className = className;
  element.textContent = text;
  if (onClick) element.addEventListener("click", onClick);
  return element;
}

function iconButton(label: string, icon: SVGSVGElement, onClick?: () => void) {
  const element = button("", "afw-button secondary afw-icon-button", onClick);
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
    node("span", { className: "afw-action-copy-label", text: label.replace("Add ", "") }),
  ]));
  return element;
}

function screenshotIcon() {
  return svgIcon(["M4 7h4l2-3h4l2 3h4v13H4z", "M9 13a3 3 0 1 0 6 0a3 3 0 0 0-6 0"]);
}

function recordingIcon() {
  return svgIcon(["M4 7h11v10H4z", "M15 11l5-3v8l-5-3z"]);
}

function stopIcon() {
  return svgIcon(["M7 7h10v10H7z"]);
}

function monitorIcon() {
  return svgIcon(["M3 5h18v12H3z", "M8 21h8", "M12 17v4"]);
}

function selectionIcon() {
  return svgIcon(["M4 8V4h4", "M16 4h4v4", "M20 16v4h-4", "M8 20H4v-4", "M9 9h6v6H9z"]);
}

function backIcon() {
  return svgIcon(["M15 6l-6 6l6 6", "M9 12h11"]);
}

function editIcon() {
  return svgIcon(["M4 20h4l11-11a2 2 0 0 0-4-4L4 16z", "M13 6l5 5"]);
}

function downloadIcon() {
  return svgIcon(["M12 3v12", "M7 10l5 5l5-5", "M5 21h14"]);
}

function trashIcon() {
  return svgIcon(["M4 7h16", "M10 11v6", "M14 11v6", "M6 7l1 14h10l1-14", "M9 7V4h6v3"]);
}

function chevronIcon() {
  return svgIcon(["M9 6l6 6l-6 6"]);
}

function cursorIcon() {
  return svgIcon(["M5 3l10 9l-5 1l-2 5z"]);
}

function pencilIcon() {
  return svgIcon(["M4 20l4-1l11-11a2 2 0 0 0-3-3L5 16z"]);
}

function circleIcon() {
  return svgIcon(["M12 4a8 8 0 1 0 0 16a8 8 0 0 0 0-16"]);
}

function rectangleIcon() {
  return svgIcon(["M4 6h16v12H4z"]);
}

function arrowIcon() {
  return svgIcon(["M5 19L19 5", "M11 5h8v8"]);
}

function textIcon() {
  return svgIcon(["M5 5h14", "M12 5v14", "M9 19h6"]);
}

function undoIcon() {
  return svgIcon(["M9 7H4v5", "M4 12a8 8 0 1 0 3-6"]);
}

function checkIcon() {
  return svgIcon(["M5 13l4 4L19 7"]);
}

function svgIcon(paths: string[]) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "afw-action-icon");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const value of paths) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", value);
    svg.append(path);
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
