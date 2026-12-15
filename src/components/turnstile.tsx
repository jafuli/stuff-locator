"use client";

import { useCallback, useEffect, useMemo, useRef, type ReactElement } from "react";

/**
 * Cloudflare Turnstile, the CAPTCHA Supabase Auth checks on every sign-up,
 * password sign-in, password reset and anonymous (demo) sign-in (ADR 0017).
 * Once CAPTCHA is on in Supabase, each of those requests needs a fresh
 * token, so every auth form renders this widget and passes its token as
 * `options.captchaToken`.
 *
 * No npm dependency: the widget is Cloudflare's script, rendered explicitly
 * into a div. `appearance: "interaction-only"` keeps it invisible unless
 * Cloudflare actually needs the visitor to do something, which keeps the
 * forms quiet (CLAUDE.md, Visual design).
 *
 * Tokens are single-use and expire after a few minutes. Forms ask for one
 * with `waitForToken()` when they submit (it resolves at once if the
 * widget has already passed, otherwise waits a little), and call `reset()`
 * after every attempt so the next one gets a fresh token. The submit button
 * is never disabled while the widget works (docs/ux-rules.md rule 7);
 * submitting early just waits, unless the widget is showing its checkbox and
 * waiting for the visitor: then `needsInteraction()` is true and the form
 * says so at once instead of spinning (rule 19).
 */

const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/** How long a submit waits for a token before giving up. */
const TOKEN_WAIT_MS = 15_000;

interface TurnstileRenderOptions {
  sitekey: string;
  callback: (token: string) => void;
  "expired-callback": () => void;
  "error-callback": () => void;
  /** Cloudflare needs the visitor to act: the checkbox is now showing. */
  "before-interactive-callback": () => void;
  /** The visitor has acted; a token (or an error) follows. */
  "after-interactive-callback": () => void;
  appearance: "always" | "execute" | "interaction-only";
  size: "normal" | "flexible" | "compact";
  theme: "auto" | "light" | "dark";
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) {
    return Promise.resolve(window.turnstile);
  }
  if (scriptPromise) {
    return scriptPromise;
  }
  scriptPromise = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        reject(new Error("Turnstile script loaded without window.turnstile"));
      }
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error("Turnstile script failed to load"));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

/**
 * The public site key. NEXT_PUBLIC_, so it is inlined at build time; read
 * here rather than in src/lib/env.ts so the rest of the app (and its unit
 * tests) doesn't need it. Local and CI use Cloudflare's always-pass test key
 * (.env.example); production's is a manual step (DEPLOYMENT.md).
 */
function siteKey(): string | null {
  const key = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  return key && key.length > 0 ? key : null;
}

export interface Captcha {
  /** The widget; render it once inside the form. */
  widget: ReactElement;
  /** A token for the next auth request, or null if none arrived in time. */
  waitForToken: () => Promise<string | null>;
  /** Discards the used token and asks the widget for a new one. */
  reset: () => void;
  /**
   * True while the widget shows its checkbox and waits for the visitor. A
   * form checks this before it starts saving, and shows
   * CAPTCHA_INTERACTION_MESSAGE instead of a spinner that only the visitor
   * can end.
   */
  needsInteraction: () => boolean;
}

export interface CaptchaOptions {
  /**
   * Called whenever the widget hands out a token, e.g. so a form can clear
   * CAPTCHA_INTERACTION_MESSAGE once the box is ticked.
   */
  onToken?: () => void;
}

/** Message for a form when waitForToken() gives up (or the widget errored). */
export const CAPTCHA_FAILED_MESSAGE = "Couldn't confirm you're not a bot. Try again, or reload the page.";

/** Message for a form submitted while the widget waits for its box to be ticked. */
export const CAPTCHA_INTERACTION_MESSAGE = "Tick the box above to confirm you're not a bot.";

export function useCaptcha({ onToken }: CaptchaOptions = {}): Captcha {
  const tokenRef = useRef<string | null>(null);
  const interactionRef = useRef(false);
  // The latest callback, read when a token arrives, so a new function on
  // every render doesn't re-render the widget.
  const onTokenRef = useRef(onToken);
  useEffect(() => {
    onTokenRef.current = onToken;
  }, [onToken]);
  // The widget errored (or never loaded) and hasn't recovered: a submit
  // gets null at once instead of waiting out TOKEN_WAIT_MS for nothing.
  const failedRef = useRef(false);
  const waitersRef = useRef<((token: string | null) => void)[]>([]);
  const widgetIdRef = useRef<string | null>(null);
  const apiRef = useRef<TurnstileApi | null>(null);

  const settle = useCallback((token: string | null) => {
    tokenRef.current = token;
    failedRef.current = false;
    if (token !== null) {
      interactionRef.current = false;
      onTokenRef.current?.();
      for (const resolve of waitersRef.current.splice(0)) {
        resolve(token);
      }
    }
  }, []);

  const fail = useCallback(() => {
    tokenRef.current = null;
    interactionRef.current = false;
    failedRef.current = true;
    for (const resolve of waitersRef.current.splice(0)) {
      resolve(null);
    }
  }, []);

  const containerRef = useCallback(
    (container: HTMLDivElement | null) => {
      if (container === null) {
        if (apiRef.current && widgetIdRef.current !== null) {
          apiRef.current.remove(widgetIdRef.current);
        }
        widgetIdRef.current = null;
        return;
      }
      const key = siteKey();
      if (key === null) {
        console.error("[captcha] NEXT_PUBLIC_TURNSTILE_SITE_KEY is not set");
        fail();
        return;
      }
      loadTurnstile()
        .then((api) => {
          if (!container.isConnected) {
            return;
          }
          apiRef.current = api;
          widgetIdRef.current = api.render(container, {
            sitekey: key,
            callback: settle,
            "expired-callback": () => {
              settle(null);
            },
            "error-callback": fail,
            "before-interactive-callback": () => {
              interactionRef.current = true;
            },
            "after-interactive-callback": () => {
              interactionRef.current = false;
            },
            appearance: "interaction-only",
            size: "flexible",
            theme: "auto",
          });
        })
        .catch(fail);
    },
    [fail, settle],
  );

  // Pending waiters are released if the form unmounts mid-wait.
  useEffect(() => {
    const waiters = waitersRef.current;
    return () => {
      for (const resolve of waiters.splice(0)) {
        resolve(null);
      }
    };
  }, []);

  const waitForToken = useCallback((): Promise<string | null> => {
    if (tokenRef.current !== null) {
      return Promise.resolve(tokenRef.current);
    }
    if (failedRef.current) {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      const timeout = setTimeout(() => {
        waitersRef.current = waitersRef.current.filter((waiter) => waiter !== done);
        resolve(null);
      }, TOKEN_WAIT_MS);
      function done(token: string | null) {
        clearTimeout(timeout);
        resolve(token);
      }
      waitersRef.current.push(done);
    });
  }, []);

  const reset = useCallback(() => {
    tokenRef.current = null;
    interactionRef.current = false;
    if (apiRef.current && widgetIdRef.current !== null) {
      // A fresh challenge: an earlier error no longer stands.
      failedRef.current = false;
      apiRef.current.reset(widgetIdRef.current);
    }
  }, []);

  // A failure surfaces through the form: waitForToken() resolves null and
  // the form shows CAPTCHA_FAILED_MESSAGE with its other submit errors.
  const widget = useMemo(() => <div ref={containerRef} />, [containerRef]);

  const needsInteraction = useCallback(() => tokenRef.current === null && interactionRef.current, []);

  return useMemo(
    () => ({ widget, waitForToken, reset, needsInteraction }),
    [widget, waitForToken, reset, needsInteraction],
  );
}
