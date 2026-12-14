"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useCaptcha } from "@/components/turnstile";
import { Button } from "@/components/ui/button";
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

type Phase = "verifying" | "starting" | "failed";

export const DEMO_UNAVAILABLE_MESSAGE = "The demo isn't available right now.";

/**
 * Starts a demo with no extra click (ADR 0017): once Turnstile passes, sign
 * in anonymously, call start_demo() (which seeds the household), set the
 * demo marker cookie and go to the Stuff screen.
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
  const router = useRouter();
  const captcha = useCaptcha();
  const [phase, setPhase] = useState<Phase>(resume ? "starting" : "verifying");
  const started = useRef(false);

  const start = useCallback(async () => {
    const supabase = createClient();
    const {
      data: { session },
    } = await supabase.auth.getSession();

    if (session?.user.is_anonymous !== true) {
      setPhase("verifying");
      const captchaToken = await captcha.waitForToken();
      if (captchaToken === null) {
        captcha.reset();
        setPhase("failed");
        return;
      }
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

    setPhase("starting");
    const { error: startError } = await supabase.rpc("start_demo");
    if (startError) {
      console.error("[demo] start_demo failed", startError.code, startError.message);
      setPhase("failed");
      return;
    }

    setDemoMarker();
    // A fresh demo always starts on the guided onboarding; going there
    // directly skips the Stuff screen's redirect.
    router.replace(ONBOARDING_PATH);
    router.refresh();
  }, [captcha, router]);

  // Once per mount (Strict Mode runs effects twice in development).
  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    void start();
  }, [start]);

  return (
    <div className="flex flex-col gap-3">
      {captcha.widget}
      <p aria-live="polite" className="text-body text-muted">
        {phase === "verifying" ? "Checking you're not a bot…" : null}
        {phase === "starting" ? "Setting up your demo household…" : null}
      </p>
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
