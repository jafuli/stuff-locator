import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { test, expect } from "./turnstile";
import { expectNoSeriousAxeViolations } from "./axe";
import {
  addSeededPartner,
  countHouseholdsForUser,
  householdIdsForUser,
  redeemInviteAsNewUser,
  seedInviteForNewHousehold,
  signedInClient,
} from "./supabase-test-client";
import { signOutViaMenu } from "./utils";
import { ONBOARDING_PATH, STUFF_PATH } from "@/lib/routes";

// Redeem-invite landing (/join/[code]) — the other half of Invite-partner
// UI's `${origin}/join/${code}` link. Every test seeds a real inviter
// household + invite code via the service-role client
// (seedInviteForNewHousehold), then drives the actual landing flow through
// the browser. Real invite GENERATION through the UI is already covered
// end-to-end by invite-partner.spec.ts — this file is about redemption.
//
// The critical thing every "join" test proves, not just asserts: the
// joiner ends up in EXACTLY the inviter's household, not a
// bootstrap-created one in addition to it (this task's AC #2) — checked
// via countHouseholdsForUser, the same helper already built "to prove
// household-bootstrap doesn't create duplicate households."
const TEST_PASSWORD = "correct-horse-battery-1";

async function signUpFreshAccount(page: Page): Promise<string> {
  const email = `e2e-join-${randomUUID()}@example.com`;
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("E2E Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(ONBOARDING_PATH);
  return email;
}

test("signed-out arrival: sign up through the invite link, auto-redeem, and end up in exactly the inviter's household", async ({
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

  // Unnamed, as every real household starts: titled after its owner.
  const { code } = await seedInviteForNewHousehold(null, "Maayan Cohen");
  const email = `e2e-join-${randomUUID()}@example.com`;

  await page.goto(`/join/${code}`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { level: 1, name: "Join a household" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toBeVisible();

  await page.getByLabel("Your name").fill("E2E Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();

  const status = page.getByRole("status");
  await expect(status).toBeVisible();
  await expect(status).toContainText("You've joined Maayan's household");
  await expect(status).not.toContainText("'s home");
  await expect(status.getByRole("link", { name: "Go to Stuff Locator" })).toHaveAttribute("href", STUFF_PATH);

  // The critical assertion (AC #2): exactly one household, the inviter's —
  // not a bootstrap-created one in addition to it.
  expect(await countHouseholdsForUser(email, TEST_PASSWORD)).toBe(1);

  await status.getByRole("link", { name: "Go to Stuff Locator" }).click();
  await page.waitForURL(STUFF_PATH);
  await expect(page.getByRole("heading", { level: 1, name: "What are you looking for?" })).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test("an already-signed-in visitor redeems automatically, with no sign-up/sign-in form shown", async ({ page }) => {
  const { code, householdId } = await seedInviteForNewHousehold("Itamar's home");
  const email = await signUpFreshAccount(page);

  await page.goto(`/join/${code}`);
  await page.waitForLoadState("networkidle");

  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  const status = page.getByRole("status");
  await expect(status).toBeVisible();
  await expect(status.getByText("Itamar's home")).toBeVisible();

  // Bootstrap gave this user an empty household at sign-up; redeem_invite
  // removes it on join (docs/adr/0008), so they end up in exactly one
  // household — the invited one.
  expect(await householdIdsForUser(email, TEST_PASSWORD)).toEqual([householdId]);
});

test("an invalid code says so before any form, so no account is made for nothing", async ({ page }) => {
  await page.goto("/join/000000000000");
  await page.waitForLoadState("networkidle");

  await expect(page.getByRole("heading", { level: 1, name: "This invite link isn't valid" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  await expect(page.getByRole("textbox")).toHaveCount(0);
});

test("toggling to sign-in and joining via an existing account also redeems correctly", async ({ page }) => {
  const email = await signUpFreshAccount(page);
  await signOutViaMenu(page);
  await page.waitForURL("/sign-in");

  const { code, householdId } = await seedInviteForNewHousehold("Shared home");

  await page.goto(`/join/${code}`);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Already have an account? Sign in" }).click();

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();

  const status = page.getByRole("status");
  await expect(status).toBeVisible();
  await expect(status.getByText("Shared home")).toBeVisible();
  // Their empty bootstrap household is removed on join (ADR 0008).
  expect(await householdIdsForUser(email, TEST_PASSWORD)).toEqual([householdId]);
});

test("a third person opening a used link sees 'already full' with no form, and can start their own", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      consoleErrors.push(msg.text());
    }
  });

  const { code } = await seedInviteForNewHousehold(`Used ${randomUUID().slice(0, 8)}`);
  await redeemInviteAsNewUser(code);

  await page.goto(`/join/${code}`);
  await page.waitForLoadState("networkidle");

  await expect(page.getByRole("heading", { level: 1, name: "This household is already full" })).toBeVisible();
  await expect(page.getByText("Stuff Locator households are for two people.")).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create account" })).toHaveCount(0);
  await expectNoSeriousAxeViolations(page, "join: already full");

  // Keyboard: the way out is reachable and shows its focus ring.
  const startOwn = page.getByRole("link", { name: "Start your own household" });
  await startOwn.focus();
  await expect(startOwn).toBeFocused();

  // 320px: nothing scrolls sideways.
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(
    0,
  );

  await page.keyboard.press("Enter");
  await page.waitForURL("/sign-up");
  expect(consoleErrors).toEqual([]);
});

test("a live link to a full household says 'already full' up front, too", async ({ page }) => {
  const { code, householdId } = await seedInviteForNewHousehold(`Full ${randomUUID().slice(0, 8)}`);
  await addSeededPartner(householdId);

  await page.goto(`/join/${code}`);
  await page.waitForLoadState("networkidle");

  await expect(page.getByRole("heading", { level: 1, name: "This household is already full" })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
});

test("the race: someone joins between opening the link and submitting; same message, and no household until chosen", async ({
  page,
}) => {
  const { code, householdId } = await seedInviteForNewHousehold(`Race ${randomUUID().slice(0, 8)}`);
  const email = `e2e-join-race-${randomUUID()}@example.com`;

  await page.goto(`/join/${code}`);
  await page.waitForLoadState("networkidle");
  await page.getByLabel("Your name").fill("E2E Tester");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);

  // The partner joins while this form is still open.
  await addSeededPartner(householdId);
  await page.getByRole("button", { name: "Create account" }).click();

  const heading = page.getByRole("heading", { level: 1, name: "This household is already full" });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();
  await expect(page.getByText(/Your account is ready/i)).toHaveCount(0);
  await expectNoSeriousAxeViolations(page, "join: race lands on already full");

  // The account exists, but no household was made for it behind its back.
  expect(await countHouseholdsForUser(email, TEST_PASSWORD)).toBe(0);

  // Choosing to start one is what makes it, and onboarding starts there.
  await page.getByRole("button", { name: "Start your own household" }).click();
  await page.waitForURL(ONBOARDING_PATH);
  await expect(page.getByRole("heading", { name: "Stash something filed away" })).toBeVisible();
  const households = await householdIdsForUser(email, TEST_PASSWORD);
  expect(households).toHaveLength(1);
  expect(households).not.toContain(householdId);
});

test("a member opening their own household's link is told they're already in it", async ({ page }) => {
  const email = await signUpFreshAccount(page);
  const client = await signedInClient(email, TEST_PASSWORD);
  const { data: invite, error } = await client.rpc("create_invite");
  if (error) {
    throw new Error(error.message);
  }

  await page.goto(`/join/${invite.code}`);
  await page.waitForLoadState("networkidle");

  await expect(page.getByRole("heading", { level: 1, name: "You're already in this household" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Stuff Locator" })).toHaveAttribute("href", STUFF_PATH);
});
