"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useHasSession } from "@/components/use-has-session";
import { createClient } from "@/server/db/client";
import { clearPrivateCaches } from "@/lib/offline/clear-private-caches";
import { clearDemoMarker } from "@/lib/demo-marker-cookie";
import { DEMO_ENDED_PATH } from "@/lib/routes";

export interface SignOutButtonProps {
  /**
   * For a caller that only renders once a session is known (the household
   * sheet): skips the first-render "no session" frame so the row is there
   * the moment the sheet opens.
   */
  assumeSession?: boolean;
  /**
   * The session is a demo (ADR 0017): signing out deletes it first, and the
   * row says so.
   */
  demo?: boolean;
  /** Where to go once signed out of a real account. Defaults to /sign-in. */
  redirectTo?: string;
}

/**
 * The sign-out affordance — now the last row of the household sheet (see
 * household-menu.tsx), signal-coloured because it's the destructive one.
 * Renders nothing until a session actually exists (useHasSession), so it
 * never offers to sign out a visitor who isn't signed in — a real, reported
 * bug on /sign-up and /sign-in themselves (an earlier revision showed this
 * unconditionally).
 *
 * That same earlier revision also had a stuck-loading bug: clicking sign
 * out while already on /sign-in pushed to the page you're already on,
 * which Next doesn't remount — so "Signing out…" never resolved back. The
 * try/finally below guarantees isSigningOut clears regardless of whether
 * the call succeeds, fails, or navigates nowhere.
 *
 * Before redirecting it empties the service worker's household-data caches
 * (docs/adr/0014), so the next person on this device can't read them offline.
 * clearPrivateCaches never rejects and gives up waiting after a moment, so a
 * missing service worker or Cache API can't block signing out.
 *
 * In a demo, signing out ends the demo: end_demo() deletes the household and
 * the anonymous user first, then the session is dropped locally (the server
 * side of it went with the user) and the same caches are cleared as for any
 * sign-out. It lands on "Your demo has ended". If end_demo fails, nothing is
 * signed out and the error shows, so the row stays the retry; the daily
 * cleanup would delete the demo anyway.
 */
export function SignOutButton({ assumeSession = false, demo = false, redirectTo = "/sign-in" }: SignOutButtonProps) {
  const router = useRouter();
  const hasSession = useHasSession(assumeSession);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteId = useId();

  async function handleSignOut() {
    setIsSigningOut(true);
    setError(null);
    try {
      const supabase = createClient();
      if (demo) {
        const { error: endError } = await supabase.rpc("end_demo");
        if (endError) {
          setError("Couldn't end the demo. Try again.");
          return;
        }
      }
      // A demo's user no longer exists on the server, so only the local
      // session is left to drop.
      const { error: signOutError } = await supabase.auth.signOut(demo ? { scope: "local" } : undefined);
      if (signOutError) {
        setError(signOutError.message);
        return;
      }
      if (demo) {
        clearDemoMarker();
      }
      await clearPrivateCaches();
      router.push(demo ? DEMO_ENDED_PATH : redirectTo);
      router.refresh();
    } finally {
      setIsSigningOut(false);
    }
  }

  if (!hasSession) {
    return null;
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => void handleSignOut()}
        disabled={isSigningOut}
        aria-busy={isSigningOut || undefined}
        aria-describedby={demo ? noteId : undefined}
        className="flex min-h-14 w-full items-center px-5 text-left text-body text-signal focus-ring-inset disabled:opacity-60"
      >
        {isSigningOut ? "Signing out…" : "Sign out"}
      </button>
      {demo ? (
        <p id={noteId} className="-mt-2 px-5 pb-3 text-meta text-muted">
          Signing out ends the demo. Nothing in it is kept.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="px-5 pb-3 text-meta text-signal">
          {error}
        </p>
      ) : null}
    </div>
  );
}
