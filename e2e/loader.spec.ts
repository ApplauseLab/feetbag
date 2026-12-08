import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/loader-probe", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Loader lifecycle probe</title>" }));
  await page.goto("/loader-probe");
});

test("fetch-mode imports execute and release their blob URL while the mounted widget stays alive", async ({ page }) => {
  await page.route("**/probe-runtime.js", route => route.fulfill({ contentType: "text/javascript", body: `
    export function mountFeedbackWidget() {
      const marker = document.createElement('button'); marker.textContent = 'Loaded runtime'; document.body.append(marker);
      return { unmount() { marker.remove(); } };
    }
  ` }));
  await page.evaluate(`(async () => {
    window.urls = []; window.revoked = [];
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); window.urls.push(url); return url; };
    URL.revokeObjectURL = url => { window.revoked.push(url); revoke(url); };
    const { mountFeedbackWidget } = await import('/dist/index.js');
    window.widget = mountFeedbackWidget({ projectKey: 'loader', runtimeUrl: '/probe-runtime.js', runtimeLoadMode: 'fetch' });
  })()`);
  await expect(page.getByRole("button", { name: "Loaded runtime" })).toBeVisible();
  expect(await page.evaluate("window.urls.length === 1 && window.revoked[0] === window.urls[0]")).toBe(true);
  await page.evaluate("window.widget.unmount()");
  await expect(page.getByRole("button", { name: "Loaded runtime" })).toHaveCount(0);
});

test("the deadline covers native module evaluation and a late import never mounts", async ({ page }) => {
  await page.route("**/probe-runtime.js", route => route.fulfill({ contentType: "text/javascript", body: `
    await new Promise(resolve => { window.releaseRuntime = resolve; });
    export function mountFeedbackWidget() { window.lateMount = true; return { unmount() {} }; }
    window.moduleEvaluated = true;
  ` }));
  await page.evaluate(`(async () => {
    const { mountFeedbackWidget } = await import('/dist/index.js');
    window.widget = mountFeedbackWidget({ projectKey: 'deadline', runtimeUrl: '/probe-runtime.js', loadTimeoutMs: 200,
      onLoadError: error => { window.loadError = error.name; }
    });
  })()`);
  await expect.poll(() => page.evaluate("window.loadError")).toBe("TimeoutError");
  await page.waitForFunction("typeof window.releaseRuntime === 'function'");
  await page.evaluate("window.releaseRuntime()");
  await page.waitForFunction("window.moduleEvaluated === true");
  expect(await page.evaluate("window.lateMount === true")).toBe(false);
  await page.evaluate("window.widget.unmount()");
});
