import { afterEach, describe, expect, it } from "bun:test";
import { createScreenshotOperations, type ScreenshotOperations } from "../src/capture/screenshot-operation";
import type { ScreenshotState } from "../src/draft/items";
import type { FeedbackScreenshotCapture, ScreenshotAnnotation } from "../src/types";
import { pageContext } from "../src/page-context";
import { pointerDrag, setCanvasRect } from "./harness/canvas";
import { installScreenshotHarness } from "./harness/screenshot";
import { waitUntil } from "./harness/wait";
import { clickButton } from "./harness/widget";

type Provider = () => Promise<FeedbackScreenshotCapture>;
let operations: ScreenshotOperations | null = null;

afterEach(() => {
  operations?.dispose();
  operations = null;
});

const image = (): FeedbackScreenshotCapture => ({ blob: new Blob(["image"], { type: "image/png" }), width: 400, height: 300, contentType: "image/png" });

function deferredProvider() {
  const requests: Array<{ resolve: (capture: FeedbackScreenshotCapture) => void; reject: (error: unknown) => void }> = [];
  const provider: Provider = () => new Promise((resolve, reject) => { requests.push({ resolve, reject }); });
  return {
    provider,
    get calls() { return requests.length; },
    resolve: (index = requests.length - 1) => requests[index]!.resolve(image()),
    reject: (error: unknown) => requests.at(-1)!.reject(error),
  };
}

function start(options: { provider?: Provider; current?: (id: string) => ScreenshotState | undefined } = {}) {
  const log: string[] = [];
  const captured: Parameters<Parameters<typeof createScreenshotOperations>[0]["onCaptured"]>[0][] = [];
  const edited: Array<{ original: ScreenshotState; blob: Blob; annotations: ScreenshotAnnotation[] }> = [];
  const lookups: string[] = [];
  operations = createScreenshotOperations({
    provider: "provider" in options ? options.provider : async () => image(),
    hide: () => log.push("hide"),
    show: () => log.push("show"),
    current: (id) => {
      lookups.push(id);
      return options.current?.(id);
    },
    onCaptured: (screenshot) => {
      log.push("captured");
      captured.push(screenshot);
    },
    onEdited: (original, blob, annotations) => {
      log.push("edited");
      edited.push({ original, blob, annotations });
    },
    onError: (message) => log.push(`error:${message}`),
    onSettled: () => log.push("settled"),
  });
  return { operations, log, captured, edited, lookups };
}

const editorOpen = () => document.querySelector(".afw-page-annotation") !== null;
const selectionOpen = () => document.querySelector(".afw-selection-overlay") !== null;
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

function drawRectangle() {
  const canvas = document.querySelector<HTMLCanvasElement>(".afw-page-annotation-canvas")!;
  setCanvasRect(canvas, { left: 0, top: 0, width: 400, height: 300 });
  clickButton("Rectangle");
  pointerDrag(canvas, { x: 20, y: 20 }, [{ x: 120, y: 100 }], { x: 120, y: 100 }, 1);
}

function deferComposition() {
  let finish: BlobCallback | undefined;
  HTMLCanvasElement.prototype.toBlob = (callback) => { finish = callback; };
  return { get pending() { return !!finish; }, finish: (blob: Blob) => finish!(blob) };
}

function screenshot(annotations: ScreenshotAnnotation[] = []): ScreenshotState {
  return {
    id: "screenshot-1", blob: new Blob(["rendered"]), originalBlob: new Blob(["original"]), url: "blob:screenshot-1",
    width: 400, height: 300, contentType: "image/png", captureMode: "full", annotations, notes: [], page: pageContext(),
  };
}

describe("screenshot operations", () => {
  it("hides the surface, snapshots the capture page, and commits once before reopening", async () => {
    const run = start();
    const page = pageContext();

    expect(run.operations.capture("full")).toBe(true);
    expect(run.log).toEqual(["error:null", "hide"]);
    window.history.pushState(null, "", "/moved-during-capture");
    expect(pageContext().pathname).toBe("/moved-during-capture");
    try {
      await waitUntil(editorOpen);
      clickButton("Save");
      await waitUntil(() => run.log.includes("settled"));
    } finally {
      window.history.replaceState(null, "", page.route);
    }

    expect(run.log).toEqual(["error:null", "hide", "captured", "show", "settled"]);
    expect(run.captured[0]).toMatchObject({ width: 400, height: 300, captureMode: "full", annotations: [], notes: [], contentType: "image/png" });
    expect(run.captured[0]!.page).toEqual(page);
    expect(editorOpen()).toBe(false);
  });

  it("ignores capture or edit requests while an operation owns the surface", async () => {
    const provider = deferredProvider();
    const run = start({ provider: provider.provider });

    expect(run.operations.capture("full")).toBe(true);
    expect(run.operations.capture("selection")).toBe(false);
    expect(run.operations.edit(screenshot())).toBe(false);
    await waitUntil(() => provider.calls === 1);
    expect(run.log).toEqual(["error:null", "hide"]);

    provider.resolve();
    await waitUntil(editorOpen);
    clickButton("Cancel");
    await waitUntil(() => run.log.includes("settled"));
    expect(run.operations.capture("full")).toBe(true);
    expect(provider.calls).toBe(1);
  });

  for (const end of ["cancel", "dispose"] as const) {
    it(`discards a provider result arriving after ${end}`, async () => {
      const provider = deferredProvider();
      const run = start({ provider: provider.provider });
      run.operations.capture("full");
      await waitUntil(() => provider.calls === 1);

      run.operations[end]();
      expect(run.log).toEqual(["error:null", "hide", "show"]);
      provider.resolve();
      await flush();

      expect(run.log).toEqual(["error:null", "hide", "show"]);
      expect(editorOpen()).toBe(false);
      expect(run.operations.capture("full")).toBe(end === "cancel");
    });
  }

  it("removes area selection on abort without committing or reopening", async () => {
    const run = start();
    run.operations.capture("selection");
    await waitUntil(selectionOpen);

    run.operations.cancel();
    await flush();

    expect(selectionOpen()).toBe(false);
    expect(run.log).toEqual(["error:null", "hide", "show"]);
    expect(run.captured).toEqual([]);
  });

  it("removes the annotation editor on abort without committing or reopening", async () => {
    const run = start();
    run.operations.capture("full");
    await waitUntil(editorOpen);

    run.operations.cancel();
    await flush();

    expect(editorOpen()).toBe(false);
    expect(run.log).toEqual(["error:null", "hide", "show"]);
    expect(run.operations.capture("full")).toBe(true);
  });

  it("discards capture composition that finishes after cancellation", async () => {
    const run = start();
    run.operations.capture("full");
    await waitUntil(editorOpen);
    const composition = deferComposition();
    drawRectangle();
    clickButton("Save");
    await waitUntil(() => composition.pending);

    run.operations.cancel();
    composition.finish(new Blob(["late"], { type: "image/png" }));
    await flush();

    expect(run.log).toEqual(["error:null", "hide", "show"]);
    expect(run.captured).toEqual([]);
  });

  it("discards edit composition that finishes after disposal", async () => {
    const original = screenshot();
    const run = start({ current: () => original });
    expect(run.operations.edit(original)).toBe(true);
    await waitUntil(editorOpen);
    const composition = deferComposition();
    drawRectangle();
    clickButton("Save");
    await waitUntil(() => composition.pending);

    run.operations.dispose();
    composition.finish(new Blob(["late"], { type: "image/png" }));
    await flush();

    expect(run.log).toEqual(["hide", "show"]);
    expect(run.edited).toEqual([]);
  });

  it("does not let an obsolete operation reopen the surface of a newer one", async () => {
    const provider = deferredProvider();
    const run = start({ provider: provider.provider });
    run.operations.capture("full");
    await waitUntil(() => provider.calls === 1);
    run.operations.cancel();
    run.operations.capture("full");
    await waitUntil(() => provider.calls === 2);

    provider.resolve(0);
    await flush();
    expect(run.log).toEqual(["error:null", "hide", "show", "error:null", "hide"]);
    expect(run.operations.capture("full")).toBe(false);

    provider.resolve();
    await waitUntil(editorOpen);
    clickButton("Save");
    await waitUntil(() => run.log.includes("settled"));
    expect(run.log.slice(5)).toEqual(["captured", "show", "settled"]);
  });

  it("commits nothing when an edit leaves annotations unchanged", async () => {
    const annotations: ScreenshotAnnotation[] = [{ id: "rectangle-1", kind: "rectangle", x: 10, y: 10, width: 50, height: 40 }];
    const run = start({ current: () => screenshot(annotations) });
    run.operations.edit(screenshot(annotations));
    await waitUntil(editorOpen);

    clickButton("Save");
    await waitUntil(() => run.log.includes("settled"));

    expect(run.log).toEqual(["hide", "show", "settled"]);
    expect(run.lookups).toEqual([]);
  });

  it("replaces the screenshot state that is current when annotation finishes", async () => {
    const current = screenshot();
    const run = start({ current: () => current });
    run.operations.edit(screenshot());
    await waitUntil(editorOpen);

    drawRectangle();
    clickButton("Save");
    await waitUntil(() => run.log.includes("settled"));

    expect(run.log).toEqual(["hide", "edited", "show", "settled"]);
    expect(run.lookups).toEqual(["screenshot-1"]);
    expect(run.edited[0]!.original).toBe(current);
    expect(run.edited[0]!.annotations).toHaveLength(1);
    expect(await run.edited[0]!.blob.text()).toBe("composed-png");
  });

  it("skips composition when the edited screenshot was removed during annotation", async () => {
    const run = start({ current: () => undefined });
    run.operations.edit(screenshot());
    await waitUntil(editorOpen);
    let composed = false;
    HTMLCanvasElement.prototype.toBlob = () => { composed = true; };

    drawRectangle();
    clickButton("Save");
    await waitUntil(() => run.log.includes("settled"));

    expect(composed).toBe(false);
    expect(run.log).toEqual(["hide", "show", "settled"]);
  });

  it("surfaces provider rejection messages and restores the surface", async () => {
    const provider = deferredProvider();
    const run = start({ provider: provider.provider });
    run.operations.capture("full");
    await waitUntil(() => provider.calls === 1);
    provider.reject(new Error("Provider failed"));
    await waitUntil(() => run.log.includes("settled"));
    expect(run.log).toEqual(["error:null", "hide", "error:Provider failed", "show", "settled"]);

    run.operations.capture("full");
    await waitUntil(() => provider.calls === 2);
    provider.reject("not an error");
    await waitUntil(() => run.log.filter((entry) => entry === "settled").length === 2);
    expect(run.log.slice(5)).toEqual(["error:null", "hide", "error:Screenshot capture failed. Try sharing the screen again.", "show", "settled"]);
  });

  it("does not surface a rejection that follows cancellation", async () => {
    const provider = deferredProvider();
    const run = start({ provider: provider.provider });
    run.operations.capture("full");
    await waitUntil(() => provider.calls === 1);

    run.operations.cancel();
    provider.reject(new DOMException("Screenshot capture was cancelled", "AbortError"));
    await flush();

    expect(run.log).toEqual(["error:null", "hide", "show"]);
  });

  it("releases its shared screen capture on dispose", async () => {
    const harness = installScreenshotHarness(() => Promise.resolve(harness.stream as unknown as MediaStream));
    try {
      const run = start({ provider: undefined });
      run.operations.capture("full");
      await waitUntil(editorOpen);
      clickButton("Cancel");
      await waitUntil(() => run.log.includes("settled"));
      expect(harness.displayCalls).toBe(1);
      expect(harness.track.stopCalls).toBe(0);

      run.operations.dispose();
      expect(harness.track.stopCalls).toBe(1);
      expect(run.operations.capture("full")).toBe(false);
    } finally {
      harness.restore();
    }
  });
});
