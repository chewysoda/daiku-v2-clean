/** v2.1 end-to-end scenarios that can run in the browser preview (A and C). B, D and E are covered at the store level. */
import { expect, test } from "@playwright/test";

test.describe("v2.1", () => {
  test("A: filter the Library, open a source, close the Reader, and land on the same filtered results", async ({ page }) => {
    await page.goto("/#/library?q=code%20target&kind=pdf");
    const results = page.getByRole("region", { name: "Results" });
    const card = results.getByRole("button", { name: /Picking a first code target/ }).first();
    await expect(card).toBeVisible();
    const before = await results.locator("[data-asset-id]").count();
    await card.click();
    await page.getByRole("button", { name: "Open in Reader" }).click();
    await expect(page).toHaveURL(/read=/);
    await expect(page).toHaveURL(/q=code/);
    await expect(page).toHaveURL(/kind=pdf/);
    await expect(page.getByRole("complementary", { name: /^Reading / })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page).not.toHaveURL(/read=/);
    await expect(page).toHaveURL(/q=code/);
    await expect(page).toHaveURL(/kind=pdf/);
    await expect(page.getByLabel("Search the library by idea, colour or maker")).toHaveValue("code target");
    await expect(results.locator("[data-asset-id]")).toHaveCount(before);
  });

  test("C: a failed copy keeps the dialog and the brief; a copy that works records exactly one export", async ({ page, context }) => {
    await page.goto("/#/canvas/b-esp32");
    const sends = () => page.evaluate(() => {
      const db = JSON.parse(localStorage.getItem("daiku-preview-db") ?? "{}") as Record<string, [string, { value: string }][]>;
      const row = (db.settings ?? []).find(([id]) => id === "pack_sends");
      return row ? (JSON.parse(row[1].value) as unknown[]).length : 0;
    });
    const start = await sends();
    // The clipboard refuses, as it can in a webview without focus.
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => Promise.reject(new Error("denied")) } }));
    await page.getByRole("button", { name: "Export", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: /^Export “/ });
    await dialog.getByRole("textbox").fill("Keep my brief");
    await dialog.getByRole("button", { name: "Copy for chat", exact: true }).click();
    // Wait for the copy to finish failing before checking anything (it builds the pack first).
    await expect(page.locator(".toast").filter({ hasText: "Couldn't reach the clipboard" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Copy for chat", exact: true })).toBeEnabled();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("textbox")).toHaveValue("Keep my brief");
    expect(await sends()).toBe(start);
    // Now it works.
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.evaluate(() => delete (navigator as unknown as Record<string, unknown>).clipboard);
    await dialog.getByRole("button", { name: "Copy for chat", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(sends).toBe(start + 1);
  });
});
