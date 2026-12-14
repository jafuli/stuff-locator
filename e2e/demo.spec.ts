import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import type { Page } from "@playwright/test";
import { test, expect } from "./turnstile";
import { expectNoSeriousAxeViolations } from "./axe";
import { openHouseholdMenu } from "./utils";
import type { Database } from "@/lib/database.types";
import { DEMO_ENDED_PATH, DEMO_PATH, ONBOARDING_PATH, STUFF_PATH } from "@/lib/routes";

// The demo (ADR 0017, Notion task "Demo account", criterion 13). Each test
// starts its own demo through the real /demo page: Turnstile (stubbed in
// the browser by ./turnstile, still verified by Auth), an anonymous
// sign-in, start_demo(). The service client only inspects and breaks
// things from outside, the way an expiry or a deleted user would.

// In order, in one worker: the last test removes the demo partner for a
// moment, which would break any other demo starting at the same time.
// Nothing outside this file starts a demo.
test.describe.configure({ mode: "default" });

function serviceClient() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("demo.spec.ts needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (see .env.rls.local).");
  }
  return createClient<Database>(url, key, { auth: { persistSession: false } });
}

async function startDemo(page: Page): Promise<void> {
  await page.goto(DEMO_PATH);
  await enterDemo(page);
}

/**
 * /demo lists its steps with "done" and then waits for "Go to demo account",
 * which leads to the guided onboarding.
 */
async function enterDemo(page: Page): Promise<void> {
  const go = page.getByRole("link", { name: "Go to demo account" });
  await expect(go).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Setting up your demo household… done")).toBeVisible();
  await go.click();
  await page.waitForURL(ONBOARDING_PATH);
}

/**
 * The page's own user id, read from the Supabase auth cookie (@supabase/ssr
 * stores the session as "base64-<json>", split into .0/.1 chunks when long).
 */
async function demoUserId(page: Page): Promise<string> {
  const chunks = (await page.context().cookies())
    .filter((cookie) => /-auth-token(\.\d+)?$/.test(cookie.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((cookie) => cookie.value)
    .join("");
  const json = Buffer.from(decodeURIComponent(chunks).replace(/^base64-/, ""), "base64url").toString("utf8");
  const session = JSON.parse(json) as { user?: { id?: string } };
  const id = session.user?.id;
  if (!id) {
    throw new Error("no signed-in user in the auth cookie");
  }
  return id;
}

async function demoHouseholdOf(userId: string): Promise<string | null> {
  const { data } = await serviceClient()
    .from("household_members")
    .select("household_id")
    .eq("user_id", userId)
    .maybeSingle();
  return data?.household_id ?? null;
}

async function skipToLastStep(page: Page): Promise<void> {
  for (const step of [1, 2, 3]) {
    await expect(page.getByText(`Step ${String(step)} of 4`)).toBeVisible();
    await page.getByRole("button", { name: "Skip this step" }).click();
  }
}

test("/demo lists its steps as done, then Go to demo account opens the wizard over a seeded household, nav hidden", async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message));

  await startDemo(page);

  await expect(page.getByText("Demo household")).toBeVisible();
  await expect(page.getByText("Step 1 of 4")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);

  // Step 2's picker already knows the seeded places: three letters reach Garage › Shelf.
  await page.getByRole("button", { name: "Skip this step" }).click();
  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  await page.getByRole("combobox").fill("gar");
  await expect(page.getByRole("option", { name: /Garage › Shelf/ }).first()).toBeVisible();

  expect(consoleErrors).toEqual([]);
});

test("the demo's Stuff screen (wizard and marker) has no critical or serious axe violations", async ({ page }) => {
  await startDemo(page);
  await page.waitForLoadState("networkidle");
  await expectNoSeriousAxeViolations(page, "demo household");
});

test("the demo's last step says Maya is already in; Finish shows the seeded Stuff and the nav", async ({ page }) => {
  await startDemo(page);
  await skipToLastStep(page);

  await expect(page.getByRole("heading", { name: "Maya's already in" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Invite your partner" })).toHaveCount(0);
  // Finish is the way out of the last step; there is no skip there.
  await expect(page.getByRole("button", { name: "Skip guided setup" })).toHaveCount(0);
  await page.getByRole("button", { name: "Finish" }).click();

  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  await expect(page.getByText("Passports").first()).toBeVisible();
  await expect(page.getByText("Demo household")).toBeVisible();
});

test("the marker is on Activity and Browse too, and Activity shows both Maya and the reviewer", async ({ page }) => {
  await startDemo(page);

  await page.goto("/activity");
  await expect(page.getByText("Demo household")).toBeVisible();
  await expect(page.getByText(/Maya/).first()).toBeVisible();
  await expect(page.getByText(/Guest/).first()).toBeVisible();

  await page.goto("/browse");
  await expect(page.getByText("Demo household")).toBeVisible();
  await expect(page.getByRole("link", { name: /Garage/ }).first()).toBeVisible();
});

test("a real account never sees the marker, and on /demo is asked to sign out first", async ({ page }) => {
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("E2E Tester");
  await page.getByLabel("Email").fill(`e2e-demo-${randomUUID()}@example.com`);
  await page.getByLabel("Password").fill("correct-horse-battery-1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL(ONBOARDING_PATH);

  await expect(page.getByText("Demo household")).toHaveCount(0);

  await page.goto(DEMO_PATH);
  await expect(page.getByText(/You're signed in as/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out and try the demo" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Back to my stuff" })).toBeVisible();
});

test("returning to /demo with a live demo goes straight back to it, without a second demo", async ({ page }) => {
  await startDemo(page);
  const userId = await demoUserId(page);
  const household = await demoHouseholdOf(userId);

  await page.goto(DEMO_PATH);
  await page.waitForURL(ONBOARDING_PATH);

  expect(await demoUserId(page)).toBe(userId);
  expect(await demoHouseholdOf(userId)).toBe(household);
});

test("invites are off in the demo, with a notice saying why", async ({ page }) => {
  await startDemo(page);
  await page.goto("/settings/invite");
  await expect(page.getByText(/Invites are off in the demo/)).toBeVisible();
});

test("sign-out ends the demo: the ended page, and the household and user are gone", async ({ page }) => {
  await startDemo(page);
  const userId = await demoUserId(page);
  const household = await demoHouseholdOf(userId);
  expect(household).not.toBeNull();

  // The wizard has no nav; openHouseholdMenu skips the setup first.
  await openHouseholdMenu(page);
  await expect(page.getByText("Signing out ends the demo. Nothing in it is kept.")).toBeVisible();
  await page.getByRole("button", { name: "Sign out" }).click();

  await page.waitForURL(DEMO_ENDED_PATH);
  await expect(page.getByRole("heading", { name: "Your demo has ended" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Start a new demo" })).toBeVisible();

  const service = serviceClient();
  const { data: left } = await service
    .from("households")
    .select("id")
    .eq("id", household ?? "");
  expect(left).toEqual([]);
  const { data: user } = await service.auth.admin.getUserById(userId);
  expect(user.user).toBeNull();

  // Signed out: the app is closed again.
  await page.goto(STUFF_PATH);
  await expect(page).not.toHaveURL(new RegExp(`${STUFF_PATH}$`));
});

test("a demo deleted from outside (the cron) sends the next page load to the ended page", async ({ page }) => {
  await startDemo(page);
  const userId = await demoUserId(page);

  const service = serviceClient();
  const household = await demoHouseholdOf(userId);
  await service
    .from("households")
    .update({ demo_expires_at: new Date(Date.now() - 60_000).toISOString() })
    .eq("id", household ?? "");
  const anon = createClient<Database>(process.env.SUPABASE_URL ?? "", process.env.SUPABASE_ANON_KEY ?? "", {
    auth: { persistSession: false },
  });
  const { error } = await anon.rpc("cleanup_demos");
  expect(error).toBeNull();

  await page.goto(STUFF_PATH);
  await page.waitForURL(DEMO_ENDED_PATH);
  await expect(page.getByRole("heading", { name: "Your demo has ended" })).toBeVisible();

  await page.getByRole("link", { name: "Start a new demo" }).click();
  await enterDemo(page);
  await expect(page.getByText("Demo household")).toBeVisible();
});

test("/demo says the demo isn't available, and Try again works once she's back", async ({ page }) => {
  const service = serviceClient();
  const { data: partner, error } = await service.from("demo_partner").select("user_id").single();
  if (error) {
    throw new Error(`run npm run seed:demo-partner first: ${error.message}`);
  }
  await service.from("demo_partner").delete().eq("singleton", true);
  try {
    await page.goto(DEMO_PATH);
    await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveText("The demo isn't available right now.");
  } finally {
    await service.from("demo_partner").insert({ user_id: partner.user_id });
  }

  await page.getByRole("button", { name: "Try again" }).click();
  await enterDemo(page);
});

test("at 320px the demo's pages don't scroll sideways", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const overflow = () =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  await page.goto(DEMO_PATH);
  expect(await overflow()).toBe(0);
  await expect(page.getByRole("link", { name: "Go to demo account" })).toBeVisible({ timeout: 15_000 });
  expect(await overflow()).toBe(0);
  await enterDemo(page);
  await expect(page.getByText("Demo household")).toBeVisible();
  expect(await overflow()).toBe(0);

  await openHouseholdMenu(page);
  await expect(page.getByText("Signing out ends the demo. Nothing in it is kept.")).toBeVisible();
  expect(await overflow()).toBe(0);
  await page.getByRole("button", { name: "Sign out" }).click();

  await page.waitForURL(DEMO_ENDED_PATH);
  expect(await overflow()).toBe(0);
});
