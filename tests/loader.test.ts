import { describe, expect, it, spyOn } from "bun:test";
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

  it("reports non-OK and invalid manifests without mounting", async () => {
    const originalFetch = globalThis.fetch;
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      for (const response of [
        new Response("", { status: 503 }),
        new Response("not json"),
        new Response(JSON.stringify({ runtimeUrl: "https://example.test/runtime.mjs" })),
      ]) {
        let error: unknown;
        Object.assign(globalThis, { fetch: async () => response });
        const widget = mountFeedbackWidget({ projectKey: "test", manifestUrl: "https://example.test/manifest", onLoadError: (value) => { error = value; } });
        await waitUntil(() => error !== undefined);
        expect(error).toBeInstanceOf(Error);
        widget.unmount();
      }
    } finally {
      Object.assign(globalThis, { fetch: originalFetch });
      warn.mockRestore();
    }
  });

  it("aborts a stalled manifest request and reports its load error", async () => {
    const originalFetch = globalThis.fetch;
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      let error: unknown;
      Object.assign(globalThis, { fetch: (_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
      }) });
      mountFeedbackWidget({ projectKey: "test", manifestUrl: "https://example.test/manifest", loadTimeoutMs: 1, onLoadError: (value) => { error = value; } });
      await waitUntil(() => error !== undefined);
      expect(error).toBeInstanceOf(DOMException);
    } finally {
      Object.assign(globalThis, { fetch: originalFetch });
      warn.mockRestore();
    }
  });

  it("uses a directly supplied runtime URL without fetching a manifest", async () => {
    const originalFetch = globalThis.fetch;
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      let fetches = 0;
      Object.assign(globalThis, { fetch: async () => { fetches += 1; throw new Error("unexpected fetch"); }, __feetbagLoadedProjectKey: undefined });
      const widget = mountFeedbackWidget({ runtimeUrl: new URL("./fixtures/feetbag-runtime.mjs", import.meta.url).href, projectKey: "direct" });
      await waitUntil(() => globalValue("__feetbagLoadedProjectKey") === "direct");
      expect(fetches).toBe(0);
      widget.unmount();
    } finally {
      Object.assign(globalThis, { fetch: originalFetch });
      warn.mockRestore();
    }
  });

  it("passes runtimeRequestInit in fetch mode and reports a non-OK response", async () => {
    const originalFetch = globalThis.fetch;
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      let received: RequestInit | undefined;
      let error: unknown;
      Object.assign(globalThis, { fetch: async (_url: RequestInfo | URL, init?: RequestInit) => {
        received = init;
        return new Response("missing", { status: 404 });
      } });
      mountFeedbackWidget({ projectKey: "fetch-mode", runtimeUrl: "https://example.test/runtime.js", runtimeLoadMode: "fetch", runtimeRequestInit: { headers: { authorization: "token" } }, onLoadError: (value) => { error = value; } });
      await waitUntil(() => error !== undefined);
      expect(received?.headers).toEqual({ authorization: "token" });
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toContain("runtime request failed: 404");
    } finally {
      Object.assign(globalThis, { fetch: originalFetch });
      warn.mockRestore();
    }
  });

  it("reports runtimes that do not export mountFeedbackWidget", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      let error: unknown;
      mountFeedbackWidget({ projectKey: "invalid-runtime", runtimeUrl: new URL("./fixtures/invalid-runtime.mjs", import.meta.url).href, onLoadError: (value) => { error = value; } });
      await waitUntil(() => error !== undefined);
      expect((error as Error).message).toContain("missing mountFeedbackWidget");
    } finally {
      warn.mockRestore();
    }
  });

  it("does not mount a runtime that resolves after the owner unmounts", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      Object.assign(globalThis, { __feetbagUnmounted: undefined, __feetbagLoadedProjectKey: undefined });
      const runtimeUrl = new URL("./fixtures/feetbag-runtime.mjs", import.meta.url).href;
      const widget = mountFeedbackWidget({ projectKey: "late-runtime", runtimeUrl });
      widget.unmount();
      await import(runtimeUrl);
      for (let index = 0; index < 5; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
      expect(globalValue("__feetbagUnmounted")).toBeUndefined();
      expect(globalValue("__feetbagLoadedProjectKey")).toBeUndefined();
    } finally {
      warn.mockRestore();
    }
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
