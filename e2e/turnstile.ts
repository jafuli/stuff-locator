import { test as base, expect } from "@playwright/test";

// Cloudflare Turnstile (ADR 0017) without Cloudflare in the browser.
//
// Every auth form loads Turnstile's script from challenges.cloudflare.com.
// The real widget, even with the always-pass test site key, keeps network
// connections open, so the many specs that wait for "networkidle" would
// never get there, and every spec would depend on Cloudflare's CDN. This
// auto fixture answers that one script request with a stand-in that hands
// out Cloudflare's documented dummy token at once.
//
// The token is still checked for real: the local Supabase Auth server
// verifies it against Cloudflare with the test secret in
// supabase/config.toml, which accepts exactly this dummy token. So a spec
// still proves each form sends a token, and that Auth accepts it.
//
// Every spec imports `test` from here (or from ./fixtures, which extends it).
export const DUMMY_CAPTCHA_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

const STUB = `
(() => {
  const callbacks = new Map();
  let next = 0;
  const issue = (id) => {
    const callback = callbacks.get(id);
    if (callback) setTimeout(() => callback(${JSON.stringify(DUMMY_CAPTCHA_TOKEN)}), 0);
  };
  window.turnstile = {
    render(_container, options) {
      next += 1;
      const id = String(next);
      callbacks.set(id, options.callback);
      issue(id);
      return id;
    },
    reset(id) { issue(id); },
    remove(id) { callbacks.delete(id); },
  };
})();
`;

export const test = base.extend<{ turnstileStub: undefined }>({
  turnstileStub: [
    async ({ context }, use) => {
      await context.route("https://challenges.cloudflare.com/turnstile/**", (route) =>
        route.fulfill({ status: 200, contentType: "text/javascript", body: STUB }),
      );
      await use(undefined);
    },
    { auto: true },
  ],
});

export { expect };
