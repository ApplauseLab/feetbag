import { expect, test, type Page } from "@playwright/test";
import { exportZip, openDemo, openPanel, panel, uniqueSession } from "./support";

test("captures an annotated entire-tab screenshot and exports the image", async ({ page }, testInfo) => {
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await keepHostRepainting(page);
  await openPanel(page);

  await panel(page).getByRole("button", { name: "Add screenshot" }).click();
  await panel(page).getByRole("button", { name: "Entire selected surface" }).click();

  const canvas = page.locator(".afw-page-annotation-canvas");
  await expect(canvas).toBeVisible();
  const save = page.locator(".afw-page-annotation-save");
  const box = (await canvas.boundingBox())!;
  await page.getByRole("button", { name: "Rectangle" }).click();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.6, { steps: 8 });
  await page.mouse.up();
  await save.click();

  await expect(panel(page)).toBeVisible();
  const zip = await exportZip(page, "Export 1 item");
  const payload = zip.json();
  expect(payload.screenshots).toHaveLength(1);
  const [shot] = payload.screenshots;
  expect(shot.width).toBeGreaterThan(0);
  expect(shot.height).toBeGreaterThan(0);
  expect(shot.annotations).toEqual([expect.objectContaining({ kind: "rectangle" })]);

  const images = [...zip.files.keys()].filter((name) => name.endsWith(".png"));
  expect(images.length).toBeGreaterThan(0);
  for (const name of images) expect([...zip.files.get(name)!.subarray(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
});

test("captures a screenshot of a page that is not repainting", async ({ page }, testInfo) => {
  test.fail(true, "Known bug: Chromium tab capture emits no fresh frames for a static page, so waitForFreshVideoFrames times out.");
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await openPanel(page);

  await panel(page).getByRole("button", { name: "Add screenshot" }).click();
  await panel(page).getByRole("button", { name: "Entire selected surface" }).click();

  await expect(panel(page).getByText("Timed out waiting for a fresh screen capture frame")).toHaveCount(0, { timeout: 5_000 });
  await expect(page.locator(".afw-page-annotation-canvas")).toBeVisible({ timeout: 5_000 });
});

// Chromium tab capture only emits frames when the page repaints, so a live host page is simulated here.
async function keepHostRepainting(page: Page) {
  await page.addStyleTag({ content: "@keyframes e2e-pulse{to{opacity:.4}}body::after{content:'';position:fixed;left:0;bottom:0;width:2px;height:2px;background:#000;animation:e2e-pulse .1s infinite alternate}" });
}

test("records the screen, stops, and exports a playable recording entry", async ({ page }, testInfo) => {
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await openPanel(page);

  await panel(page).getByRole("button", { name: "Add recording" }).click();
  const stop = page.getByRole("button", { name: "Stop recording" });
  await expect(stop).toBeVisible();
  await page.waitForTimeout(1_200);
  await stop.click();

  await expect(panel(page)).toBeVisible();
  const zip = await exportZip(page, "Export 1 item");
  const payload = zip.json();
  expect(payload.recordings).toHaveLength(1);
  const [recording] = payload.recordings;
  expect(recording.durationMs).toBeGreaterThan(500);
  expect(recording.contentType).toMatch(/^video\/(webm|mp4)/);

  const media = [...zip.files.entries()].filter(([name]) => /\.(webm|mp4)$/.test(name));
  expect(media).toHaveLength(1);
  expect(media[0]![1].byteLength).toBeGreaterThan(1_000);
});
