"use client";

import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { createClient } from "@/server/db/client";

/**
 * What kind of session this browser holds: none, a real account, or an
 * anonymous demo session (ADR 0017; only demo users are anonymous).
 */
export type SessionKind = "none" | "account" | "demo";

function kindOf(session: Session | null): SessionKind {
  if (session === null) {
    return "none";
  }
  return session.user.is_anonymous === true ? "demo" : "account";
}

/**
 * The session's kind, tracked live via getSession + onAuthStateChange — not
 * a route-level check, so it protects no route; it only decides which
 * account controls the shell offers (the household button, Sign out and
 * its demo wording).
 *
 * `initial` lets a caller that only ever renders once a session is known
 * (the household sheet) skip the first-render "no session" frame, so its
 * contents don't pop in after it opens.
 */
export function useSessionKind(initial: SessionKind = "none"): SessionKind {
  const [kind, setKind] = useState<SessionKind>(initial);

  useEffect(() => {
    const supabase = createClient();
    let isMounted = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (isMounted) {
        setKind(kindOf(data.session));
      }
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (isMounted) {
        setKind(kindOf(session));
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  return kind;
}

/** Whether a Supabase session exists (see useSessionKind). */
export function useHasSession(initial = false): boolean {
  return useSessionKind(initial ? "account" : "none") !== "none";
}
