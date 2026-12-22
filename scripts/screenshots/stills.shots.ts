import path from "node:path";
import { test, expect, type Page } from "../../e2e/fixtures";
import { endDemo, meaningMatch, QUERY, searchBox, startDemo, warmSearch } from "./demo";

test.use({ modelNetwork: "cached", connection: "4g" });

async function shoot(page: Page, name: string): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: path.join("docs/screenshots", `${name}.png`), animations: "disabled" });
}

test("README screenshots", async ({ page }) => {
  await startDemo(page);

  await warmSearch(page);
  await searchBox(page).fill(QUERY);
  await expect(meaningMatch(page)).toBeVisible();
  await searchBox(page).blur();
  await shoot(page, "stuff-search");

  await page.goto("/items/new");
  await page.getByLabel("Name").fill("Sewing kit");
  const picker = page.getByRole("combobox");
  for (const place of ["Bedroom", "Wardrobe"]) {
    await picker.fill(place);
    await picker.press("Enter");
    await expect(page.getByRole("button", { name: `${place}. Go back to this level` })).toBeVisible();
  }
  await picker.click();
  await expect(page.getByRole("option", { name: /Top shelf/ })).toBeVisible();
  await shoot(page, "stash");

  await page.goto("/browse");
  await page
    .getByRole("link", { name: /Office/ })
    .first()
    .click();
  await expect(page.getByRole("heading", { name: "Office" })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Passports/ })).toBeVisible();
  await shoot(page, "browse");

  await page.goto("/activity");
  await expect(page.getByText(/Maya/).first()).toBeVisible();
  await shoot(page, "activity");

  await endDemo(page);
});
