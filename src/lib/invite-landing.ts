import type { JoinFacts, JoinViewer } from "@/lib/invite-status";
import { HOUSEHOLD_FULL_BODY, HOUSEHOLD_FULL_TITLE } from "@/lib/limit-errors";
import { STUFF_PATH } from "@/lib/routes";

/**
 * The way out of a refused invite:
 * - "sign-up": a signed-out visitor starts their own household the normal
 *   way, through /sign-up.
 * - "start-household": a signed-in visitor with no household yet (they
 *   just signed up through this link) gets one made on click, and lands on
 *   onboarding. Never automatically: only this click creates it.
 * - "stuff": a visitor who already has a household goes back to it.
 */
export type JoinAction =
  | { kind: "sign-up"; label: string; href: "/sign-up" }
  | { kind: "start-household"; label: string }
  | { kind: "stuff"; label: string; href: typeof STUFF_PATH };

export type JoinRefusal = "member" | "invalid" | "full" | "expired";

export type InviteLandingView =
  | { kind: "join" }
  | { kind: "message"; reason: JoinRefusal; title: string; body: string | null; action: JoinAction | null };

/** Every string /join/[code] can show instead of the form, in one place for sign-off. */
export const INVITE_LANDING_COPY = {
  member: { title: "You're already in this household", body: null },
  invalid: { title: "This invite link isn't valid", body: "Check that you have the whole link, or ask for a new one." },
  full: { title: HOUSEHOLD_FULL_TITLE, body: HOUSEHOLD_FULL_BODY },
  expired: { title: "This invite has expired", body: "Ask for a new link." },
  startOwn: "Start your own household",
  goToStuff: "Go to Stuff Locator",
} as const;

const GO_TO_STUFF: JoinAction = { kind: "stuff", label: INVITE_LANDING_COPY.goToStuff, href: STUFF_PATH };

/** Where someone who can't join this household goes instead. */
function startOwnAction(viewer: JoinViewer): JoinAction {
  if (!viewer.signedIn) {
    return { kind: "sign-up", label: INVITE_LANDING_COPY.startOwn, href: "/sign-up" };
  }
  return viewer.hasHousehold ? GO_TO_STUFF : { kind: "start-household", label: INVITE_LANDING_COPY.startOwn };
}

/**
 * For an invite that's gone wrong in a way a new link fixes (expired,
 * invalid): nothing to offer a signed-out visitor but the message itself,
 * and a signed-in one is never left without a way back.
 */
function signedInOnlyAction(viewer: JoinViewer): JoinAction | null {
  return viewer.signedIn ? startOwnAction(viewer) : null;
}

function message(reason: JoinRefusal, action: JoinAction | null): InviteLandingView {
  const { title, body } = INVITE_LANDING_COPY[reason];
  return { kind: "message", reason, title, body, action };
}

/**
 * The one place that turns invite_status's facts into what /join/[code]
 * shows. The page uses it before rendering any form; JoinInviteFlow uses
 * it again when a redemption fails after sign-up (someone else joined in
 * between), so the race reads exactly like the check before it.
 *
 * Order matters:
 * 1. Already a member wins over everything: their own used link isn't
 *    "full" to them.
 * 2. An unknown code has no other facts.
 * 3. Full, or used. With two people per household a used invite always
 *    means full (the person it was for joined), so "ask for a new link"
 *    would be a dead end. Full also beats expired for the same reason.
 *    If the cap ever rises above two, "used but not full" is the case to
 *    split out here, as "ask for a new link", and nothing else changes.
 * 4. Expired.
 * 5. Live and not full: the normal join flow.
 */
export function inviteLandingView({ status, viewer }: JoinFacts): InviteLandingView {
  if (status.isMember) {
    return message("member", GO_TO_STUFF);
  }
  if (status.state === "unknown") {
    return message("invalid", signedInOnlyAction(viewer));
  }
  if (status.householdFull || status.state === "used") {
    return message("full", startOwnAction(viewer));
  }
  if (status.state === "expired") {
    return message("expired", signedInOnlyAction(viewer));
  }
  return { kind: "join" };
}
