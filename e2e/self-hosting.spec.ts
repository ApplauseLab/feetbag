import { expect, test } from "@playwright/test";

test("the default demo loads its local widget without a remote runtime service", async ({ page, baseURL }) => {
  const remoteCodeRequests: string[] = [];
  page.on("request", request => {
    if (["script", "fetch", "xhr"].includes(request.resourceType()) && new URL(request.url()).origin !== new URL(baseURL!).origin) {
      remoteCodeRequests.push(request.url());
    }
  });
  await page.goto("/");
  await expect(page.locator(".afw-trigger")).toBeVisible();
  expect(remoteCodeRequests).toEqual([]);
});
