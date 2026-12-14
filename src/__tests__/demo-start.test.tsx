import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { replace, refresh } = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, refresh }) }));

const { getSession, signInAnonymously, rpc } = vi.hoisted(() => ({
  getSession: vi.fn(),
  signInAnonymously: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("@/server/db/client", () => ({
  createClient: () => ({ auth: { getSession, signInAnonymously }, rpc }),
}));

import { DEMO_UNAVAILABLE_MESSAGE, DemoStart } from "@/components/demo-start";
import { DEMO_MARKER_COOKIE } from "@/lib/demo";
import { ONBOARDING_PATH } from "@/lib/routes";

const ANONYMOUS_SESSION = { data: { session: { user: { is_anonymous: true } } } };

beforeEach(() => {
  document.cookie = `${DEMO_MARKER_COOKIE}=; Path=/; Max-Age=0`;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  replace.mockReset();
  refresh.mockReset();
  getSession.mockReset();
  signInAnonymously.mockReset();
  rpc.mockReset();
  vi.restoreAllMocks();
});

test("with no session: Turnstile, then an anonymous sign-in with its token, then start_demo, then Stuff", async () => {
  getSession.mockResolvedValue({ data: { session: null } });
  signInAnonymously.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ data: "household-id", error: null });

  render(<DemoStart resume={false} />);

  await waitFor(() => {
    expect(replace).toHaveBeenCalledWith(ONBOARDING_PATH);
  });
  expect(signInAnonymously).toHaveBeenCalledWith({
    options: { captchaToken: "test-captcha-token", data: { display_name: "Guest" } },
  });
  expect(rpc).toHaveBeenCalledWith("start_demo");
  expect(refresh).toHaveBeenCalled();
  expect(document.cookie).toContain(`${DEMO_MARKER_COOKIE}=1`);
});

test("resuming an anonymous session only retries start_demo: no second user", async () => {
  getSession.mockResolvedValue(ANONYMOUS_SESSION);
  rpc.mockResolvedValue({ data: "household-id", error: null });

  render(<DemoStart resume />);

  await waitFor(() => {
    expect(replace).toHaveBeenCalledWith(ONBOARDING_PATH);
  });
  expect(signInAnonymously).not.toHaveBeenCalled();
});

test("a failed start says the demo isn't available; Try again reuses the session that already signed in", async () => {
  getSession.mockResolvedValueOnce({ data: { session: null } }).mockResolvedValue(ANONYMOUS_SESSION);
  signInAnonymously.mockResolvedValue({ error: null });
  rpc
    .mockResolvedValueOnce({ data: null, error: { code: "SL008", message: "partner missing" } })
    .mockResolvedValue({ data: "household-id", error: null });
  const user = userEvent.setup();

  render(<DemoStart resume={false} />);

  expect((await screen.findByRole("alert")).textContent).toBe(DEMO_UNAVAILABLE_MESSAGE);
  expect(replace).not.toHaveBeenCalled();
  expect(document.cookie).not.toContain(`${DEMO_MARKER_COOKIE}=1`);

  await user.click(screen.getByRole("button", { name: "Try again" }));

  await waitFor(() => {
    expect(replace).toHaveBeenCalledWith(ONBOARDING_PATH);
  });
  expect(signInAnonymously).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledTimes(2);
});

test("a failed anonymous sign-in is the same message, and never calls start_demo", async () => {
  getSession.mockResolvedValue({ data: { session: null } });
  signInAnonymously.mockResolvedValue({ error: { message: "captcha protection: request disallowed" } });

  render(<DemoStart resume={false} />);

  expect((await screen.findByRole("alert")).textContent).toBe(DEMO_UNAVAILABLE_MESSAGE);
  expect(rpc).not.toHaveBeenCalled();
});

test("the progress line is a polite live region", async () => {
  getSession.mockResolvedValue({ data: { session: null } });
  signInAnonymously.mockReturnValue(new Promise(() => undefined));

  render(<DemoStart resume={false} />);

  expect(await screen.findByText("Setting up your demo household…")).toBeDefined();
  expect(screen.getByText("Setting up your demo household…").getAttribute("aria-live")).toBe("polite");
});
