// Integration test for demo households
// (20261213140000_demo_households.sql, ADR 0017) — NOT part of `npm run test`.
// Requires a running local Supabase stack with anonymous sign-ins enabled
// (supabase/config.toml) and the partner seeded (`npm run seed:demo-partner`,
// which `npm run supabase:start` runs for you); run with `npm run test:rls`.
//
// Proves:
//   - start_demo seeds the template: nested places including the wizard's
//     hint places, items from both members, an activity history from both,
//     every timestamp relative to now, a 24h expiry, onboarding not done
//   - start_demo is idempotent per user
//   - two demos are isolated from each other (reads and writes)
//   - the guards: anonymous users can't create or join a household (SL006),
//     a demo can't make invites (SL007), a real account can't start or end
//     a demo (SL009), a missing partner is a clear SL008, and a member can't
//     touch demo_expires_at
//   - end_demo deletes the household and the anonymous user, not the partner
//   - cleanup_demos (as anon, like the cron) deletes expired demos and old
//     orphaned anonymous users, in an order the foreign keys accept, and
//     never touches the partner, a live demo, or a real user
//
// The tests in this file run in order (vitest's default within a file); the
// SL008 test briefly removes the demo_partner row and restores it.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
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
      `Missing ${name}. Run \`npm run supabase:start\` then \`npx supabase ` +
        "status -o env\` to get API_URL/ANON_KEY/SERVICE_ROLE_KEY, and either " +
        "export them as SUPABASE_URL/SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY " +
        "yourself, or write them to a gitignored .env.rls.local so " +
        "`npm run test:rls` loads them automatically every time.",
    );
  }
  return value;
}

const SUPABASE_URL = requireEnv("SUPABASE_URL");
const ANON_KEY = requireEnv("SUPABASE_ANON_KEY");
const SERVICE_ROLE_KEY = requireEnv("SUPABASE_SERVICE_ROLE_KEY");

const serviceClient = createClient<Database>(SUPABASE_URL, SERVICE_ROLE_KEY);
const anonClient = createClient<Database>(SUPABASE_URL, ANON_KEY);

const ANONYMOUS_REFUSED = "SL006";
const INVITES_OFF_IN_DEMO = "SL007";
const DEMO_UNAVAILABLE = "SL008";
const NOT_A_DEMO = "SL009";

/**
 * auth.users isn't exposed through PostgREST, so backdating a user's
 * created_at (to make an "old" orphan) goes through psql in the local
 * database container, as scripts/measure-db.mts does.
 */
function psql(sql: string): string {
  const config = readFileSync(path.join(process.cwd(), "supabase", "config.toml"), "utf8");
  const projectId = /^project_id\s*=\s*"([^"]+)"/m.exec(config)?.[1];
  if (!projectId) {
    throw new Error("no project_id in supabase/config.toml");
  }
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      `supabase_db_${projectId}`,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-v",
      "ON_ERROR_STOP=1",
      "-At",
      "-q",
    ],
    { input: sql, encoding: "utf8" },
  );
}

interface Session {
  userId: string;
  client: SupabaseClient<Database>;
}

function clientFor(accessToken: string): SupabaseClient<Database> {
  return createClient<Database>(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

async function signInAnonymously(): Promise<Session> {
  const client = createClient<Database>(SUPABASE_URL, ANON_KEY);
  const { data, error } = await client.auth.signInAnonymously({
    options: { data: { display_name: "Guest" }, captchaToken: CAPTCHA_TOKEN },
  });
  if (error || !data.session || !data.user) {
    throw new Error(`failed to sign in anonymously: ${error?.message ?? "no session"}`);
  }
  return { userId: data.user.id, client: clientFor(data.session.access_token) };
}

async function signUpReal(label: string): Promise<Session> {
  const email = `demo-test-${label}-${randomUUID()}@example.com`;
  const password = "a-long-enough-test-password-1!";
  const { data: created, error: createError } = await serviceClient.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (createError) {
    throw new Error(`failed to create test user "${label}": ${createError.message}`);
  }
  const client = createClient<Database>(SUPABASE_URL, ANON_KEY);
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
    options: { captchaToken: CAPTCHA_TOKEN },
  });
  if (error) {
    throw new Error(`failed to sign in as ${email}: ${error.message}`);
  }
  return { userId: created.user.id, client: clientFor(data.session.access_token) };
}

async function partnerId(): Promise<string> {
  const { data, error } = await serviceClient.from("demo_partner").select("user_id").single();
  if (error) {
    throw new Error(`no demo partner; run \`npm run seed:demo-partner\`: ${error.message}`);
  }
  return data.user_id;
}

async function userExists(userId: string): Promise<boolean> {
  const { data } = await serviceClient.auth.admin.getUserById(userId);
  return data.user !== null;
}

async function householdExists(householdId: string): Promise<boolean> {
  const { data, error } = await serviceClient.from("households").select("id").eq("id", householdId);
  if (error) {
    throw new Error(error.message);
  }
  return data.length === 1;
}

async function startDemo(): Promise<Session & { householdId: string }> {
  const session = await signInAnonymously();
  const { data, error } = await session.client.rpc("start_demo");
  if (error) {
    throw new Error(`start_demo failed: ${error.message}`);
  }
  return { ...session, householdId: data };
}

async function pathsOf(client: SupabaseClient<Database>): Promise<string[]> {
  const { data, error } = await client.from("locations").select("id, parent_id, name");
  if (error) {
    throw new Error(error.message);
  }
  const byId = new Map(data.map((place) => [place.id, place]));
  return data.map((place) => {
    const names: string[] = [];
    for (let at: typeof place | undefined = place; at; at = at.parent_id ? byId.get(at.parent_id) : undefined) {
      names.unshift(at.name);
    }
    return names.join(" › ");
  });
}

describe("demo households", () => {
  const usersToDelete: string[] = [];
  const householdsToDelete: string[] = [];

  afterAll(async () => {
    for (const householdId of householdsToDelete) {
      await serviceClient.from("items").delete().eq("household_id", householdId);
      await serviceClient.from("households").delete().eq("id", householdId);
    }
    for (const userId of usersToDelete) {
      await serviceClient.auth.admin.deleteUser(userId);
    }
  });

  async function trackedDemo(): Promise<Session & { householdId: string }> {
    const demo = await startDemo();
    usersToDelete.push(demo.userId);
    householdsToDelete.push(demo.householdId);
    return demo;
  }

  test("start_demo seeds the household from the template, with every date relative to now", async () => {
    const before = Date.now();
    const demo = await trackedDemo();
    const maya = await partnerId();

    const { data: household } = await demo.client
      .from("households")
      .select("demo_expires_at, onboarding_completed_at")
      .eq("id", demo.householdId)
      .single();
    expect(household?.onboarding_completed_at).toBeNull();
    const expiresAt = Date.parse(household?.demo_expires_at ?? "");
    expect(expiresAt - before).toBeGreaterThan(24 * 3600_000 - 60_000);
    expect(expiresAt - before).toBeLessThan(24 * 3600_000 + 60_000);

    const { data: members } = await demo.client.from("household_members").select("user_id, role");
    expect(members).toEqual(
      expect.arrayContaining([
        { user_id: demo.userId, role: "owner" },
        { user_id: maya, role: "member" },
      ]),
    );
    expect(members).toHaveLength(2);

    const { data: mayaProfile } = await demo.client
      .from("profiles")
      .select("display_name")
      .eq("user_id", maya)
      .single();
    expect(mayaProfile?.display_name).toBe("Maya");

    const paths = await pathsOf(demo.client);
    expect(paths).toEqual(
      expect.arrayContaining([
        "Office › Cabinet",
        "Garage › Shelf",
        "Hallway › Key hook",
        "Bedroom › Wardrobe › Top shelf › Shoebox",
      ]),
    );
    // Well under the caps (ADR 0015: 100 places, 100 items).
    expect(paths.length).toBeLessThanOrEqual(25);

    const { data: items } = await demo.client.from("items").select("name, added_by, added_at, last_moved_at");
    expect(items?.length).toBeGreaterThanOrEqual(10);
    expect(items?.length).toBeLessThanOrEqual(20);
    expect(new Set(items?.map((item) => item.added_by))).toEqual(new Set([demo.userId, maya]));
    expect(items?.some((item) => item.name === "Hand saw")).toBe(true);

    const { data: events } = await demo.client.from("activity_events").select("actor_id, kind, from_text, created_at");
    expect(new Set(events?.map((event) => event.actor_id))).toEqual(new Set([demo.userId, maya]));
    expect(events?.some((event) => event.kind === "item_moved" && event.from_text !== null)).toBe(true);

    // Relative dates: everything is in the past, and spread over weeks.
    const times = [
      ...(events ?? []).map((event) => Date.parse(event.created_at)),
      ...(items ?? []).map((item) => Date.parse(item.added_at)),
    ];
    const now = Date.now();
    for (const time of times) {
      expect(time).toBeLessThanOrEqual(now);
      expect(now - time).toBeLessThan(30 * 24 * 3600_000);
    }
    expect(now - Math.min(...times)).toBeGreaterThan(14 * 24 * 3600_000);
    expect(now - Math.max(...times)).toBeLessThan(24 * 3600_000);
  });

  test("start_demo is idempotent per user", async () => {
    const demo = await trackedDemo();
    const { count: itemsBefore } = await demo.client.from("items").select("id", { count: "exact", head: true });

    const again = await demo.client.rpc("start_demo");
    expect(again.error).toBeNull();
    expect(again.data).toBe(demo.householdId);

    const { count: itemsAfter } = await demo.client.from("items").select("id", { count: "exact", head: true });
    expect(itemsAfter).toBe(itemsBefore);
    const { data: memberships } = await serviceClient
      .from("household_members")
      .select("household_id")
      .eq("user_id", demo.userId);
    expect(memberships).toHaveLength(1);
  });

  test("one demo can't read or write another demo's household", async () => {
    const a = await trackedDemo();
    const b = await trackedDemo();

    const { data: aItems } = await a.client.from("items").select("id, location_id");
    const target = aItems?.[0];
    expect(target).toBeDefined();
    if (!target) return;

    for (const table of ["items", "locations", "activity_events", "household_members"] as const) {
      const { data, error } = await b.client.from(table).select("household_id").eq("household_id", a.householdId);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }

    const moved = await b.client.rpc("move_item", { p_item_id: target.id, p_new_location_id: target.location_id });
    expect(moved.error).not.toBeNull();
    const deleted = await b.client.rpc("delete_item", { p_item_id: target.id });
    expect(deleted.error).not.toBeNull();
    const stashed = await b.client.rpc("stash_item", { p_name: "Intruder", p_location_id: target.location_id });
    expect(stashed.error).not.toBeNull();

    const { data: stillThere } = await serviceClient.from("items").select("id").eq("id", target.id);
    expect(stillThere).toHaveLength(1);
  });

  test("a demo works like a real household through the ordinary writers", async () => {
    const demo = await trackedDemo();
    const stashed = await demo.client.rpc("stash_item", {
      p_name: "Reviewer's umbrella",
      p_new_path: ["Hallway", "Coat rack"],
    });
    expect(stashed.error).toBeNull();
    const { data: event } = await demo.client
      .from("activity_events")
      .select("actor_id, to_text")
      .eq("subject_name", "Reviewer's umbrella")
      .single();
    expect(event).toEqual({ actor_id: demo.userId, to_text: "Hallway › Coat rack" });
  });

  test("anonymous users can't create or join a household", async () => {
    const anonymous = await signInAnonymously();
    usersToDelete.push(anonymous.userId);

    const created = await anonymous.client.rpc("create_household");
    expect(created.error?.code).toBe(ANONYMOUS_REFUSED);

    const redeemed = await anonymous.client.rpc("redeem_invite", { p_code: "000000000000" });
    expect(redeemed.error?.code).toBe(ANONYMOUS_REFUSED);
  });

  test("a demo household can't create invites", async () => {
    const demo = await trackedDemo();
    const invite = await demo.client.rpc("create_invite");
    expect(invite.error?.code).toBe(INVITES_OFF_IN_DEMO);
    const { data } = await serviceClient.from("invites").select("id").eq("household_id", demo.householdId);
    expect(data).toEqual([]);
  });

  test("a real account can't start or end a demo", async () => {
    const real = await signUpReal("real");
    usersToDelete.push(real.userId);

    expect((await real.client.rpc("start_demo")).error?.code).toBe(NOT_A_DEMO);
    expect((await real.client.rpc("end_demo")).error?.code).toBe(NOT_A_DEMO);
  });

  test("a member can't change demo_expires_at or delete the household directly", async () => {
    const demo = await trackedDemo();

    const cleared = await demo.client.from("households").update({ demo_expires_at: null }).eq("id", demo.householdId);
    expect(cleared.error?.code).toBe("42501");

    const deleted = await demo.client.from("households").delete().eq("id", demo.householdId);
    expect(deleted.error?.code).toBe("42501");

    // The onboarding flag is still the member's to set.
    const onboarded = await demo.client
      .from("households")
      .update({ onboarding_completed_at: new Date().toISOString() })
      .eq("id", demo.householdId)
      .select("id");
    expect(onboarded.error).toBeNull();
    expect(onboarded.data).toHaveLength(1);
  });

  test("end_demo deletes the household and the anonymous user, and keeps the partner", async () => {
    const demo = await startDemo();
    const maya = await partnerId();

    const ended = await demo.client.rpc("end_demo");
    expect(ended.error).toBeNull();

    expect(await householdExists(demo.householdId)).toBe(false);
    expect(await userExists(demo.userId)).toBe(false);
    expect(await userExists(maya)).toBe(true);
    const { data: leftovers } = await serviceClient.from("locations").select("id").eq("household_id", demo.householdId);
    expect(leftovers).toEqual([]);
  });

  test("cleanup_demos, as anon, deletes expired demos and old orphans and nothing else", async () => {
    const maya = await partnerId();
    const expired = await startDemo();
    const live = await trackedDemo();
    const freshOrphan = await signInAnonymously();
    const oldOrphan = await signInAnonymously();
    usersToDelete.push(freshOrphan.userId);

    // A real user whose household is (wrongly) marked as an expired demo:
    // the household goes, the user must not.
    const real = await signUpReal("cleanup");
    usersToDelete.push(real.userId);
    const { data: realHousehold, error: realHouseholdError } = await real.client.rpc("create_household");
    expect(realHouseholdError).toBeNull();
    const stashed = await real.client.rpc("stash_item", { p_name: "Real thing", p_new_path: ["Attic", "Box"] });
    expect(stashed.error).toBeNull();

    const past = new Date(Date.now() - 60_000).toISOString();
    for (const householdId of [expired.householdId, realHousehold?.id ?? ""]) {
      const { error } = await serviceClient.from("households").update({ demo_expires_at: past }).eq("id", householdId);
      expect(error).toBeNull();
    }
    psql(`update auth.users set created_at = now() - interval '25 hours' where id = '${oldOrphan.userId}';`);

    const swept = await anonClient.rpc("cleanup_demos");
    expect(swept.error).toBeNull();

    expect(await householdExists(expired.householdId)).toBe(false);
    expect(await userExists(expired.userId)).toBe(false);
    expect(await userExists(oldOrphan.userId)).toBe(false);

    expect(await householdExists(live.householdId)).toBe(true);
    expect(await userExists(live.userId)).toBe(true);
    expect(await userExists(freshOrphan.userId)).toBe(true);
    expect(await userExists(maya)).toBe(true);
    expect(await userExists(real.userId)).toBe(true);
  });

  test("cleanup_demos is not callable as authenticated", async () => {
    const demo = await trackedDemo();
    const swept = await demo.client.rpc("cleanup_demos");
    expect(swept.error?.code).toBe("42501");
  });

  test("start_demo without a seeded partner raises SL008", async () => {
    const maya = await partnerId();
    const anonymous = await signInAnonymously();
    usersToDelete.push(anonymous.userId);

    const { error: removeError } = await serviceClient.from("demo_partner").delete().eq("singleton", true);
    expect(removeError).toBeNull();
    try {
      const started = await anonymous.client.rpc("start_demo");
      expect(started.error?.code).toBe(DEMO_UNAVAILABLE);
    } finally {
      const { error: restoreError } = await serviceClient.from("demo_partner").insert({ user_id: maya });
      expect(restoreError).toBeNull();
    }
  });
});
