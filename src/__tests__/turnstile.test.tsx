import { afterEach, expect, test, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { useCaptcha, type Captcha } from "@/components/turnstile";

// vitest.setup.ts installs a window.turnstile that passes at once; these
// tests swap it per case to reach the other outcomes.
const passing = window.turnstile;

afterEach(() => {
  window.turnstile = passing;
  vi.useRealTimers();
});

function Harness({ onReady }: { onReady: (captcha: Captcha) => void }) {
  const captcha = useCaptcha();
  useEffect(() => {
    onReady(captcha);
  }, [captcha, onReady]);
  return captcha.widget;
}

function mount(): Promise<Captcha> {
  return new Promise((resolve) => {
    render(<Harness onReady={resolve} />);
  });
}

test("waitForToken resolves with the widget's token", async () => {
  const captcha = await mount();
  await expect(captcha.waitForToken()).resolves.toBe("test-captcha-token");
});

test("reset asks the widget for a fresh token (tokens are single-use)", async () => {
  const reset = vi.fn();
  window.turnstile = { ...passing, reset } as typeof window.turnstile;
  const captcha = await mount();
  await captcha.waitForToken();

  captcha.reset();

  expect(reset).toHaveBeenCalledTimes(1);
});

test("a widget error resolves a waiting submit with null, so the form can say so", async () => {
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
  const captcha = await mount();
  const pending = captcha.waitForToken();
  await expect(pending).resolves.toBeNull();
});

test("a widget that never answers gives up after a while instead of hanging the form", async () => {
  window.turnstile = { render: () => "1", reset: vi.fn(), remove: vi.fn() };
  const captcha = await mount();
  vi.useFakeTimers();
  const pending = captcha.waitForToken();
  vi.advanceTimersByTime(15_000);
  await expect(pending).resolves.toBeNull();
});

test("an expired token isn't handed out", async () => {
  let expire: () => void = () => undefined;
  window.turnstile = {
    render: (_container, options) => {
      options.callback("first");
      expire = options["expired-callback"];
      return "1";
    },
    reset: vi.fn(),
    remove: vi.fn(),
  };
  const captcha = await mount();
  await waitFor(async () => {
    await expect(captcha.waitForToken()).resolves.toBe("first");
  });

  expire();
  vi.useFakeTimers();
  const pending = captcha.waitForToken();
  vi.advanceTimersByTime(15_000);
  await expect(pending).resolves.toBeNull();
});

test("needsInteraction is true only while the box waits for the visitor", async () => {
  const options: { current: Parameters<NonNullable<typeof window.turnstile>["render"]>[1] | null } = { current: null };
  window.turnstile = {
    render: (_container, renderOptions) => {
      options.current = renderOptions;
      return "1";
    },
    reset: vi.fn(),
    remove: vi.fn(),
  };
  const captcha = await mount();
  await waitFor(() => {
    expect(options.current).not.toBeNull();
  });
  const widget = options.current;
  if (widget === null) {
    throw new Error("the widget never rendered");
  }
  // Working invisibly: a submit may wait for it.
  expect(captcha.needsInteraction()).toBe(false);

  widget["before-interactive-callback"]();
  expect(captcha.needsInteraction()).toBe(true);

  widget["after-interactive-callback"]();
  widget.callback("ticked");
  expect(captcha.needsInteraction()).toBe(false);
  await expect(captcha.waitForToken()).resolves.toBe("ticked");
});
