import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

export const INVITE_STATES = ["live", "used", "expired", "unknown"] as const;
export type InviteState = (typeof INVITE_STATES)[number];

/** What public.invite_status() says about a code. Facts only: nothing identifies the household. */
export interface InviteStatus {
  state: InviteState;
  /** The invite's household already holds two people (the SL005 cap, ADR 0015). */
  householdFull: boolean;
  /** The caller is signed in and already belongs to that household. */
  isMember: boolean;
}

/** Who is looking at the invite. A signed-out visitor has no household to speak of. */
export type JoinViewer = { signedIn: false } | { signedIn: true; hasHousehold: boolean };

export interface JoinFacts {
  status: InviteStatus;
  viewer: JoinViewer;
}

export type JoinFactsResult = { ok: true; facts: JoinFacts } | { ok: false; error: string };

function isInviteState(value: string): value is InviteState {
  return (INVITE_STATES as readonly string[]).includes(value);
}

async function readInviteStatus(
  supabase: SupabaseClient<Database>,
  code: string,
): Promise<{ ok: true; status: InviteStatus } | { ok: false; error: string }> {
  const { data, error } = await supabase.rpc("invite_status", { p_code: code }).single();
  if (error) {
    return { ok: false, error: error.message };
  }
  if (!isInviteState(data.state)) {
    return { ok: false, error: `invite_status returned an unknown state "${data.state}"` };
  }
  return { ok: true, status: { state: data.state, householdFull: data.household_full, isMember: data.is_member } };
}

/**
 * Everything /join/[code] decides from, read with whichever client the
 * caller has: the server client before the page renders, the browser
 * client again after a redemption fails (someone joined in between).
 * Both run the same two reads, so the page and the after-the-fact message
 * can't disagree.
 *
 * `userId` is the signed-in caller, or null. For a signed-in caller this
 * also reads whether they already belong to a household (their own
 * membership rows are visible to them under RLS), which decides whether
 * "Start your own household" or "Go to Stuff Locator" is the way out.
 */
export async function readJoinFacts(
  supabase: SupabaseClient<Database>,
  code: string,
  userId: string | null,
): Promise<JoinFactsResult> {
  const [statusResult, membership] = await Promise.all([
    readInviteStatus(supabase, code),
    userId === null
      ? Promise.resolve(null)
      : supabase.from("household_members").select("household_id").eq("user_id", userId).limit(1),
  ]);

  if (!statusResult.ok) {
    return statusResult;
  }
  if (membership === null) {
    return { ok: true, facts: { status: statusResult.status, viewer: { signedIn: false } } };
  }
  if (membership.error) {
    return { ok: false, error: membership.error.message };
  }
  return {
    ok: true,
    facts: { status: statusResult.status, viewer: { signedIn: true, hasHousehold: membership.data.length > 0 } },
  };
}
