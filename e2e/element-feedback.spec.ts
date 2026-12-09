import { expect, test } from "@playwright/test";
import { commentOnElement, exportZip, openDemo, openPanel, panel, uniqueSession } from "./support";

test("touch picker previews, reselects and confirms before focusing the comment", async ({ browser }, testInfo) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", { value: undefined });
  });
  const page = await context.newPage();
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await openPanel(page);
  await panel(page).getByRole("button", { name: "Add recording", exact: true }).tap();
  await page.getByRole("button", { name: "Dismiss recording error" }).tap();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await panel(page).getByRole("button", { name: "Add element", exact: true }).tap();
  await page.getByRole("button", { name: "Add Everyday Tote to bag" }).tap();
  await expect(panel(page)).toBeHidden();
  await expect(page.locator(".afw-hover-box")).toBeVisible();
  await expect(page.locator(".afw-picker-label")).toContainText("Everyday Tote");
  await page.getByRole("button", { name: "Add Ceramic Mug to bag" }).tap();
  await expect(page.locator(".afw-picker-label")).toContainText("Ceramic Mug");
  await page.getByRole("button", { name: "Confirm element", exact: true }).tap();
  await expect(panel(page).getByRole("textbox")).toBeFocused();
  await expect(page.locator(".afw-hover-box")).toHaveCount(0);
  await context.close();
});

test("keeps unfinished element text through screenshot choices and panel reopening", async ({ page }, testInfo) => {
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await openPanel(page);
  await panel(page).getByRole("button", { name: "Add element", exact: true }).click();
  await page.getByRole("button", { name: "Add Everyday Tote to bag" }).click();
  const editor = panel(page).getByRole("textbox");
  await editor.fill("Unsaved feedback must survive unrelated actions");
  await panel(page).getByRole("button", { name: "Add screenshot", exact: true }).click();
  await expect(editor).toHaveValue("Unsaved feedback must survive unrelated actions");
  await page.getByRole("button", { name: "Close Feetbag" }).click();
  await openPanel(page);
  await expect(editor).toHaveValue("Unsaved feedback must survive unrelated actions");
  await panel(page).getByRole("button", { name: "Add comment", exact: true }).click();
  await panel(page).getByRole("button", { name: "Edit", exact: true }).click();
  await editor.fill("Unfinished revision");
  await panel(page).getByRole("button", { name: "Add screenshot", exact: true }).click();
  await expect(editor).toHaveValue("Unfinished revision");
  await panel(page).getByRole("button", { name: "Save", exact: true }).click();
  const zip = await exportZip(page, "Export 1 item");
  expect(zip.json().elementComments[0].comments).toEqual(["Unfinished revision"]);
});

test("opens and closes the widget without touching the host page", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await openDemo(page, "/orders", uniqueSession(testInfo));

  await openPanel(page);
  await expect(panel(page).getByText("Take a screenshot, record your screen, or pick an element to start.")).toBeVisible();
  await page.getByRole("button", { name: "Close Feetbag" }).click();
  await expect(panel(page)).toBeHidden();
  await expect(page.getByRole("heading", { name: "The everyday bestsellers." })).toBeVisible();
  expect(errors).toEqual([]);
});

test("comments on a picked element and exports it in a valid ZIP", async ({ page }, testInfo) => {
  const session = uniqueSession(testInfo);
  await openDemo(page, "/orders", session);
  await openPanel(page);

  await commentOnElement(page, page.getByRole("button", { name: "Add Everyday Tote to bag" }), "Add-to-bag label is unclear");

  await expect(panel(page).getByText("Elements · 1", { exact: false })).toBeVisible();
  const zip = await exportZip(page, "Export 1 item");

  expect(zip.filename).toMatch(/^feetbag-localhost-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.zip$/);
  expect([...zip.files.keys()]).toEqual(["feedback.json"]);
  const payload = zip.json();
  expect(payload).toMatchObject({
    schemaVersion: 1,
    projectKey: "feetbag-live-demo",
    environment: "local-demo",
    reviewSessionId: session,
  });
  expect(payload.page.route).toContain("/orders");
  expect(payload.elementComments).toHaveLength(1);
  expect(payload.elementComments[0].comments).toEqual(["Add-to-bag label is unclear"]);
  expect(payload.elementComments[0].element.text).toContain("Add Everyday Tote to bag");
});

test("edits a comment and restores a removed element with undo", async ({ page }, testInfo) => {
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await openPanel(page);
  await commentOnElement(page, page.getByRole("button", { name: "Add Ceramic Mug to bag" }), "First take");

  await panel(page).getByRole("button", { name: "Edit" }).click();
  const editor = panel(page).getByRole("textbox").last();
  await editor.fill("Second take");
  await panel(page).getByRole("button", { name: "Save", exact: true }).click();
  await expect(panel(page).getByText("Second take")).toBeVisible();
  await expect(panel(page).getByText("First take")).toHaveCount(0);

  await panel(page).getByRole("button", { name: "Remove element" }).click();
  await expect(panel(page).getByText("Second take")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo removal" }).click();
  await expect(panel(page).getByText("Second take")).toBeVisible();
});

test("restores the draft across navigation and reload, then clears it after confirmation", async ({ page }, testInfo) => {
  const session = uniqueSession(testInfo);
  await openDemo(page, "/orders", session);
  await openPanel(page);
  await commentOnElement(page, page.getByRole("button", { name: "Add Everyday Tote to bag" }), "Persist me");

  await page.getByRole("navigation").getByRole("link", { name: "Shop all" }).click();
  await expect(page).toHaveURL(/\/inventory\?/);
  await openPanel(page);
  await expect(panel(page).getByText("Persist me")).toBeVisible();

  await page.reload();
  await openPanel(page);
  await expect(panel(page).getByText("Persist me")).toBeVisible();

  const zip = await exportZip(page, "Export 1 item");
  expect(zip.json().elementComments[0].page.route).toContain("/orders");

  await panel(page).getByRole("button", { name: "More options" }).click();
  await panel(page).getByRole("button", { name: "Clear feedback" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Clear all feedback?" });
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Clear all" }).click();
  await expect(panel(page).getByText("Persist me")).toHaveCount(0);

  await page.reload();
  await openPanel(page);
  await expect(panel(page).getByText("Take a screenshot, record your screen, or pick an element to start.")).toBeVisible();
});

test("keeps feedback sessions isolated from each other", async ({ page }, testInfo) => {
  const session = uniqueSession(testInfo);
  await openDemo(page, "/orders", `${session}-a`);
  await openPanel(page);
  await commentOnElement(page, page.getByRole("button", { name: "Add Everyday Tote to bag" }), "Only in session A");

  await openDemo(page, "/orders", `${session}-b`);
  await openPanel(page);
  await expect(panel(page).getByText("Only in session A")).toHaveCount(0);
});
