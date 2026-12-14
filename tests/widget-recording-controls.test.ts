import { describe, expect, it } from "bun:test";
import { dispatchPointer, installIntervalHarness, setElementRect } from "./harness/canvas";
import { installRecordingHarness } from "./harness/recording";
import { buttonLabel, buttonLabels, buttonWithLabel, clickButton, hasButton, openRecording } from "./harness/widget";
import { mountFeedbackWidget } from "../src/index";
import { waitUntil } from "./harness/wait";

describe("widget recording controls", () => {
  it("keeps recording controls stable across timer ticks", async () => {
    const intervals = installIntervalHarness();
    const harness = installRecordingHarness({ microphone: true });
    const widget = await openRecording();
    const microphone = buttonWithLabel("Mic on");
    microphone.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 221 }));
    intervals.tick();
    expect(microphone.isConnected).toBe(true);
    expect(buttonWithLabel("Mic on")).toBe(microphone);
    microphone.click();
    expect(buttonLabels()).toContain("Mic muted");
    widget.unmount();
    harness.restore();
    intervals.restore();
  });

  it("hides the Feetbag root only while the recording overlay owns the controls", async () => {
    const harness = installRecordingHarness({ deferStop: true });
    const widget = mountFeedbackWidget({ projectKey: "recording-root-lifecycle" });
    clickButton("Feetbag");
    clickButton("Add recording");
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    await waitUntil(() => hasButton("Stop recording"));
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("none");

    clickButton("Stop recording");
    expect(document.querySelector<HTMLElement>(".afw-root")?.style.display).toBe("");
    expect(document.querySelector(".afw-recording-annotation")).toBeNull();
    expect(buttonWithLabel("Finishing recording").disabled).toBe(true);
    widget.unmount();
    harness.restore();
  });

  it("wraps every recording control within the top layer at 390px", async () => {
    const harness = installRecordingHarness({ microphone: true });
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 390 });
    const widget = await openRecording();
    const overlay = document.querySelector<HTMLElement>(".afw-recording-annotation")!;
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
    const toolbarLabels = Array.from(toolbar.querySelectorAll("button")).map(buttonLabel);

    expect(getComputedStyle(overlay).zIndex).toBe("2147483647");
    expect(getComputedStyle(toolbar).width).toBe("calc(390px - 16px)");
    expect(getComputedStyle(toolbar).maxWidth).toBe("calc(390px - 16px)");
    expect(getComputedStyle(toolbar).bottom).toBe("18px");
    expect(getComputedStyle(toolbar).maxHeight).toBe("calc(100dvh - 16px - env(safe-area-inset-top) - env(safe-area-inset-bottom))");
    const widgetStyles = Array.from(document.querySelectorAll("style")).map((style) => style.textContent).join("\n");
    expect(widgetStyles).toContain("bottom:calc(8px + env(safe-area-inset-bottom))");
    expect(widgetStyles).toContain("max-height:calc(100dvh - 16px - env(safe-area-inset-top) - env(safe-area-inset-bottom))");
    expect(getComputedStyle(toolbar).flexWrap).toBe("wrap");
    expect(getComputedStyle(toolbar).overflow).toBe("auto");
    expect(toolbarLabels).toEqual([
      "Move recording toolbar",
      "Navigate",
      "Select",
      "Draw",
      "Circle",
      "Rectangle",
      "Arrow",
      "Text",
      "Undo",
      "Keyboard shortcuts",
      "Mic on",
      "Stop recording",
    ]);
    expect(Array.from(toolbar.querySelectorAll<HTMLElement>("button")).every((control) => {
      const style = getComputedStyle(control);
      return style.minWidth === "44px" && style.minHeight === "44px";
    })).toBe(true);
    const stop = toolbar.querySelector<HTMLButtonElement>(".afw-recording-stop");
    expect(stop).not.toBeNull();
    expect(getComputedStyle(stop!).display).not.toBe("none");
    const visibleText = (control: Element) => Array.from(control.childNodes)
      .filter((child) => !(child instanceof HTMLElement && child.classList.contains("afw-sr-only")))
      .map((child) => child.textContent ?? "")
      .join("")
      .trim();
    const iconName = (label: string) => buttonWithLabel(label).querySelector("svg")?.getAttribute("data-lucide");
    expect(visibleText(stop!)).toBe("");
    expect(stop!.querySelector("svg")?.getAttribute("data-lucide")).toBe("square");
    const handle = toolbar.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    expect(visibleText(handle)).toBe("");
    expect(handle.querySelector("svg")?.getAttribute("data-lucide")).toBe("move");
    expect(iconName("Navigate")).toBe("pointer");
    expect(iconName("Select")).toBe("mouse-pointer-2");
    expect(toolbar.querySelector(".afw-recording-timer")?.textContent).toBe("0:00");
    widget.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    harness.restore();
  });

  it("re-clamps a dragged recording toolbar after viewport shrink while leaving the default placement alone", async () => {
    const harness = installRecordingHarness();
    const originalWidth = window.innerWidth;
    const originalHeight = window.innerHeight;
    const widget = await openRecording();
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
    const handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    const toolbarStyle = getComputedStyle(toolbar);
    expect(toolbarStyle.flexWrap).toBe("wrap");
    expect(toolbarStyle.justifyContent).toBe("center");
    expect(toolbarStyle.boxSizing).toBe("border-box");
    expect(toolbarStyle.maxWidth).toBe(`calc(${originalWidth}px - 16px)`);
    expect(toolbarStyle.maxHeight).toBe(`calc(${originalHeight}px - 16px)`);
    expect(toolbarStyle.overflow).toBe("auto");
    setElementRect(toolbar, { left: 300, top: 200, width: 300, height: 60 });
    window.dispatchEvent(new Event("resize"));
    expect(toolbar.style.left).toBe("");
    expect(toolbar.style.top).toBe("");

    dispatchPointer(handle, "pointerdown", { x: 320, y: 220 }, 231);
    dispatchPointer(handle, "pointermove", { x: 900, y: 700 }, 231);
    dispatchPointer(handle, "pointerup", { x: 900, y: 700 }, 231);
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 400 });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 300 });
    window.dispatchEvent(new Event("resize"));
    expect(toolbar.style.left).toBe("92px");
    expect(toolbar.style.top).toBe("232px");
    widget.unmount();
    Object.defineProperty(window, "innerWidth", { configurable: true, value: originalWidth });
    Object.defineProperty(window, "innerHeight", { configurable: true, value: originalHeight });
    harness.restore();
  });

  it("owns recording toolbar drags by pointer and cleans up cancellation and lost capture", async () => {
    const harness = installRecordingHarness();
    const widget = await openRecording();
    const toolbar = document.querySelector<HTMLElement>(".afw-recording-annotation-toolbar")!;
    let handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    setElementRect(toolbar, { left: 100, top: 100, width: 300, height: 60 });
    dispatchPointer(handle, "pointerdown", { x: 120, y: 120 }, 341);
    dispatchPointer(handle, "pointerdown", { x: 220, y: 220 }, 342);
    dispatchPointer(handle, "pointermove", { x: 500, y: 500 }, 342);
    expect(toolbar.style.left).toBe("");
    dispatchPointer(handle, "pointermove", { x: 300, y: 280 }, 341);
    expect(toolbar.style.left).toBe("280px");
    dispatchPointer(handle, "pointerup", { x: 500, y: 500 }, 342);
    dispatchPointer(handle, "pointermove", { x: 340, y: 320 }, 341);
    expect(toolbar.style.left).toBe("320px");
    dispatchPointer(handle, "pointercancel", { x: 340, y: 320 }, 341);
    dispatchPointer(handle, "pointermove", { x: 400, y: 380 }, 341);
    expect(toolbar.style.left).toBe("320px");

    handle = document.querySelector<HTMLButtonElement>(".afw-recording-toolbar-handle")!;
    setElementRect(toolbar, { left: 320, top: 300, width: 300, height: 60 });
    dispatchPointer(handle, "pointerdown", { x: 340, y: 320 }, 343);
    dispatchPointer(handle, "lostpointercapture", { x: 340, y: 320 }, 343);
    dispatchPointer(handle, "pointermove", { x: 500, y: 500 }, 343);
    expect(toolbar.style.left).toBe("320px");
    widget.unmount();
    harness.restore();
  });
});
