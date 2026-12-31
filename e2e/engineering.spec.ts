import { expect, test } from "@playwright/test";

test("a part's details can be edited after it's added, and stay", async ({ page }) => {
  await page.goto("/#/decide/d-esp32-case/bom");
  const qty = page.getByLabel(/quantity or size/).first();
  await qty.fill("3");
  await expect(qty).toHaveValue("3");
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByLabel(/quantity or size/).first()).toHaveValue("3");
});

test("a simulation run can be moved to the concept it tested", async ({ page }) => {
  await page.goto("/#/decide/d-esp32-case/simulate");
  const concept = page.getByLabel("concept tested").first();
  await concept.selectOption({ index: 1 });
  await expect(concept).toHaveValue(await concept.locator("option").nth(1).getAttribute("value").then((v) => v!));
});
