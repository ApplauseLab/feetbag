import { describe, expect, it } from "bun:test";
import { mountFeedbackWidget } from "../src/loader";

describe("live Feetbag loader", () => {
  it("loads the runtime from a manifest and delegates unmount", async () => {
    const runtimeUrl = new URL("./fixtures/feetbag-runtime.mjs", import.meta.url).href;
    const originalFetch = globalThis.fetch;
    Object.assign(globalThis, {
      __feetbagLoadedProjectKey: undefined,
      __feetbagUnmounted: undefined,
      fetch: async () => new Response(JSON.stringify({ version: "0.1.0", runtimeUrl }), {
        headers: { "content-type": "application/json" },
      }),
    });

    const widget = mountFeedbackWidget({ projectKey: "guardiola", manifestUrl: "https://example.test/feetbag.json" });

    await waitUntil(() => globalValue("__feetbagLoadedProjectKey") === "guardiola");
    widget.unmount();

    expect(globalValue("__feetbagUnmounted")).toBe(true);
    Object.assign(globalThis, { fetch: originalFetch });
  });
});

async function waitUntil(predicate: () => boolean) {
  for (let index = 0; index < 20; index += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("Timed out waiting for condition");
}

function globalValue(key: string) {
  return (globalThis as Record<string, unknown>)[key];
}
