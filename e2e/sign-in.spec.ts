import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect } from "./turnstile";
import { ONBOARDING_HEADING } from "@/lib/stuff-heading";
import { countHouseholdsForUser } from "./supabase-test-client";
import { signOutViaMenu, skipGuidedSetup } from "./utils";
import { ONBOARDING_PATH, STUFF_PATH } from "@/lib/routes";

// Runs against a real local Supabase stack — see sign-up.spec.ts's header
// comment. Each test creates its own fresh account through the real
// sign-up UI (no direct supabase-js calls from e2e) rather than assuming a
// seeded fixture user exists, since this task doesn't seed one.
const TEST_PASSWORD = "correct-horse-battery-1";

async function signUpFreshAccount(page: Page): Promise<string> {
  const email = `e2e-signin-${randomUUID()}@example.com`;
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("E2E Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(ONBOARDING_PATH);
  return email;
}

test("sign-up, sign-out, and sign-in with the same credentials round-trip back to /", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });
  page.on("pageerror", (err) => {
    consoleErrors.push(err.message);
  });

  const email = await signUpFreshAccount(page);
  // A new household opens on the guided onboarding (ONBOARDING_PATH).
  await expect(page.getByRole("heading", { level: 1, name: ONBOARDING_HEADING })).toBeVisible();
  // A new household opens on the guided onboarding, which hides the nav.
  await skipGuidedSetup(page);

  await signOutViaMenu(page);
  await page.waitForURL("/sign-in");
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  await page.waitForURL(STUFF_PATH);
  await expect(page.getByRole("heading", { level: 1, name: "What are you looking for?" })).toBeVisible();

  expect(consoleErrors).toEqual([]);

  // The account was bootstrapped once on sign-up and household-bootstrap
  // ran again on this sign-in (SignInForm calls it unconditionally on
  // every success) — still exactly one household, not two.
  // create_household is intentionally non-idempotent (see
  // src/server/services/household.ts), so this is the real regression this
  // task exists to prevent.
  expect(await countHouseholdsForUser(email, TEST_PASSWORD)).toBe(1);
});

test("wrong password on a real account shows Supabase's actual error message, not a generic one", async ({ page }) => {
  const email = await signUpFreshAccount(page);
  await signOutViaMenu(page);
  await page.waitForURL("/sign-in");

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("definitely-the-wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();

  // Scoped to the <form> — a bare page.getByRole("alert") also matches
  // Next's own route announcer (#__next-route-announcer__, role="alert",
  // aria-live="assertive"), which is a real, unrelated element on every
  // page and would make this a strict-mode violation otherwise.
  const form = page.locator("form");
  await expect(form.getByRole("alert")).toBeVisible();
  await expect(form.getByRole("alert")).toHaveText(/invalid/i);
  // Stays on /sign-in — a rejected sign-in never navigates away.
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("empty fields on sign-in show real inline errors and never navigate away", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("button", { name: "Sign in" }).click();

  await expect(page.getByText("Enter your email address.")).toBeVisible();
  await expect(page.getByText("Enter your password.")).toBeVisible();
  await expect(page).toHaveURL(/\/sign-in$/);
});

test("the app's bottom nav (tabs and sign-out alike) doesn't appear on /sign-in itself", async ({ page }) => {
  // Regression coverage — see sign-up.spec.ts's matching comment. The
  // sign-out piece of this used to be visible and clickable here too,
  // which never actually redirected anywhere new (already on /sign-in)
  // and left its own loading state stuck on "Signing out…" forever.
  await page.goto("/sign-in");
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Household menu" })).toHaveCount(0);
});

test("the sign-in form is keyboard-reachable in a sensible order with real label associations", async ({ page }) => {
  await page.goto("/sign-in");

  await page.getByLabel("Email").focus();
  await expect(page.getByLabel("Email")).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Password")).toBeFocused();

  // "Forgot your password?" sits between the password field and the
  // submit button (added by the forgot/reset-password task) — keyboard
  // order follows visual order, so it comes before "Sign in".
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Forgot your password?" })).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Sign in" })).toBeFocused();
});
