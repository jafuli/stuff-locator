// What both shot files share: a fresh demo household, started through the real
// /demo page (Turnstile stubbed by e2e/turnstile.ts, start_demo() seeding the
// template with Maya), taken past the guided onboarding.
import { expect, type Page } from "../../e2e/fixtures";
import { openHouseholdMenu } from "../../e2e/utils";
import { DEMO_ENDED_PATH, DEMO_PATH, ONBOARDING_PATH, STUFF_PATH } from "../../src/lib/routes";

/** Shares no word with Passports' name, note or place path, so only meaning can find it. */
export const QUERY = "documents for flying abroad";

export async function startDemo(page: Page): Promise<void> {
  await page.goto(DEMO_PATH);
  await page.getByRole("link", { name: "Go to demo account" }).click({ timeout: 30_000 });
  await page.waitForURL(ONBOARDING_PATH);
  for (const step of [1, 2, 3]) {
    await expect(page.getByText(`Step ${String(step)} of 4`)).toBeVisible();
    await page.getByRole("button", { name: "Skip this step" }).click();
  }
  await page.getByRole("button", { name: "Finish" }).click();
  await page.waitForURL(STUFF_PATH);
}

/** Signing out deletes the demo household, so runs don't pile them up. */
export async function endDemo(page: Page): Promise<void> {
  await page.goto(STUFF_PATH);
  await openHouseholdMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(DEMO_ENDED_PATH);
}

export const searchBox = (page: Page) => page.getByPlaceholder("Search…");

export const meaningMatch = (page: Page) =>
  page.getByRole("link", { name: /^Passports/ }).filter({ hasText: "matched on meaning" });

/** Loads the model by searching once, then clears the box. */
export async function warmSearch(page: Page): Promise<void> {
  await searchBox(page).fill(QUERY);
  await expect(meaningMatch(page)).toBeVisible({ timeout: 90_000 });
  await searchBox(page).fill("");
  await searchBox(page).blur();
}
