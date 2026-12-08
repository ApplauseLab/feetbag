import { expect, test } from "@playwright/test";
import { commentOnElement, openDemo, openPanel, panel, uniqueSession } from "./support";

test("filters goods and keeps variant quantities and totals across routes", async ({ page }, testInfo) => {
  await openDemo(page, "/", uniqueSession(testInfo));
  await page.getByRole("button", { name: "At home", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Everyday Tote" })).toBeHidden();
  await expect(page.getByRole("heading", { name: "Ceramic Mug" })).toBeVisible();
  await expect(page.locator("#product-count")).toHaveText("2 goods, thoughtfully chosen");
  await page.getByRole("button", { name: "All goods", exact: true }).click();
  await page.getByLabel("Everyday Tote color").selectOption("Olive");
  await page.getByRole("button", { name: "Add Everyday Tote to bag" }).click();
  await page.getByLabel("Everyday Tote color").selectOption("Ink");
  await page.getByRole("button", { name: "Add Everyday Tote to bag" }).click();
  await page.getByRole("navigation").getByRole("link", { name: "Shop all" }).click();
  await expect(page).toHaveURL(/\/inventory\?runtime=local/);
  await page.reload();
  await page.getByRole("button", { name: "Bag (2)" }).click();
  const bag = page.getByRole("dialog", { name: "Your bag" });
  await expect(bag.locator("#subtotal")).toHaveText("$76.00");
  await bag.getByRole("button", { name: "Increase Everyday Tote Olive quantity" }).click();
  await expect(bag.locator("#subtotal")).toHaveText("$114.00");
  await expect(bag.getByText("Your order qualifies for free shipping.")).toBeVisible();
  await bag.getByRole("button", { name: "Checkout" }).click();
  await expect(bag.locator("#checkout-status")).toContainText("Your items are saved in your bag.");
  await bag.getByRole("button", { name: "Remove Everyday Tote Olive" }).click();
  await expect(bag.locator("#subtotal")).toHaveText("$38.00");
  await bag.getByRole("button", { name: "Decrease Everyday Tote Ink quantity" }).click();
  await expect(bag.getByText("Your bag is waiting for something good.")).toBeVisible();
  await expect(bag.getByRole("button", { name: "Checkout" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(bag).toBeHidden();
});

test("mobile storefront fits the viewport and loads every product image", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openDemo(page, "/", uniqueSession(testInfo));
  await expect(page.getByRole("heading", { name: "Good things. For real life." })).toBeVisible();
  await page.locator("footer").scrollIntoViewIfNeeded();
  await expect.poll(() => page.locator("main img").evaluateAll((images) => images.every((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(page.locator("body")).not.toContainText(/Sofia|Plovdiv|Varna|Burgas|Blagoevgrad|Lozenets|Danube|Rila|Malko/i);
});

test("can attach feedback to an item in the open shopping bag", async ({ page }, testInfo) => {
  await openDemo(page, "/orders", uniqueSession(testInfo));
  await page.getByRole("button", { name: "Add Everyday Tote to bag" }).click();
  await page.getByRole("button", { name: "Bag (1)" }).click();
  await openPanel(page);
  await commentOnElement(page, page.getByRole("button", { name: "Increase Everyday Tote Natural quantity" }), "Make the quantity control clearer");
  await expect(panel(page).getByText("Make the quantity control clearer")).toBeVisible();
  await expect(page.locator("#subtotal")).toHaveText("$38.00");
});
