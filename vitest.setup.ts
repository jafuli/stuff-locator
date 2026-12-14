// Runs the DOM cleanup React Testing Library needs between tests. Vitest
// doesn't inject global test hooks by default (this repo doesn't set
// `test.globals: true`), so RTL's automatic afterEach-based cleanup never
// fires without this — every test in a multi-test file would otherwise
// leave its render mounted for the next one.
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

afterEach(() => {
  cleanup();
});

// Cloudflare Turnstile (src/components/turnstile.tsx, ADR 0017) in every
// jsdom test: a stand-in for Cloudflare's script that passes at once, like
// the always-pass test keys the app uses locally, so auth forms get a token
// without loading anything from the network. Each render (and each reset)
// hands out TEST_CAPTCHA_TOKEN. A test of the widget's own failure paths
// can replace window.turnstile for itself.
if (typeof window !== "undefined") {
  process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
  const callbacks = new Map<string, (token: string) => void>();
  let nextId = 0;
  window.turnstile = {
    render: (_container, options) => {
      nextId += 1;
      const id = String(nextId);
      callbacks.set(id, options.callback);
      queueMicrotask(() => {
        options.callback("test-captcha-token");
      });
      return id;
    },
    reset: (id) => {
      const callback = callbacks.get(id);
      if (callback) {
        queueMicrotask(() => {
          callback("test-captcha-token");
        });
      }
    },
    remove: (id) => {
      callbacks.delete(id);
    },
  };
}
