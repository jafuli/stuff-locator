import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect } from "./turnstile";
import { addSeededPartnerFor } from "./supabase-test-client";
import { skipGuidedSetup, tabUntilFocused } from "./utils";
import { ONBOARDING_PATH } from "@/lib/routes";

// Invite-partner UI (/settings/invite) needs a real signed-in session — it
// redirects an unauthenticated visitor to /sign-in (src/app/(app)/settings/invite/
// page.tsx), the first route in this app to gate on auth this way. Every
// test signs up a fresh real account first, matching the account-per-test
// pattern already established in sign-in.spec.ts / sign-up.spec.ts.
//
// Clipboard permissions: Chromium needs explicit grants for
// navigator.clipboard.writeText to actually succeed in a headless test
// context — scoped to this file only via test.use(), not the shared
// playwright.config.ts, since no other spec needs it.
test.use({ permissions: ["clipboard-read", "clipboard-write"] });

const TEST_PASSWORD = "correct-horse-battery-1";

async function signUpFreshAccount(page: Page): Promise<string> {
  const email = `e2e-invite-${randomUUID()}@example.com`;
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("E2E Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(ONBOARDING_PATH);
  return email;
}

test("the household button is a keyboard-reachable entry point into the invite flow", async ({ page }) => {
  await signUpFreshAccount(page);
  // A new household opens on the guided onboarding, which hides the nav.
  await skipGuidedSetup(page);
  await page.waitForLoadState("networkidle");

  const menuButton = page.getByRole("button", { name: "Household menu" });
  await expect(menuButton).toBeVisible();
  // Home's item list contributes many real tab stops before the floating nav
  // at the end of the document, so allow a generous number of presses.
  expect(await tabUntilFocused(page, "Household menu", 45)).toBe(true);

  await page.keyboard.press("Enter");
  const inviteLink = page.getByRole("dialog").getByRole("link", { name: "Invite partner" });
  await expect(inviteLink).toBeFocused();

  await page.keyboard.press("Enter");
  await page.waitForURL("/settings/invite");
  await expect(page.getByRole("heading", { level: 1, name: "Invite your partner" })).toBeVisible();
  // Choosing a row closes the sheet.
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("generating an invite shows a real code and link, and copying it shows a visible confirmation", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    consoleErrors.push(err.message);
  });

  await signUpFreshAccount(page);
  await page.goto("/settings/invite");
  await page.waitForLoadState("networkidle");

  await expect(page.getByRole("heading", { level: 1, name: "Invite your partner" })).toBeVisible();

  // The code is a 12-char hex string (pgcrypto's gen_random_bytes(6),
  // hex-encoded — see the invites migration) — matched by shape, not a
  // fixed value, since it's freshly generated per household. Queried by
  // its own text content (not a CSS class) to stay consistent with this
  // repo's accessible-query testing convention.
  const codeText = await page.getByText(/^[0-9a-f]{12}$/).textContent();
  expect(codeText).toMatch(/^[0-9a-f]{12}$/);
  if (!codeText) {
    throw new Error("expected a real invite code to be rendered");
  }

  const linkText = await page.getByText(/\/join\//).textContent();
  expect(linkText).toContain(`/join/${codeText}`);

  await page.getByRole("button", { name: "Copy link" }).click();
  await expect(page.getByText("Copied!")).toBeVisible();

  const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
  expect(clipboardText).toBe(linkText);

  expect(consoleErrors).toEqual([]);
});

test("reloading the invite page reuses the same code instead of generating a new one", async ({ page }) => {
  await signUpFreshAccount(page);
  await page.goto("/settings/invite");
  await page.waitForLoadState("networkidle");

  const firstCode = await page.getByText(/^[0-9a-f]{12}$/).textContent();

  await page.reload();
  await page.waitForLoadState("networkidle");
  const secondCode = await page.getByText(/^[0-9a-f]{12}$/).textContent();

  expect(secondCode).toBe(firstCode);
});

test("the invite panel, including the copy button, is operable keyboard-only", async ({ page }) => {
  await signUpFreshAccount(page);
  await page.goto("/settings/invite");
  await page.waitForLoadState("networkidle");

  expect(await tabUntilFocused(page, "Copy link", 10)).toBe(true);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Copied!")).toBeVisible();
});

test("a household that already has two people shows a notice instead of a code", async ({ page }) => {
  const email = await signUpFreshAccount(page);
  await addSeededPartnerFor(email, TEST_PASSWORD);

  await page.goto("/settings/invite");

  await expect(page.getByRole("heading", { level: 1, name: "Invite your partner" })).toBeVisible();
  await expect(page.getByText("Your household is complete")).toBeVisible();
  await expect(page.getByRole("button", { name: /copy/i })).toHaveCount(0);
});
