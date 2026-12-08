import { expect, test } from "@playwright/test";
import { commentOnElement, exportZip, openDemo, openPanel, panel, uniqueSession } from "./support";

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

  expect(zip.filename).toMatch(new RegExp(`^feedback-feetbag-live-demo-${session}-\\d+\\.zip$`));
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
