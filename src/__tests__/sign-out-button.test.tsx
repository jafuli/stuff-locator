import { afterEach, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { push, refresh } = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh }) }));

const { signOut, getSession, onAuthStateChange, rpc } = vi.hoisted(() => ({
  rpc: vi.fn(),
  signOut: vi.fn(),
  getSession: vi.fn(),
  onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe: vi.fn() } } }),
}));
vi.mock("@/server/db/client", () => ({
  createClient: () => ({ auth: { signOut, getSession, onAuthStateChange }, rpc }),
}));

const { clearPrivateCaches } = vi.hoisted(() => ({ clearPrivateCaches: vi.fn() }));
vi.mock("@/lib/offline/clear-private-caches", () => ({ clearPrivateCaches }));

// Static import is safe here for the same reason as site-nav.test.tsx: the
// vi.mock calls above are hoisted above imports.
import { SignOutButton } from "@/components/sign-out-button";
import { DEMO_MARKER_COOKIE } from "@/lib/demo";
import { DEMO_ENDED_PATH } from "@/lib/routes";

afterEach(() => {
  push.mockReset();
  refresh.mockReset();
  signOut.mockReset();
  getSession.mockReset();
  onAuthStateChange.mockClear();
  clearPrivateCaches.mockReset();
  rpc.mockReset();
});

test("renders nothing while there is no active session", async () => {
  getSession.mockResolvedValue({ data: { session: null } });
  render(<SignOutButton />);

  await waitFor(() => {
    expect(getSession).toHaveBeenCalled();
  });
  expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
});

test("renders the control once a session exists", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: false } } } });
  render(<SignOutButton />);

  expect(await screen.findByRole("button", { name: "Sign out" })).toBeDefined();
});

test("clicking sign out calls supabase.auth.signOut and redirects to /sign-in", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: false } } } });
  signOut.mockResolvedValue({ error: null });
  const user = userEvent.setup();
  render(<SignOutButton />);

  await user.click(await screen.findByRole("button", { name: "Sign out" }));

  expect(signOut).toHaveBeenCalled();
  await waitFor(() => {
    expect(push).toHaveBeenCalledWith("/sign-in");
  });
  expect(refresh).toHaveBeenCalled();
});

test("a failed signOut clears the loading state and shows a real error instead of getting stuck", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: false } } } });
  signOut.mockResolvedValue({ error: { message: "Network error" } });
  const user = userEvent.setup();
  render(<SignOutButton />);

  const button = await screen.findByRole("button", { name: "Sign out" });
  await user.click(button);

  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toBe("Network error");
  // Loading state cleared (the bug being fixed: it used to stay stuck on
  // "Signing out…" forever whenever the button didn't get unmounted by a
  // real navigation) and the control is clickable again.
  expect(screen.getByRole("button", { name: "Sign out" }).hasAttribute("disabled")).toBe(false);
  expect(push).not.toHaveBeenCalled();
});

test("becoming signed out live (via onAuthStateChange) hides the control", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: false } } } });
  render(<SignOutButton />);
  await screen.findByRole("button", { name: "Sign out" });

  const onChange = onAuthStateChange.mock.calls[0]?.[0] as (event: string, session: null) => void;
  onChange("SIGNED_OUT", null);

  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Sign out" })).toBeNull();
  });
});

test("empties the household-data caches before redirecting to /sign-in", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: false } } } });
  signOut.mockResolvedValue({ error: null });
  const order: string[] = [];
  let finishClearing: () => void = () => undefined;
  clearPrivateCaches.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        order.push("clear");
        finishClearing = resolve;
      }),
  );
  push.mockImplementation(() => order.push("push"));
  const user = userEvent.setup();
  render(<SignOutButton />);

  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  await waitFor(() => {
    expect(clearPrivateCaches).toHaveBeenCalled();
  });
  // Still clearing: no redirect yet, so nothing can navigate (and prefetch)
  // under the old caches' noses.
  expect(push).not.toHaveBeenCalled();

  finishClearing();
  await waitFor(() => {
    expect(push).toHaveBeenCalledWith("/sign-in");
  });
  expect(order).toEqual(["clear", "push"]);
});

test("a failed signOut leaves the caches alone (the session is still there)", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: false } } } });
  signOut.mockResolvedValue({ error: { message: "Network error" } });
  const user = userEvent.setup();
  render(<SignOutButton />);

  await user.click(await screen.findByRole("button", { name: "Sign out" }));
  await screen.findByRole("alert");

  expect(clearPrivateCaches).not.toHaveBeenCalled();
});

// ADR 0017: in a demo, signing out ends the demo.
test("in a demo, sign-out ends the demo first, drops the session locally and lands on the ended page", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: true } } } });
  rpc.mockResolvedValue({ data: null, error: null });
  signOut.mockResolvedValue({ error: null });
  document.cookie = `${DEMO_MARKER_COOKIE}=1; Path=/`;
  const user = userEvent.setup();
  render(<SignOutButton demo />);

  const button = await screen.findByRole("button", { name: "Sign out" });
  expect(screen.getByText("Signing out ends the demo. Nothing in it is kept.")).toBeDefined();
  expect(button.getAttribute("aria-describedby")).not.toBeNull();

  await user.click(button);

  await waitFor(() => {
    expect(push).toHaveBeenCalledWith(DEMO_ENDED_PATH);
  });
  expect(rpc).toHaveBeenCalledWith("end_demo");
  expect(signOut).toHaveBeenCalledWith({ scope: "local" });
  expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(signOut.mock.invocationCallOrder[0] ?? 0);
  expect(clearPrivateCaches).toHaveBeenCalled();
  expect(document.cookie).not.toContain(DEMO_MARKER_COOKIE);
});

test("in a demo, a failed end_demo signs nothing out and says so", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: true } } } });
  rpc.mockResolvedValue({ data: null, error: { message: "boom" } });
  const user = userEvent.setup();
  render(<SignOutButton demo />);

  await user.click(await screen.findByRole("button", { name: "Sign out" }));

  expect((await screen.findByRole("alert")).textContent).toBe("Couldn't end the demo. Try again.");
  expect(signOut).not.toHaveBeenCalled();
  expect(push).not.toHaveBeenCalled();
});

test("a real account's sign-out never calls end_demo, and has no demo note", async () => {
  getSession.mockResolvedValue({ data: { session: { access_token: "t", user: { is_anonymous: false } } } });
  signOut.mockResolvedValue({ error: null });
  const user = userEvent.setup();
  render(<SignOutButton />);

  await user.click(await screen.findByRole("button", { name: "Sign out" }));

  await waitFor(() => {
    expect(push).toHaveBeenCalledWith("/sign-in");
  });
  expect(rpc).not.toHaveBeenCalled();
  expect(screen.queryByText(/ends the demo/)).toBeNull();
});
