import { afterAll, afterEach, beforeEach, expect, it, spyOn } from "bun:test";
import { feetbagRuntimeProtocol } from "../src/index";
import { FeetbagRuntimeIncompatibleError, mountFeedbackWidget } from "../src/loader";

const originalFetch = globalThis.fetch;
const originalCreateObjectURL = URL.createObjectURL;
const originalRevokeObjectURL = URL.revokeObjectURL;
const warn = spyOn(console, "warn").mockImplementation(() => undefined);
const fixture = (name: string) => new URL(`./fixtures/${name}`, import.meta.url).href;
const widgets: Array<{ unmount(): void }> = [];
beforeEach(() => {
  warn.mockClear();
  Object.assign(globalThis, { __feetbagLoadedProjectKey: undefined, __feetbagUnmounted: undefined });
});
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
const loaded = () => (globalThis as Record<string, unknown>).__feetbagLoadedProjectKey;
async function waitUntil(predicate: () => boolean) {
  for (let i = 0; i < 50 && !predicate(); i++) await tick();
  expect(predicate()).toBe(true);
}
function manifestFetch(manifest: object, requested: string[]) {
  return (async (url: RequestInfo | URL) => {
    requested.push(String(url));
    return new Response(JSON.stringify(manifest));
  }) as unknown as typeof fetch;
}

it("the pinned runtime entry declares a protocol this loader supports", async () => {
  expect(feetbagRuntimeProtocol).toBe(1);
  mount({ projectKey: "supported", runtimeUrl: fixture("protocol-1-runtime.mjs") });
  await waitUntil(() => loaded() === "supported");
});

it("mounts legacy runtimes that predate the protocol export as protocol 1", async () => {
  const errors: unknown[] = [];
  mount({ projectKey: "legacy", runtimeUrl: fixture("feetbag-runtime.mjs"), onLoadError: error => errors.push(error) });
  await waitUntil(() => loaded() === "legacy");
  expect(errors).toEqual([]);
});

it("refuses a runtime exporting an unsupported protocol through the load-error path", async () => {
  const runtimeUrl = fixture("future-protocol-runtime.mjs");
  const error = await new Promise<unknown>(resolve => mount({ projectKey: "future", runtimeUrl, onLoadError: resolve }));
  expect(error).toBeInstanceOf(FeetbagRuntimeIncompatibleError);
  expect(error).toMatchObject({ name: "FeetbagRuntimeIncompatibleError", runtimeProtocol: 2, supportedProtocols: [1] });
  expect((error as FeetbagRuntimeIncompatibleError).source).toBe(runtimeUrl);
  expect((error as Error).message).toContain("Feetbag runtime protocol 2 from file: is not supported");
  expect((error as Error).message).toContain("Upgrade @applauselab/feetbag");
  expect(warn).toHaveBeenCalledWith("Feetbag failed to load", error);
  for (let i = 0; i < 5; i++) await tick();
  expect(loaded()).toBeUndefined();
});

it("releases the fetched module URL when the runtime protocol is unsupported", async () => {
  const url = fixture("future-protocol-runtime.mjs");
  const revoked: string[] = [];
  globalThis.fetch = (async () => new Response("// future fixture")) as unknown as typeof fetch;
  URL.createObjectURL = () => url;
  URL.revokeObjectURL = value => { revoked.push(value); };
  const error = await new Promise<unknown>(resolve => mount({ projectKey: "future-fetch", runtimeUrl: "https://example.test/runtime.js", runtimeLoadMode: "fetch", onLoadError: resolve }));
  expect(error).toBeInstanceOf(FeetbagRuntimeIncompatibleError);
  expect(revoked).toEqual([url]);
  expect(loaded()).toBeUndefined();
});

it("refuses an unsupported manifest protocol before requesting the runtime", async () => {
  for (const runtimeLoadMode of ["import", "fetch"] as const) {
    const requested: string[] = [];
    globalThis.fetch = manifestFetch({ channel: "next", version: "sha", runtimeUrl: fixture("future-protocol-runtime.mjs"), protocol: 2 }, requested);
    URL.createObjectURL = () => { throw new Error("must not allocate a module URL"); };
    const error = await new Promise<unknown>(resolve => mount({ projectKey: "manifest", manifestUrl: "https://example.test/channels/next.json", runtimeLoadMode, onLoadError: resolve }));
    expect(error).toBeInstanceOf(FeetbagRuntimeIncompatibleError);
    expect((error as FeetbagRuntimeIncompatibleError).runtimeProtocol).toBe(2);
    expect((error as Error).message).toContain("https://example.test/channels/next.json");
    expect(requested).toEqual(["https://example.test/channels/next.json"]);
    expect(loaded()).toBeUndefined();
  }
});

it("keeps presigned query strings out of the message but exposes the full source", async () => {
  const manifestUrl = "https://cdn.test/channels/next.json?X-Amz-Credential=AKIA&X-Amz-Signature=secret";
  globalThis.fetch = manifestFetch({ version: "sha", runtimeUrl: fixture("future-protocol-runtime.mjs"), protocol: 2 }, []);
  const error = await new Promise<unknown>(resolve => mount({ projectKey: "presigned", manifestUrl, onLoadError: resolve })) as FeetbagRuntimeIncompatibleError;
  expect(error.source).toBe(manifestUrl);
  expect(error.message).toContain("from https://cdn.test/channels/next.json is not supported");
  expect(error.message).not.toContain("X-Amz");
  expect(error.message).not.toContain("secret");
});

it("shows only the scheme of a data: runtime URL and truncates long paths", async () => {
  const runtimeUrl = `data:text/javascript,export const feetbagRuntimeProtocol = 2;//${"x".repeat(2_000_000)}`;
  globalThis.fetch = (async () => new Response("// future fixture")) as unknown as typeof fetch;
  URL.createObjectURL = () => fixture("future-protocol-runtime.mjs");
  URL.revokeObjectURL = () => undefined;
  const error = await new Promise<unknown>(resolve => mount({ projectKey: "data-url", runtimeUrl, runtimeLoadMode: "fetch", onLoadError: resolve })) as FeetbagRuntimeIncompatibleError;
  expect(error.source).toBe(runtimeUrl);
  expect(error.message).toContain("from data: is not supported");
  expect(error.message.length).toBeLessThan(400);

  const long = new FeetbagRuntimeIncompatibleError(2, `https://cdn.test/${"a".repeat(1000)}.js?token=secret`);
  expect(long.message).toContain(`https://cdn.test/${"a".repeat(100)}`);
  expect(long.message).toContain("…");
  expect(long.message.length).toBeLessThan(500);
  expect(long.message).not.toContain("token");
});

it("gives each error a frozen copy of the supported protocols", async () => {
  const load = () => new Promise<unknown>(resolve => mount({ projectKey: "frozen", runtimeUrl: fixture("future-protocol-runtime.mjs"), onLoadError: resolve })) as Promise<FeetbagRuntimeIncompatibleError>;
  const first = await load();
  expect(Object.isFrozen(first.supportedProtocols)).toBe(true);
  expect(() => (first.supportedProtocols as number[]).push(2)).toThrow(TypeError);
  const second = await load();
  expect(second.supportedProtocols).not.toBe(first.supportedProtocols);
  expect(second.supportedProtocols).toEqual([1]);
  expect(loaded()).toBeUndefined();
});

it("treats only a missing export as legacy and names non-number protocols unambiguously", async () => {
  for (const [name, runtimeProtocol, shown] of [["null", null, "protocol null from"], ["string", "1", 'protocol "1" from']] as const) {
    const error = await new Promise<unknown>(resolve => mount({ projectKey: name, runtimeUrl: fixture(`${name}-protocol-runtime.mjs`), onLoadError: resolve }));
    expect(error).toBeInstanceOf(FeetbagRuntimeIncompatibleError);
    expect((error as FeetbagRuntimeIncompatibleError).runtimeProtocol).toBe(runtimeProtocol);
    expect((error as Error).message).toContain(shown);
    expect(loaded()).toBeUndefined();
  }
});

it("mounts through a manifest declaring a supported protocol", async () => {
  const requested: string[] = [];
  globalThis.fetch = manifestFetch({ version: "sha", runtimeUrl: fixture("protocol-1-runtime.mjs"), protocol: 1 }, requested);
  mount({ projectKey: "manifest-v1", manifestUrl: "https://example.test/channels/staging.json" });
  await waitUntil(() => loaded() === "manifest-v1");
});

it("reports a manifest protocol of the wrong type as a manifest error", async () => {
  for (const protocol of ["1", null, [1]]) {
    globalThis.fetch = manifestFetch({ version: "sha", runtimeUrl: fixture("protocol-1-runtime.mjs"), protocol }, []);
    const error = await new Promise<unknown>(resolve => mount({ projectKey: "invalid-protocol", manifestUrl: "https://example.test/manifest", onLoadError: resolve }));
    expect(error).not.toBeInstanceOf(FeetbagRuntimeIncompatibleError);
    expect((error as Error).message).toBe("Feetbag manifest protocol must be a number");
    expect(loaded()).toBeUndefined();
  }
});

it("does not report an incompatible manifest that arrives after unmount", async () => {
  let respond!: (response: Response) => void;
  globalThis.fetch = (() => new Promise<Response>(resolve => { respond = resolve; })) as unknown as typeof fetch;
  const errors: unknown[] = [];
  const widget = mount({ projectKey: "disposed", manifestUrl: "https://example.test/manifest", onLoadError: error => errors.push(error) });
  await tick();
  widget.unmount();
  respond(new Response(JSON.stringify({ version: "sha", runtimeUrl: fixture("future-protocol-runtime.mjs"), protocol: 2 })));
  for (let i = 0; i < 5; i++) await tick();
  expect(errors).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
});

it("does not report an incompatible runtime that resolves after unmount", async () => {
  const errors: unknown[] = [];
  const runtimeUrl = fixture("future-protocol-runtime.mjs");
  mount({ projectKey: "late-future", runtimeUrl, onLoadError: error => errors.push(error) }).unmount();
  await import(runtimeUrl);
  for (let i = 0; i < 5; i++) await tick();
  expect(errors).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
});

// Keep warnings muted only for this file's failure-path tests.
afterAll(() => warn.mockRestore());
