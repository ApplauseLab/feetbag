import { expect, test } from "@playwright/test";
import { commentOnElement, openDemo, openPanel, panel, uniqueSession } from "./support";

test("does not replay the export split animation on unrelated renders", async ({ page }, testInfo) => {
  await openDemo(page, "/", uniqueSession(testInfo));
  await openPanel(page);
  await commentOnElement(page, page.getByRole("button", { name: "Add Everyday Tote to bag" }), "Animation check");
  await panel(page).getByRole("button", { name: "Export 1 item", exact: true }).click();
  const download = panel(page).getByRole("button", { name: "Download", exact: true });
  await expect(download).toBeEnabled();
  await expect(download).toHaveCSS("opacity", "1");
  await expect(download).toHaveCSS("transform", "none");
  // Disabled actions retain their CSS opacity once the entrance animation ends.
  const restingOpacity = await panel(page).locator(".afw-export-choices button").evaluateAll(buttons => buttons.map(button => getComputedStyle(button).opacity));

  await page.evaluate(() => {
    const observed = window as typeof window & { exportAnimationStarts: number };
    observed.exportAnimationStarts = 0;
    document.addEventListener("animationstart", (event) => {
      if (event.target instanceof Element && event.target.matches(".afw-export-choices .afw-button")) observed.exportAnimationStarts++;
    });
  });
  for (const name of ["More options", "More options", "Add comment", "Cancel"]) {
    await panel(page).getByRole("button", { name, exact: true }).click();
    // Sample immediately after paint: waiting for the animation to finish would hide the regression.
    const state = await page.evaluate(async () => {
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      const buttons = [...document.querySelectorAll<HTMLElement>(".afw-export-choices button")];
      return {
        starts: (window as typeof window & { exportAnimationStarts: number }).exportAnimationStarts,
        running: buttons.flatMap(button => button.getAnimations()).length,
        opacity: buttons.map((button) => getComputedStyle(button).opacity),
      };
    });
    expect(state.starts).toBe(0);
    expect(state.running).toBe(0);
    expect(state.opacity).toEqual(restingOpacity);
    await expect(download).toBeVisible();
  }
});
