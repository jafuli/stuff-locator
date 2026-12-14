import { afterEach, expect, test, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const { resetPasswordForEmail } = vi.hoisted(() => ({
  resetPasswordForEmail:
    vi.fn<
      (
        email: string,
        options: { redirectTo: string; captchaToken?: string },
      ) => Promise<{ data: object | null; error: { message: string } | null }>
    >(),
}));
vi.mock("@/server/db/client", () => ({ createClient: () => ({ auth: { resetPasswordForEmail } }) }));

// Static import is safe here for the same reason as sign-in-form.test.tsx:
// the vi.mock call above is hoisted above imports.
import { ForgotPasswordForm } from "@/components/forgot-password-form";
import { CAPTCHA_FAILED_MESSAGE } from "@/components/turnstile";

afterEach(() => {
  resetPasswordForEmail.mockReset();
});

test("submitting an empty email shows an inline error and never calls resetPasswordForEmail", async () => {
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);

  await user.click(screen.getByRole("button", { name: "Send reset link" }));

  expect(screen.getByText("Enter your email address.")).toBeDefined();
  expect(resetPasswordForEmail).not.toHaveBeenCalled();
});

test("a valid-looking email shows the generic confirmation", async () => {
  resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);

  await user.type(screen.getByLabelText("Email"), "person@example.com");
  await user.click(screen.getByRole("button", { name: "Send reset link" }));

  const status = await screen.findByRole("status");
  expect(status.textContent).toMatch(/if an account exists for that email/i);
  expect(resetPasswordForEmail).toHaveBeenCalledTimes(1);
  const [calledEmail, calledOptions] = resetPasswordForEmail.mock.calls[0];
  expect(calledEmail).toBe("person@example.com");
  expect(calledOptions.redirectTo).toContain("/reset-password");
});

test("even an error from resetPasswordForEmail still shows the same generic confirmation, never a distinguishing message", async () => {
  resetPasswordForEmail.mockResolvedValue({ data: null, error: { message: "some transient failure" } });
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);

  await user.type(screen.getByLabelText("Email"), "person@example.com");
  await user.click(screen.getByRole("button", { name: "Send reset link" }));

  const status = await screen.findByRole("status");
  expect(status.textContent).toMatch(/if an account exists for that email/i);
  expect(screen.queryByText("some transient failure")).toBeNull();
  expect(consoleError).toHaveBeenCalled();

  consoleError.mockRestore();
});

test("resetPasswordForEmail throwing (not resolving to { error }) still reaches the same generic confirmation, not a stuck loading state", async () => {
  // @supabase/auth-js re-throws for anything it doesn't recognize as a
  // structured AuthError (e.g. a raw network failure) rather than
  // resolving to { error } — this proves that path doesn't leave the
  // button stuck on "Sending…" forever.
  resetPasswordForEmail.mockRejectedValue(new TypeError("Failed to fetch"));
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);

  await user.type(screen.getByLabelText("Email"), "person@example.com");
  await user.click(screen.getByRole("button", { name: "Send reset link" }));

  const status = await screen.findByRole("status");
  expect(status.textContent).toMatch(/if an account exists for that email/i);
  expect(screen.queryByRole("button", { name: "Sending…" })).toBeNull();
  expect(consoleError).toHaveBeenCalled();

  consoleError.mockRestore();
});

test("the email error clears as soon as the email changes, and a failed submit focuses the field", async () => {
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);

  await user.click(screen.getByRole("button", { name: "Send reset link" }));
  expect(document.activeElement).toBe(screen.getByLabelText("Email"));

  await user.type(screen.getByLabelText("Email"), "a");
  expect(screen.queryByText("Enter your email address.")).toBeNull();
});

// ADR 0017: Supabase Auth needs a Turnstile token to send a reset email.
test("the request carries the CAPTCHA token", async () => {
  resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });
  const user = userEvent.setup();
  render(<ForgotPasswordForm />);

  await user.type(screen.getByLabelText("Email"), "person@example.com");
  await user.click(screen.getByRole("button", { name: "Send reset link" }));

  expect(await screen.findByRole("status")).toBeDefined();
  expect(resetPasswordForEmail.mock.calls[0]?.[1]).toMatchObject({ captchaToken: "test-captcha-token" });
});

test("without a CAPTCHA token nothing can be sent, so the form says so instead of confirming", async () => {
  const passing = window.turnstile;
  window.turnstile = {
    render: (_container, options) => {
      queueMicrotask(() => {
        options["error-callback"]();
      });
      return "1";
    },
    reset: vi.fn(),
    remove: vi.fn(),
  };
  try {
    const user = userEvent.setup();
    render(<ForgotPasswordForm />);

    await user.type(screen.getByLabelText("Email"), "person@example.com");
    await user.click(screen.getByRole("button", { name: "Send reset link" }));

    expect((await screen.findByRole("alert")).textContent).toBe(CAPTCHA_FAILED_MESSAGE);
    expect(resetPasswordForEmail).not.toHaveBeenCalled();
    expect(screen.queryByRole("status")).toBeNull();
  } finally {
    window.turnstile = passing;
  }
});
