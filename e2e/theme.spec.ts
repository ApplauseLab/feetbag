import { expect, test } from "@playwright/test";

test("simultaneous themes retain their tokens on roots and detached picker surfaces", async ({ page }) => {
  await page.route("**/theme-probe", route => route.fulfill({ contentType: "text/html", body: "<!doctype html><h1>Host page</h1><div class='afw-host-probe'>Host content</div>" }));
  await page.goto("/theme-probe");
  await page.evaluate(`(async () => {
    const { mountFeedbackWidget } = await import('/dist/runtime/index.js');
    window.green = mountFeedbackWidget({ projectKey: 'theme-green', theme: 'green', triggerLabel: 'Green feedback' });
    window.blue = mountFeedbackWidget({ projectKey: 'theme-blue', theme: 'blue', triggerLabel: 'Blue feedback' });
  })()`);
  const accent = (selector: string) => page.locator(selector).evaluate(el => getComputedStyle(el).getPropertyValue("--afw-accent").trim());
  expect(await accent('.afw-root[data-afw-theme="green"]')).toBe("#00b83a");
  expect(await accent('.afw-root[data-afw-theme="blue"]')).toBe("#2f55f5");
  expect(await accent('.afw-host-probe')).toBe("");
  // Both launchers occupy the same fixed position; target the owning instance.
  await page.getByRole('button', { name: 'Green feedback', exact: true }).dispatchEvent('click');
  await page.getByRole('button', { name: 'Add element', exact: true }).click();
  expect(await accent('.afw-hover-box')).toBe("#00b83a");
  await page.keyboard.press('Escape');
  await page.evaluate('window.blue.unmount()');
  expect(await accent('.afw-root[data-afw-theme="green"]')).toBe("#00b83a");
  await page.evaluate('window.green.unmount()');
  await expect(page.locator('.afw-root')).toHaveCount(0);
});
