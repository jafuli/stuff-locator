"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { clearPrivateCaches } from "@/lib/offline/clear-private-caches";
import { createClient } from "@/server/db/client";

/**
 * /demo for a visitor signed in with a real account (ADR 0017): a demo needs
 * its own anonymous session, and nobody is ever signed out silently, so the
 * page asks first. Signing out here clears the same caches as any sign-out
 * (ADR 0014), then re-renders /demo, which then starts the demo.
 */
export function DemoSignOutFirst() {
  const router = useRouter();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSignOut() {
    setIsSigningOut(true);
    setError(null);
    try {
      const { error: signOutError } = await createClient().auth.signOut();
      if (signOutError) {
        setError(signOutError.message);
        return;
      }
      await clearPrivateCaches();
      router.refresh();
    } finally {
      setIsSigningOut(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Button
        type="button"
        variant="primary"
        className="w-full sm:w-fit"
        isLoading={isSigningOut}
        onClick={() => void handleSignOut()}
      >
        {isSigningOut ? "Signing out…" : "Sign out and try the demo"}
      </Button>
      {error ? (
        <p role="alert" className="text-meta text-signal">
          {error}
        </p>
      ) : null}
    </div>
  );
}
