import { feetbagLogo } from "./logo";
import { applyTheme, resolveTheme, themeCss } from "./theme";
import { createOwnedFeedbackDraft, type DraftRemoval } from "../draft/model";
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
  elementDisplayName,
  sameElement,
  type PersistedRecordingState,
  type PersistedScreenshotState,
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
import { composeScreenshotBlob } from "../annotation/render";
import { annotateCaptureOnPage } from "../annotation/screenshot-editor";
import { recordingSupported, startRecordingSession, type RecordingSession } from "../recording/session";
import { createZip } from "../export/zip";
import { feedbackNaming, imageExtension } from "../export/naming";
import { feedbackExportActions } from "./share";
import { widgetInfo } from "./info";
import { createFeedbackExport, type FeedbackExportSnapshot } from "../export/package";

type ExpandedItem =
  | { readonly kind: "screenshot" | "recording"; readonly id: string }
  | { readonly kind: "element"; readonly index: number };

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
  let pickerPreview: { metadata: FeedbackSelectedElement; confirm: () => void } | null = null;
  let dismissedDraftError: string | null = null;
  let selectedElement: FeedbackSelectedElement | null = null;
  let selectedElementPage: FeedbackPageContext | null = null;
  let selectedElementText = "";
  let additionalCommentText = "";
  let recordingError: string | null = null;
  let screenshotError: string | null = null;
  let recordingSession: RecordingSession | null = null;
  let unmounted = false;
  let stopPicker: (() => void) | null = null;
  let lastExportSnapshot: FeedbackExportSnapshot | null = null;
  let exportChoices: HTMLElement | null = null;
  let exportDraft: object | null = null;
  let addingCommentIndex: number | null = null;
  let editingComment: { readonly elementIndex: number; readonly commentIndex: number; text: string } | null = null;
  let expandedItem: ExpandedItem | null = null;
  let undoExpandedItem: ExpandedItem | null = null;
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
  applyTheme(root, resolved.theme);
  root.className = "afw-root";
  shieldWidgetEvents(root);
  showFullTextWhenTruncated(root);
  document.body.appendChild(root);

  const draft = createOwnedFeedbackDraft({
    identity: { origin: window.location.origin, projectKey: resolved.projectKey, environment: resolved.environment, reviewSessionId: resolved.reviewSessionId },
    onChange: (reason) => {
      if (reason === "undo-expired") root.querySelector(".afw-undo")?.remove();
      else render();
    },
    onSession: (reviewSessionId) => {
      resolved.reviewSessionId = reviewSessionId;
    },
  });

  function render() {
    if (unmounted) return;
    if (exportChoices && exportDraft !== draft.view()) exportChoices = null;
    for (const id of new Set([...recordingPlayers.keys(), ...recordingThumbnails.keys()])) {
      if (!draft.view().recordings.some((item) => item.id === id)) releaseRecordingMedia(id);
    }
    const focused = document.activeElement;
    const editorFocus = focused instanceof HTMLTextAreaElement && root.contains(focused)
      ? { id: focused.id, start: focused.selectionStart, end: focused.selectionEnd, direction: focused.selectionDirection, scrollTop: focused.scrollTop }
      : null;
    const previousPanel = root.querySelector<HTMLElement>(".afw-panel");
    const previousPanelScrollTop = previousPanel?.scrollTop ?? 0;
    root.replaceChildren();
    if (selecting) root.append(node("div", { className: "afw-picker-help" }, [
      node("div", { className: "afw-picker-label", text: pickerPreview ? elementDisplayName(pickerPreview.metadata) : "Select an element. On touch, tap to preview, then confirm." }),
      ...(pickerPreview ? [button("Confirm element", "afw-button secondary", pickerPreview.confirm)] : []),
      button("Cancel picking", "afw-button ghost", cancelSelecting),
    ]));
    if (open) {
      const shouldAnimate = !panelOpenRendered;
      const currentPanel = panel();
      root.append(currentPanel);
      if (shouldAnimate) animateIn(currentPanel, { y: 14, scale: 0.98 });
      else currentPanel.scrollTop = previousPanelScrollTop;
    }
    panelOpenRendered = open;
    const toggleOpen = () => {
      if (selecting) { cancelSelecting(); return; }
      open = !open;
      exportChoices = null;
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
    if (screenshotError) formElement.append(errorNotice(screenshotError, "Dismiss screenshot error", () => { screenshotError = null; }));
    if (recordingError) formElement.append(errorNotice(recordingError, "Dismiss recording error", () => { recordingError = null; }));
    const draftError = draft.error();
    if (draftError && draftError !== dismissedDraftError) formElement.append(errorNotice(draftError, "Dismiss storage error", () => { dismissedDraftError = draftError; }));
    formElement.append(feedbackItems(), panelFooter());
    formElement.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!draft.hasItems()) return;
      footerMenuOpen = false;
      const snapshot = feedbackSnapshot();
      exportDraft = draft.view();
      exportChoices = feedbackExportActions(snapshot, () => {
        exportChoices = null;
        render();
        root.querySelector<HTMLButtonElement>(".afw-export")?.focus();
      }, () => { lastExportSnapshot = snapshot; });
      render();
      animateIn(exportChoices, { y: 3, scale: 0.97 });
      // Run only for this Export action. CSS entrance animations replay when render reattaches the footer.
      exportChoices.querySelectorAll<HTMLButtonElement>("button").forEach((choice, index) => {
        animateIn(choice, { x: index === 0 ? 12 : -12, scale: 0.96 });
      });
    });
    return formElement;
  }

  function feedbackSnapshot() {
    return createFeedbackExport({
      ...draft.view(), selectedElement,
    }, {
      projectKey: resolved.projectKey, environment: resolved.environment,
      reviewSessionId: resolved.reviewSessionId, release: resolved.release,
      url: window.location.href, path: window.location.pathname || "/",
      page: pageContext(), browser: browserMetadata(), createdAt: new Date().toISOString(),
    });
  }

  function errorNotice(message: string, label: string, dismiss: () => void) {
    const notice = node("div", { className: "afw-box afw-recording-error afw-error-notice" }, [
      node("span", { text: message }),
      iconButton(label, closeIcon(), () => { dismiss(); render(); }, "afw-button ghost afw-error-dismiss"),
    ]);
    notice.setAttribute("role", "alert");
    return notice;
  }

  function panelFooter() {
    const { screenshots, recordings, elementComments } = draft.view();
    const itemCount = screenshots.length + recordings.length + elementComments.length;
    const menuItems = [
      ...(lastExportSnapshot ? [button("Export last ZIP again", "afw-menu-item", () => {
        footerMenuOpen = false;
        void exportFeedbackZip(lastExportSnapshot!);
        render();
      })] : []),
      ...(draft.hasItems() ? [button("Clear feedback", "afw-menu-item danger", () => {
        footerMenuOpen = false;
        clearConfirmation = true;
        render();
      })] : []),
      node("div", { className: "afw-menu-info" }, [
        node("strong", { className: "afw-section-title", text: "Info" }), widgetInfo(),
      ]),
    ];
    const exportButton = button(itemCount > 0 ? `Export ${itemCount} item${itemCount === 1 ? "" : "s"}` : "Export", "afw-button afw-export", undefined, "submit");
    exportButton.disabled = itemCount === 0;
    if (itemCount === 0) exportButton.title = "Add feedback to export";
    const footerActions = node("div", { className: "afw-footer-actions" }, [exportChoices ?? exportButton]);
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
      ...(draft.undoMessage() ? [undoBar(draft.undoMessage()!)] : []),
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
    const { screenshots, recordings, elementComments } = draft.view();
    const itemCount = screenshots.length + recordings.length + elementComments.length;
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
          const index = draft.addComment(element, selectedElementPage ?? pageContext(), value);
          expandedItem = index >= 0 ? { kind: "element", index } : null;
          addingCommentIndex = null;
          editingComment = null;
          selectedElement = null;
          selectedElementPage = null;
          selectedElementText = "";
          render();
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
    const { screenshots: screenshotStates, recordings: recordingStates, elementComments } = draft.view();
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
    if (expandedItem?.kind === "screenshot" || expandedItem?.kind === "recording") draft.select(expandedItem.kind, expandedItem.id);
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
              itemIconButton("Remove screenshot", trashIcon(), () => removeWithUndo({ kind: "screenshot", id: state.id }, () => {
                if (screenshotNoteEditor?.screenshotId === state.id) screenshotNoteEditor = null;
                expandedItem = null;
              })),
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
          itemIconButton("Remove recording", trashIcon(), () => removeWithUndo({ kind: "recording", id: state.id }, () => {
            expandedItem = null;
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
          [itemIconButton("Remove element", trashIcon(), () => removeWithUndo({ kind: "element", index }, () => {
            expandedItem = null;
            addingCommentIndex = null;
            editingComment = null;
          }))],
        ),
      ],
    });
  }

  function removeElementCommentWithUndo(elementIndex: number, commentIndex: number) {
    const before = draft.view().elementComments.length;
    removeWithUndo({ kind: "element", index: elementIndex, commentIndex }, () => {
      if (draft.view().elementComments.length !== before) expandedItem = null;
      editingComment = null;
    });
  }

  function removeScreenshotNoteWithUndo(state: ScreenshotState, noteIndex: number) {
    removeWithUndo({ kind: "screenshot", id: state.id, noteIndex }, () => {
      screenshotNoteEditor = null;
    });
  }

  function removeWithUndo(target: DraftRemoval, resetEditors: () => void) {
    undoExpandedItem = expandedItem;
    if (!draft.remove(target)) return;
    resetEditors();
    render();
  }

  function undoRemoval() {
    if (clearingFeedback || !draft.undo()) return;
    expandedItem = undoExpandedItem;
    addingCommentIndex = null;
    editingComment = null;
    screenshotNoteEditor = null;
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
          draft.saveComment(elementIndex, null, value);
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
    const canRemoveComment = (draft.view().elementComments[elementIndex]?.comments.length ?? 0) > 1;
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
    const editorDraft = editingComment!;
    const editor = editorField(`feedback-comment-${elementIndex}-${commentIndex}`, `Comment ${commentIndex + 1}`, "", editorDraft.text, (value) => { editorDraft.text = value; });
    const body = node("div", { className: "afw-comment-item" }, [
      editor.field,
      node("div", { className: "afw-actions" }, [
        button("Save", "afw-button secondary", () => {
          const value = editor.control.value.trim();
          if (!value) return;
          draft.saveComment(elementIndex, commentIndex, value);
          editingComment = null;
          render();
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
    const editorDraft = screenshotNoteEditor!;
    const editor = editorField(`feedback-screenshot-note-${state.id}-${noteIndex ?? "new"}`, noteIndex === null ? "New screenshot note" : `Screenshot note ${noteIndex + 1}`, "Add context for this screenshot", editorDraft.text, (value) => { editorDraft.text = value; });
    return node("div", { className: "afw-comment-item" }, [
      editor.field,
      node("div", { className: "afw-actions" }, [
        button(noteIndex === null ? "Add" : "Save", "afw-button secondary", () => {
          const note = editor.control.value.trim();
          if (!note) return;
          screenshotNoteEditor = null;
          draft.saveNote(state.id, noteIndex, note);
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

  function cancelSelecting() {
    stopPicker?.();
    stopPicker = null;
    pickerPreview = null;
    selecting = false;
    open = true;
    render();
  }

  function startSelecting() {
    stopPicker?.();
    showScreenshotChoices = false;
    selecting = true;
    pickerPreview = null;
    open = false;
    render();
    stopPicker = startElementPicker({
      theme: resolved.theme,
      ignore: (target) => root.contains(target as Node),
      onPreview: (metadata, confirm) => {
        pickerPreview = { metadata, confirm };
        render();
      },
      onPick: (metadata) => {
        const selectedPage = pageContext();
        const existingIndex = draft.view().elementComments.findIndex((item) => samePage(item.page, selectedPage) && sameElement(item.element, metadata));
        selectedElement = existingIndex >= 0 ? null : metadata;
        selectedElementPage = selectedElement ? selectedPage : null;
        selectedElementText = "";
        if (selectedElement) expandedItem = null;
        else {
          expandedItem = { kind: "element", index: existingIndex };
          addingCommentIndex = existingIndex;
          additionalCommentText = "";
        }
        pickerPreview = null;
        stopPicker = null;
        selecting = false;
        open = true;
        // Focus must stay in the pick/confirm gesture for mobile keyboards.
        // The opening animation starts with visibility:hidden, which rejects focus.
        panelOpenRendered = true;
        render();
        root.querySelector<HTMLTextAreaElement>(selectedElement ? "#feedback-element-comment" : `#feedback-new-comment-${existingIndex}`)?.focus();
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
      theme: resolved.theme,
      onChange: (session) => {
        syncRecordingSession(session);
        render();
      },
      onRecorded: (session, recording) => {
        syncRecordingSession(session);
        const nextState: PersistedRecordingState = {
          ...recording,
          id: `recording-${Date.now()}-${Math.random().toString(36).slice(2)}`,
          contentType: recording.mimeType,
          createdAt: new Date().toISOString(),
        };
        expandedItem = { kind: "recording", id: nextState.id };
        draft.addRecording(nextState);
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
        selectionRect = await selectScreenshotArea(baseCapture, operation.signal, resolved.theme) ?? undefined;
        if (!selectionRect || operation.signal.aborted) return;
      }
      const capture = selectionRect ? await cropScreenshotCapture(baseCapture, selectionRect) : baseCapture;
      if (operation.signal.aborted) return;
      const annotations = await annotateCaptureOnPage(capture, [], operation.signal, resolved.theme);
      if (!annotations || operation.signal.aborted) return;
      const annotatedBlob = annotations.length > 0 ? await composeScreenshotBlob(capture, annotations) : capture.blob;
      if (operation.signal.aborted) return;
      const nextState: PersistedScreenshotState = {
        id: `screenshot-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        blob: annotatedBlob,
        originalBlob: capture.blob,
        width: capture.width,
        height: capture.height,
        contentType: annotatedBlob.type || capture.contentType || capture.blob.type || "image/png",
        captureMode,
        selectionRect,
        annotations,
        notes: [],
        page: capturedPage,
      };
      expandedItem = { kind: "screenshot", id: nextState.id };
      draft.addScreenshot(nextState);
    } catch (error) {
      if (!operation.signal.aborted) {
        screenshotError = error instanceof Error ? error.message : "Screenshot capture failed. Try sharing the screen again.";
      }
    } finally {
      finishScreenshotOperation(operation);
    }
  }

  function downloadRecording(state: RecordingState) {
    const index = draft.view().recordings.findIndex((item) => item.id === state.id);
    downloadBlob(state.blob, `feedback-recording-${index + 1 || Date.now()}.${state.extension}`);
  }

  function downloadScreenshot(state: ScreenshotState) {
    downloadBlob(state.blob, `feedback-screenshot-${Date.now()}.${imageExtension(state.blob.type || state.contentType)}`);
  }

  async function editScreenshot(state: ScreenshotState) {
    const operation = beginScreenshotOperation();
    if (!operation) return;
    root.style.display = "none";
    try {
      const annotations = await annotateCaptureOnPage({ blob: state.originalBlob, width: state.width, height: state.height, contentType: state.contentType }, state.annotations, operation.signal, resolved.theme);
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
    const state = draft.view().screenshots.find((item) => item.id === id);
    if (!state) return;
    const blob = await composeScreenshotBlob({ blob: state.originalBlob, width: state.width, height: state.height }, annotations);
    if (signal.aborted) return;
    draft.replaceScreenshot(state, blob, annotations);
  }

  async function exportFeedbackZip(snapshot: FeedbackExportSnapshot) {
    const zip = await createZip(snapshot.files);
    downloadBlob(zip, feedbackNaming(snapshot).filename);
  }

  async function clearFeedback() {
    if (unmounted) return;
    clearingFeedback = true;
    try {
      await draft.clear(() => {
        cancelScreenshotOperation();
        releaseAllRecordingMedia();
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
        exportChoices = null;
        clearConfirmation = false;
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
      draft.dispose();
      stopPicker?.();
      recordingSession?.discard();
      releaseSharedScreenCapture(screenshotCaptureOwner);
      releaseAllRecordingMedia();
      root.remove();
      style.remove();
    },
  };
}
