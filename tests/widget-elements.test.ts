import { describe, expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
import { clickButton, clickNthButton, feedbackItemCount, setValue } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { downloadExport, exportPayload, textFile, unzip } from "./harness/export";

describe("widget elements", () => {
  it("dismisses recording errors without losing feedback", () => {
    const widget = mountFeedbackWidget({ projectKey: "dismiss-error" });
    clickButton("Feetbag");
    clickButton("Add recording");
    expect(document.querySelector(".afw-recording-error")?.textContent).toContain("not supported");
    clickButton("Dismiss recording error");
    expect(document.querySelector(".afw-recording-error")).toBeNull();
    clickButton("Close Feetbag");
    clickButton("Feetbag");
    expect(document.querySelector(".afw-recording-error")).toBeNull();
    widget.unmount();
  });

  it("focuses the comment immediately after picking an element", () => {
    const target = document.createElement("button");
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "picker-focus" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.click();
    expect(document.activeElement?.id).toBe("feedback-element-comment");
    widget.unmount();
  });

  it("previews and changes a touch selection before confirmation, then focuses the comment", () => {
    const first = document.createElement("button");
    first.textContent = "First preview";
    const second = document.createElement("button");
    second.textContent = "Second preview";
    document.body.append(first, second);
    const widget = mountFeedbackWidget({ projectKey: "touch-picker" });
    clickButton("Feetbag");
    clickButton("Add element");
    const tap = (target: HTMLElement) => {
      target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
      target.click();
    };
    tap(first);
    expect(document.querySelector("#feedback-element-comment") === null).toBe(true);
    expect(document.querySelector(".afw-picker-help")?.textContent).toContain("First preview");
    tap(second);
    expect(document.querySelector(".afw-picker-help")?.textContent).toContain("Second preview");
    clickButton("Confirm element");
    expect(document.activeElement?.id).toBe("feedback-element-comment");
    expect(document.querySelector(".afw-element-box")?.textContent).toContain("Second preview");
    expect(document.querySelector(".afw-hover-box")).toBeNull();
    widget.unmount();
  });

  it("adds, edits, and removes comments on one selected element", async () => {
    const target = document.createElement("button");
    target.id = "submit-order";
    target.setAttribute("aria-label", "Submit order");
    target.textContent = "Create order";
    document.body.append(target);
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      downloadedBlob = blob;
      return "blob:feedback-json";
    };
    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(document.querySelector(".afw-root")?.textContent).not.toContain("button#submit-order");
    setValue("#feedback-element-comment", "This button label is unclear.");
    clickButton("Add comment");
    expect(document.querySelector("#feedback-element-comment")).toBeNull();
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(document.querySelector("#feedback-element-comment")).toBeNull();
    expect(document.activeElement?.id).toBe("feedback-new-comment-0");
    setValue("#feedback-new-comment-0", "It also needs a loading state.");
    clickButton("Add comment");
    clickButton("Edit");
    setValue("#feedback-comment-0-0", "This button label is unclear and too final.");
    clickButton("Save");
    clickNthButton("Remove", 1);
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await downloadExport();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.elementComments).toHaveLength(1);
    expect(payload.title).toBe("1 commented element");
    expect(payload.elementComments[0].element.humanLabel).toBe('button "Submit order"');
    expect(payload.elementComments[0].comments).toEqual(["This button label is unclear and too final."]);
    expect(payload.elementComments[0].element.visualContext.screenshotHint).toContain("button");
    widget.unmount();
  });

  it("shows captured elements as rows with only one expanded at a time", () => {
    const first = document.createElement("button");
    first.textContent = "First target";
    const second = document.createElement("button");
    second.textContent = "Second target";
    document.body.append(first, second);
    const widget = mountFeedbackWidget({ projectKey: "element-tabs" });
    clickButton("Feetbag");

    clickButton("Add element");
    first.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "First target feedback");
    clickButton("Add comment");
    clickButton("Add element");
    second.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "Second target feedback");
    clickButton("Add comment");

    expect(feedbackItemCount("element")).toBe(2);
    const row = (label: string) => document.querySelector<HTMLButtonElement>(`.afw-item-toggle[aria-label="${label}"]`)!;
    expect(row("First target")).not.toBeNull();
    expect(row("Second target")).not.toBeNull();
    const expandedBody = () => document.querySelectorAll(".afw-item.expanded .afw-item-body");
    expect(expandedBody()).toHaveLength(1);
    expect(expandedBody()[0]?.textContent).toContain("Second target feedback");
    expect(expandedBody()[0]?.textContent).not.toContain("First target feedback");

    row("First target").click();
    expect(expandedBody()).toHaveLength(1);
    expect(expandedBody()[0]?.textContent).toContain("First target feedback");
    expect(row("First target").getAttribute("aria-expanded")).toBe("true");
    expect(row("Second target").getAttribute("aria-expanded")).toBe("false");

    row("First target").click();
    expect(expandedBody()).toHaveLength(0);
    widget.unmount();
    first.remove();
    second.remove();
  });

  it("snapshots selected-element pages and keeps comments grouped by page", async () => {
    window.history.pushState(null, "", "/catalog/first");
    const target = document.createElement("button");
    target.textContent = "Buy now";
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "element-pages", environment: "staging" });
    clickButton("Feetbag");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    window.history.pushState(null, "", "/catalog/after-selection");
    setValue("#feedback-element-comment", "Selected on the first page.");
    clickButton("Add comment");

    clickButton("Add comment");
    setValue("#feedback-new-comment-0", "This remains part of the original group.");
    clickButton("Add comment");
    window.history.pushState(null, "", "/catalog/second");
    clickButton("Add element");
    target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    setValue("#feedback-element-comment", "The same element on another page.");
    clickButton("Add comment");

    const payload = await exportPayload();
    expect(payload.elementComments).toHaveLength(2);
    expect(payload.elementComments.map((item: { page: { route: string } }) => item.page.route)).toEqual(["/catalog/second", "/catalog/first"]);
    expect(payload.elementComments[1].comments).toEqual(["Selected on the first page.", "This remains part of the original group."]);
    widget.unmount();
  });
});
