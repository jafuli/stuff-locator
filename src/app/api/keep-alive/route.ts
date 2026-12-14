import { isAuthorizedCronRequest } from "@/server/cron-auth";
import { createClient } from "@/server/db/server";
import { cleanUpDemos, pingDatabase } from "@/server/services/keep-alive";

/**
 * GET /api/keep-alive: called once a day by Vercel Cron (vercel.json), so
 * the Free Supabase project always has recent database activity and never
 * pauses (DEPLOYMENT.md §6), and expired demo households are deleted.
 *
 * Per src/app/api/README.md: authorise, delegate to src/server/services,
 * map the result to a response.
 *
 * - Authorise: Vercel sends `Authorization: Bearer $CRON_SECRET`. Anything
 *   else gets 401, and so does every request while CRON_SECRET is unset
 *   (isAuthorizedCronRequest).
 * - Delegate: the request carries no session, so the cookie-bound server
 *   client talks to PostgREST as `anon`. keep_alive() and cleanup_demos()
 *   are granted to anon alone; there is no service-role key in this app.
 *   The ping runs first and on its own, so a failing sweep never costs the
 *   database its daily activity; then the demo sweep (ADR 0017) deletes
 *   demos past their 24-hour expiry.
 * - Respond: 200 `{ ok: true }`, or 500 `{ ok: false }` with the raw error
 *   in the server log only.
 *
 * Reading request.headers makes this a request-time handler; GET route
 * handlers aren't cached by default anyway. The service worker never
 * caches /api/ (ADR 0014), and the proxy lets /api/ through untouched
 * (src/lib/route-access.ts), both pinned by tests.
 */
export async function GET(request: Request) {
  if (!isAuthorizedCronRequest(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ ok: false }, { status: 401 });
  }

  const supabase = await createClient();
  const result = await pingDatabase(supabase);
  if (!result.ok) {
    console.error("[keep-alive]", result.error);
    return Response.json({ ok: false }, { status: 500 });
  }

  const sweep = await cleanUpDemos(supabase);
  if (!sweep.ok) {
    console.error("[keep-alive] demo cleanup", sweep.error);
    return Response.json({ ok: false }, { status: 500 });
  }

  return Response.json({ ok: true });
}
