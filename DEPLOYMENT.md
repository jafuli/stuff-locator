# Deploying Stuff Locator

How to put this repo on Vercel with a production Supabase project.

**Deployed on 2026-11-17** at <https://stuff-locator.vercel.app>:

- Vercel project `stuff-locator` in team `itamarbadash-3143s-projects`,
  with functions in `fra1`.
- Supabase project `lkumnzgjvjvovdinpqwd` in Frankfurt (`eu-central-1`).

Everything below was done except custom SMTP and a domain (§2). How to
check a deploy by hand: [docs/post-deploy-checks.md](docs/post-deploy-checks.md).

Checked on 2026-11-17 against Next.js 16.3.5, `@supabase/ssr` 0.12, Supabase
CLI 2.117 and the Vercel and Supabase docs of that date.

## 1. Production Supabase project

Use a **separate** Supabase project for production. The local stack
(`npm run supabase:start`) is for development and tests only.

1. **Create the project** in the Supabase dashboard. Save the database
   password in a password manager.
   - **Region:** the one nearest the people using it. Production uses
     Frankfurt (`eu-central-1`). It can't be changed later, and the Vercel
     function region should match it (§3).
   - **Security options on the create form:**

     | Option | Set to | Why |
     | --- | --- | --- |
     | Enable Data API | **on** | All reads and RPC calls go through PostgREST |
     | Automatically expose new tables | **off** | Same as `auto_expose_new_tables = false` in `supabase/config.toml`. Every grant is written out in a migration (ADR 0005). Left on, every Data API role would get full privileges on every new table. |
     | Enable automatic RLS | **off** | Every migration turns on RLS for its own tables. Local has no such trigger, so leaving it off keeps production the same as local and CI. |
2. **Link and push the migrations from this repo.** Never create or change
   tables in the dashboard: the schema, RLS policies, grants and functions
   all live in `supabase/migrations/` (CLAUDE.md, ADR 0005).

   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>   # asks for the database password
   npx supabase db push --dry-run                  # lists the migrations it will apply
   npx supabase db push
   ```

   Run `db push` again after every merged migration, **before** deploying
   the code that needs it.

   - **Don't run `supabase config push`**, and answer no if anything asks to
     sync `supabase/config.toml` to the remote project. That file holds
     local-only values, such as `site_url = http://127.0.0.1:3000`.
     Production auth settings are set in the dashboard (§2).
   - **Check the result from outside:** the curl loop in
     [post-deploy-checks §2](docs/post-deploy-checks.md#2-database-privileges-terminal)
     must return `42501` for every table.

3. **API keys** (Project Settings → API Keys). Use the **publishable key**
   (`sb_publishable_…`) as `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`:
   - **Why:** Supabase is deprecating the legacy JWT `anon` and
     `service_role` keys by the end of 2026, and its Next.js guide now uses
     the publishable key.
   - **Checked locally:** the publishable key works through the existing
     variable with this repo's `@supabase/supabase-js`. Sign-up and
     authenticated reads succeed. Anonymous table reads are refused by
     Postgres, as ADR 0005 intends.
   - **The variable was renamed** from `NEXT_PUBLIC_SUPABASE_ANON_KEY`
     on 2026-11-17, so the name says what it holds. CI feeds the app the
     local stack's publishable key too, so CI runs what production runs.
     After pulling this change, rename the line in your own `.env.local`.
   - **The secret key (`sb_secret_…`) never goes to Vercel.** The app has no
     use for it at runtime: every privileged write is a `SECURITY DEFINER`
     function called with the user's own JWT.
   - **Once the app runs on the publishable key, disable the legacy keys** in
     the same settings page.

## 2. Auth settings (Authentication → URL Configuration)

| Setting | Value |
| --- | --- |
| Site URL | `https://<production-domain>` |
| Redirect URLs | `https://<production-domain>/reset-password` |
| (for previews) | `https://*-<vercel-team-slug>.vercel.app/**` |

Where these come from in the code:

- **Password reset.** `forgot-password-form.tsx` calls
  `resetPasswordForEmail` with `redirectTo: ${origin}/reset-password`.
  Supabase only honours a `redirectTo` that is on the allow-list. Otherwise it
  silently falls back to the Site URL and drops the path, so the reset page
  never opens. This is the one redirect URL the app needs.
- **Sign-up confirmation.** Off in production (below), so no email and no
  redirect. If it's ever turned on: `signUp` passes no `emailRedirectTo`, so
  the link lands on the **Site URL**.
- **Invite links (`/join/[code]`).** These are not an auth redirect, so they
  need no allow-list entry. `invite-panel.tsx` builds them from
  `window.location.origin`, so a link made on a preview deployment points at
  that preview.

**Email confirmation: turn it off** (Authentication → Sign In / Providers →
Email → "Confirm email"). Decided 2026-11-17: this is a portfolio demo that
people will try, so sign-up signs you straight in, as it does locally
(`enable_confirmations = false` in `supabase/config.toml`). Supabase-hosted
projects default to **on**, so this is a step to take, not a default to keep.

- **The trade-off:** anyone can register with an address that isn't theirs.
  The harm here is small: an account sees only its own household, and
  joining someone else's takes their invite code.
- **If it's ever turned on:** the confirmation link lands on the Site URL,
  and there is no `/auth/confirm` route, so the person confirms and then
  signs in by hand. The sign-up form already handles that ("Check your
  email…, then sign in"). That flow hasn't been tested against a hosted
  project.

### Custom SMTP (Authentication → Emails → SMTP Settings)

**Set this up before real use.** Supabase's built-in sender:

- **delivers only to addresses in the project's team.** Anyone else gets
  "Email address not authorized";
- **is limited to 2 messages per hour**, and Supabase says that limit "can
  change without notice";
- **has no SLA.** Supabase says it is for non-production use and urges a
  custom SMTP server for everything else.

Password reset sends email even with confirmation off, so SMTP is still
needed.

**Provider: Resend (decided 2026-11-17).**

- **Free plan:** 100 emails a day and 3,000 a month. With confirmation off,
  only password resets send mail, so a couple's app stays far below that.
- **No surprise bills:** sending pauses at the cap, and nothing is charged.
- **Supabase integration:** Resend has a built-in one that creates the key
  and fills in these settings.

**Prerequisite: a domain of your own. There isn't one yet.**

- Resend delivers to other people's inboxes only from a domain you've
  verified with DNS records.
- `*.vercel.app` can't be verified, because Vercel owns it.
- Until a domain is verified, Resend sends only to your own account
  address.
- Sending "from" a Gmail address through any provider fails Gmail's DMARC
  check.
- So, until there is a domain, password reset works only for addresses in
  the Supabase team, at 2 emails an hour.

Steps, once there's a domain:

1. Buy the domain, and add it to the Vercel project (Settings → Domains).
2. In Resend, go to Domains → Add, and add the DNS records it lists (SPF,
   DKIM, and optionally DMARC) at your DNS host. Wait for Resend to show
   "Verified".
3. Connect Resend to Supabase, either with Resend's Supabase integration
   or by hand in SMTP Settings:

   | Field | Value |
   | --- | --- |
   | Host | `smtp.resend.com` |
   | Port | `465` |
   | Username | `resend` |
   | Password | a Resend API key with sending access (keep it out of the repo) |
   | Sender email | e.g. `no-reply@<your-domain>` |
   | Sender name | `Stuff Locator` |

4. Raise the email rate limit under Authentication → Rate Limits. It stays
   at the built-in sender's low value until you change it.
5. Change the Site URL and Redirect URLs (above) to the new domain.

Other providers (Postmark, Amazon SES, SendGrid, Brevo) work the same way,
and every one of them needs a verified domain too.

## 3. Vercel project

1. **Add New → Project, and import the GitHub repo.** Vercel suggests the
   **Supabase integration** here. **Skip it.**
   - **It would copy secrets into Vercel:** the service-role/secret key,
     the JWT secret, and Postgres URLs that contain the database password.
   - **The app doesn't read them.** It reads only the two variables in
     step 5.
   - **It can create a new Supabase project** instead of using the one
     that has our migrations.
2. **Framework preset: Next.js**, which is auto-detected. Leave the root
   directory, install command and output directory at their defaults.
3. **Build command: the default, `npm run build`.** npm runs `prebuild`
   first, and that matters: `scripts/copy-ort.mjs` copies onnxruntime-web's
   wasm into `public/ort/<version>/`. That folder is gitignored, so it only
   exists if the build creates it. Verified in a fresh `git clone`: before
   the build `public/ort/` does not exist, and after `npm ci && npm run build`
   it holds the 4 runtime files and the build passes.
4. **Node.js version: 24.x, nothing to set.** `package.json` pins
   `"engines": { "node": "24.x" }`, and Vercel takes the version from there
   (it overrides the dashboard setting). CI runs the same major. Node 24 is
   the current LTS and Vercel's default. To change it, change `engines` and
   `node-version` in `.github/workflows/ci.yml` together.
5. **Environment variables** (Production, and Preview if previews should
   work):

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the **publishable** key (see 1.3) |
   | `CRON_SECRET` | **Production only.** A random string, `openssl rand -hex 32`. See §7. |
   | `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | Cloudflare Turnstile's **site key** (public). See §8. |

   The two Supabase variables are all the pages read (`src/lib/env.ts`
   validates both at start-up). Both are `NEXT_PUBLIC_`, so they are
   inlined into the client bundle **at build time**. Changing one needs a
   redeploy, not just a restart.

   `CRON_SECRET` is server-only and read only by `/api/keep-alive`. Leave
   it off Preview and Development: crons only run on production, and
   without it the route answers 401 to everyone, which is what a preview
   should do.

   Previews pointed at the production project share its data. A second
   Supabase project for previews avoids that.

6. **Deploy.**
7. **Function region:** go to Settings → Functions → Function Region and
   pick the region next to the Supabase project. Production uses Frankfurt
   (`fra1`).
   - **Why it matters:** new projects default to Washington, D.C.
     (`iad1`). The proxy calls Supabase Auth on every request, and pages
     read from PostgREST, so a function on another continent adds a
     transatlantic round trip to every one of those calls.
   - **The change applies from the next deployment**, so redeploy after
     changing it.
   - The build itself still runs in `iad1`, which doesn't matter.
8. **Set the Supabase Site URL and Redirect URLs** (§2) to the
   **production domain**, `https://stuff-locator.vercel.app`. Don't use
   the per-deployment URL (`stuff-locator-<hash>-<team>.vercel.app`).
   That URL changes with every deploy, and Vercel Authentication puts it
   behind a login.
9. Run the checks in §5 against the production URL.

## 4. What production depends on, and what was checked

### Service worker and PWA (checked under `npm run build && npm run start`)

- **The worker** is served from `/serwist/sw.js`, built at build time by the
  route handler in `src/app/serwist/[path]/route.ts`.
- **Precache:** 50 entries (~2 MB), covering the app shell, icons and
  `/~offline`. `public/ort/` is excluded, because transformers.js caches the
  runtime itself.
- **Precache revision.** It comes from `VERCEL_GIT_COMMIT_SHA` on Vercel,
  else `git rev-parse HEAD`, else a random id. Before this change the build
  read only `git`: it **crashed** if git wasn't installed, and made
  `/~offline` re-download on every deploy if there was no `.git` directory.
- **`/~offline`** is precached and shows when a page isn't cached.
- **Manifest** at `/manifest.webmanifest` (`application/manifest+json`):
  name, `start_url: /stuff`, `display: standalone`, theme and background colours,
  and 192, 512 and 512-maskable icons, all returning 200. That covers
  Chromium's installability criteria (a manifest with those fields and
  icons, a service worker with a fetch handler, HTTPS). On a deployment,
  confirm in DevTools → Application → Manifest that no installability
  errors are listed.
- **Runtime caching and its privacy rules** are in ADR 0014. Visited pages
  work offline mid-session, and everything household-related is cleared at
  sign-out.

### The `/ort/` wasm (~27 MB): is it compressed?

**Yes, on Vercel too.**

- Vercel's CDN compresses responses whose MIME type is on its allow-list,
  and `application/wasm` is on it. Brotli is used when the browser offers
  it, otherwise gzip ([Vercel CDN Compression](https://vercel.com/docs/how-vercel-cdn-works/compression)).
- **Locally**, `next start` already serves it gzip-encoded.
- **Measured** for the file transformers.js actually loads
  (`ort-wasm-simd-threaded.asyncify.wasm`): 25.6 MB raw → 6.4 MB gzip →
  3.8–4.7 MB Brotli (quality 11 vs 5; the CDN's level isn't documented).
- **To confirm on the first deploy:**
  `curl -sI -H 'Accept-Encoding: br, gzip' https://<domain>/ort/<version>/ort-wasm-simd-threaded.asyncify.wasm`
  should show `content-encoding: br`.
- **Cache-Control.** Vercel serves `public/` files with
  `public, max-age=0, must-revalidate`, so the browser revalidates. That
  matters little here: transformers.js keeps the wasm in Cache Storage keyed
  by the versioned URL. An `immutable` header for `/ort/:path*` in
  `next.config.ts` would be a small optional improvement.

### `onnxruntime-node` and `sharp`

`@huggingface/transformers` declares both as hard dependencies, not optional.

- **Neither lands in a serverless function because of transformers.** The
  only import of `@huggingface/transformers` is the embedding web worker
  (`src/lib/search/embedding.worker.ts`). It resolves the package's browser
  build, and the build's file traces (`.next/**/*.nft.json`) contain no
  `onnxruntime` or `@huggingface` file. `sharp` is traced only through
  Next's own image optimizer (`next-server.js.nft.json`); Next depends on it
  directly, and Vercel optimizes images on its own infrastructure anyway.
- **The install, though, is heavier than it needs to be.**
  `onnxruntime-node` is about 300 MB unpacked: native binaries for every
  platform, never used here. `node_modules` totals about 1.1 GB. A warm
  `npm ci` took 5.9s locally. A cold one on Vercel will be slower, and
  Vercel's build cache keeps it from repeating on every deploy.
- **Proposal (not done):** nothing is needed for correctness.
  - `serverExternalPackages` doesn't apply, because nothing on the server
    imports the package.
  - If install time becomes a problem, an npm `overrides` entry can point
    `onnxruntime-node` at an empty local stub package (`file:` spec). That
    removes ~300 MB, but it breaks any future server-side use of
    transformers, so it's a trade-off to make deliberately.

### The embedding model: served from Hugging Face

**Decided 2026-11-17 (Itamar): not self-hosted.** The browser downloads the
model from the Hugging Face Hub, pinned to commit
`751bff37182d3f1213fa05d7196b954e230abad9` (`MODEL_REVISION`, ADR 0012), so
nothing about it touches the build or the deployment. About 23.7 MB in total
(`model_quantized.onnx` 22.97 MB plus `tokenizer.json` 0.71 MB). It downloads
once per browser and is cached by transformers.js after that.

What this means in practice:

- If Hugging Face is down or slow, Find falls back to the word-matching
  (lexical) ranking. Search keeps working, just without matching on meaning.
- The model downloads on the first search, or in the background on a fast
  connection (ADR 0012), never on Save-Data or 2g.
- To self-host later: download the pinned files at build time into a
  gitignored `public/` folder (like `/ort/`), or commit them (~24 MB, Git LFS
  advisable). Then point `src/lib/search/model-hosts.ts` and
  `env.remotePathTemplate` at this origin, and widen the model exception in
  `sw.ts` to the new path.

## 5. After the first deploy

How to run each check, what a pass looks like and what a failure points
to: [docs/post-deploy-checks.md](docs/post-deploy-checks.md).

- [ ] `/` signed out shows the marketing home. Sign up with a new address:
      you land on `/stuff` straight away, with no "check your email" step
      (confirmation is off). Opening `/` again while signed in redirects
      to `/stuff`.
- [ ] Forgot password → the email arrives (custom SMTP) → the link opens
      `/reset-password` on the production domain.
- [ ] Invite partner → the `/join/<code>` link opens on the production domain.
- [ ] DevTools → Application: the manifest has no installability errors,
      and the service worker is activated.
- [ ] The `/ort/…wasm` response has `content-encoding: br` (see §4).
- [ ] Sign out, then check Cache Storage: no `pages-rsc*` / `others`
      entries for household pages (ADR 0014).
- [ ] The day after deploying, the keep-alive cron's first run shows 200
      in Vercel's logs and `rpc/keep_alive` in Supabase's API logs (§7).
- [ ] `/demo` in a private window lands on `/stuff` with the wizard over a
      seeded household and "Demo household" above the heading. Sign out
      lands on "Your demo has ended" (§8).

## 6. Supabase Free plan: what matters here

- **Projects pause after 7 days of low activity.** "A few user requests to
  the database each day" is enough to prevent it. A paused project can be
  restored from the dashboard for up to a year
  ([Project Pausing](https://supabase.com/docs/guides/platform/free-project-pausing)).
  The daily keep-alive cron (§7) is that request, so a quiet week no
  longer pauses the project. If it stops running (`CRON_SECRET` missing,
  the function not migrated), the 7-day clock is back.
- **Two active Free projects per account.** Production and a preview
  project would use both.
- **Paused means down.** Sign-in fails until the project is resumed. The
  service worker shows cached pages, if any, or `/~offline`.

## 7. Keep-alive cron

`vercel.json` schedules one daily cron, `0 3 * * *`, that calls
`GET /api/keep-alive`. The route checks `Authorization: Bearer
$CRON_SECRET` (Vercel adds that header itself when the project has a
`CRON_SECRET` variable), then calls `public.keep_alive()`, which does one
real read on `households` and returns `true`.

- **The timing:** 03:00 UTC is 04:00–05:00 in Frankfurt (where the project
  is) and Israel, when nobody is using a couple's inventory, and it stays
  clear of midnight UTC, when many crons fire. On Hobby, Vercel runs it at
  some point within that hour, and once a day is the most Hobby allows.
  Once a day is well inside Supabase's 7-day window.
- **Only production runs it.** Preview deployments never fire crons.
- **No service-role key.** The cron is signed out, so the call reaches
  PostgREST as `anon`. `keep_alive()` is SECURITY DEFINER and granted to
  `anon` alone (ADR 0005), and it returns nothing but `true`.

The same run then calls `public.cleanup_demos()` (ADR 0017), which deletes
demo households past their 24-hour expiry with their anonymous users, and
anonymous users left without a household for a day. Like `keep_alive()`,
it is granted to `anon` alone and returns nothing.

**Setting it up:** add `CRON_SECRET` on Vercel (Settings → Environment
Variables, Production only), then redeploy, because a variable only
reaches deployments made after it was added. Then run
`npx supabase db push` so production has `keep_alive()`.

**Checking a run:**

1. **Vercel:** Settings → Cron Jobs lists the job; "View Logs" opens the
   runtime logs filtered to `/api/keep-alive`. A good run is a `GET` with
   status 200. A 401 means `CRON_SECRET` is missing or was added without a
   redeploy. A 500 logs `[keep-alive]` and the database error (most often:
   the migration hasn't been pushed). "Run" on the same page triggers it
   by hand.
2. **Supabase:** Logs → API (the edge/PostgREST logs) shows
   `POST /rest/v1/rpc/keep_alive` with status 200 at the same time. That
   request is the database activity the pause rule counts.

**By hand, locally:** set `CRON_SECRET` in `.env.local`, `npm run dev`, then
`curl -i -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/keep-alive`
(200 `{"ok":true}`; without the header, 401).

## 8. The demo (`/demo`) and Turnstile

ADR 0017. Each `/demo` visit passes Cloudflare Turnstile, signs in
anonymously and gets a seeded household of its own, deleted on sign-out
or by the keep-alive cron (§7) a day later. Supabase Auth checks Turnstile
on **every** sign-up, password sign-in and password reset as well, so the
keys below are needed even if nobody ever opens `/demo`. Without them,
nobody can sign in.

1. **Turnstile keys.** Cloudflare dashboard → Turnstile → Add widget, for
   the production domain (and `*.vercel.app` if previews should work).
   Widget mode: **Managed**. It gives a **site key** and a **secret key**.
   - Site key: on Vercel as `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (Production,
     and Preview if wanted), then redeploy. It's `NEXT_PUBLIC_`, so it's
     inlined at build time.
   - Secret key: Supabase → Authentication → Attack Protection → enable
     CAPTCHA protection, provider **Turnstile**, paste the secret.
   - Order matters. Deploy the site key first, then turn CAPTCHA on in
     Supabase. In the other order, sign-in fails for everyone until the
     redeploy lands.
   - Never use the test keys from `.env.example` / `supabase/config.toml`
     in production: they let every request through.
2. **Enable anonymous sign-ins.** Supabase → Authentication → Sign In /
   Providers → "Allow anonymous sign-ins". The rate limit for them
   (Authentication → Rate Limits, 30 per hour per IP by default) is fine.
3. **Push the migration**: `npx supabase db push` (demo tables and
   functions, `20261213140000_demo_households.sql`).
4. **Seed the demo partner once**, from a laptop, with the project's
   service-role key for this one command only. It never goes on Vercel:

   ```bash
   SUPABASE_URL=https://<project-ref>.supabase.co \
   SUPABASE_SERVICE_ROLE_KEY=<service-role key> \
   npm run seed:demo-partner
   ```

   It creates "Maya" (`maya@demo.invalid`, no password) through the Auth
   Admin API and records her in `demo_partner`. It's idempotent, so run it
   again whenever in doubt. Without her, `/demo` says "The demo isn't
   available right now."
5. **Check:** the §5 checklist line for `/demo`. A day later, the cron's
   run also deletes expired demos: in the SQL editor,
   `select count(*) from households where demo_expires_at < now();` should
   be 0 after the run.

## Still to do

Everything else above was done on 2026-11-17, except §7 (added later).
These steps are left:

- **Turn on the keep-alive cron** (§7): set `CRON_SECRET` on Vercel,
  `npx supabase db push`, and check the first run.
- **Set up the demo and Turnstile** (§8): keys, anonymous sign-ins,
  `npx supabase db push`, `npm run seed:demo-partner`.

- **Configure custom SMTP** (Resend, §2). Until then, password reset only
  reaches members of the Supabase team.
- **Choose a domain.** SMTP needs one. When it's added, update the Site
  URL, the Redirect URLs and the production URL in
  `docs/post-deploy-checks.md`.
- Optional, once the app has run on the publishable key for a while:
  disable the legacy JWT keys (§1.3).
