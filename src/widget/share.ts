import type { FeedbackExportSnapshot } from "../export/package.js";
import { createZip, ZipLimitError } from "../export/zip.js";
import { feedbackNaming } from "../export/naming.js";
import { button, downloadBlob, node } from "./dom.js";

export function feedbackSummary(snapshot: FeedbackExportSnapshot) {
  const { payload, files } = snapshot;
  return [
    `# ${feedbackNaming(snapshot).title}`, payload.description,
    `Project: ${payload.projectKey} (${payload.environment})`,
    `Page: ${payload.url}`, `Captured: ${payload.createdAt}`,
    ...payload.elementComments.map(({ element, comments, page }) =>
      `\n${element.humanLabel} (${element.selector}) — ${page.origin}${page.route}\n${comments.map((text) => `- ${text}`).join("\n")}`),
    ...(payload.screenshots ?? []).map((image) => `\n${image.filename}\n${image.notes.join("\n")}`),
    `\nAttachments: ${files.filter((file) => file.path !== "feedback.json").map((file) => file.path).join(", ") || "None"}`,
    "Attach the feedback ZIP to include the full report and media.",
  ].join("\n");
}

/** Prepare before the Share click so large ZIPs cannot consume transient user activation. */
export function feedbackExportActions(snapshot: FeedbackExportSnapshot, onDone: () => void, onDownload: () => void) {
  const actions = node("div", { className: "afw-export-choices" });
  actions.setAttribute("role", "group");
  actions.setAttribute("aria-label", "Download or share feedback");
  actions.setAttribute("aria-busy", "true");
  // Focus target for Escape when preparation fails and both buttons stay disabled.
  actions.tabIndex = -1;
  const status = node("div", { className: "afw-sr-only", text: "Preparing feedback…" });
  status.setAttribute("role", "status");
  const summary = feedbackSummary(snapshot);
  const downloadButton = button("Download", "afw-button afw-export");
  const share = button("Share", "afw-button afw-share-button");
  downloadButton.disabled = share.disabled = true;
  downloadButton.title = share.title = "Preparing feedback…";
  actions.append(downloadButton, share, status);
  actions.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.stopPropagation(); onDone(); }
  });
  const showError = (text: string) => {
    status.className = "afw-export-status";
    status.textContent = text;
  };
  void (async () => {
    try {
      const zip = await createZip(snapshot.files);
      const { title, filename } = feedbackNaming(snapshot);
      const file = new File([zip], filename, { type: "application/zip" });
      const download = () => {
        downloadBlob(file, file.name);
        onDownload();
        onDone();
      };
      // Chromium rejects ZIP/JSON in the browser process even when canShare returns true.
      // A plain-text report retains the complete JSON payload; media keeps its original type.
      const files = [
        new File([summary, "\n\nFull report (JSON)\n", JSON.stringify(snapshot.payload, null, 2)], filename.replace(/\.zip$/, ".txt"), { type: "text/plain" }),
        ...snapshot.files.filter(({ path }) => path !== "feedback.json").map(({ path, blob }) =>
          new File([blob], path.split("/").at(-1)!, { type: blob.type })),
      ];
      downloadButton.addEventListener("click", download);
      downloadButton.disabled = false;
      downloadButton.title = "Download feedback ZIP";
      let supported = false;
      try { supported = !!navigator.share && !!navigator.canShare?.({ files }); } catch { /* use download */ }
      actions.setAttribute("aria-busy", "false");
      status.textContent = "Feedback ready.";
      share.disabled = !supported;
      share.title = supported ? "Share feedback report and media" : "Sharing is unavailable in this browser. Download the ZIP instead.";
      if (actions.isConnected) downloadButton.focus({ preventScroll: true });
      if (supported) {
        share.addEventListener("click", () => {
          share.disabled = true;
          void (async () => {
            try {
              await navigator.share({ files, title });
              onDone();
            } catch (error) {
              if (error instanceof Error && error.name === "NotAllowedError") {
                download();
              } else if (error instanceof Error && error.name === "AbortError") {
                status.textContent = "Sharing cancelled. Your feedback is still here.";
              } else showError("Could not share. Try again or download the ZIP.");
            } finally { share.disabled = false; }
          })();
        });
      }
    } catch (error) {
      actions.setAttribute("aria-busy", "false");
      showError(error instanceof ZipLimitError
        ? "Feedback is too large for one ZIP. Press Escape, then remove large items or download them individually."
        : "Could not prepare feedback. Press Escape to return to Export and retry.");
      if (actions.isConnected) actions.focus({ preventScroll: true });
    }
  })();
  return actions;
}
