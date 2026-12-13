"use client";

import { useEffect } from "react";
import { clearDemoMarker } from "@/lib/demo-marker-cookie";
import { clearPrivateCaches } from "@/lib/offline/clear-private-caches";
import { createClient } from "@/server/db/client";

/**
 * Tidies up after a demo that no longer exists (ADR 0017): drops whatever
 * session this browser still holds for the deleted user (locally; the
 * server side went with the user), the demo marker cookie, and the
 * household-data caches, exactly as a sign-out does (ADR 0014). Renders
 * nothing: the page around it says what happened.
 */
export function DemoEndedCleanup() {
  useEffect(() => {
    void (async () => {
      clearDemoMarker();
      await createClient().auth.signOut({ scope: "local" });
      await clearPrivateCaches();
    })();
  }, []);
  return null;
}
