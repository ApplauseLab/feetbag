import { expect, test, type Page } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Installed loaders are not updated by runtime promotion, so every frozen published
// loader must keep mounting the candidate runtime this build would publish.
const frozenDirectory = fileURLToPath(new URL("../tests/fixtures/loaders/", import.meta.url));
const frozenFiles = readdirSync(frozenDirectory).filter(file => file.endsWith(".js")).sort();
// A moved or renamed fixture must fail collection rather than silently test only the current loader.
const missingFrozen = ["loader-14e72bc.js", "loader-3cd5fa5.js"].filter(file => !frozenFiles.includes(file));
if (missingFrozen.length) throw new Error(`Frozen loader fixtures missing from ${frozenDirectory}: ${missingFrozen.join(", ")}`);
const loaders = [
  ...frozenFiles.map(file => ({ name: file, url: `/frozen-loaders/${file}` })),
  { name: "current loader", url: "/dist/index.js" },
];
const candidateRuntime = "/dist/runtime/index.js";

test.beforeEach(async ({ page }) => {
  await page.route("**/loader-probe", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Loader compatibility probe</title>" }));
  await page.route("**/frozen-loaders/*.js", route => route.fulfill({
    contentType: "text/javascript", path: `${frozenDirectory}${new URL(route.request().url()).pathname.split("/").pop()}`,
  }));
  await page.goto("/loader-probe");
});

async function mountThrough(page: Page, loaderUrl: string, config: Record<string, unknown>) {
  await page.evaluate(`(async () => {
    window.loadErrors = [];
    const { mountFeedbackWidget } = await import(${JSON.stringify(loaderUrl)});
    window.widget = mountFeedbackWidget({ ...${JSON.stringify(config)}, onLoadError: error => { window.loadErrors.push(error); } });
  })()`);
}

function trackRequests(page: Page, baseURL: string) {
  const runtime: string[] = [], offOrigin: string[] = [], warnings: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === candidateRuntime) runtime.push(url.href);
    // Frozen loaders must not fall back to a built-in channel host for code or manifests.
    if (["script", "fetch", "xhr"].includes(request.resourceType()) && url.origin !== new URL(baseURL).origin) offOrigin.push(url.href);
  });
  page.on("console", message => { if (message.text().includes("Feetbag failed to load")) warnings.push(message.text()); });
  return { runtime, offOrigin, warnings };
}

for (const loader of loaders) {
  for (const source of ["runtimeUrl", "manifestUrl"] as const) {
    for (const runtimeLoadMode of ["import", "fetch"] as const) {
      test(`${loader.name} mounts the candidate runtime via ${source} in ${runtimeLoadMode} mode`, async ({ page, baseURL }) => {
        const requests = trackRequests(page, baseURL!);
        const runtimeUrl = new URL(candidateRuntime, baseURL).href;
        // Exactly the manifest shape the deploy script publishes (no protocol field).
        await page.route("**/channels/compat.json", route => route.fulfill({ json: { channel: "compat", version: "candidate", runtimeUrl } }));
        const location = source === "runtimeUrl" ? runtimeUrl : new URL("/channels/compat.json", baseURL).href;
        await mountThrough(page, loader.url, { projectKey: "compat", [source]: location, runtimeLoadMode });

        await expect(page.locator(".afw-trigger")).toBeVisible();
        expect(await page.evaluate("window.loadErrors.map(String)")).toEqual([]);
        await page.evaluate("window.widget.unmount()");
        await expect(page.locator(".afw-trigger")).toHaveCount(0);
        expect(requests.runtime).toEqual([runtimeUrl]);
        expect(requests.offOrigin).toEqual([]);
        expect(requests.warnings).toEqual([]);
      });
    }
  }
}

test("loader-14e72bc.js mounts the candidate runtime through its built-in default channel", async ({ page, baseURL }) => {
  const source = readFileSync(`${frozenDirectory}loader-14e72bc.js`, "utf8");
  const base = source.match(/defaultManifestBaseUrl = "([^"]+)"/)?.[1], channel = source.match(/defaultChannel = "([^"]+)"/)?.[1];
  expect(base && channel, "default channel constants in loader-14e72bc.js").toBeTruthy();
  const defaultManifestUrl = `${base}/${channel}.json`;
  const requests = trackRequests(page, baseURL!);
  const runtimeUrl = new URL(candidateRuntime, baseURL).href;
  // Routed: the real default host is never contacted.
  await page.route(defaultManifestUrl, route => route.fulfill({
    headers: { "content-type": "application/json", "access-control-allow-origin": "*" },
    body: JSON.stringify({ channel, version: "candidate", runtimeUrl }),
  }));
  await mountThrough(page, "/frozen-loaders/loader-14e72bc.js", { projectKey: "default-channel" });

  await expect(page.locator(".afw-trigger")).toBeVisible();
  expect(await page.evaluate("window.loadErrors.map(String)")).toEqual([]);
  await page.evaluate("window.widget.unmount()");
  await expect(page.locator(".afw-trigger")).toHaveCount(0);
  expect(requests.runtime).toEqual([runtimeUrl]);
  expect(requests.offOrigin).toEqual([defaultManifestUrl]);
  expect(requests.warnings).toEqual([]);
});

for (const runtimeLoadMode of ["import", "fetch"] as const) {
  test(`the current loader refuses a runtime declaring an unsupported protocol in ${runtimeLoadMode} mode`, async ({ page }) => {
    await page.route("**/future-runtime.js", route => route.fulfill({ contentType: "text/javascript", body: `
      export const feetbagRuntimeProtocol = 2;
      export function mountFeedbackWidget() { window.futureMounted = true; return { unmount() {} }; }
    ` }));
    await mountThrough(page, "/dist/index.js", { projectKey: "future", runtimeUrl: "/future-runtime.js", runtimeLoadMode });

    await expect.poll(() => page.evaluate("window.loadErrors.length")).toBe(1);
    expect(await page.evaluate(`(async () => {
      const { FeetbagRuntimeIncompatibleError } = await import('/dist/index.js');
      const [error] = window.loadErrors;
      return { incompatible: error instanceof FeetbagRuntimeIncompatibleError, name: error.name, message: error.message, runtimeProtocol: error.runtimeProtocol, supportedProtocols: error.supportedProtocols };
    })()`)).toEqual({
      incompatible: true, name: "FeetbagRuntimeIncompatibleError", runtimeProtocol: 2, supportedProtocols: [1],
      message: expect.stringContaining("Upgrade @applauselab/feetbag, or point manifestUrl/runtimeUrl at a channel"),
    });
    expect(await page.evaluate("window.futureMounted === true")).toBe(false);
    await expect(page.locator(".afw-trigger")).toHaveCount(0);
  });

  test(`the current loader refuses an unsupported manifest protocol before requesting the runtime in ${runtimeLoadMode} mode`, async ({ page, baseURL }) => {
    const requests = trackRequests(page, baseURL!);
    await page.route("**/channels/next.json", route => route.fulfill({ json: { channel: "next", version: "candidate", runtimeUrl: new URL(candidateRuntime, baseURL).href, protocol: 2 } }));
    await mountThrough(page, "/dist/index.js", { projectKey: "next", manifestUrl: "/channels/next.json", runtimeLoadMode });

    await expect.poll(() => page.evaluate("window.loadErrors.map(error => error.name)")).toEqual(["FeetbagRuntimeIncompatibleError"]);
    expect(await page.evaluate("window.loadErrors[0].message")).toContain("/channels/next.json");
    await expect.poll(() => requests.warnings.length).toBe(1);
    await expect(page.locator(".afw-trigger")).toHaveCount(0);
    expect(requests.runtime).toEqual([]);
  });
}
