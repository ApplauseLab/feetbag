import { expect, test, type Locator, type Page } from "@playwright/test";
import { exportZip, openDemo, openPanel, panel, uniqueSession } from "./support";

test("switches tools, opens help and edits text without leaking shortcuts", async ({ page }, testInfo) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "platform", { value: "MacIntel" }));
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await keepHostRepainting(page);
  await openPanel(page);
  await panel(page).getByRole("button", { name: "Add screenshot" }).click();
  await panel(page).getByRole("button", { name: "Entire selected surface" }).click();
  const canvas = page.locator(".afw-page-annotation-canvas");
  await expect(canvas).toBeVisible();
  const active = page.locator(".afw-page-annotation-toolbar [aria-pressed=true]");
  for (const [label, keys] of Object.entries({ Select: "1v", Draw: "2d", Circle: "3c", Rectangle: "4r", Arrow: "5a", Text: "6t" })) {
    for (const key of keys) {
      await page.keyboard.press(label === "Select" ? "2" : "1");
      await page.keyboard.press(key);
      await expect(active).toHaveAccessibleName(label);
    }
  }
  await page.keyboard.press("Shift+Slash");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("⌘");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "&", code: "Digit1" })));
  await expect(active).toHaveAccessibleName("Select");
  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await dialog.getByRole("button", { name: /Rectangle/ }).click();
  await expect(active).toHaveAccessibleName("Rectangle");
  await dragOn(page, canvas, [0.2, 0.2], [0.4, 0.4]);
  await page.keyboard.press("Escape");
  await expect(canvas).toBeVisible();
  await page.keyboard.press("Meta+z");
  expect(await inkedPixels(canvas)).toBe(0);
  await page.keyboard.press("6");
  await clickOn(page, canvas, [0.5, 0.5]);
  await page.keyboard.type("draw 123?");
  await page.keyboard.press("Control+Enter");
  await expect(canvas).toBeVisible();
  await page.keyboard.press("Meta+Enter");
  const [shot] = (await exportZip(page, "Export 1 item")).json().screenshots;
  expect(shot.annotations).toMatchObject([{ kind: "text", text: "draw 123?" }]);
});

test("adds text, moves a shape, and undoes in the screenshot editor", async ({ page }, testInfo) => {
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await keepHostRepainting(page);
  await openPanel(page);
  await panel(page).getByRole("button", { name: "Add screenshot" }).click();
  await panel(page).getByRole("button", { name: "Entire selected surface" }).click();
  const canvas = page.locator(".afw-page-annotation-canvas");
  await expect(canvas).toBeVisible();
  const toolbar = page.locator(".afw-page-annotation-toolbar");

  await toolbar.getByRole("button", { name: "Rectangle" }).click();
  await dragOn(page, canvas, [0.2, 0.2], [0.4, 0.4]);
  await dragOn(page, canvas, [0.3, 0.3], [0.5, 0.5]);
  await toolbar.getByRole("button", { name: "Text" }).click();
  await clickOn(page, canvas, [0.7, 0.7]);
  await page.getByRole("textbox", { name: "Annotation text" }).fill("Wrong total");
  await page.keyboard.press("Control+Enter");
  await toolbar.getByRole("button", { name: "Arrow" }).click();
  await dragOn(page, canvas, [0.6, 0.2], [0.8, 0.3]);
  await toolbar.getByRole("button", { name: "Undo" }).click();
  await page.locator(".afw-page-annotation-save").click();

  const [shot] = (await exportZip(page, "Export 1 item")).json().screenshots;
  expect(shot.annotations.map((annotation: { kind: string }) => annotation.kind)).toEqual(["rectangle", "text"]);
  const [rectangle, text] = shot.annotations;
  expect(rectangle.x / shot.width).toBeCloseTo(0.4, 1);
  expect(rectangle.y / shot.height).toBeCloseTo(0.4, 1);
  expect(rectangle.width / shot.width).toBeCloseTo(0.2, 1);
  expect(text.text).toBe("Wrong total");
});

test("draws on the page while recording, keeps drawings per route, and removes them", async ({ page }, testInfo) => {
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await openPanel(page);
  await panel(page).getByRole("button", { name: "Add recording" }).click();
  const toolbar = page.locator(".afw-recording-annotation-toolbar");
  await expect(toolbar.getByRole("button", { name: "Stop recording" })).toBeVisible();
  const canvas = page.locator(".afw-recording-annotation-canvas");
  expect(await inkedPixels(canvas)).toBe(0);
  await page.keyboard.press("4");
  await expect(toolbar.getByRole("button", { name: "Navigate" })).toHaveAttribute("aria-pressed", "true");
  await toolbar.getByRole("button", { name: "Navigate" }).focus();
  await page.keyboard.press("r");
  await expect(toolbar.getByRole("button", { name: "Rectangle" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("0");
  await expect(toolbar.getByRole("button", { name: "Navigate" })).toHaveAttribute("aria-pressed", "true");

  await toolbar.getByRole("button", { name: "Rectangle" }).click();
  await dragOn(page, canvas, [0.3, 0.3], [0.5, 0.5]);
  await dragOn(page, canvas, [0.55, 0.3], [0.7, 0.5]);
  const twoShapes = await inkedPixels(canvas);
  expect(twoShapes).toBeGreaterThan(0);

  await page.keyboard.press("Control+z");
  const oneShape = await inkedPixels(canvas);
  expect(oneShape).toBeGreaterThan(0);
  expect(oneShape).toBeLessThan(twoShapes);

  await page.evaluate(() => window.history.pushState(null, "", "/inventory"));
  await expect.poll(() => inkedPixels(canvas)).toBe(0);
  await page.evaluate(() => window.history.back());
  await expect.poll(() => inkedPixels(canvas)).toBe(oneShape);

  await toolbar.getByRole("button", { name: "Select" }).click();
  await clickOn(page, canvas, [0.4, 0.4]);
  await page.keyboard.press("Delete");
  expect(await inkedPixels(canvas)).toBe(0);

  await toolbar.getByRole("button", { name: "Stop recording" }).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page).getByText("Recordings · 1")).toBeVisible();
});

// Chromium tab capture only emits frames when the page repaints, so a live host page is simulated here.
async function keepHostRepainting(page: Page) {
  await page.addStyleTag({ content: "@keyframes e2e-pulse{to{opacity:.4}}body::after{content:'';position:fixed;left:0;bottom:0;width:2px;height:2px;background:#000;animation:e2e-pulse .1s infinite alternate}" });
}

async function pointOn(canvas: Locator, [x, y]: [number, number]) {
  const box = (await canvas.boundingBox())!;
  return { x: box.x + box.width * x, y: box.y + box.height * y };
}

async function dragOn(page: Page, canvas: Locator, from: [number, number], to: [number, number]) {
  const start = await pointOn(canvas, from);
  const end = await pointOn(canvas, to);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
}

async function clickOn(page: Page, canvas: Locator, at: [number, number]) {
  const point = await pointOn(canvas, at);
  await page.mouse.click(point.x, point.y);
}

function inkedPixels(canvas: Locator) {
  return canvas.evaluate((element: HTMLCanvasElement) => {
    const { data } = element.getContext("2d")!.getImageData(0, 0, element.width, element.height);
    let inked = 0;
    for (let index = 3; index < data.length; index += 4) if (data[index] !== 0) inked += 1;
    return inked;
  });
}
