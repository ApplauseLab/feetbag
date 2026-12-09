import { describe, expect, it } from "bun:test";
import { activeTool, annotationEditor, testCanvasContext, type CanvasTextCall } from "./harness/canvas";
import { openScreenshotEditor, screenshotCanvas } from "./harness/screenshot";
import { buttonWithLabel, clickButton, hasButton } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { downloadExport, textFile, unzip } from "./harness/export";

describe("widget screenshot text", () => {
  it("creates and exports positioned multiline screenshot text without a native prompt", async () => {
    let downloadedBlob: Blob | null = null;
    let promptCalls = 0;
    const fillTextCalls: CanvasTextCall[] = [];
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = (() => testCanvasContext(fillTextCalls)) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    URL.createObjectURL = (blob: Blob) => {
      if (blob.type === "application/zip") downloadedBlob = blob;
      return "blob:feedback-text";
    };
    window.prompt = () => {
      promptCalls += 1;
      return "unexpected";
    };
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 30 }));
    const editor = annotationEditor();
    expect(editor.style.left).toBe("40px");
    expect(editor.style.top).toBe("30px");
    editor.value = "  Longest line  \nshort\n";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    expect(Number.parseFloat(editor.style.height)).toBeGreaterThan(50);
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Enter", ctrlKey: true }));
    expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(activeTool("Select")).toBe(true);
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await downloadExport();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    const text = payload.screenshot.annotations[0];
    expect(promptCalls).toBe(0);
    expect(text.kind).toBe("text");
    expect(text.x).toBe(40);
    expect(text.y).toBe(30);
    expect(text.text).toBe("  Longest line  \nshort\n");
    expect(text.width).toBeGreaterThan(48);
    expect(text.height).toBeGreaterThan(50);
    const firstLine = fillTextCalls.map((call) => call.text).lastIndexOf("  Longest line  ");
    expect(fillTextCalls.slice(firstLine, firstLine + 3).map((call) => call.text)).toEqual(["  Longest line  ", "short", ""]);
    expect(fillTextCalls[firstLine + 1]!.y - fillTextCalls[firstLine]!.y).toBeCloseTo(21.6);
    HTMLCanvasElement.prototype.getContext = originalGetContext;
    widget.unmount();
  });

  it("keeps a screenshot text editor focused after canvas pointerdown", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    const pointerdown = new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 40, clientY: 30 });

    canvas.dispatchEvent(pointerdown);

    expect(pointerdown.defaultPrevented).toBe(true);
    const editor = annotationEditor();
    expect(document.activeElement).toBe(editor);
    editor.value = "Screenshot text";
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector(".afw-inline-text-editor")).toBe(editor);
    expect(editor.value).toBe("Screenshot text");
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    clickButton("Cancel");
    widget.unmount();
  });

  it("commits blur without swallowing the toolbar action", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 30 }));
    const editor = annotationEditor();
    editor.value = "Toolbar commit";
    const draw = buttonWithLabel("Draw");
    draw.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
    draw.focus();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(draw.isConnected).toBe(true);
    draw.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    draw.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(activeTool("Draw")).toBe(true);
    clickButton("Undo");
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect(document.querySelector(".afw-panel")?.textContent).toContain("No annotations");
    widget.unmount();
  });

  it("does not turn double-click pointer jitter into move history", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 30 }));
    let editor = annotationEditor();
    editor.value = "Jitter target";
    editor.blur();

    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 44, clientY: 38 }));
    canvas.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 45, clientY: 38 }));
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 45, clientY: 38 }));
    canvas.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 44, clientY: 39 }));
    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 44, clientY: 39 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Jitter target");
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    clickButton("Undo");
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    expect(document.querySelector(".afw-panel")?.textContent).toContain("No annotations");
    widget.unmount();
  });

  it("cancels text edits and makes committed deletion one undo step", async () => {
    let downloadedBlob: Blob | null = null;
    URL.createObjectURL = (blob: Blob) => {
      if (blob.type === "application/zip") downloadedBlob = blob;
      return "blob:feedback-text-lifecycle";
    };
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 10, top: 20, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 50, clientY: 50 }));
    let editor = annotationEditor();
    editor.value = "Original";
    editor.blur();

    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 50, clientY: 50 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Original");
    editor.value = "Changed";
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Backspace" }));
    expect(document.querySelector(".afw-inline-text-editor")).toBe(editor);
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));

    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 50, clientY: 50 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Original");
    editor.value = " \n ";
    editor.blur();
    clickButton("Undo");
    canvas.dispatchEvent(new MouseEvent("dblclick", { bubbles: true, clientX: 50, clientY: 50 }));
    editor = annotationEditor();
    expect(editor.value).toBe("Original");
    editor.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
    clickButton("Undo");
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 120, clientY: 70 }));
    editor = annotationEditor();
    editor.value = " \n ";
    editor.blur();
    clickButton("Save");
    await waitUntil(() => hasButton("Download screenshot"));
    document.querySelector<HTMLFormElement>("form")?.requestSubmit();
    await downloadExport();

    await waitUntil(() => downloadedBlob?.type === "application/zip");
    const payload = JSON.parse(textFile(await unzip(downloadedBlob!), "feedback.json"));
    expect(payload.screenshot.annotations).toEqual([]);
    widget.unmount();
  });

  it("repositions an active screenshot text editor when the canvas resizes", async () => {
    const widget = await openScreenshotEditor();
    const canvas = screenshotCanvas({ left: 0, top: 0, width: 200, height: 100 });
    clickButton("Text");
    canvas.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 40, clientY: 20 }));
    const editor = annotationEditor();
    expect(editor.style.left).toBe("40px");
    screenshotCanvas({ left: 0, top: 0, width: 100, height: 50 });
    window.dispatchEvent(new Event("resize"));
    expect(editor.style.left).toBe("20px");
    expect(editor.style.top).toBe("10px");
    widget.unmount();
    expect(document.querySelector(".afw-inline-text-editor")).toBeNull();
    expect(document.querySelector(".afw-page-annotation")).toBeNull();
  });
});
