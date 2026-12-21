# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status

The app is real and running locally. Next.js 16 (App Router) + React 19 + TypeScript strict, Tailwind v4, Supabase (Auth + Postgres) with RLS on every table, and a serwist service worker for the PWA side. Tooling is in place and enforced in CI: `npm run lint` / `typecheck` / `test` (Vitest + Testing Library) / `build` / `test:e2e` (Playwright, chromium-only, plus axe) — see the script table in `README.md`.

Built and merged: auth (sign-up/in/out, password reset), household bootstrap, Stash, Home, Browse including the recursive subtree read, item detail/edit/delete, and the invite/redeem partner flow — all reading and writing real household data through RLS-scoped PostgREST calls, with `create_household`, `move_item` and `redeem_invite` as `plpgsql` functions in `supabase/migrations/` (`move_container` and `delete_container` are migrated but have no caller yet; `location_subtree_items`, the recursive subtree read, is `language sql`). Also merged: route protection (`src/proxy.ts`, ADR 0006) and explicit Data API privileges — `anon` has no table access and every grant is named in a migration (ADR 0005). Also merged: the marketing home for signed-out visitors and the page frames (ADR 0013). Routes live in three route groups: `src/app/(app)/` (its layout adds the floating nav), `src/app/(public)/` (the standalone column: the marketing home at `/`, auth pages, `/join/[code]`, `/demo`) and `src/app/(onboarding)/` (the guided onboarding at `ONBOARDING_PATH`, `/stuff/setup`: signed in, no nav). The Stuff screen is at `STUFF_PATH` (`/stuff`, `src/app/(app)/(stuff-views)/stuff/`); the proxy redirects a signed-in `/` there. `/stuff` and `/browse` share the `(stuff-views)` layout, whose header (heading, search, Stash, All / By place chips — `StuffViewsShell`) stays mounted across the toggle; `/browse/[id]` is outside that group. Both paths live in `src/lib/routes.ts` — never write either as a literal (a unit test enforces it), and renaming `STUFF_PATH` means renaming its folder. A new top-level route must pick a group. The service worker's runtime caching is declared in `src/lib/offline/` rather than taken from Serwist's `defaultCache` (ADR 0014): page caches stay NetworkFirst so visited pages work offline mid-session, Supabase and `/api/` are never cached, and every household-data cache is cleared when the session ends or changes hands — a new runtime cache must go on the private or static list (a unit test enforces it). **Household limits** (ADR 0015): 100 items, 100 places, 8 places per path, one household per user, two members per household, text lengths as CHECKs, and the newest 200 activity events kept (Activity pages back through all of them with "Show earlier activity", 50 at a time). All enforced in the write functions under a household-row lock, each with its own SQLSTATE (`SL001`–`SL005`). The UI's copy of the numbers is `src/lib/limits.ts`. **Demo** (ADR 0017): `/demo` (`DEMO_PATH`) runs Cloudflare Turnstile, signs in anonymously and calls `start_demo()`, which seeds a household from one template (`seed_demo_household`) with the partner "Maya" (created by `npm run seed:demo-partner` through the Admin API, recorded in `demo_partner`). Sign-out calls `end_demo()`; the keep-alive cron calls `cleanup_demos()` (as anon). Anonymous users are demo users only (`SL006`–`SL009`). Supabase Auth CAPTCHA is on for every auth form, so they all use `useCaptcha` (`src/components/turnstile.tsx`), and tests pass Cloudflare's dummy token. The proxy detects an ended demo once (demo marker cookie + `user_not_found`) and sends it to `DEMO_ENDED_PATH`. The guided onboarding is its own route without the nav, for every household: `/stuff` redirects there while `shouldShowOnboarding` (`src/lib/onboarding.ts`) says so, and it redirects back once it doesn't; sign-up and `/demo` (via its "Go to demo account" link, shown once every step is done) go to it directly, so the Stuff screen never shows first. Decisions taken here are recorded in `docs/adr/`.

**Find is the embedding search described below** (ADR 0012, revised 2026-11-10): `Xenova/all-MiniLM-L6-v2` pinned to a commit (`MODEL_REVISION`) via `@huggingface/transformers` in a web worker (`src/lib/search/`). Once the Stuff screen is idle it starts the model if the weights are already cached or the connection reports 4g; otherwise on first focus/keystroke, and never on Save-Data / 2g. A failed load retries once on the next search intent. Results are a reciprocal-rank fusion of a tiered, typo-tolerant lexical ranking (`lexical.ts`, also the whole of Find while the model is loading/skipped/failed, so "pasport" finds Passport) and the semantic ranking, capped at 5. Rows found by meaning alone carry "≈ matched on meaning". CLOSEST appears only when row 1 matched lexically or both representations agree. With the model loading and nothing lexical, the empty state is "Still looking", not "No matches". Vectors are memoised in memory in the shared `EmbeddingClient`; the onnxruntime wasm is self-hosted under `public/ort/<version>/` (`scripts/copy-ort.mjs`, gitignored). Not built from the v2 wireframes: any visible loading/failed indicator (there is an sr-only note while searching). Activity is a real, append-only event log (ADR 0011; see the next paragraph). Check what's actually merged before describing the state of a flow — several routes changed hands recently.

**Locations refactor — built (Notion "Locations 1/7"–"7/7", a stack of PRs).** ADR 0010 (nested location capture) and ADR 0011 (activity events) record the decisions; the bullets below state the rules. What it added: place names are normalized and unique per parent ignoring case (a unique index); the internal `ensure_location_path`; `SECURITY DEFINER` writers `stash_item`, `move_item` (optional new path), `update_item`, `delete_item`, `create_location`, `rename_location`, `move_container` and `delete_container`, each appending its event to `activity_events` in the same transaction; direct INSERT / UPDATE / DELETE on `items` and `locations` revoked from `authenticated`. The Activity feed reads only `activity_events` (all eight kinds, every move kept with where it moved from; place creation is not an event); the provenance columns on `items` stay as a convenience copy for item detail. The chip path picker is the only way to choose a place in Stash, item edit and onboarding. Browse has "+ Add a place here" and a ⋯ menu on a place's page (Rename / Move into… / Delete, blocked until empty); `/locations/new` is gone. The Stuff screen has the `All (n)` / `By place` chips that lead into `/browse`. If a branch predates part of that stack, check what is actually merged before describing a flow.

Design work happened in Notion, not in this repo. The decisions below are transplanted from there because they constrain implementation and aren't derivable from the code alone. **Do not redo the design** — if something in it looks wrong, raise it, don't silently rebuild it. Source of truth: the "Stuff Locator" and "Portfolio Hub" pages in Notion. The current wireframes (v2, the locations refactor) are committed at `docs/stuff-locator-wireframes/index.html`; `index.v1.html` beside it is the original, kept for context. The visual look is a separate, later layer: the **Stuff Locator design system** ("Label Maker", v0.1 draft, kept as a Claude design artifact and summarised in the Notion "Design 1/5" task) supplies the tokens, type and components — see "Visual design" below. The wireframes decide *what* each screen does; the design system decides how it looks.

## Visual design

The look comes from the **Stuff Locator design system** ("Label Maker"), not from the wireframes' grey styling. Rules for any UI work:

- **Tokens live in `src/app/globals.css`** and come from the Label Maker design system: 13 colors (light + dark, following `prefers-color-scheme`), spacing, radii, shadows, sizes and nine type styles. Use the utilities they generate (`bg-surface`, `text-muted`, `rounded-panel`, `text-title`, `min-h-control-height`, …). If a token doesn't work in the real UI, flag it in the PR and update the system — don't quietly diverge here.
- **No raw hex values or wireframe px sizes in components** — no `#1a1a1a`, no `text-[12px]`, no `rounded-[8px]`. The only justified exceptions are places that can't read CSS variables (the web manifest and `themeColor`, which must hard-code `paper`) and they carry a comment saying so.
- **Tape is for the last segment of a location only** — `BEDROOM › DESK › [TOP DRAWER]`, with only the bracketed segment on label tape. Never use tape on anything that isn't a location.
- **One `display` heading per screen**, phrased as the screen's question ("What are you looking for?").
- Quiet by default: weights 400/500 (600 at most, never 700/800), thin warm borders, soft shadows. `signal` is the one accent — Closest match, destructive actions and errors — as text or a small marker, never a large fill. Text first; line icons only (1.5px stroke, round caps, `currentColor`), no emoji.
- A control's only edge is `border-strong`, never `border-control` (below 3:1); every interactive element gets the 2px `focus` outline with a 2px offset, via the `focus-ring` utility (`focus-ring-inset` for rows inside an overflow-hidden panel) — never `outline-none focus-visible:outline-2 …`, which renders no ring under Tailwind v4 (`src/__tests__/focus-ring.test.ts` enforces this); inputs are 16px.
- The wireframe tokens (`--mid`, `--dim`, `--line`, `--wash`, `--note`, `--font-wire*`) are gone — don't reintroduce them. A check that the rule holds: `rg 'text-\[|rounded-\[|#[0-9a-f]{3,6}' src/components src/app -i` should return only `globals.css` (where the tokens are defined) and the commented `themeColor` / manifest exceptions.
- `/~components` (dev only) shows the tokens and every shared primitive in both themes — add new primitives there.

## UX rules

How the app *behaves* (errors only after submit and cleared as the field changes, a submit button disabled only while saving, nothing blocked without a visible reason, focus and announcements, what typed text may never lose) is in **`docs/ux-rules.md`**. Read it before any UI change and keep every rule, or change the rule there in the same PR and say so in the PR description. When a review turns up a new app-wide behaviour, add it there.

## What this app is

A mobile-first PWA where a couple shares one household inventory of ~20-50 hard-to-find items (spare keys, passport, camping gear — not a whole-house catalog). Core flows: **Stash** (record item + room + container + free-text detail), **Find** (semantic search by whatever you call it today), **Browse** (by location), **Catch up** (activity feed of who moved what).

Explicitly out of scope for v1: whole-house inventory, any LLM/generative feature, photo/barcode/OCR capture, households larger than a couple, expiry reminders.

## Accepted architecture decisions

**No open architecture decisions remain** — scope, platform, data model, retrieval, backend shape and Supabase scope are all settled. The only open items anywhere are cosmetic UI questions on the wireframes (match tags, escape-hatch placement) — not architectural, don't block on them.

- **Platform**: Next.js + TypeScript, mobile-first PWA (installable, offline-capable). Not React Native — nobody installs a candidate's native app, and it signals the wrong role.
- **Data ownership**: items and locations belong to a **household**, not a user (`household → members`, `household → items`). This is load-bearing for the schema — don't scope tables to `user_id` instead.
- **Backend shape**: Next.js + Supabase SDK, own service layer — not Drizzle (considered and rejected; the backend reps were never in the data-access layer). Reads go direct via PostgREST behind RLS. Writes that carry invariants go through route handlers.
- **Atomic operations are Postgres functions, not TypeScript.** `supabase-js` goes through PostgREST, which wraps each request in its own transaction, so two SDK calls can never be atomic together. `move_item`, `move_container`, `delete_container`, and `redeem_invite` are `plpgsql` functions invoked via `.rpc()`, and so — as the Locations refactor lands — are `stash_item`, the internal `ensure_location_path` (not granted to `authenticated`; only other functions call it), `create_location`, `rename_location`, `update_item` and `delete_item`. Once the refactor lands, these functions are the only write path for `items` and `locations`: `authenticated` keeps `SELECT` and loses `INSERT` / `UPDATE` / `DELETE` on both. Server-side clients forward the user's JWT so RLS still applies; the app never holds a service-role key. `create_household` and `redeem_invite` are `SECURITY DEFINER` (the caller isn't yet a member when they run), so they work with the caller's own JWT; the service-role key exists only in the integration tests (`supabase/tests/`), for seeding and cleanup. `household_members` is read-only for `authenticated` (ADR 0007) — membership changes only happen inside those functions. `activity_events` follows the same pattern (ADR 0011): `authenticated` can only read it, so every function that appends an event — `stash_item`, `move_item`, `update_item`, `delete_item`, `rename_location`, `move_container` and `delete_container` — is `SECURITY DEFINER` with its own explicit membership check rather than leaning on RLS (`create_location` writes no event, but is a definer function too, since direct writes are locked).
- **Supabase scope**: Auth + Postgres only — no Storage, no Realtime, no Edge Functions in v1 (realtime sync between members is a v2 candidate). Migrations via the Supabase CLI, versioned in `supabase/migrations/` and committed — **never through the dashboard**. Types generated with `supabase gen types typescript`. Local dev runs the full local stack via `supabase start` (requires Docker).
- **Locations**: self-referencing table with optional `parent_id`, arbitrary nesting depth (`garage → closet → toolbox → keys` must be representable). "Everything in X" is a recursive CTE over the subtree. Cycle prevention on move (a container can't be placed inside its own descendant) is server-side, under lock. Capture allows any depth but never *requires* more than one level — a single place is always a complete answer (ADR 0010).
- **Search**: client-side sentence embeddings via `transformers.js` in a web worker, cosine similarity in memory, no LLM, no API key, no server round-trip. Matching uses **max similarity across the bare item name and the enriched string** (appended detail text is high-variance on its own). Design rules this forced: ranked lists (never a single answer), no similarity-score thresholds, don't persist vectors (an in-memory memo in the client is fine). As revised 2026-11-10 (ADR 0012):
  - *Loading:* idle prefetch when free (weights cached) or cheap (4g, no Save-Data); otherwise on search intent; Save-Data / 2g never; one retry after a failure. The model is pinned to a commit SHA, which is also in `env.remotePathTemplate` because transformers.js builds some Hub URLs without `revision`. The wasm is served from `/ort/<version>/` and never precached.
  - *Ranking:* reciprocal rank fusion (k = 60) of the lexical tiers (exact > prefix > word start > substring > detail > place > typo-tolerant; every tier from the first character, so a 1–2 character query can still reach a place) and the semantic rank, shortlist of 5 by rank. The lexical ranking alone is the fallback.
  - *Honesty:* "≈ matched on meaning" on meaning-only rows; CLOSEST only on a lexical or two-representation-agreed top row; "Still looking" instead of "No matches" while the model may still answer.
  - Measured: re-measured 2026-12-20 against the app's own code with `npm run eval:search` (the August spike's 30 items / 20 queries, verbatim) and `npm run eval:search:browser`. Fused ranking: top 3 for 14/14 of the queries that share no word with their target (top 1: 11/14), and 20/20 over all 20 (6 of the spike's queries do share a word, so August's "19/20 on queries sharing no words" was loosely worded). In Chromium on an M4 Pro: 23.0 MB of weights (plus the 26.9 MB wasm, 6.6 MB gzipped), ~3.0 s cold load, ~0.3 s warm, 3.5 ms median / 4.9 ms p95 per query embedding. Node timings (0.6 ms) are not browser timings. Details at the end of ADR 0012. (August spike, standalone harness: 19/20 top 3, 3.39 s cold, 6.1 ms.)
- **Location capture**: two halves (ADR 0010).
  - *Finding* a place: autocomplete against existing rooms/containers over **full paths** — typing "red" should reach `Garage › Closet › Toolbox › Red box` in three characters. Without this you get "garage" / "Garage" / "the garage" as three different places, and browsing quietly dies.
  - *Creating* a place: a chip path builder — pick or create one level at a time; each level becomes a chip and typing continues inside it. New places are saved atomically with the item (`stash_item`), never on their own. Place names are unique per parent, ignoring case (the same name under different parents is fine).
- **Browse**: the Stuff screen has `All (n)` / `By place` chips under search, and By place opens `/browse`, which shares that header so the chips read as one toggle. Browse is navigate + tidy up: a ⋯ menu on a place's own page (Rename / Move into… / Delete), plus a name-only "+ Add a place here". Delete is **blocked until the place is empty** (decided for v1). `/locations/new` is gone — places are created in the picker, or with "+ Add a place here".
- **Onboarding**: guided creation of a few specific starter items (a filed document, a bulky object, a small hidden thing) ending in "invite your partner" — this doubles as the demo script.

## Working agreement for this repo

> **Pair-mode restriction lifted, for now (2026-09-03, Portfolio Hub Design Journal).** Itamar: "everything is Autonomous-safe. no pair programming limitations for now, in stuff locator and in general." The `Mode` gate below is currently **not enforced** — the scheduled task watcher picks the highest-priority `Ready for Claude` task regardless of Mode, and a `Pair`-tagged task can be dispatched and implemented unattended. Everything else (Teaching PR format, frontend DoD, never merging your own PR, flagging ambiguity instead of guessing) is unchanged. The `Mode` property still exists on task rows and still records what a task *would* be gated as — it's the mechanism to bring the restriction back, not dead metadata. This is explicitly reversible; if the restriction returns, revert this note and re-enable the Mode filter in the scheduled task's prompt.

Every task in the Notion queue carries a **Mode** that governs whether it can be done unattended:

| Mode | What happens | Runs unattended? |
|---|---|---|
| Autonomous | Claude builds it alone, opens a teaching PR. UI, components, styling, tests, content, config, refactors. | Yes |
| Prep for Pair | Claude writes the spec, scaffolds files, stubs signatures, writes failing tests — then stops. No implementation. | Yes |
| Pair | Itamar at the keyboard. Data layer, API routes, auth/login. Claude assists, does not drive. | **Never**, unless the restriction above is lifted |

For scheduled/unattended runs, while the restriction above is active: only pick up tasks that are both `Ready for Claude` **and** `Autonomous`. If the only ready work is `Pair`, do nothing and say so — never implement a Pair task unattended, regardless of priority.

Why the split exists at all: the target roles interview hard on backend, which is the rusty area, so data layer / API routes / auth were meant to be written by Itamar so he can defend them in an interview. That reasoning isn't wrong — it's just not the active constraint right now, per the note above.

### Teaching PR format

Every Autonomous PR opens with a short walkthrough (readable on a phone in ~3 minutes):
1. **What this does** — one paragraph, plain language
2. **Why this approach** — the decision made and what it beat
3. **What was rejected** — the alternative and why it lost
4. **Worth a closer look** — anything subtle, risky, or likely to come up in an interview
5. **How to test** — the commands to run and, for UI, what to click through, including what CI can't cover (e.g. `npm run test:rls` needs local Supabase)

Also: never merge your own PRs. Anything ambiguous goes in the PR/task notes instead of being guessed at.

### Definition of done (frontend work)

Not optional polish — a task isn't done unless all hold:
- Keyboard navigable, visible focus states
- Semantic HTML (real buttons/headings/labelled inputs; ARIA only where semantics run out)
- Loading, empty, error, and success states all handled explicitly
- Responsive from 320px to desktop, no horizontal scroll
- Type safe — no `any`, no non-null assertions to silence the compiler
- Sensible component boundaries — one thing per component, no grab-bag props
- Tests on the tricky logic, not coverage theater
- No console errors/warnings in the browser
- Formatted: `npm run format` (Prettier, config in `.prettierrc.json`: 2-space indent, 120 cols) — CI runs `format:check`, so run it before opening a PR. Don't let an IDE reformat with its own style; `.editorconfig` pins 2 spaces for it

## Notes for autonomous sessions

- Don't push the project timeline at Itamar — report status when asked, flag genuine blockers, otherwise leave pacing to him.
- Publish architecture write-ups as ADRs in this repo (not only in Notion) once real decisions get made here.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
