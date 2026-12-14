// Integration test proving the `anon` Data API role holds no table
// privileges at all — NOT part of `npm run test` (see vitest.config.mts's
// exclude). Requires a running local Supabase stack:
//
//   npm run supabase:start
//   npx supabase status -o env   # prints API_URL/ANON_KEY/SERVICE_ROLE_KEY
//   npm run test:rls
//
// Why this file exists: every other test in this directory drives the
// `authenticated` role, so nothing here would have noticed that anon held
// full SELECT/INSERT/UPDATE/DELETE on every table — which it did, via
// Supabase's default privileges, until
// 20260927140000_revoke_implicit_data_api_grants.sql. RLS still stopped
// anon (every policy is `to authenticated`), so the regression was
// invisible from the outside: an anon read came back empty either way.
//
// Hence the specific assertions below. A denial has two possible shapes and
// only one of them is a privilege check:
//
//   * no privilege  -> Postgres refuses the statement: 42501, "permission
//     denied for table x". Applies to SELECT, UPDATE and DELETE alike.
//   * privilege, no policy -> RLS decides instead. A SELECT returns an
//     empty array with no error; an UPDATE or DELETE matches zero rows and
//     comes back a success.
//
// So SELECT/UPDATE/DELETE erroring is the evidence, and it is evidence a
// plain "anon can't see anything" test cannot produce. INSERT is left out
// on purpose: an RLS WITH CHECK violation also raises 42501, so an insert
// failing proves nothing about privileges either way.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, test } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

// Supabase Auth requires a CAPTCHA token on password sign-in (ADR 0017).
// Locally and in CI it checks Cloudflare's always-pass test secret, which
// accepts this dummy token.
const CAPTCHA_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

// Duplicated from the other integration test files rather than extracted —
// see create-household-rpc.test.ts's comment on why self-containment beats
// an abstraction at this file count.
function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `Missing ${name}. Run \`npm run supabase:start\` then \`npx supabase ` +
        "status -o env` to get API_URL/ANON_KEY/SERVICE_ROLE_KEY, and either " +
        "export them as SUPABASE_URL/SUPABASE_ANON_KEY/SUPABASE_SERVICE_ROLE_KEY " +
        "yourself, or write them to a gitignored .env.rls.local so " +
        "`npm run test:rls` loads them automatically every time.",
    );
  }
  return value;
}

const SUPABASE_URL = requireEnv("SUPABASE_URL");
const ANON_KEY = requireEnv("SUPABASE_ANON_KEY");

// The anon key with no Authorization header — PostgREST runs the request as
// the `anon` role, which is what an unauthenticated visitor gets. The key is
// public by design (it ships in the browser bundle), so "what can anon do"
// is a real question about a real caller, not a hypothetical one.
const anonClient = createClient<Database>(SUPABASE_URL, ANON_KEY);

const PERMISSION_DENIED = "42501";

describe("anon holds no privileges on the Data API tables", () => {
  // Reading is where the two denial shapes diverge most usefully: an
  // un-privileged SELECT errors, an un-policied one returns [].
  test.each(["households", "household_members", "locations", "items", "invites", "profiles", "demo_partner"] as const)(
    "anon cannot select from %s",
    async (table) => {
      const { data, error } = await anonClient.from(table).select("*").limit(1);

      expect(data).toBeNull();
      expect(error?.code).toBe(PERMISSION_DENIED);
      expect(error?.message).toContain(`permission denied for table ${table}`);
    },
  );

  // UPDATE and DELETE on `items` stand in for all six tables: this is the
  // pair that silently succeeds when the privilege is present but no policy
  // matches, so an error here can only be the privilege check. The row id is
  // random and certainly absent — which is the point. Postgres rejects the
  // statement before it ever looks for rows, so a denial cannot be confused
  // with "nothing matched".
  test("anon cannot update a row, even a nonexistent one", async () => {
    const { error } = await anonClient.from("items").update({ name: "anon was here" }).eq("id", randomUUID());

    expect(error?.code).toBe(PERMISSION_DENIED);
    expect(error?.message).toContain("permission denied for table items");
  });

  test("anon cannot delete a row, even a nonexistent one", async () => {
    const { error } = await anonClient.from("items").delete().eq("id", randomUUID());

    expect(error?.code).toBe(PERMISSION_DENIED);
    expect(error?.message).toContain("permission denied for table items");
  });
});

// keep_alive() is one of anon's three functions (20261203133427_keep_alive.sql;
// the others are invite_status and cleanup_demos, below).
// It is the daily Vercel Cron's database touch: the cron is signed out, so
// it reaches PostgREST as anon. These tests pin both halves of the grant:
// anon gets exactly `true` and nothing else, and nobody else gets it at all.
describe("keep_alive(): anon may call it, and it returns nothing but true", () => {
  const createdUserIds: string[] = [];

  afterAll(async () => {
    const serviceClient = createClient<Database>(SUPABASE_URL, requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
    for (const userId of createdUserIds) {
      await serviceClient.auth.admin.deleteUser(userId);
    }
  });

  test("anon can call it, and gets exactly `true`: no counts, ids or rows", async () => {
    const { data, error } = await anonClient.rpc("keep_alive");

    expect(error).toBeNull();
    expect(data).toBe(true);
  });

  test("calling it doesn't open any table to anon", async () => {
    await anonClient.rpc("keep_alive");
    const { error } = await anonClient.from("households").select("id").limit(1);

    expect(error?.code).toBe(PERMISSION_DENIED);
  });

  test("a signed-in user can't call it: the grant is to anon alone", async () => {
    const serviceClient = createClient<Database>(SUPABASE_URL, requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
    const email = `keep-alive-test-${randomUUID()}@example.com`;
    const password = "a-long-enough-test-password-1!";
    const { data: created, error: createError } = await serviceClient.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (createError) {
      throw new Error(`failed to create test user: ${createError.message}`);
    }
    createdUserIds.push(created.user.id);

    const signInClient = createClient<Database>(SUPABASE_URL, ANON_KEY);
    const { data: session, error: signInError } = await signInClient.auth.signInWithPassword({
      email,
      password,
      options: { captchaToken: CAPTCHA_TOKEN },
    });
    if (signInError) {
      throw new Error(`failed to sign in: ${signInError.message}`);
    }
    const userClient = createClient<Database>(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${session.session.access_token}` } },
    });

    const { data, error } = await userClient.rpc("keep_alive");

    expect(data).toBeNull();
    expect(error?.code).toBe(PERMISSION_DENIED);
    expect(error?.message).toContain("permission denied for function keep_alive");
  });
});

// invite_status() is callable by anon on purpose: an invite link is opened
// by someone without an account (20261203133745_invite_status.sql). Its own
// behaviour is pinned in invite-status-rpc.test.ts; this pins the grant.
describe("anon can check an invite before signing up", () => {
  test("anon can execute invite_status, and gets facts only", async () => {
    const { data, error } = await anonClient.rpc("invite_status", { p_code: "000000000000" });

    expect(error).toBeNull();
    expect(data).toEqual([{ state: "unknown", household_full: false, is_member: false }]);
  });
});

// cleanup_demos() is anon's third function (20261213140000_demo_households.sql,
// ADR 0017): the same signed-out cron calls it after keep_alive. It deletes
// only demos past their expiry and returns nothing. Its behaviour is pinned
// in demo-households.test.ts; this pins the grant.
describe("anon can run the demo sweep, and learns nothing from it", () => {
  test("anon can execute cleanup_demos, and gets no data back", async () => {
    const { data, error } = await anonClient.rpc("cleanup_demos");

    expect(error).toBeNull();
    expect(data).toBeNull();
  });

  test.each(["start_demo", "end_demo"] as const)("anon cannot execute %s", async (fn) => {
    const { error } = await anonClient.rpc(fn);

    expect(error?.code).toBe(PERMISSION_DENIED);
  });
});
