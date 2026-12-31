import { expect, test } from "@playwright/test";

test("app shell loads without cross-origin isolation", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Singing Coach" })).toBeVisible();
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false);
});
