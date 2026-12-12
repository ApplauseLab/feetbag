import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

const manifestUrl = process.env.FEETBAG_SMOKE_MANIFEST_URL ?? "";
const origin = "https://feetbag-smoke.example";
const loaderFile = new URL("../../dist/index.js", import.meta.url);

for (const runtimeLoadMode of ["import", "fetch"] as const) {
  test(`hosted manifest mounts the widget with ${runtimeLoadMode} loading`, async ({ page }) => {
    const loader = await readFile(loaderFile, "utf8").catch(() => {
      throw new Error("dist/index.js is missing; run `bun run build` before the smoke test");
    });
    // A synthetic HTTPS host app exercises the real cross-origin manifest and runtime requests.
    await page.route(`${origin}/**`, route => new URL(route.request().url()).pathname === "/feetbag-loader.js"
      ? route.fulfill({ contentType: "text/javascript", body: loader })
      : route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Feetbag hosted runtime smoke</title>" }));
    const consoleErrors: string[] = [];
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(message.text()); });
    await page.goto(`${origin}/`);
    await page.evaluate(`(async () => {
      window.loadErrors = [];
      const { mountFeedbackWidget } = await import('/feetbag-loader.js');
      mountFeedbackWidget({ projectKey: 'hosted-smoke', manifestUrl: ${JSON.stringify(manifestUrl)}, runtimeLoadMode: '${runtimeLoadMode}',
        onLoadError: error => window.loadErrors.push(String(error && error.message || error)) });
    })()`);
    await page.waitForFunction("window.loadErrors.length > 0 || document.querySelector('.afw-trigger') !== null", undefined, { timeout: 20_000 })
      .catch(() => undefined);
    expect(await page.evaluate("window.loadErrors"), `onLoadError must not fire; console errors: ${consoleErrors.join(" | ")}`).toEqual([]);
    await expect(page.locator(".afw-trigger")).toBeVisible();
  });
}
