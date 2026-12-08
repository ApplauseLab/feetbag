import { feetbagLogo } from "./logo";
import { resolveTheme, themeCss } from "./theme";
import { createDraftPersistence } from "../draft/persistence";
import type {
  FeedbackElementComment,
  FeedbackPageContext,
  FeedbackSelectedElement,
  FeedbackWidgetConfig,
  MountedFeedbackWidget,
  ScreenshotAnnotation,
  ViewportSelectionRect,
} from "../types";
import { browserMetadata, inferEnvironment, pageContext, samePage } from "../page-context";
import {
  addCommentForElement,
  appendCommentAtIndex,
  elementDisplayName,
  removeElementComment,
  revokeRecording,
  revokeScreenshot,
  sameElement,
  updateElementComment,
  type FeedbackDraft,
  type RecordingState,
  type ScreenshotState,
} from "../draft/items";
import { styles } from "./styles";
import {
  actionIconButton,
  animateIn,
  button,
  downloadBlob,
  formatDuration,
  iconButton,
  iconTextButton,
  node,
  shieldWidgetEvents,
  showFullTextWhenTruncated,
  textarea,
} from "./dom";
import { waitForVisualUpdate } from "./frames";
import {
  backIcon,
  chevronIcon,
  closeIcon,
  cursorIcon,
  downloadIcon,
  editIcon,
  monitorIcon,
  moreIcon,
  plusIcon,
  recordingIcon,
  screenshotIcon,
  selectionIcon,
  stopIcon,
  trashIcon,
} from "./icons";
import { captureScreenStill, releaseSharedScreenCapture } from "../capture/screen-capture";
import { cropScreenshotCapture, selectScreenshotArea } from "../capture/area-selection";
import { startElementPicker } from "../capture/element-picker";
import { blobToDataUrl } from "../capture/image";
import { composeScreenshotBlob } from "../annotation/render";
import { annotateCaptureOnPage } from "../annotation/screenshot-editor";
import { recordingSupported, startRecordingSession, type RecordingSession } from "../recording/session";
import { createZip } from "../export/zip";
import { createFeedbackExport, type FeedbackExportSnapshot } from "../export/package";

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
  let selectedElementText = "";
  let additionalCommentText = "";
  let elementComments: FeedbackElementComment[] = [];
  let recordingError: string | null = null;
  let screenshotError: string | null = null;
  let recordingStates: RecordingState[] = [];
  let screenshotStates: ScreenshotState[] = [];
  let activeRecordingId: string | null = null;
  let activeScreenshotId: string | null = null;
  let recordingSession: RecordingSession | null = null;
  let unmounted = false;
  let stopPicker: (() => void) | null = null;
  let lastExportSnapshot: FeedbackExportSnapshot | null = null;
  let addingCommentIndex: number | null = null;
  let editingComment: { readonly elementIndex: number; readonly commentIndex: number; text: string } | null = null;
  let expandedItem: ExpandedItem | null = null;
  let pendingUndo: PendingUndo | null = null;
  let footerMenuOpen = false;
  let itemSummaryIds = 0;
  let clearingFeedback = false;
  const widgetId = Math.random().toString(36).slice(2, 10);
  let screenshotNoteEditor: { readonly screenshotId: string; readonly noteIndex: number | null; text: string } | null = null;
  let showScreenshotChoices = false;
  let clearConfirmation = false;
  let panelOpenRendered = false;
  const screenshotCaptureOwner = {};
  let screenshotOperation: AbortController | null = null;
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

  const persistence = createDraftPersistence({
    identity: { origin: window.location.origin, projectKey: resolved.projectKey, environment: resolved.environment, reviewSessionId: resolved.reviewSessionId },
    snapshot: draftSnapshot,
    onChange: render,
    onHydrate: (draft, reviewSessionId) => {
      resolved.reviewSessionId = reviewSessionId;
      if (!draft) return;
      elementComments = draft.elementComments;
      recordingStates = draft.recordings.map((state) => ({ ...state, url: URL.createObjectURL(state.blob) }));
      screenshotStates = draft.screenshots.map((state) => ({
        ...state, url: URL.createObjectURL(state.blob), originalUrl: URL.createObjectURL(state.originalBlob), dataUrl: "",
      }));
      activeRecordingId = draft.activeRecordingId;
      activeScreenshotId = draft.activeScreenshotId;
      expandedItem = null;
    },
  });

  function render() {
    if (unmounted) return;
    const focused = document.activeElement;
    const editorFocus = focused instanceof HTMLTextAreaElement && root.contains(focused)
      ? { id: focused.id, start: focused.selectionStart, end: focused.selectionEnd, direction: focused.selectionDirection, scrollTop: focused.scrollTop }
      : null;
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
    if (editorFocus) {
      const control = [...root.querySelectorAll("textarea")].find((item) => item.id === editorFocus.id);
      if (control) {
        control.focus({ preventScroll: true });
        control.setSelectionRange(editorFocus.start, editorFocus.end, editorFocus.direction);
        control.scrollTop = editorFocus.scrollTop;
      }
    }
  }

  function editorField(id: string, label: string, placeholder: string, value: string, onInput: (value: string) => void) {
    const editor = textarea(id, label, placeholder, false);
    editor.control.value = value;
    editor.control.addEventListener("input", () => onInput(editor.control.value));
    return editor;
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
    if (persistence.error()) formElement.append(node("div", { className: "afw-box afw-recording-error", text: persistence.error()! }));
    formElement.append(feedbackItems(), panelFooter());
    formElement.addEventListener("submit", (event) => {
      event.preventDefault();
      footerMenuOpen = false;
      lastExportSnapshot = createFeedbackExport({
        elementComments, screenshots: screenshotStates, recordings: recordingStates,
        activeScreenshotId, selectedElement,
      }, {
        projectKey: resolved.projectKey, environment: resolved.environment,
        reviewSessionId: resolved.reviewSessionId, release: resolved.release,
        url: window.location.href, path: window.location.pathname || "/",
        page: pageContext(), browser: browserMetadata(), createdAt: new Date().toISOString(),
      });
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
      button(itemCount > 0 ? `Export ${itemCount} item${itemCount === 1 ? "" : "s"}` : "Export", "afw-button afw-export", undefined, "submit"),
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
    const phase = recordingSession?.phase() ?? "ended";
    const recordingAction = actionIconButton(
      { recording: "Stop recording", starting: "Starting recording", finishing: "Finishing recording", ended: "Add recording" }[phase],
      phase === "recording" ? stopIcon() : recordingIcon(),
      phase === "recording" ? () => recordingSession?.stop() : startRecording,
    );
    recordingAction.disabled = phase === "starting" || phase === "finishing";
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

  function elementBox() {
    if (!selectedElement) return node("div");
    const element = selectedElement;
    const comment = editorField("feedback-element-comment", "Comment for this element", "", selectedElementText, (value) => { selectedElementText = value; });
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
          selectedElementText = "";
          commitFeedback();
        }),
        button("Cancel", "afw-button ghost", () => {
          selectedElement = null;
          selectedElementPage = null;
          selectedElementText = "";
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
              screenshotNoteEditor = { screenshotId: state.id, noteIndex: null, text: "" };
              render();
            })],
            [
              itemIconButton("Edit screenshot", editIcon(), () => void editScreenshot(state)),
              itemIconButton("Download screenshot", downloadIcon(), () => downloadScreenshot(state)),
              itemIconButton("Remove screenshot", trashIcon(), () => removeWithUndo("Screenshot removed", () => {
                screenshotStates = screenshotStates.filter((item) => item.id !== state.id);
                if (screenshotNoteEditor?.screenshotId === state.id) screenshotNoteEditor = null;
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
            additionalCommentText = "";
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
    const editor = editorField(`feedback-new-comment-${elementIndex}`, "Add comment to this element", "Add another note about this component", additionalCommentText, (value) => { additionalCommentText = value; });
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
            editingComment = { elementIndex, commentIndex, text: comment };
            addingCommentIndex = null;
            render();
          }, "afw-button ghost afw-icon-button"),
          ...(canRemoveComment ? [iconButton("Remove", trashIcon(), () => removeElementCommentWithUndo(elementIndex, commentIndex), "afw-button ghost afw-icon-button")] : []),
        ]),
      ]);
    }
    const draft = editingComment!;
    const editor = editorField(`feedback-comment-${elementIndex}-${commentIndex}`, `Comment ${commentIndex + 1}`, "", draft.text, (value) => { draft.text = value; });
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
    if (editing) return screenshotNoteForm(state, index);
    return node("div", { className: "afw-comment-row" }, [
      node("div", { className: "afw-comment-text", text: note }),
      node("div", { className: "afw-comment-actions" }, [
        iconButton("Edit", editIcon(), () => {
          screenshotNoteEditor = { screenshotId: state.id, noteIndex: index, text: note };
          render();
        }, "afw-button ghost afw-icon-button"),
        iconButton("Remove", trashIcon(), () => removeScreenshotNoteWithUndo(state, index), "afw-button ghost afw-icon-button"),
      ]),
    ]);
  }

  function screenshotNoteForm(state: ScreenshotState, noteIndex: number | null = null) {
    const draft = screenshotNoteEditor!;
    const editor = editorField(`feedback-screenshot-note-${state.id}-${noteIndex ?? "new"}`, noteIndex === null ? "New screenshot note" : `Screenshot note ${noteIndex + 1}`, "Add context for this screenshot", draft.text, (value) => { draft.text = value; });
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
        selectedElementText = "";
        if (selectedElement) expandedItem = null;
        selecting = false;
        open = true;
        render();
      },
    });
  }

  function startRecording() {
    if (recordingSession && recordingSession.phase() !== "ended") return;
    if (!recordingSupported()) {
      recordingError = "Screen recording is not supported by this browser.";
      render();
      return;
    }
    recordingError = null;
    showScreenshotChoices = false;
    recordingSession = startRecordingSession({
      onChange: (session) => {
        syncRecordingSession(session);
        render();
      },
      onRecorded: (session, recording) => {
        syncRecordingSession(session);
        const nextState: RecordingState = {
          ...recording,
          id: `recording-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          url: URL.createObjectURL(recording.blob),
          contentType: recording.mimeType,
          createdAt: new Date().toISOString(),
        };
        recordingStates = [nextState, ...recordingStates];
        activeRecordingId = nextState.id;
        expandedItem = { kind: "recording", id: nextState.id };
        commitFeedback();
      },
    });
    render();
  }

  function syncRecordingSession(session: RecordingSession) {
    const phase = session.phase();
    recordingError = session.error();
    root.style.display = phase === "recording" ? "none" : "";
    if (phase === "ended" && recordingSession === session) recordingSession = null;
  }

  async function captureScreenshot(captureMode: "full" | "selection") {
    const operation = beginScreenshotOperation();
    if (!operation) return;
    const capturedPage = pageContext();
    showScreenshotChoices = false;
    screenshotError = null;
    root.style.display = "none";
    try {
      await waitForVisualUpdate();
      if (operation.signal.aborted) return;
      const baseCapture = config.screenshotProvider ? await config.screenshotProvider() : await captureScreenStill(screenshotCaptureOwner, operation.signal);
      if (operation.signal.aborted) return;
      let selectionRect: ViewportSelectionRect | undefined;
      if (captureMode === "selection") {
        selectionRect = await selectScreenshotArea(baseCapture, operation.signal) ?? undefined;
        if (!selectionRect || operation.signal.aborted) return;
      }
      const capture = selectionRect ? await cropScreenshotCapture(baseCapture, selectionRect) : baseCapture;
      if (operation.signal.aborted) return;
      const dataUrl = await blobToDataUrl(capture.blob);
      if (operation.signal.aborted) return;
      const annotations = await annotateCaptureOnPage(capture, [], operation.signal);
      if (!annotations || operation.signal.aborted) return;
      const annotatedBlob = annotations.length > 0 ? await composeScreenshotBlob(capture, annotations) : capture.blob;
      if (operation.signal.aborted) return;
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
      if (!operation.signal.aborted) {
        screenshotError = error instanceof Error ? error.message : "Screenshot capture failed. Try sharing the screen again.";
      }
    } finally {
      finishScreenshotOperation(operation);
    }
  }

  function downloadRecording(state: RecordingState) {
    const index = recordingStates.findIndex((item) => item.id === state.id);
    downloadBlob(state.blob, `feedback-recording-${index + 1 || Date.now()}.${state.extension}`);
  }

  function downloadScreenshot(state: ScreenshotState) {
    downloadBlob(state.blob, `feedback-screenshot-${Date.now()}.png`);
  }

  async function editScreenshot(state: ScreenshotState) {
    const operation = beginScreenshotOperation();
    if (!operation) return;
    root.style.display = "none";
    try {
      const annotations = await annotateCaptureOnPage({ blob: state.originalBlob, width: state.width, height: state.height, contentType: state.contentType }, state.annotations, operation.signal);
      if (!annotations || operation.signal.aborted) return;
      if (sameAnnotations(annotations, state.annotations)) return;
      await updateScreenshotAnnotations(state.id, annotations, operation.signal);
    } catch (error) {
      if (!operation.signal.aborted) screenshotError = error instanceof Error ? error.message : "Screenshot editing failed. Try again.";
    } finally {
      finishScreenshotOperation(operation);
    }
  }

  // Only one screenshot interaction owns the hidden panel at a time. Abort also
  // invalidates uncancellable provider/composition promises before they commit.
  function beginScreenshotOperation() {
    if (unmounted || screenshotOperation) return null;
    screenshotOperation = new AbortController();
    return screenshotOperation;
  }

  function finishScreenshotOperation(operation: AbortController) {
    if (screenshotOperation !== operation) return;
    screenshotOperation = null;
    if (operation.signal.aborted || unmounted) return;
    root.style.display = "";
    open = true;
    render();
  }

  function cancelScreenshotOperation() {
    screenshotOperation?.abort();
    screenshotOperation = null;
    root.style.display = "";
  }

  function sameAnnotations(left: ScreenshotAnnotation[], right: ScreenshotAnnotation[]) {
    return JSON.stringify(left) === JSON.stringify(right);
  }

  async function updateScreenshotAnnotations(id: string, annotations: ScreenshotAnnotation[], signal: AbortSignal) {
    const state = screenshotStates.find((item) => item.id === id);
    if (!state) return;
    const blob = await composeScreenshotBlob({ blob: state.originalBlob, width: state.width, height: state.height }, annotations);
    if (signal.aborted || !screenshotStates.includes(state)) return;
    URL.revokeObjectURL(state.url);
    screenshotStates = screenshotStates.map((item) => item.id === id ? { ...item, blob, url: URL.createObjectURL(blob), contentType: blob.type || "image/png", annotations } : item);
    commitFeedback();
  }

  function updateScreenshotNotes(id: string, notes: string[]) {
    screenshotStates = screenshotStates.map((item) => item.id === id ? { ...item, notes } : item);
    commitFeedback();
  }

  async function exportFeedbackZip(snapshot: FeedbackExportSnapshot) {
    const zip = await createZip(snapshot.files);
    downloadBlob(zip, `feedback-${resolved.projectKey}-${resolved.reviewSessionId || "ad-hoc"}-${Date.now()}.zip`);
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
    persistence.save();
  }

  function commitFeedback() {
    finalizePendingUndo();
    persistDraft();
    render();
  }

  async function clearFeedback() {
    await persistence.ready;
    if (unmounted) return;
    clearingFeedback = true;
    try {
      await persistence.clear(() => {
        cancelScreenshotOperation();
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
        selectedElementText = "";
        additionalCommentText = "";
        addingCommentIndex = null;
        editingComment = null;
        screenshotNoteEditor = null;
        lastExportSnapshot = null;
        clearConfirmation = false;
        render();
      });
    } finally {
      clearingFeedback = false;
    }
  }

  render();

  return {
    unmount() {
      if (unmounted) return;
      unmounted = true;
      cancelScreenshotOperation();
      persistence.dispose();
      stopPicker?.();
      recordingSession?.discard();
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
