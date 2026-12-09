import { afterEach, expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/index";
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
