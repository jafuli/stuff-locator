import "server-only";
import { createServerClient } from "@supabase/ssr";
import type { JwtPayload } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { DEMO_MARKER_COOKIE, DEMO_SESSION_HEADER } from "@/lib/demo";
import { env } from "@/lib/env";

/**
 * Refreshes the Supabase session cookie on every request. Without this,
 * server-rendered pages can see a stale/expired session even though the
 * browser client is still fine. Called from src/proxy.ts.
 *
 * Returns the verified JWT claims alongside the response so the proxy can
 * decide whether to gate the route without a second Supabase round-trip
 * (this runs on every request, including prefetches — see
 * docs/adr/0006-route-protection.md). `claims` is null for a signed-out
 * visitor, and also for a cookie whose signature or `exp` doesn't check
 * out, which is the behaviour we want: unverifiable means signed out.
 *
 * `demoEnded` is true when this browser's session belonged to a demo that no
 * longer exists (ADR 0017). This is the one place that is detected. Only a
 * browser carrying the demo marker cookie (DEMO_MARKER_COOKIE, set when its
 * demo started) is ever checked, so real accounts pay nothing for it. A
 * deleted demo user shows up in one of two ways, and both are covered:
 *   - the access token has expired and the refresh fails, because the
 *     refresh token was deleted with the user: no claims at all;
 *   - the access token is still valid (up to an hour after the delete),
 *     which a locally verified JWT can't reveal, so an anonymous session
 *     with the marker is confirmed with one getUser() call. Auth answers
 *     `user_not_found` for a user that is gone. With the local stack's
 *     HS256 keys, getClaims already makes that call itself and fails, which
 *     lands in the first case.
 *
 * It also passes the (app) layout a request header (DEMO_SESSION_HEADER)
 * saying "this is a live demo session", so the "Demo household" marker
 * needs no database read. Anything a client sent under that name is
 * dropped first.
 */
export async function updateSession(request: NextRequest): Promise<{
  response: NextResponse;
  claims: JwtPayload | null;
  demoEnded: boolean;
}> {
  // The request this proxy passes on: the client's headers minus any forged
  // demo header. Cookies refreshed by setAll below land in it too.
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete(DEMO_SESSION_HEADER);

  let response = NextResponse.next({ request: { headers: requestHeaders } });

  const supabase = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => {
          request.cookies.set(name, value);
        });
        requestHeaders.set("cookie", request.headers.get("cookie") ?? "");
        response = NextResponse.next({ request: { headers: requestHeaders } });
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  // Do not add logic between createServerClient and getClaims() — both are
  // required together to keep the session cookie fresh on every request.
  const { data, error } = await supabase.auth.getClaims();

  if (error && error.code !== "user_not_found") {
    // Fail closed: an unverifiable cookie is treated as signed out, which
    // is the safe direction. But log it — a genuinely signed-in user
    // getting bounced to /sign-in because the auth server blipped is
    // indistinguishable from a real sign-out otherwise. A deleted user is
    // expected (an ended demo), not worth a log line.
    console.error("[auth] could not verify session claims", error.message);
  }

  const claims = data?.claims ?? null;
  const hasDemoMarker = request.cookies.has(DEMO_MARKER_COOKIE);
  let demoEnded = false;

  if (hasDemoMarker && claims === null) {
    demoEnded = true;
  } else if (hasDemoMarker && claims?.is_anonymous === true) {
    const { error: userError } = await supabase.auth.getUser();
    demoEnded = userError?.code === "user_not_found";
  }

  if (claims?.is_anonymous === true && !demoEnded) {
    requestHeaders.set(DEMO_SESSION_HEADER, "1");
    const withHeader = NextResponse.next({ request: { headers: requestHeaders } });
    for (const cookie of response.cookies.getAll()) {
      withHeader.cookies.set(cookie);
    }
    response = withHeader;
  }

  // A real account signed in on a browser that once ran a demo: the marker
  // no longer describes this session, and must not turn this person's own
  // expired session into "Your demo has ended" later.
  if (hasDemoMarker && claims !== null && claims.is_anonymous !== true) {
    response.cookies.delete(DEMO_MARKER_COOKIE);
  }

  return { response, claims, demoEnded };
}
