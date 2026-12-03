import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

const { signUp, signInWithPassword, getUser, rpc, maybeSingle } = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  getUser: vi.fn(),
  rpc: vi.fn(),
  maybeSingle: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({
  createClient: () => ({
    auth: { signUp, signInWithPassword, getUser },
    rpc,
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle, limit: () => ({ maybeSingle }) }) }) }),
  }),
}));

// The re-check after a failed redemption: its own module, so each test says
// what invite_status answers without faking PostgREST's query builder.
const { readJoinFacts } = vi.hoisted(() => ({ readJoinFacts: vi.fn() }));
vi.mock("@/lib/invite-status", () => ({ readJoinFacts }));

// Static import is safe here for the same reason as sign-up-form.test.tsx:
// the vi.mock calls above are hoisted above imports.
import { JoinInviteFlow } from "@/components/join-invite-flow";
import { inviteLandingView, type InviteLandingView } from "@/lib/invite-landing";
import { STUFF_PATH } from "@/lib/routes";

const JOIN: InviteLandingView = { kind: "join" };
const FULL_SIGNED_OUT = inviteLandingView({
  status: { state: "used", householdFull: true, isMember: false },
  viewer: { signedIn: false },
});
const FULL_AFTER_SIGN_UP = {
  ok: true,
  facts: {
    status: { state: "live", householdFull: true, isMember: false },
    viewer: { signedIn: true, hasHousehold: false },
  },
};

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

beforeEach(() => {
  fetchMock.mockResolvedValue({ ok: true, json: () => Promise.resolve({ ok: true }) });
  getUser.mockResolvedValue({ data: { user: { id: "joiner-1" } } });
});

afterEach(() => {
  push.mockReset();
  refresh.mockReset();
  signUp.mockReset();
  signInWithPassword.mockReset();
  getUser.mockReset();
  rpc.mockReset();
  maybeSingle.mockReset();
  readJoinFacts.mockReset();
  fetchMock.mockReset();
});

async function signUpThroughForm() {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Your name"), "Noa");
  await user.type(screen.getByLabelText("Email"), "person@example.com");
  await user.type(screen.getByLabelText("Password"), "a-real-password");
  await user.click(screen.getByRole("button", { name: "Create account" }));
  return user;
}

test("a refused invite from the server shows its message as the heading, with no form", () => {
  render(<JoinInviteFlow code="used-code" initiallySignedIn={false} initialView={FULL_SIGNED_OUT} />);

  expect(screen.getByRole("heading", { level: 1, name: "This household is already full" })).toBeDefined();
  expect(screen.getByText("Stuff Locator households are for two people.")).toBeDefined();
  expect(screen.getByRole("link", { name: "Start your own household" }).getAttribute("href")).toBe("/sign-up");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: "Create account" })).toBeNull();
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  // Nothing was tried: no redemption, no household.
  expect(rpc).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

test("already a member: says so and links to Stuff, without redeeming", () => {
  const member = inviteLandingView({
    status: { state: "used", householdFull: true, isMember: true },
    viewer: { signedIn: true, hasHousehold: true },
  });
  render(<JoinInviteFlow code="own-code" initiallySignedIn initialView={member} />);

  expect(screen.getByRole("heading", { level: 1, name: "You're already in this household" })).toBeDefined();
  expect(screen.getByRole("link", { name: "Go to Stuff Locator" }).getAttribute("href")).toBe(STUFF_PATH);
  expect(rpc).not.toHaveBeenCalled();
});

test("an already-signed-in visitor redeems automatically and shows the real success state", async () => {
  rpc.mockResolvedValue({ data: { household_id: "household-1" }, error: null });
  // An unnamed household, then its owner's profile: the title is composed.
  maybeSingle
    .mockResolvedValueOnce({ data: { name: null, household_members: [{ user_id: "owner-1", role: "owner" }] } })
    .mockResolvedValueOnce({ data: { display_name: "Maayan Cohen" } });

  render(<JoinInviteFlow code="abc123" initiallySignedIn initialView={JOIN} />);

  const status = await screen.findByRole("status");
  expect(status.textContent).toContain("You've joined Maayan's household");
  expect(status.textContent).not.toContain("'s home");
  expect(screen.getByRole("link", { name: "Go to Stuff Locator" }).getAttribute("href")).toBe(STUFF_PATH);
  expect(rpc).toHaveBeenCalledWith("redeem_invite", { p_code: "abc123" });
  expect(document.activeElement).toBe(status);
});

test("a signed-out visitor sees the sign-up form by default; a successful sign-up redeems and shows success", async () => {
  signUp.mockResolvedValue({ data: { user: { id: "1" }, session: { access_token: "t" } }, error: null });
  rpc.mockResolvedValue({ data: { household_id: "household-1" }, error: null });
  maybeSingle.mockResolvedValue({ data: { name: "Maayan's home", household_members: [] } });

  render(<JoinInviteFlow code="abc123" initiallySignedIn={false} initialView={JOIN} />);

  expect(screen.getByRole("heading", { level: 1, name: "Join a household" })).toBeDefined();
  await signUpThroughForm();

  const status = await screen.findByRole("status");
  expect(status.textContent).toContain("Maayan's home");
});

test("the race: someone else joined before the submit, so sign-up lands on the same 'already full' message", async () => {
  signUp.mockResolvedValue({ data: { user: { id: "joiner-1" }, session: { access_token: "t" } }, error: null });
  rpc.mockResolvedValue({
    data: null,
    error: { code: "SL005", message: "redeem_invite: household full: a household has at most 2 members" },
  });
  readJoinFacts.mockResolvedValue(FULL_AFTER_SIGN_UP);

  render(<JoinInviteFlow code="abc123" initiallySignedIn={false} initialView={JOIN} />);
  await signUpThroughForm();

  const heading = await screen.findByRole("heading", { level: 1, name: "This household is already full" });
  // Focus follows the change, so a screen reader hears why.
  expect(document.activeElement).toBe(heading);
  expect(readJoinFacts).toHaveBeenCalledWith(expect.anything(), "abc123", "joiner-1");
  expect(screen.queryByText(/Your account is ready/i)).toBeNull();
  expect(screen.queryByRole("button", { name: "Create account" })).toBeNull();
  // No household was created along the way...
  expect(fetchMock).not.toHaveBeenCalled();

  // ...only this choice makes one, and then onboarding on the Stuff screen.
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Start your own household" }));
  expect(fetchMock).toHaveBeenCalledWith("/api/household/bootstrap", { method: "POST" });
  await waitFor(() => {
    expect(push).toHaveBeenCalledWith(STUFF_PATH);
  });
});

test("'Start your own household' that fails says so and stays put", async () => {
  signUp.mockResolvedValue({ data: { user: { id: "joiner-1" }, session: { access_token: "t" } }, error: null });
  rpc.mockResolvedValue({ data: null, error: { message: "redeem_invite: invite already redeemed" } });
  maybeSingle.mockResolvedValue({ data: null });
  readJoinFacts.mockResolvedValue(FULL_AFTER_SIGN_UP);

  render(<JoinInviteFlow code="abc123" initiallySignedIn={false} initialView={JOIN} />);
  const user = await signUpThroughForm();
  await screen.findByRole("heading", { level: 1, name: "This household is already full" });

  fetchMock.mockResolvedValue({ ok: false, json: () => Promise.resolve({ ok: false }) });
  await user.click(screen.getByRole("button", { name: "Start your own household" }));

  expect((await screen.findByRole("alert")).textContent).toContain("Couldn't set up your household");
  expect(push).not.toHaveBeenCalled();
});

test("a failure the invite's status doesn't explain offers Try again, never a household", async () => {
  rpc
    .mockResolvedValueOnce({ data: null, error: { message: "Failed to fetch" } })
    .mockResolvedValueOnce({ data: { household_id: "household-1" }, error: null });
  maybeSingle.mockResolvedValue({ data: null });
  // Still live with room: the failure was the connection, not the invite.
  readJoinFacts.mockResolvedValue({
    ok: true,
    facts: {
      status: { state: "live", householdFull: false, isMember: false },
      viewer: { signedIn: true, hasHousehold: false },
    },
  });

  render(<JoinInviteFlow code="abc123" initiallySignedIn initialView={JOIN} />);

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Couldn't join this household");
  expect(alert.textContent).toContain("Failed to fetch");
  expect(document.activeElement).toBe(alert);
  expect(screen.queryByRole("link", { name: "Back to Stuff Locator" })).toBeNull();

  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name: "Try again" }));

  expect(await screen.findByRole("status")).toBeDefined();
  expect(rpc).toHaveBeenCalledTimes(2);
  expect(fetchMock).not.toHaveBeenCalled();
});

test("if the re-check itself fails, the redemption's error stays on screen with Try again", async () => {
  rpc.mockResolvedValue({ data: null, error: { message: "redeem_invite: invite expired" } });
  maybeSingle.mockResolvedValue({ data: null });
  readJoinFacts.mockResolvedValue({ ok: false, error: "network down" });

  render(<JoinInviteFlow code="abc123" initiallySignedIn initialView={JOIN} />);

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("redeem_invite: invite expired");
  expect(screen.getByRole("button", { name: "Try again" })).toBeDefined();
});

test("toggling to sign-in switches forms locally, without navigating", async () => {
  const user = userEvent.setup();
  render(<JoinInviteFlow code="abc123" initiallySignedIn={false} initialView={JOIN} />);

  expect(screen.getByRole("button", { name: "Create account" })).toBeDefined();

  await user.click(screen.getByRole("button", { name: "Already have an account? Sign in" }));

  expect(screen.getByRole("button", { name: "Sign in" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "Create account" })).toBeNull();
  expect(push).not.toHaveBeenCalled();
});

test("a signed-out sign-in path also redeems the invite and shows success", async () => {
  signInWithPassword.mockResolvedValue({ data: { user: { id: "1" }, session: { access_token: "t" } }, error: null });
  rpc.mockResolvedValue({ data: { household_id: "household-1" }, error: null });
  maybeSingle.mockResolvedValue({ data: { name: "Maayan's home", household_members: [] } });

  const user = userEvent.setup();
  render(<JoinInviteFlow code="abc123" initiallySignedIn={false} initialView={JOIN} />);

  await user.click(screen.getByRole("button", { name: "Already have an account? Sign in" }));
  await user.type(screen.getByLabelText("Email"), "person@example.com");
  await user.type(screen.getByLabelText("Password"), "correct-password");
  await user.click(screen.getByRole("button", { name: "Sign in" }));

  await waitFor(() => {
    expect(screen.getByRole("status").textContent).toContain("Maayan's home");
  });
});
