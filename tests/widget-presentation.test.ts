import { describe, expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
import { clickButton, feedbackItemCount, hasButton } from "./harness/widget";
import { installRecordingHarness } from "./harness/recording";
import { waitUntil } from "./harness/wait";
import { dispatchPointer } from "./harness/canvas";

describe("widget presentation", () => {
  it("uses the Geist sans typeface for the whole widget", () => {
    const widget = mountFeedbackWidget({ projectKey: "brand-typography" });
    clickButton("Feetbag");

    expect(getComputedStyle(document.querySelector<HTMLElement>(".afw-root")!).fontFamily).toContain("AFW Geist");
    expect(Array.from(document.querySelectorAll("style")).some((style) => style.textContent?.includes("fonts.gstatic.com/s/geist"))).toBe(true);
    expect(Array.from(document.querySelectorAll("style")).some((style) => style.textContent?.includes("JetBrains"))).toBe(false);
    widget.unmount();
  });

  it("defaults to the green gradient brand theme", () => {
    const widget = mountFeedbackWidget({ projectKey: "brand-theme-default" });

    const css = Array.from(document.querySelectorAll("style")).map((style) => style.textContent ?? "").join("");
    expect(css).toContain("--afw-accent:#00a83a");
    const gradient = document.querySelector(".afw-trigger .afw-logo #afw-green-gradient-bg");
    expect(gradient?.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(gradient?.children.length).toBe(4);
    widget.unmount();
  });

  it("switches logo and colour tokens with the theme option", () => {
    const widget = mountFeedbackWidget({ projectKey: "brand-theme-blue", theme: "blue" });

    const css = Array.from(document.querySelectorAll("style")).map((style) => style.textContent ?? "").join("");
    expect(css).toContain("--afw-accent:#2f55f5");
    expect(css).not.toContain("--afw-accent:#00a83a");
    expect(document.querySelector(".afw-trigger .afw-logo #afw-blue-bg")).not.toBeNull();
    widget.unmount();
  });

  it("keeps selected-element fields compact despite host label spacing", () => {
    const hostStyle = document.createElement("style");
    hostStyle.textContent = "label { margin-block: 40px; }";
    document.head.append(hostStyle);
    const target = document.createElement("button");
    target.textContent = "Select me";
    document.body.append(target);
    const widget = mountFeedbackWidget({ projectKey: "compact-element-comment" });

    try {
      clickButton("Feetbag");
      clickButton("Add element");
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      const box = document.querySelector<HTMLElement>(".afw-element-box")!;
      const label = box.querySelector("label")!;
      expect(getComputedStyle(box).display).toBe("grid");
      expect(getComputedStyle(box).gap).toBe("8px");
      expect(getComputedStyle(label).marginTop).toBe("0px");
      expect(getComputedStyle(label).marginBottom).toBe("0px");
    } finally {
      widget.unmount();
      hostStyle.remove();
      target.remove();
    }
  });

  it("shows screenshot capture choices without instructional copy", () => {
    const widget = mountFeedbackWidget({ projectKey: "compact-capture-choices" });
    clickButton("Feetbag");
    clickButton("Add screenshot");

    expect(document.querySelector(".afw-capture-choice")).not.toBeNull();
    expect(document.querySelector(".afw-root")?.textContent).not.toContain("Entire surface captures all of the surface");
    widget.unmount();
  });

  it("toggles screenshot choices and closes them when recording starts", async () => {
    const harness = installRecordingHarness();
    const widget = mountFeedbackWidget({ projectKey: "exclusive-capture-choices" });
    clickButton("Feetbag");

    clickButton("Add screenshot");
    expect(hasButton("Entire selected surface")).toBe(true);
    clickButton("Add recording");
    expect(hasButton("Entire selected surface")).toBe(false);
    await waitUntil(() => hasButton("Stop recording"));
    clickButton("Stop recording");
    await waitUntil(() => feedbackItemCount("recording") === 1);

    clickButton("Add screenshot");
    expect(hasButton("Entire selected surface")).toBe(true);
    clickButton("Add screenshot");
    expect(hasButton("Entire selected surface")).toBe(false);
    widget.unmount();
    harness.restore();
  });

  it("does not leak widget compatibility events to host handlers while preserving local delivery", () => {
    const eventTypes = ["click", "gotpointercapture", "lostpointercapture", "mousemove", "touchmove", "touchcancel"] as const;
    const leaked: string[] = [];
    const local: string[] = [];
    const onHostEvent = (event: Event) => leaked.push(event.type);
    for (const type of eventTypes) document.addEventListener(type, onHostEvent);

    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging" });
    try {
      clickButton("Feetbag");
      clickButton("Add screenshot");
      const trigger = document.querySelector<HTMLButtonElement>(".afw-trigger")!;
      dispatchPointer(trigger, "gotpointercapture", { x: 10, y: 10 }, 1);
      dispatchPointer(trigger, "lostpointercapture", { x: 10, y: 10 }, 1);
      for (const type of ["mousemove", "touchmove", "touchcancel"] as const) {
        trigger.addEventListener(type, () => local.push(type));
        trigger.dispatchEvent(new Event(type, { bubbles: true }));
      }

      expect(leaked).toEqual([]);
      expect(local).toEqual(["mousemove", "touchmove", "touchcancel"]);
    } finally {
      for (const type of eventTypes) document.removeEventListener(type, onHostEvent);
      widget.unmount();
    }
  });

  it("shows the logo trigger under the configured label without parsing markup", () => {
    const widget = mountFeedbackWidget({ projectKey: "guardiola", environment: "staging", triggerLabel: "Send feedback", theme: "green" });
    try {
      const trigger = document.querySelector<HTMLButtonElement>(".afw-trigger")!;
      const logo = trigger.querySelector("svg.afw-logo")!;

      expect(trigger.getAttribute("aria-label")).toBe("Send feedback");
      expect(trigger.textContent).toBe("Send feedback");
      expect(logo.getAttribute("aria-hidden")).toBe("true");
      expect([...logo.children].map((shape) => shape.tagName.toLowerCase())).toEqual(["rect", "path"]);
      expect(logo.querySelectorAll("path[d]").length).toBe(1);
    } finally {
      widget.unmount();
    }
  });

  it("contains no native prompt or confirmation path", async () => {
    const sourceDirectory = new URL("../src/", import.meta.url).pathname;
    const files = [...new Bun.Glob("**/*.ts").scanSync(sourceDirectory)];
    expect(files).toContain("widget/mount.ts");
    for (const file of files) {
      const source = await Bun.file(`${sourceDirectory}${file}`).text();
      expect(source).not.toContain("window.prompt");
      expect(source).not.toContain("window.confirm");
    }
  });
});
