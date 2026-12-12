import { afterEach, expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
import { createFeedbackExport } from "../src/export/package";
import { feedbackExportActions } from "../src/widget/share";
import { clickButton, hasButton, setValue } from "./harness/widget";
import { waitUntil } from "./harness/wait";
import { textFile, unzip } from "./harness/export";

const descriptors = ["share", "canShare"].map((key) => [key, Object.getOwnPropertyDescriptor(navigator, key)] as const);
afterEach(() => {
  for (const [key, descriptor] of descriptors) {
    if (descriptor) Object.defineProperty(navigator, key, descriptor);
    else Reflect.deleteProperty(navigator, key);
  }
});

function mock(key: string, value: unknown) {
  Object.defineProperty(navigator, key, { configurable: true, value });
}

async function ready() {
  await waitUntil(() => document.querySelector('[aria-label="Download or share feedback"]')?.getAttribute("aria-busy") === "false");
}

function openShare() {
  const target = document.createElement("button");
  target.textContent = "Checkout";
  document.body.append(target);
  const widget = mountFeedbackWidget({ projectKey: "share-test" });
  clickButton("Feetbag");
  expect(hasButton("More options")).toBe(true);
  clickButton("Add element");
  target.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  setValue("#feedback-element-comment", "Checkout does not work");
  clickButton("Add comment");
  clickButton("Export 1 item");
  return widget;
}

it("shares a text report rather than a blocked ZIP, supports cancellation and retry", async () => {
  const calls: ShareData[] = [];
  mock("canShare", () => true);
  mock("share", async (data: ShareData) => {
    calls.push(data);
    if (calls.length === 1) throw new DOMException("Cancelled", "AbortError");
  });
  const widget = openShare();
  await ready();
  expect(hasButton("Export 1 item")).toBe(false);
  expect(document.querySelector('[aria-label="Download or share feedback"]')?.querySelectorAll("button").length).toBe(2);
  expect(calls).toHaveLength(0);
  clickButton("Share");
  await waitUntil(() => document.body.textContent!.includes("Sharing cancelled"));
  clickButton("Share");
  await waitUntil(() => hasButton("Export 1 item"));
  const report = calls[1]!.files![0]!;
  expect(report.type.split(";")[0]).toBe("text/plain");
  expect(report.name).toMatch(/^feetbag-.*\.txt$/);
  expect(await report.text()).toContain("Checkout does not work");
  expect(await report.text()).toContain('"schemaVersion": 1');
  expect(hasButton("Export 1 item")).toBe(true);
  widget.unmount();
});

it("keeps Download available and disables unsupported Share without an extra panel", async () => {
  mock("canShare", () => false);
  mock("share", async () => { throw new Error("must not share"); });
  const widget = openShare();
  await ready();
  expect([...document.querySelectorAll<HTMLButtonElement>("button")].find((button) => button.textContent === "Share")?.disabled).toBe(true);
  expect(document.querySelector('[aria-label="Feedback summary"]')).toBeNull();
  expect(hasButton("Copy feedback summary")).toBe(false);
  expect(hasButton("Close sharing")).toBe(false);
  clickButton("More options");
  expect(document.querySelector('a[href="https://feetbag.applauselab.ai/docs/reviewing/"]') !== null).toBe(true);
  expect(document.body.textContent).toContain("Feetbag v0.1.0");
  clickButton("More options");
  let download: Blob | undefined;
  URL.createObjectURL = (blob: Blob) => { download = blob; return "blob:share-test"; };
  clickButton("Download");
  expect(JSON.parse(textFile(await unzip(download!), "feedback.json")).elementComments).toHaveLength(1);
  expect(hasButton("Export 1 item")).toBe(true);
  widget.unmount();
});

it("keeps fallback actions available after a native share failure", async () => {
  mock("canShare", () => true);
  mock("share", async () => { throw new Error("Denied"); });
  const widget = openShare();
  await ready();
  clickButton("Share");
  await waitUntil(() => document.body.textContent!.includes("Could not share"));
  expect(hasButton("Download")).toBe(true);
  expect(hasButton("Share")).toBe(true);
  widget.unmount();
});

it("downloads the complete ZIP when Chrome denies native sharing despite canShare", async () => {
  mock("canShare", () => true);
  mock("share", async () => { throw new DOMException("Permission denied", "NotAllowedError"); });
  let download: Blob | undefined;
  URL.createObjectURL = (blob: Blob) => { download = blob; return "blob:denied-share"; };
  const widget = openShare();
  await ready();
  clickButton("Share");
  await waitUntil(() => !!download);
  expect(JSON.parse(textFile(await unzip(download!), "feedback.json")).elementComments).toHaveLength(1);
  expect(hasButton("Export 1 item")).toBe(true);
  widget.unmount();
});

function failedActions(blob: Blob) {
  const snapshot = createFeedbackExport({ screenshots: [], recordings: [], elementComments: [], selectedElement: null, activeScreenshotId: null }, {
    projectKey: "share-test", environment: "test", reviewSessionId: "review", release: null,
    url: "https://example.test/", path: "/", createdAt: "2026-01-01T00:00:00.000Z",
    page: { title: "", origin: "https://example.test", route: "/", pathname: "/", search: "", hash: "", referrer: "" },
    browser: { userAgent: "test", language: "en", viewport: { width: 1, height: 1 }, screen: { width: 1, height: 1 }, timezone: "UTC" },
  });
  let done = 0;
  const actions = feedbackExportActions({ ...snapshot, files: [...snapshot.files, { path: "recordings/item.webm", blob }] }, () => { done += 1; }, () => {});
  document.body.append(actions);
  return { actions, done: () => done };
}

it("explains how to recover when feedback exceeds ZIP limits", async () => {
  // A Blob-like stub reports a 4 GiB size without allocating it.
  const huge = { size: 2 ** 32, type: "video/webm", arrayBuffer: () => { throw new Error("must not read"); } } as unknown as Blob;
  const { actions } = failedActions(huge);
  await ready();
  expect(actions.textContent).toContain("Feedback is too large for one ZIP. Press Escape, then remove large items or download them individually.");
  expect(actions.textContent).not.toContain("Could not prepare feedback");
  expect([...actions.querySelectorAll("button")].every((button) => button.disabled)).toBe(true);
  actions.remove();
});

it("can be dismissed with Escape from the keyboard after any preparation failure", async () => {
  const unreadable = { size: 4, type: "video/webm", arrayBuffer: async () => { throw new Error("read failed"); } } as unknown as Blob;
  const huge = { size: 2 ** 32, type: "video/webm" } as unknown as Blob;
  for (const [blob, message] of [[unreadable, "Could not prepare feedback"], [huge, "too large for one ZIP"]] as const) {
    const { actions, done } = failedActions(blob);
    await ready();
    expect(actions.textContent).toContain(message);
    expect(document.activeElement).toBe(actions);
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(done()).toBe(1);
    actions.remove();
  }
});
