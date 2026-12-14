import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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

import { DEMO_UNAVAILABLE_MESSAGE, DemoStart, GO_TO_DEMO_LABEL } from "@/components/demo-start";
import { DEMO_MARKER_COOKIE } from "@/lib/demo";
import { ONBOARDING_PATH } from "@/lib/routes";

const ANONYMOUS_SESSION = { data: { session: { user: { is_anonymous: true } } } };

/** The demo is ready: the link to it shows, and nothing has navigated yet. */
async function expectReady(): Promise<HTMLElement> {
  const link = await screen.findByRole("link", { name: GO_TO_DEMO_LABEL });
  expect(link.getAttribute("href")).toBe(ONBOARDING_PATH);
  expect(replace).not.toHaveBeenCalled();
  return link;
}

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

test("with no session: Turnstile, an anonymous sign-in with its token, start_demo, then both steps done and the link", async () => {
  getSession.mockResolvedValue({ data: { session: null } });
  signInAnonymously.mockResolvedValue({ error: null });
  rpc.mockResolvedValue({ data: "household-id", error: null });

  render(<DemoStart resume={false} />);

  const link = await expectReady();
  expect(signInAnonymously).toHaveBeenCalledWith({
    options: { captchaToken: "test-captcha-token", data: { display_name: "Guest" } },
  });
  expect(rpc).toHaveBeenCalledWith("start_demo");
  expect(document.cookie).toContain(`${DEMO_MARKER_COOKIE}=1`);
  const steps = screen.getAllByRole("listitem").map((item) => item.textContent);
  expect(steps).toEqual(["Checking you're not a bot… done", "Setting up your demo household… done"]);
  // The one next action takes focus.
  expect(document.activeElement).toBe(link);
});

test("resuming an anonymous session only retries start_demo: no second user", async () => {
  getSession.mockResolvedValue(ANONYMOUS_SESSION);
  rpc.mockResolvedValue({ data: "household-id", error: null });

  render(<DemoStart resume />);

  await expectReady();
  expect(signInAnonymously).not.toHaveBeenCalled();
  // No bot check ran, so only the setup is listed.
  expect(screen.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "Setting up your demo household… done",
  ]);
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
  expect(screen.queryByRole("link", { name: GO_TO_DEMO_LABEL })).toBeNull();
  expect(document.cookie).not.toContain(`${DEMO_MARKER_COOKIE}=1`);
  // The setup line stays, without "done".
  expect(screen.getByText("Setting up your demo household…")).toBeDefined();

  await user.click(screen.getByRole("button", { name: "Try again" }));

  await expectReady();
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

test("the progress list is a polite live region, and a running step has no 'done'", async () => {
  getSession.mockResolvedValue({ data: { session: null } });
  signInAnonymously.mockReturnValue(new Promise(() => undefined));

  render(<DemoStart resume={false} />);

  const setup = await screen.findByText("Setting up your demo household…");
  expect(setup.textContent).toBe("Setting up your demo household…");
  expect(screen.getByRole("list").getAttribute("aria-live")).toBe("polite");
  expect(screen.queryByRole("link", { name: GO_TO_DEMO_LABEL })).toBeNull();
});
