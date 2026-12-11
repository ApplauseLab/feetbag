import { afterAll, afterEach, expect, it, spyOn } from "bun:test";
import { mountFeedbackWidget } from "../src/loader";

const originalFetch = globalThis.fetch;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const warn = spyOn(console, "warn").mockImplementation(() => undefined);
const widgets: Array<{ unmount(): void }> = [];
afterEach(() => {
  widgets.splice(0).forEach(widget => widget.unmount());
  globalThis.fetch = originalFetch;
  URL.createObjectURL = originalCreateObjectURL;
  URL.revokeObjectURL = originalRevokeObjectURL;
});

function mount(config: Parameters<typeof mountFeedbackWidget>[0]) {
  const widget = mountFeedbackWidget(config);
  widgets.push(widget);
  return widget;
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

it("does no work when disabled", async () => {
  let fetches = 0;
  globalThis.fetch = (async () => { fetches++; throw new Error("must not fetch"); }) as unknown as typeof fetch;
  const errors: unknown[] = [];
  mount({ projectKey: "disabled", enabled: false, onLoadError: error => errors.push(error) }).unmount();
  await tick();
  expect(fetches).toBe(0);
  expect(errors).toEqual([]);
});

it("reports missing hosting configuration without making a network request", async () => {
  let fetches = 0;
  globalThis.fetch = (async () => { fetches++; throw new Error("must not fetch"); }) as unknown as typeof fetch;
  for (const manifestUrl of [undefined, "", "  "]) {
    const error = await new Promise<unknown>(resolve => mount({ projectKey: "unconfigured", manifestUrl, onLoadError: resolve }));
    expect((error as Error).message).toContain("requires manifestUrl or runtimeUrl");
  }
  expect(fetches).toBe(0);
});

it("aborts a pending manifest on unmount without reporting an error", async () => {
  let signal: AbortSignal | undefined;
  globalThis.fetch = ((_url, init) => { signal = init?.signal ?? undefined; return new Promise(() => {}); }) as typeof fetch;
  const errors: unknown[] = [];
  const widget = mount({ projectKey: "disposed", manifestUrl: "https://example.test/manifest", onLoadError: error => errors.push(error) });
  widget.unmount();
  await tick();
  expect(signal?.aborted).toBe(true);
  expect(errors).toEqual([]);
});

it("applies the timeout to runtime fetching even when a caller signal is supplied", async () => {
  const caller = new AbortController();
  let signal: AbortSignal | undefined;
  globalThis.fetch = ((_url, init) => { signal = init?.signal ?? undefined; return new Promise(() => {}); }) as typeof fetch;
  const error = await new Promise<unknown>(resolve => mount({
    projectKey: "timeout", runtimeUrl: "https://example.test/runtime.js", runtimeLoadMode: "fetch",
    runtimeRequestInit: { signal: caller.signal }, loadTimeoutMs: 5, onLoadError: resolve,
  }));
  expect(signal?.aborted).toBe(true);
  expect(caller.signal.aborted).toBe(false);
  expect((error as DOMException).name).toBe("TimeoutError");
});

it("honors caller cancellation without letting its signal mask unmount", async () => {
  const caller = new AbortController();
  globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  const pending = new Promise<unknown>(resolve => mount({ projectKey: "caller", manifestUrl: "https://example.test/manifest", manifestRequestInit: { signal: caller.signal }, onLoadError: resolve }));
  caller.abort(new DOMException("Caller cancelled", "AbortError"));
  expect((await pending as DOMException).message).toBe("Caller cancelled");
});

it("never allocates an import URL when a response body finishes after unmount", async () => {
  let finish!: (value: string) => void;
  let reading = false;
  globalThis.fetch = (async () => ({ ok: true, text: () => { reading = true; return new Promise<string>(resolve => { finish = resolve; }); } })) as unknown as typeof fetch;
  const urls: Blob[] = [];
  URL.createObjectURL = blob => { urls.push(blob as Blob); return "blob:late"; };
  const widget = mount({ projectKey: "late-body", runtimeUrl: "https://example.test/runtime.js", runtimeLoadMode: "fetch" });
  while (!reading) await tick();
  widget.unmount();
  finish("export const ignored = true;");
  await tick();
  expect(urls).toEqual([]);
});

it("releases the fetched module URL after a successful import and delegates unmount once", async () => {
  const url = new URL("./fixtures/feetbag-runtime.mjs", import.meta.url).href;
  const revoked: string[] = [];
  Object.assign(globalThis, { __feetbagLoadedProjectKey: undefined, __feetbagUnmounted: undefined });
  globalThis.fetch = (async () => new Response("// fixture import")) as unknown as typeof fetch;
  URL.createObjectURL = () => url;
  URL.revokeObjectURL = value => { revoked.push(value); };
  const widget = mount({ projectKey: "fetch-success", runtimeUrl: "https://example.test/runtime.js", runtimeLoadMode: "fetch" });
  for (let i = 0; i < 50 && !revoked.length; i++) await tick();
  expect(revoked).toEqual([url]);
  expect((globalThis as Record<string, unknown>).__feetbagLoadedProjectKey).toBe("fetch-success");
  widget.unmount();
  widget.unmount();
  expect((globalThis as Record<string, unknown>).__feetbagUnmounted).toBe(true);
});

it("releases the fetched module URL when the module interface is invalid", async () => {
  const url = new URL("./fixtures/invalid-runtime.mjs", import.meta.url).href;
  const revoked: string[] = [];
  globalThis.fetch = (async () => new Response("// invalid fixture")) as unknown as typeof fetch;
  URL.createObjectURL = () => url;
  URL.revokeObjectURL = value => { revoked.push(value); };
  const error = await new Promise<unknown>(resolve => mount({ projectKey: "invalid", runtimeUrl: "https://example.test/runtime.js", runtimeLoadMode: "fetch", onLoadError: resolve }));
  expect((error as Error).message).toContain("missing mountFeedbackWidget");
  expect(revoked).toEqual([url]);
});

it("does not leak a module URL when caller cancellation races with body completion", async () => {
  const caller = new AbortController();
  const created: string[] = [];
  const revoked: string[] = [];
  globalThis.fetch = (async () => ({ ok: true, text: async () => {
    // Let the response continuation run, then cancel before its result is delivered.
    queueMicrotask(() => queueMicrotask(() => caller.abort()));
    return "export const ignored = true;";
  } })) as unknown as typeof fetch;
  URL.createObjectURL = () => { created.push("blob:race"); return "blob:race"; };
  URL.revokeObjectURL = url => { revoked.push(url); };
  mount({ projectKey: "race", runtimeUrl: "https://example.test/runtime.js", runtimeLoadMode: "fetch", runtimeRequestInit: { signal: caller.signal } });
  await tick();
  expect(revoked).toEqual(created);
});

// Keep warnings muted only for this file's failure-path tests.
afterAll(() => warn.mockRestore());
