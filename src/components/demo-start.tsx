"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCaptcha } from "@/components/turnstile";
import { Button, buttonClassName } from "@/components/ui/button";
import { setDemoMarker } from "@/lib/demo-marker-cookie";
import { ONBOARDING_PATH } from "@/lib/routes";
import { createClient } from "@/server/db/client";

export interface DemoStartProps {
  /**
   * This browser already holds an anonymous session whose demo was never
   * seeded (an earlier start_demo failed): retry start_demo with it rather
   * than creating another anonymous user.
   */
  resume: boolean;
}

type Phase = "verifying" | "starting" | "ready" | "failed";

export const DEMO_UNAVAILABLE_MESSAGE = "The demo isn't available right now.";
export const GO_TO_DEMO_LABEL = "Go to demo account";

/**
 * Starts a demo (ADR 0017): once Turnstile passes, sign in anonymously, call
 * start_demo() (which seeds the household) and set the demo marker cookie.
 * Each step is listed as it runs and marked "done" when it finishes; then
 * "Go to demo account" leads to the guided onboarding. The visitor takes
 * that last step themselves, so the page doesn't change under them while
 * they read it (amended 2026-12-14; the start itself still needs no click).
 *
 * All of it runs in the browser, after the widget: a link preview, a
 * crawler or a prefetch loads this page without running it, so none of them
 * ever creates a user.
 *
 * If anything fails the page says the demo isn't available and offers Try
 * again. A retry reuses the anonymous session if sign-in already worked
 * (start_demo is idempotent per user), so a failing seed doesn't mint a new
 * user per click; only a failed sign-in asks the widget for a new token.
 */
export function DemoStart({ resume }: DemoStartProps) {
  const captcha = useCaptcha();
  const [phase, setPhase] = useState<Phase>(resume ? "starting" : "verifying");
  // Whether this visit ran the bot check (a resumed session doesn't), so
  // its line is listed only when it happened.
  const [checked, setChecked] = useState(false);
  // Whether the household setup has begun, so its line stays listed (without
  // "done") above a failure.
  const [settingUp, setSettingUp] = useState(resume);
  const started = useRef(false);
  const goLink = useRef<HTMLAnchorElement>(null);

  const start = useCallback(async () => {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (session?.user.is_anonymous !== true) {
      setChecked(false);
      setSettingUp(false);
      setPhase("verifying");
      const captchaToken = await captcha.waitForToken();
      if (captchaToken === null) {
        captcha.reset();
        setPhase("failed");
        return;
      }
      setChecked(true);
      setSettingUp(true);
      setPhase("starting");
      const { error: signInError } = await supabase.auth.signInAnonymously({
        options: { captchaToken, data: { display_name: "Guest" } },
      });
      captcha.reset();
      if (signInError) {
        console.error("[demo] anonymous sign-in failed", signInError.message);
        setPhase("failed");
        return;
      }
    }

    setSettingUp(true);
    setPhase("starting");
    const { error: startError } = await supabase.rpc("start_demo");
    if (startError) {
      console.error("[demo] start_demo failed", startError.code, startError.message);
      setPhase("failed");
      return;
    }

    setDemoMarker();
    setPhase("ready");
  }, [captcha]);

  // Once per mount (Strict Mode runs effects twice in development).
  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    void start();
  }, [start]);

  // The one next action takes focus once it appears (docs/ux-rules.md rule
  // 14); the status list above has already announced "done".
  useEffect(() => {
    if (phase === "ready") {
      goLink.current?.focus();
    }
  }, [phase]);

  const showCheck = phase === "verifying" || checked;

  return (
    <div className="flex flex-col gap-3">
      {captcha.widget}
      {/* One polite live region: each line is announced as it appears or
          gains its "done". */}
      <ol aria-live="polite" className="flex flex-col gap-1 text-body text-ink">
        {showCheck ? <ProgressLine label="Checking you're not a bot…" done={checked} /> : null}
        {settingUp ? <ProgressLine label="Setting up your demo household…" done={phase === "ready"} /> : null}
      </ol>
      {phase === "ready" ? (
        <Link ref={goLink} href={ONBOARDING_PATH} className={buttonClassName("primary", "w-full sm:w-fit")}>
          {GO_TO_DEMO_LABEL}
        </Link>
      ) : null}
      {phase === "failed" ? (
        <>
          <p role="alert" className="text-body text-signal">
            {DEMO_UNAVAILABLE_MESSAGE}
          </p>
          <Button type="button" variant="primary" className="w-full sm:w-fit" onClick={() => void start()}>
            Try again
          </Button>
        </>
      ) : null}
    </div>
  );
}

function ProgressLine({ label, done }: { label: string; done: boolean }) {
  return (
    <li>
      {label}
      {done ? <span className="text-muted"> done</span> : null}
    </li>
  );
}
