import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

// Supabase Auth requires a CAPTCHA token on password sign-in (ADR 0017).
// Locally and in CI it checks Cloudflare's always-pass test secret, which
// accepts this dummy token.
const CAPTCHA_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing ${name} — this spec needs a real local Supabase stack. Run ` +
        "`npm run supabase:start`, then either export SUPABASE_URL/SUPABASE_ANON_KEY/" +
        "SUPABASE_SERVICE_ROLE_KEY yourself or write them to a gitignored " +
        ".env.rls.local (from `npx supabase status -o env`) — `npm run test:e2e` " +
        "auto-loads that file the same way `npm run test:rls` does.",
    );
  }
  return value;
}

async function signInForHouseholdId(email: string, password: string): Promise<{ userId: string; householdId: string }> {
  const supabaseUrl = requireEnv("SUPABASE_URL");
  const anonKey = requireEnv("SUPABASE_ANON_KEY");

  const anonClient = createClient<Database>(supabaseUrl, anonKey);
  const { data, error } = await anonClient.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: CAPTCHA_TOKEN },
  });
  if (error) {
    throw new Error(`failed to sign in as ${email}: ${error.message}`);
  }

  const userClient = createClient<Database>(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
  const { data: membership, error: membershipError } = await userClient
    .from("household_members")
    .select("household_id")
    .eq("user_id", data.user.id)
    .limit(1)
    .maybeSingle();
  if (membershipError) {
    throw new Error(`failed to resolve a household for ${email}: ${membershipError.message}`);
  }
  if (!membership) {
    throw new Error(`no household found for ${email}`);
  }

  return { userId: data.user.id, householdId: membership.household_id };
}

async function insertOneLocation(
  serviceClient: SupabaseClient<Database>,
  householdId: string,
  name: string,
  parentId: string | null,
): Promise<string> {
  const { data, error } = await serviceClient
    .from("locations")
    .insert({ household_id: householdId, name, parent_id: parentId })
    .select("id")
    .single();
  if (error) {
    throw new Error(`failed to seed location "${name}": ${error.message}`);
  }
  return data.id;
}

/**
 * Seeds a nested chain of locations (e.g. ["Bedroom", "Filing box"] ->
 * Bedroom > Filing box) into `email`'s household via the service-role
 * client (bypasses RLS for setup, same convention as seedHouseholdWithOwner
 * in supabase/tests/). Returns the leaf location's real id. Used by specs
 * whose pages now read real household data instead of the LOCATIONS
 * fixture (home.spec.ts, home-search.spec.ts, browse.spec.ts, stash.spec.ts).
 */
export async function seedLocationChain(email: string, password: string, names: readonly string[]): Promise<string> {
  const ids = await seedLocationChainAllIds(email, password, names);
  return ids[ids.length - 1];
}

/**
 * Same seeding as seedLocationChain, but returns every id in the chain
 * (root first) instead of just the leaf — used where a test needs an
 * ANCESTOR's id specifically (e.g. Browse's own page for a location with a
 * nested child, not the child itself).
 */
export async function seedLocationChainAllIds(
  email: string,
  password: string,
  names: readonly string[],
): Promise<string[]> {
  const { householdId } = await signInForHouseholdId(email, password);
  const serviceClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));

  const ids: string[] = [];
  let parentId: string | null = null;
  for (const name of names) {
    parentId = await insertOneLocation(serviceClient, householdId, name, parentId);
    ids.push(parentId);
  }
  if (ids.length === 0) {
    throw new Error("seedLocationChainAllIds: names must be non-empty");
  }
  return ids;
}

/**
 * A client signed in as `email`, so a spec can call the write functions
 * (`stash_item`, `update_item`, …) exactly as the app does and produce real
 * `activity_events`. Direct table writes are revoked for this role (ADR 0011),
 * and the service-role seeding helpers below deliberately bypass the log.
 */
export async function signedInClient(email: string, password: string): Promise<SupabaseClient<Database>> {
  const anonClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_ANON_KEY"));
  const { data, error } = await anonClient.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: CAPTCHA_TOKEN },
  });
  if (error) {
    throw new Error(`failed to sign in as ${email}: ${error.message}`);
  }
  return createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_ANON_KEY"), {
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
}

/**
 * Seeds one real item into `email`'s household at `locationId` (from
 * seedLocationChain) via the service-role client. Returns the item's real
 * id.
 */
export async function seedItem(
  email: string,
  password: string,
  params: { name: string; locationId: string; detail?: string },
): Promise<string> {
  const { userId, householdId } = await signInForHouseholdId(email, password);
  const serviceClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));

  const { data, error } = await serviceClient
    .from("items")
    .insert({
      household_id: householdId,
      location_id: params.locationId,
      name: params.name,
      detail: params.detail,
      added_by: userId,
    })
    .select("id")
    .single();
  if (error) {
    throw new Error(`failed to seed item "${params.name}": ${error.message}`);
  }
  return data.id;
}

/**
 * Reads a real item row back by name via the service-role client — proof
 * that stash-form.tsx's submit produced an actual persisted row, not just a
 * UI echo. Names used in these tests are unique per test run, so a plain
 * name match is unambiguous.
 */
export async function findItemByName(name: string): Promise<{ id: string; household_id: string } | null> {
  const serviceClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
  const { data, error } = await serviceClient.from("items").select("id, household_id").eq("name", name).maybeSingle();
  if (error) {
    throw new Error(`failed to query item "${name}" back: ${error.message}`);
  }
  return data;
}

/**
 * Seeds a brand-new household (with a real owner user, not the test's own
 * caller) plus one unredeemed invite for it, via the service-role client.
 * `householdName` null seeds an unnamed household, titled after
 * `ownerName` when shown.
 * Returns the invite's real code and the household's id — used by
 * join-invite.spec.ts, which needs a real, redeemable invite to land on
 * without also driving the full Invite-partner UI (already covered
 * end-to-end by invite-partner.spec.ts) just to get one.
 */
export async function seedInviteForNewHousehold(
  householdName: string | null,
  ownerName?: string,
): Promise<{ code: string; householdId: string }> {
  const serviceClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));

  const { data: userData, error: userError } = await serviceClient.auth.admin.createUser({
    email: `e2e-join-inviter-${randomUUID()}@example.com`,
    password: "a-long-enough-test-password-1!",
    email_confirm: true,
    // handle_new_user turns this into the owner's display name.
    ...(ownerName === undefined ? {} : { user_metadata: { display_name: ownerName } }),
  });
  if (userError) {
    throw new Error(`failed to seed inviter user: ${userError.message}`);
  }

  const { data: household, error: householdError } = await serviceClient
    .from("households")
    .insert({ name: householdName })
    .select()
    .single();
  if (householdError) {
    throw new Error(`failed to seed household "${String(householdName)}": ${householdError.message}`);
  }

  const { error: memberError } = await serviceClient
    .from("household_members")
    .insert({ household_id: household.id, user_id: userData.user.id, role: "owner" });
  if (memberError) {
    throw new Error(`failed to seed inviter membership: ${memberError.message}`);
  }

  const { data: invite, error: inviteError } = await serviceClient
    .from("invites")
    .insert({ household_id: household.id, created_by: userData.user.id })
    .select("code")
    .single();
  if (inviteError) {
    throw new Error(`failed to seed invite: ${inviteError.message}`);
  }

  return { code: invite.code, householdId: household.id };
}

/**
 * Uses up `code` the real way: a freshly created (service-role) user signs
 * in from Node and calls redeem_invite. With two people per household, the
 * household is full afterwards, which is what a third person opening the
 * same link runs into.
 */
export async function redeemInviteAsNewUser(code: string): Promise<void> {
  const serviceClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
  const email = `e2e-redeemer-${randomUUID()}@example.com`;
  const password = "a-long-enough-test-password-1!";
  const { error: userError } = await serviceClient.auth.admin.createUser({ email, password, email_confirm: true });
  if (userError) {
    throw new Error(`failed to seed redeemer: ${userError.message}`);
  }
  const client = await signedInClient(email, password);
  const { error } = await client.rpc("redeem_invite", { p_code: code });
  if (error) {
    throw new Error(`failed to redeem ${code}: ${error.message}`);
  }
}

/**
 * Signs in as the given user from Node (not the browser under test) and
 * counts their household_members rows — used to prove household-bootstrap
 * doesn't create duplicate households, without depending on any UI
 * surfacing that count (the app's real pages are still fixture-backed).
 * Mirrors the signInAs pattern already established in supabase/tests/.
 */
export async function countHouseholdsForUser(email: string, password: string): Promise<number> {
  return (await householdIdsForUser(email, password)).length;
}

/**
 * Same sign-in-from-Node read as countHouseholdsForUser, but returns the
 * household ids themselves — for asserting WHICH household a user ended up
 * in, not just how many.
 */
export async function householdIdsForUser(email: string, password: string): Promise<string[]> {
  const supabaseUrl = requireEnv("SUPABASE_URL");
  const anonKey = requireEnv("SUPABASE_ANON_KEY");

  const anonClient = createClient<Database>(supabaseUrl, anonKey);
  const { data, error } = await anonClient.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: CAPTCHA_TOKEN },
  });
  if (error) {
    throw new Error(`failed to sign in as ${email} for a household check: ${error.message}`);
  }

  const userClient = createClient<Database>(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
  const { data: memberships, error: membershipError } = await userClient
    .from("household_members")
    .select("household_id")
    .eq("user_id", data.user.id);
  if (membershipError) {
    throw new Error(`failed to read household_members for ${email}: ${membershipError.message}`);
  }
  return memberships.map((row) => row.household_id);
}

/**
 * Adds a freshly created (service-role) user to a household as its second
 * member — households hold two people at most (ADR 0015), so this is how
 * specs reach the "household full" states without a second browser.
 */
export async function addSeededPartner(householdId: string): Promise<void> {
  const serviceClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));

  const { data: userData, error: userError } = await serviceClient.auth.admin.createUser({
    email: `e2e-partner-${randomUUID()}@example.com`,
    password: "a-long-enough-test-password-1!",
    email_confirm: true,
  });
  if (userError) {
    throw new Error(`failed to seed partner user: ${userError.message}`);
  }

  const { error: memberError } = await serviceClient
    .from("household_members")
    .insert({ household_id: householdId, user_id: userData.user.id, role: "member" });
  if (memberError) {
    throw new Error(`failed to seed partner membership: ${memberError.message}`);
  }
}

/** addSeededPartner for the household `email` signs in to. */
export async function addSeededPartnerFor(email: string, password: string): Promise<void> {
  const { householdId } = await signInForHouseholdId(email, password);
  await addSeededPartner(householdId);
}

/**
 * Seeds `count` top-level places at once (service role: no caps, no events),
 * for specs that need a household at its place limit. Returns their ids.
 */
export async function seedTopLevelPlaces(email: string, password: string, count: number): Promise<string[]> {
  const { householdId } = await signInForHouseholdId(email, password);
  const serviceClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
  const rows = Array.from({ length: count }, (_, index) => ({
    household_id: householdId,
    name: `Place ${String(index + 1)}`,
  }));
  const { data, error } = await serviceClient.from("locations").insert(rows).select("id");
  if (error) {
    throw new Error(`failed to seed ${String(count)} places: ${error.message}`);
  }
  return data.map((row) => row.id);
}

/** Seeds `count` items into one place at once (service role: no caps, no events). */
export async function seedItems(email: string, password: string, locationId: string, count: number): Promise<void> {
  const { userId, householdId } = await signInForHouseholdId(email, password);
  const serviceClient = createClient<Database>(requireEnv("SUPABASE_URL"), requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
  const rows = Array.from({ length: count }, (_, index) => ({
    household_id: householdId,
    location_id: locationId,
    name: `Thing ${String(index + 1)}`,
    added_by: userId,
  }));
  const { error } = await serviceClient.from("items").insert(rows);
  if (error) {
    throw new Error(`failed to seed ${String(count)} items: ${error.message}`);
  }
}
