# 17. Anonymous demo sessions: a throwaway real household per reviewer

**Status:** Accepted (2026-12-13). Amends ADR 0005, ADR 0006, ADR 0011 and ADR 0015.

## Context

People reviewing the portfolio should be able to try Stuff Locator in one
click, without creating an account. The app is for a couple sharing one
household, so a useful demo also has to show the second person: their
items, their moves in Activity.

The first version of this task was one shared, seeded demo account. Shared
accounts fail in a known way: every reviewer sees the previous reviewer's
junk, and someone eventually fills the household to the 100-item cap
(ADR 0015). A browser-only mock was the other option, but it would mean a
second implementation of every read and write, changes lost on reload, and
it would hide the backend, which is what the portfolio is meant to show.

## Decision

- **Every reviewer gets their own real household.** `/demo` signs the
  visitor in anonymously and calls `start_demo()`. That function creates a
  household from one constant template, in one transaction: 12 items, 19
  places nested down to four levels, and three weeks of activity from both
  members. From then on it is an ordinary household: the same tables, RLS
  policies and write functions as any other, so nothing in the app branches
  on "demo" except four pieces of copy and the invite screen.

- **Anonymous sign-in, not generated email/password accounts.** Supabase
  Auth's anonymous users are real `auth.users` rows (`is_anonymous = true`)
  with the ordinary `authenticated` role and an `is_anonymous` claim in the
  JWT. Cleanup is the same either way, but anonymous sign-in needs no fake
  email addresses or passwords, and it has its own rate limit (30 per hour
  per IP, `supabase/config.toml`).

- **The entry point is `/demo`, a page in the app.** It is linked from the
  portfolio and the README, not from the marketing home, which stays about
  the real product (its static "For example" preview stays). An iframe in
  the portfolio was rejected: the session cookie would be cross-site, and
  Safari blocks those. The session has to be created on the app's own
  domain, by a page in the app.

- **Sign-in happens only in the browser, after Turnstile.** Link previews,
  crawlers and prefetches load `/demo` without running scripts, so they
  never create users. A visitor already signed in with a real account is
  told so and offered to sign out first; they are never signed out
  silently. A returning reviewer whose demo still exists goes straight back
  to it.
  - *Amended 2026-12-14:* `/demo` lists its steps ("Checking you're not a
    bot…", "Setting up your demo household…"), marks each one "done", then
    shows a **Go to demo account** link instead of navigating by itself.
    Itamar asked for this after trying it, so the page doesn't change under
    a visitor who is still reading it. Starting the demo still needs no
    click; only entering it does.

- **The partner ("Maya") is created by a script, not a migration.**
  `npm run seed:demo-partner` creates her through the Auth Admin API, with
  no password and an address on the reserved `.invalid` domain, and records
  her id in the one-row `demo_partner` table. A migration writing into
  `auth.users` would depend on a table that belongs to Supabase Auth and can
  change between versions. The script runs after `supabase start` locally
  and in CI, and once by hand against production (DEPLOYMENT.md), so the
  app still never holds the service-role key (ADR 0005). `start_demo()`
  raises `SL008` if she is missing, and `demo_partner.user_id` is
  `ON DELETE RESTRICT`, so deleting her fails loudly.

- **Seeded events and items are written directly by the seeding function.**
  The write functions record events through `record_activity_event`, which
  takes the actor from `auth.uid()` and the time from `clock_timestamp()`.
  That is right for every real write and wrong for a seed, which has to
  write Maya's actions, and actions in the past. `seed_demo_household`
  therefore inserts into `activity_events` and `items` itself, with explicit
  actors and `now() - interval` timestamps. It is granted to no Data API
  role, and only `start_demo` calls it, for the caller's own new household.
  The `items` insert trigger still requires `added_by = auth.uid()`, so
  Maya's items are inserted as the reviewer's and then re-attributed by an
  UPDATE of `added_by`, which that trigger doesn't watch. Weakening the
  trigger for everyone was the alternative.

- **The onboarding wizard runs over the seeded household.** A demo is seeded
  first and then shows the wizard (`onboarding_completed_at` is NULL and the
  household is a demo), so the reviewer is walked through Stash with real
  places to pick from. The template includes the three places the wizard's
  hints suggest. Only the wizard's last step has demo copy: Maya is already
  in, so there is nobody to invite. Seeding after onboarding was rejected:
  it would be a second, client-triggered step that could fail and leave a
  half-built demo.

- **The wizard has its own route, with no floating nav** (for every
  household, not only demos). It's the one way forward and has its own
  "Skip guided setup", so the tabs and the household button would be a
  second, unguided exit. It lives at `ONBOARDING_PATH` (`/stuff/setup`), in
  the `(onboarding)` route group, whose layout has the demo marker but no
  nav. Following ADR 0013, the layout tree decides the frame.
  `shouldShowOnboarding` (`src/lib/onboarding.ts`) decides: `/stuff`
  redirects to the wizard while it's true, and the wizard redirects back
  once it isn't. Finish and Skip return to `/stuff`; `/demo` goes straight
  to the wizard, and so does a fresh sign-up. The last step has no "Skip
  guided setup" (amended 2026-12-14): its own buttons end the wizard.
  - *Rejected: hiding the nav from React state* set by the wizard. The
    server rendered the nav, it painted, then vanished on hydration, taking
    an open household sheet with it (CI caught this).
  - *Rejected: a CSS `:has()` rule* keyed on a marker in the wizard. It
    worked from the first paint, but it is the pattern ADR 0013 removed: a
    page hiding a component it doesn't own, a second frame mechanism, and a
    nav that still mounts invisibly.
  - *Cost:* a household that reaches `/stuff` with the wizard unfinished
    sees the Stuff header and skeleton before the redirect arrives (it
    comes after `loading.tsx` has streamed). Sign-up and `/demo` therefore
    go to `ONBOARDING_PATH` directly (2026-12-14); a sign-in to an account
    that never finished the wizard still passes through `/stuff`. Also, no
    sign-out during the wizard; Skip is the way out of it.

- **A demo lasts 24 hours from creation, and is deleted twice over.**
  Sign-out calls `end_demo()`, which deletes the household and the
  anonymous user at once. Most reviewers just close the tab, so the daily
  keep-alive cron also calls `cleanup_demos()`, which deletes every demo
  past `demo_expires_at`. The worst case is a demo living about 48 hours.
  There is no cleanup inside `start_demo` (redundant) and no `pg_cron` (new
  infrastructure for this traffic).

- **Cleanup also deletes orphaned anonymous users.** Those are users with
  no household, created more than 24 hours ago: sign-ins whose `start_demo`
  never ran or never succeeded. Without this sweep, nothing would ever reach
  them. Both deletes filter on `is_anonymous` and exclude the partner by id,
  so a real account is never touched.

- **Deletes run in one fixed order:** items, then places (leaves first),
  then the household (cascading to members, invites and events), then the
  anonymous user. `items.location_id` and `locations.parent_id` are
  RESTRICT, and `items.added_by` and `invites.created_by/redeemed_by`
  reference `auth.users` with no ON DELETE action, so any other order fails.
  Deleting the user cascades to Auth's own sessions and refresh tokens, so
  the reviewer's browser session dies with the demo.

- **The cron calls `cleanup_demos()` as `anon`.** The cron request is signed
  out, like the keep-alive ping before it, and the app has no service-role
  key. The function is SECURITY DEFINER, granted to `anon` alone, and safe
  for anyone to call: it takes no input, deletes only what is already past
  its expiry (an early caller just does the cron's job sooner), and returns
  nothing. Folding it into `keep_alive()` was rejected, because that would
  hide a write inside a `stable` read whose contract is that it does
  nothing.

- **Guards in the database, not only the UI:**
  - anonymous callers can't `create_household` or `redeem_invite` (`SL006`);
  - a demo household can't `create_invite` (`SL007`), and the invite screen
    shows a notice instead of a code;
  - `start_demo`/`end_demo` refuse a real account (`SL009`);
  - `authenticated` loses table-wide INSERT/UPDATE/DELETE on `households`
    and keeps UPDATE on `(name, onboarding_completed_at)` only. Otherwise a
    reviewer could clear their own `demo_expires_at` (making a "real"
    household that is never cleaned up, with invites on) or delete the
    household out from under the sweep.

- **Abuse controls:**
  - Cloudflare Turnstile through Supabase Auth's CAPTCHA. Supabase applies
    it to every auth endpoint, not just anonymous sign-in, so the widget is
    on sign-up, sign-in, password reset and the invite forms too.
  - The anonymous sign-in rate limit.
  - The item and place caps, applied to demos unchanged.
  - The 24-hour lifetime.

  There is no call to action to turn a demo into a real account.

- **An ended demo is detected once, in the proxy.** A browser can still hold
  a session for a deleted demo user. Within the hour its JWT still verifies
  but the user is gone; later, the refresh fails and the session simply
  disappears. Either way the visitor would otherwise land on `/sign-in` or
  an error, with no idea why. Starting a demo sets a small marker cookie.
  When it is present, the proxy (ADR 0006) checks whether the user still
  exists, and sends a protected request from a dead or missing session to
  "Your demo has ended", with a way to start a new one.

## Consequences

- A demo is the real app, so every feature works in it and nothing extra
  needs maintaining. A template change is a migration that replaces
  `seed_demo_household`.
- Production setup gains three manual steps (DEPLOYMENT.md): enable
  anonymous sign-ins, set the Turnstile keys, and run
  `npm run seed:demo-partner` once.
- Local dev and CI run against Cloudflare's always-pass Turnstile test keys.
  The local Auth server verifies each token with Cloudflare, so those
  sign-ins need network access to `challenges.cloudflare.com`.
- Deleting a user now works for anonymous users, because the delete order
  above handles `items.added_by` and the `invites` references. Deleting a
  real account ("Account deletion: make deleting a user work") can reuse
  that order.
- Maya is a member of every live demo household. She never signs in, so the
  "caller's oldest membership" rule that the write functions use never runs
  for her.
