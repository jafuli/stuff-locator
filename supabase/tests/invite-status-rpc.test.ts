// Integration tests for invite_status(code), the check /join/[code] runs
// before it shows any form (20261203133745_invite_status.sql). NOT part of
// `npm run test`; needs the local stack:
//
//   npm run supabase:start
//   npm run test:rls
//
// What's pinned here:
//   * each state (live, used, expired, unknown) and household_full,
//   * is_member: true only for a signed-in member of that household,
//   * callable by anon (the signed-out visitor an invite is for) and by
//     authenticated,
//   * it returns those three facts and nothing else: no household id, name
//     or members,
//   * it agrees with redeem_invite: a redemption succeeds exactly when the
//     status said live and not full.
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, test } from "vitest";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

// Supabase Auth requires a CAPTCHA token on password sign-in (ADR 0017).
// Locally and in CI it checks Cloudflare's always-pass test secret, which
// accepts this dummy token.
const CAPTCHA_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

// Duplicated from the other integration test files rather than extracted:
// see create-household-rpc.test.ts's comment on self-containment.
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
const SERVICE_ROLE_KEY = requireEnv("SUPABASE_SERVICE_ROLE_KEY");

const serviceClient = createClient<Database>(SUPABASE_URL, SERVICE_ROLE_KEY);
const anonClient = createClient<Database>(SUPABASE_URL, ANON_KEY);

const PASSWORD = "a-long-enough-test-password-1!";
const createdUserIds: string[] = [];
const createdHouseholdIds: string[] = [];

afterAll(async () => {
  await serviceClient.from("households").delete().in("id", createdHouseholdIds);
  for (const userId of createdUserIds) {
    await serviceClient.auth.admin.deleteUser(userId);
  }
});

interface TestUser {
  userId: string;
  client: SupabaseClient<Database>;
}

async function createSignedInUser(label: string): Promise<TestUser> {
  const email = `invite-status-test-${label}-${randomUUID()}@example.com`;
  const { data, error } = await serviceClient.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true });
  if (error) {
    throw new Error(`failed to create test user "${label}": ${error.message}`);
  }
  createdUserIds.push(data.user.id);

  const signIn = createClient<Database>(SUPABASE_URL, ANON_KEY);
  const { data: session, error: signInError } = await signIn.auth.signInWithPassword({
    email,
    password: PASSWORD,
    options: { captchaToken: CAPTCHA_TOKEN },
  });
  if (signInError) {
    throw new Error(`failed to sign in as "${label}": ${signInError.message}`);
  }
  const client = createClient<Database>(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${session.session.access_token}` } },
  });
  return { userId: data.user.id, client };
}

/** A household with its owner and one live invite. */
async function seedInvite(): Promise<{ code: string; inviteId: string; householdId: string; owner: TestUser }> {
  const owner = await createSignedInUser("owner");
  const { data: household, error: householdError } = await serviceClient
    .from("households")
    .insert({ name: `invite_status test ${randomUUID().slice(0, 8)}` })
    .select("id")
    .single();
  if (householdError) {
    throw new Error(`failed to seed household: ${householdError.message}`);
  }
  createdHouseholdIds.push(household.id);

  const { error: memberError } = await serviceClient
    .from("household_members")
    .insert({ household_id: household.id, user_id: owner.userId, role: "owner" });
  if (memberError) {
    throw new Error(`failed to seed owner: ${memberError.message}`);
  }

  const { data: invite, error: inviteError } = await serviceClient
    .from("invites")
    .insert({ household_id: household.id, created_by: owner.userId })
    .select("id, code")
    .single();
  if (inviteError) {
    throw new Error(`failed to seed invite: ${inviteError.message}`);
  }
  return { code: invite.code, inviteId: invite.id, householdId: household.id, owner };
}

async function addMember(householdId: string): Promise<void> {
  const partner = await createSignedInUser("partner");
  const { error } = await serviceClient
    .from("household_members")
    .insert({ household_id: householdId, user_id: partner.userId, role: "member" });
  if (error) {
    throw new Error(`failed to seed partner: ${error.message}`);
  }
}

async function statusOf(client: SupabaseClient<Database>, code: string) {
  const { data, error } = await client.rpc("invite_status", { p_code: code }).single();
  if (error) {
    throw new Error(`invite_status failed: ${error.message}`);
  }
  return data;
}

describe("invite_status: each state, as anon", () => {
  test("live: unredeemed, unexpired, one member", async () => {
    const { code } = await seedInvite();
    expect(await statusOf(anonClient, code)).toEqual({ state: "live", household_full: false, is_member: false });
  });

  test("live but full: the household already has two people", async () => {
    const { code, householdId } = await seedInvite();
    await addMember(householdId);
    expect(await statusOf(anonClient, code)).toEqual({ state: "live", household_full: true, is_member: false });
  });

  test("used: redeemed by the partner, which also makes the household full", async () => {
    const { code } = await seedInvite();
    const partner = await createSignedInUser("redeemer");
    const { error } = await partner.client.rpc("redeem_invite", { p_code: code });
    expect(error).toBeNull();

    expect(await statusOf(anonClient, code)).toEqual({ state: "used", household_full: true, is_member: false });
  });

  test("expired", async () => {
    const { code, inviteId } = await seedInvite();
    await serviceClient
      .from("invites")
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("id", inviteId);

    expect(await statusOf(anonClient, code)).toEqual({ state: "expired", household_full: false, is_member: false });
  });

  test("unknown: no such code", async () => {
    expect(await statusOf(anonClient, "000000000000")).toEqual({
      state: "unknown",
      household_full: false,
      is_member: false,
    });
  });
});

describe("invite_status: who's asking", () => {
  test("is_member is true for a signed-in member of the household, false for anyone else", async () => {
    const { code, owner } = await seedInvite();
    const stranger = await createSignedInUser("stranger");

    expect((await statusOf(owner.client, code)).is_member).toBe(true);
    expect((await statusOf(stranger.client, code)).is_member).toBe(false);
    expect((await statusOf(anonClient, code)).is_member).toBe(false);
  });

  test("authenticated non-members can call it too (someone signed in opening a partner's link)", async () => {
    const { code } = await seedInvite();
    const stranger = await createSignedInUser("signed-in-joiner");
    expect(await statusOf(stranger.client, code)).toEqual({ state: "live", household_full: false, is_member: false });
  });
});

describe("invite_status leaks nothing but the three facts", () => {
  test("one row with exactly state, household_full and is_member", async () => {
    const { code, householdId } = await seedInvite();
    const { data, error } = await anonClient.rpc("invite_status", { p_code: code });

    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(Object.keys(data?.[0] ?? {}).sort()).toEqual(["household_full", "is_member", "state"]);
    expect(JSON.stringify(data)).not.toContain(householdId);
  });

  test("calling it opens nothing else to anon: invites stay unreadable", async () => {
    const { code } = await seedInvite();
    await statusOf(anonClient, code);
    const { error } = await anonClient.from("invites").select("household_id").eq("code", code);
    expect(error?.code).toBe("42501");
  });
});

describe("invite_status agrees with redeem_invite", () => {
  // For each state: what the status said, then what a stranger's redemption
  // actually did. A redemption succeeds exactly when the status was live
  // and not full; every other status is a refusal.
  async function statusThenRedeem(code: string) {
    const joiner = await createSignedInUser("joiner");
    const status = await statusOf(joiner.client, code);
    const { error } = await joiner.client.rpc("redeem_invite", { p_code: code });
    return { status, error };
  }

  test("live and not full → the redemption succeeds", async () => {
    const { code } = await seedInvite();
    const { status, error } = await statusThenRedeem(code);
    expect(status).toMatchObject({ state: "live", household_full: false });
    expect(error).toBeNull();
  });

  test("full → refused with SL005", async () => {
    const { code, householdId } = await seedInvite();
    await addMember(householdId);
    const { status, error } = await statusThenRedeem(code);
    expect(status.household_full).toBe(true);
    expect(error?.code).toBe("SL005");
  });

  test("used → refused", async () => {
    const { code } = await seedInvite();
    const first = await createSignedInUser("first");
    await first.client.rpc("redeem_invite", { p_code: code });
    const { status, error } = await statusThenRedeem(code);
    expect(status.state).toBe("used");
    expect(error?.message).toMatch(/already redeemed/);
  });

  test("expired → refused", async () => {
    const { code, inviteId } = await seedInvite();
    await serviceClient
      .from("invites")
      .update({ expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("id", inviteId);
    const { status, error } = await statusThenRedeem(code);
    expect(status.state).toBe("expired");
    expect(error?.message).toMatch(/expired/);
  });

  test("unknown → refused", async () => {
    const { status, error } = await statusThenRedeem("ffffffffffff");
    expect(status.state).toBe("unknown");
    expect(error?.message).toMatch(/not found/);
  });
});
