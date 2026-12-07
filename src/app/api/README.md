# src/app/api

The HTTP boundary. Route handlers here do exactly three things:

1. Parse and validate the request (Zod schemas from `src/lib`)
2. Authorise the caller
3. Call a function in `src/server/services` and map its result/errors to a response

No business logic lives here — that belongs in `src/server/services`. No direct Supabase calls either; go through the service layer.

Routes so far:

- `household/bootstrap` (POST): ensures the calling user belongs to a household — see `src/server/services/household.ts`. Authorised by the session cookie.
- `keep-alive` (GET): the daily Vercel Cron (`vercel.json`) that keeps the Free Supabase project from pausing — see `src/server/services/keep-alive.ts` and DEPLOYMENT.md §7. Authorised by `Authorization: Bearer $CRON_SECRET` (`src/server/cron-auth.ts`), not by a session: it runs signed out, so its database call goes through as `anon`.
