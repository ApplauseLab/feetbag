import { expect, test } from "@playwright/test";
import { commentOnElement, openDemo, openPanel, panel, uniqueSession } from "./support";

test("remounts persist committed feedback and a later storage upgrade is not blocked", async ({ page }, testInfo) => {
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await openPanel(page);
  await commentOnElement(page, page.getByRole("button", { name: "Add Everyday Tote to bag" }), "Survives remounts");
  for (let cycle = 0; cycle < 3; cycle += 1) {
    await page.evaluate(`(async () => {
      const { mountFeedbackWidget } = await import('/dist/runtime/index.js');
      window.feetbagWidget.unmount();
      window.feetbagWidget = mountFeedbackWidget({ projectKey: 'feetbag-live-demo', environment: 'local-demo' });
    })()`);
    await openPanel(page);
    await expect(panel(page).getByText("Survives remounts")).toBeVisible();
  }
  await page.evaluate("window.feetbagWidget.unmount()");

  const persisted = await page.evaluate(`new Promise((resolve, reject) => {
    const request = indexedDB.open('feetbag-feedback', 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const read = database.transaction('drafts').objectStore('drafts').getAll();
      read.onsuccess = () => {
        database.close();
        resolve(read.result.flatMap(record => record.value?.elementComments ?? []).flatMap(item => item.comments));
      };
      read.onerror = () => reject(read.error);
    };
  })`);
  expect(persisted).toEqual(["Survives remounts"]);

  const upgrade = await page.evaluate(`new Promise((resolve, reject) => {
    const request = indexedDB.open('feetbag-feedback', 2);
    request.onblocked = () => resolve('blocked');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      request.result.close();
      resolve('upgraded');
    };
  })`);
  expect(upgrade).toBe("upgraded");
});
