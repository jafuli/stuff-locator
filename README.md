# Stuff Locator

A mobile-first PWA where a couple shares one household inventory of ~20–50 hard-to-find items — spare keys, the passport, the camping tent, the cable for the thing you use twice a year. Add an item with its room, its container and a free-text "where exactly"; find it later by whatever you happen to call it today; browse everything in a given place; and see who moved what, and when.

It is deliberately **not** a whole-house inventory. The failure mode for this category is cataloguing everything, spending two hours on the kitchen, and quitting before reaching anything you'd ever actually search for. Twenty items you'd genuinely lose is more useful than five hundred you wouldn't.

**Live demo:** <https://stuff-locator.vercel.app> — see [DEPLOYMENT.md](DEPLOYMENT.md) for how it's deployed.

**Try it without an account:** <https://stuff-locator.vercel.app/demo> gives you your own sample household for a day, already shared with a made-up partner. It's deleted when you sign out ([ADR 0017](./docs/adr/0017-anonymous-demo-sessions.md)).

## Screenshots

| Find — by what you call it, not only by its name | Stash — build the place one level at a time |
|---|---|
| ![Searching "documents for flying abroad" on the Stuff screen: Passports comes first, marked Closest and "matched on meaning", with its path Office › Cabinet › Top drawer](docs/screenshots/stuff-search.png) | ![Add an item form for a sewing kit: Bedroom and Wardrobe are chips in the location field, and the list below offers Top shelf inside Wardrobe](docs/screenshots/stash.png) |

| Browse — a place and everything in it | Catch up — who moved what |
|---|---|
| ![The Office page: its places, Cabinet and Desk, then the items anywhere inside it, each with its full path](docs/screenshots/browse.png) | ![Activity feed with entries from both members, Guest and Maya, including Maya moving the spare car key from Office › Desk to Hallway › Key hook](docs/screenshots/activity.png) |

All four are the demo household. They're retaken with `npm run screenshots`.

## Core flows

1. **Stash** — record an item, its room, its container, and a free-text "where exactly"
2. **Find** — search the household's items from the home screen
3. **Browse** — everything in a given room or container, including anything nested below it
4. **Catch up** — what changed, and who changed it

## What's built

Working against real data, with row-level security scoping every read and write to the caller's household:

- **Auth** — sign up, sign in, sign out, password reset by email
- **Households** — every new account is bootstrapped into one; items and locations belong to the *household*, not to a user
- **Stash / Home / Browse / item detail / edit / delete** — real reads and writes
- **Find** — search by meaning as well as by letters. A small embedding model (`all-MiniLM-L6-v2`, through `transformers.js`) runs in a web worker in the browser, and its ranking is fused with a typo-tolerant text match, which is also the fallback while the model is loading, skipped or unavailable ([ADR 0012](./docs/adr/0012-client-side-embedding-search.md))
- **Activity** — an append-only event log of who added, moved, renamed, edited or deleted what ([ADR 0011](./docs/adr/0011-activity-events.md))
- **Invite a partner** — generate a link, redeem it, land in the inviter's household
- **Demo** — `/demo` gives each visitor their own throwaway, seeded household through an anonymous session, behind Cloudflare Turnstile; sign-out or the daily cron deletes it ([ADR 0017](./docs/adr/0017-anonymous-demo-sessions.md))
- **PWA** — installable, with a service worker and an offline fallback

## Architecture worth knowing about

- **Locations self-reference.** A location has an optional `parent_id`, so `garage → closet → toolbox → red box → keys` is representable. "Everything in the garage" is a recursive CTE over the subtree; cycle prevention on move happens server-side, under lock. The UI stays shallow by default — depth is available, never demanded.
- **Atomic operations are Postgres functions, not TypeScript.** `supabase-js` goes through PostgREST, which wraps each request in its own transaction, so two SDK calls can never be atomic together. The operations carrying a cross-table invariant are `plpgsql` functions invoked via `.rpc()`: `create_household`, `stash_item`, `move_item`, `update_item`, `delete_item`, `create_location`, `rename_location`, `move_container`, `delete_container` and `redeem_invite` are all wired up; `rename_location`, `move_container` and `delete_container` are called from Browse's ⋯ menu. Direct writes to `items` and `locations` are revoked: every change goes through one of these functions, which append to the `activity_events` log in the same transaction ([ADR 0011](./docs/adr/0011-activity-events.md)). `location_subtree_items` — the "everything in here" recursive read — is `language sql`, not `plpgsql`, and carries no invariant.
- **RLS is the enforcement boundary, and the app never holds a service-role key.** Server-side clients are built from the caller's session cookie and forward their JWT, so the same policies apply on the server as in the browser. The one operation that has to act outside the caller's own permissions — `redeem_invite`, where the caller isn't a member of the household yet — is `SECURITY DEFINER` in Postgres rather than a privileged client in Node. `src/lib/env.ts` doesn't even accept a service-role key; only the test harness uses one, to seed rows.
- **Reads go direct; the write path is deliberately uneven, and worth asking about.** Plain reads hit PostgREST directly behind RLS. Of the writes, only household creation currently sits behind a route handler (`POST /api/household/bootstrap`) — it's the one that needed server-side identity it couldn't take from the client. The write functions are called via `.rpc()` straight from the browser, because the invariant they protect lives in the function itself: each is `SECURITY DEFINER` with its own explicit membership check, so routing them through Node would add a hop without adding a guarantee. No ORM; Drizzle was considered and rejected.

Decisions are recorded as ADRs in [`docs/adr/`](./docs/adr). Fuller product and architecture context lives in [`CLAUDE.md`](./CLAUDE.md).

## Stack

| | |
|---|---|
| Framework | Next.js 16 (App Router, `proxy.ts`), React 19 |
| Language | TypeScript 5, `strict` |
| Styling | Tailwind CSS v4 |
| Backend | Supabase — Auth + Postgres only, RLS on every table |
| Migrations | Supabase CLI, versioned in `supabase/migrations/`, never the dashboard |
| PWA | serwist |
| Forms/validation | zod, downshift (autocomplete) |
| Unit/component tests | Vitest + Testing Library |
| E2E | Playwright (chromium) + axe-core |
| CI | GitHub Actions — typecheck, lint, test, build, e2e against a real local Supabase stack |

No LLM, no API key, no external search service.

## Prerequisites

- Node.js 22+
- [Docker](https://www.docker.com/) — required for the local Supabase stack

## Setup

```bash
npm install
cp .env.example .env.local   # fill in from `npx supabase status -o env`
npm run supabase:start       # requires Docker; applies every migration, then seeds the demo partner
npm run dev
```

`npm run supabase:start` ends by running `npm run seed:demo-partner`, which creates the demo partner ("Maya", [ADR 0017](./docs/adr/0017-anonymous-demo-sessions.md)) through the Auth Admin API. `/demo` can't start a demo without her. `npx supabase db reset` wipes her along with everything else: run `npm run seed:demo-partner` again afterwards.

`src/lib/database.types.ts` is generated from the real local schema — regenerate it (`npm run db:types`) after any new migration.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run build` | Production build |
| `npm run start` | Serve a production build |
| `npm run lint` | ESLint (Next config + typescript-eslint strict + jsx-a11y) |
| `npm run typecheck` | `next typegen && tsc --noEmit` |
| `npm run test` | Unit/component suite, once (Vitest) |
| `npm run test:watch` | Vitest in watch mode |
| `npm run test:rls` | RLS household-isolation integration test — needs `npm run supabase:start`; auto-loads `SUPABASE_URL`/`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` from a gitignored `.env.rls.local` if present (write one once, from `npx supabase status -o env`), otherwise export them yourself |
| `npm run test:e2e` | Playwright end-to-end suite (builds, boots the app, drives it). Needs a real backend — run `npm run supabase:start` first — and the same `.env.rls.local` values, auto-loaded the same way |
| `npm run screenshots` | Retake `docs/screenshots/` and the search clip in `docs/media/` from a fresh demo household: production build, local stack (`npm run supabase:start`), 390×844 at 3×. The clip needs `ffmpeg`; `npm run screenshots -- stills` skips it. Not part of the e2e suite |
| `npm run supabase:start` / `:stop` | Local Supabase stack (Postgres + Auth + PostgREST) |
| `npm run db:types` | Regenerate `src/lib/database.types.ts` from the local schema |
| `npm run seed:demo-partner` | Create the demo partner (ADR 0017) through the Auth Admin API and record her in `demo_partner`. Idempotent. Reads `SUPABASE_URL`/`SUPABASE_SERVICE_ROLE_KEY` (from `.env.rls.local` locally, or the shell for production, see DEPLOYMENT.md); with neither set, uses the local stack. Runs automatically after `npm run supabase:start` |
| `npm run measure:db` | Capacity measurement (ADR 0015): seeds typical and maxed-out households into the **local** stack through the real write functions, prints table/index/TOAST sizes per row and per household, then deletes what it made. Needs `supabase start`, Docker and `.env.rls.local`; never touches production |
| `npm run eval:search` | Find eval: runs the August spike's 30 items / 20 queries (`scripts/eval-search/fixture.ts`) through the app's own `src/lib/search` code in Node and prints top-1 / top-3 / in-shortlist / average rank for semantic only, lexical only and fused (what Find shows), over all 20 queries and the 14 that share no word with their target, plus every query not at rank 1. Also model download size, cold and warm load, and per-query embedding time (Node timings, not a browser). Flags: `--model <id>` (with `--revision`, `--dtype`) to try another model, `--no-cold` to reuse a cached model, `--rounds <n>`. Downloads the model (~23 MB), so it is not in CI |
| `npm run eval:search:browser` | The browser half: runs the app's embedding worker in Playwright's Chromium (bundled with esbuild, served with the self-hosted wasm as the app serves it) and prints cold load, warm load and median / p95 per-query embedding time. Not part of the e2e suite; downloads the model |

## Layout

```
src/app/**              Routes. Server Components read through src/server/db;
                        Client Components use the browser client instead
src/app/api/**          HTTP boundary — one route handler so far (household bootstrap)
src/server/services/**  Validation, authorisation, orchestration
src/server/db/**        Supabase client factories (browser + server, JWT-forwarding)
src/lib/**              Env validation, shared types, pure helpers
supabase/migrations/**  Schema, RLS policies, plpgsql functions
docs/adr/**             Architecture decision records
e2e/**                  Playwright specs
```
