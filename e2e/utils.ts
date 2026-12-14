import type { Page } from "@playwright/test";

/**
 * Tabs forward from the top of the document until an element with the given
 * accessible name is focused, or gives up after `max` presses. Used instead
 * of `.focus()` (which sets focus programmatically regardless of tab order)
 * to prove the element is actually reachable by keyboard.
 */
export async function tabUntilFocused(page: Page, name: string, max = 25): Promise<boolean> {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const focusedName = await page.evaluate((): string => {
      const el = document.activeElement;
      if (!el) {
        return "";
      }
      const ariaLabel = el.getAttribute("aria-label");
      if (ariaLabel !== null) {
        return ariaLabel;
      }
      // Element.textContent (unlike the broader Node.textContent) is never
      // null per spec — TS's DOM lib narrows it accordingly, so no null
      // check here.
      return el.textContent.trim();
    });
    if (focusedName === name) {
      return true;
    }
  }
  return false;
}

/**
 * Same idea as tabUntilFocused, but matches by `href` instead of accessible
 * name — needed for links like ItemCard's, whose accessible name is the
 * concatenation of several child elements (name, breadcrumb, detail,
 * relative-time badge), not a single clean label to match against.
 */
export async function tabUntilHrefFocused(page: Page, href: string, max = 25): Promise<boolean> {
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const focusedHref = await page.evaluate(() =>
      document.activeElement instanceof HTMLAnchorElement ? document.activeElement.getAttribute("href") : null,
    );
    if (focusedHref === href) {
      return true;
    }
  }
  return false;
}

/**
 * Opens the household sheet (the primary home of Invite partner / Settings /
 * Sign out). On the guided onboarding there is no nav to open it from (its
 * route's layout has none), so a spec that gets here mid-wizard skips the
 * setup first, as a person would.
 */
export async function openHouseholdMenu(page: Page): Promise<void> {
  const menu = page.getByRole("button", { name: "Household menu" });
  const skip = page.getByRole("button", { name: "Skip guided setup" });
  // Whichever the page settles on: the URL can lag a server redirect that
  // lands after a loading state has streamed.
  await menu.or(skip).first().waitFor();
  if (await skip.isVisible()) {
    await skipGuidedSetup(page);
  }
  await page.getByRole("button", { name: "Household menu" }).click();
  await page.getByRole("dialog").waitFor();
}

/** Signs out the way a person does now: household button, then Sign out in the sheet. */
export async function signOutViaMenu(page: Page): Promise<void> {
  await openHouseholdMenu(page);
  await page.getByRole("button", { name: "Sign out" }).click();
}

/**
 * A brand-new household opens on the guided onboarding, which hides the
 * floating nav and with it the household button. Specs about the nav or
 * the sheet skip the wizard first, as a person who wanted them would.
 */
export async function skipGuidedSetup(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Skip guided setup" }).click();
  await page.getByRole("button", { name: "Household menu" }).waitFor();
}
