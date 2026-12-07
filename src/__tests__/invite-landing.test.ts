import { describe, expect, test } from "vitest";
import { INVITE_LANDING_COPY, inviteLandingView } from "@/lib/invite-landing";
import type { InviteState, InviteStatus, JoinViewer } from "@/lib/invite-status";
import { HOUSEHOLD_FULL_MESSAGE } from "@/lib/limit-errors";
import { STUFF_PATH } from "@/lib/routes";

const SIGNED_OUT: JoinViewer = { signedIn: false };
const NEW_ACCOUNT: JoinViewer = { signedIn: true, hasHousehold: false };
const HAS_HOUSEHOLD: JoinViewer = { signedIn: true, hasHousehold: true };

function status(state: InviteState, overrides: Partial<InviteStatus> = {}): InviteStatus {
  return { state, householdFull: false, isMember: false, ...overrides };
}

function view(s: InviteStatus, viewer: JoinViewer) {
  return inviteLandingView({ status: s, viewer });
}

describe("the copy, as signed off", () => {
  test("every string /join can show instead of the form", () => {
    expect(INVITE_LANDING_COPY).toEqual({
      member: { title: "You're already in this household", body: null },
      invalid: {
        title: "This invite link isn't valid",
        body: "Check that you have the whole link, or ask for a new one.",
      },
      full: { title: "This household is already full", body: "Stuff Locator households are for two people." },
      expired: { title: "This invite has expired", body: "Ask for a new link." },
      startOwn: "Start your own household",
      goToStuff: "Go to Stuff Locator",
    });
    expect(HOUSEHOLD_FULL_MESSAGE).toBe("This household is already full. Stuff Locator households are for two people.");
  });
});

describe("inviteLandingView", () => {
  test("a live invite to a household with room is the normal join flow, whoever is looking", () => {
    for (const viewer of [SIGNED_OUT, NEW_ACCOUNT, HAS_HOUSEHOLD]) {
      expect(view(status("live"), viewer)).toEqual({ kind: "join" });
    }
  });

  test("used: 'already full', never 'ask for a new link' (with two per household, used means full)", () => {
    expect(view(status("used"), SIGNED_OUT)).toMatchObject({
      kind: "message",
      reason: "full",
      title: "This household is already full",
      body: "Stuff Locator households are for two people.",
    });
  });

  test("a live invite to a full household is 'already full' too", () => {
    expect(view(status("live", { householdFull: true }), SIGNED_OUT)).toMatchObject({ reason: "full" });
  });

  test("'already full' points a signed-out visitor at the normal sign-up", () => {
    expect(view(status("used", { householdFull: true }), SIGNED_OUT)).toMatchObject({
      action: { kind: "sign-up", label: "Start your own household", href: "/sign-up" },
    });
  });

  test("'already full' after signing up through the link: the household is made only on click", () => {
    expect(view(status("used", { householdFull: true }), NEW_ACCOUNT)).toMatchObject({
      action: { kind: "start-household", label: "Start your own household" },
    });
  });

  test("'already full' for someone who has a household already sends them back to it", () => {
    expect(view(status("used", { householdFull: true }), HAS_HOUSEHOLD)).toMatchObject({
      action: { kind: "stuff", label: "Go to Stuff Locator", href: STUFF_PATH },
    });
  });

  test("expired: ask for a new link; nothing else to offer a signed-out visitor", () => {
    expect(view(status("expired"), SIGNED_OUT)).toEqual({
      kind: "message",
      reason: "expired",
      title: "This invite has expired",
      body: "Ask for a new link.",
      action: null,
    });
  });

  test("unknown: the link isn't valid; nothing else to offer a signed-out visitor", () => {
    expect(view(status("unknown"), SIGNED_OUT)).toMatchObject({
      reason: "invalid",
      title: "This invite link isn't valid",
      action: null,
    });
  });

  test("expired or invalid, a signed-in visitor always has a way on", () => {
    expect(view(status("expired"), HAS_HOUSEHOLD)).toMatchObject({ action: { kind: "stuff" } });
    expect(view(status("unknown"), HAS_HOUSEHOLD)).toMatchObject({ action: { kind: "stuff" } });
    expect(view(status("expired"), NEW_ACCOUNT)).toMatchObject({ action: { kind: "start-household" } });
  });

  test("already a member: says so and links to Stuff, before anything else", () => {
    const member = view(status("used", { householdFull: true, isMember: true }), HAS_HOUSEHOLD);
    expect(member).toEqual({
      kind: "message",
      reason: "member",
      title: "You're already in this household",
      body: null,
      action: { kind: "stuff", label: "Go to Stuff Locator", href: STUFF_PATH },
    });
    expect(view(status("expired", { isMember: true }), HAS_HOUSEHOLD)).toMatchObject({ reason: "member" });
    expect(view(status("live", { isMember: true }), HAS_HOUSEHOLD)).toMatchObject({ reason: "member" });
  });

  test("full beats expired: a new link wouldn't help", () => {
    expect(view(status("expired", { householdFull: true }), SIGNED_OUT)).toMatchObject({ reason: "full" });
  });
});
