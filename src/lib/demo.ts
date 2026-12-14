/**
 * The demo household (ADR 0017): what the app and the seed script agree on.
 */

/**
 * The demo partner every demo household gets as its second member. Created
 * once per Supabase project by `npm run seed:demo-partner`
 * (scripts/seed-demo-partner.mts keeps its own copy of these two values,
 * because Node runs that script without the app's path aliases). `.invalid`
 * is reserved (RFC 2606): no mail can ever be delivered to it.
 */
export const DEMO_PARTNER_NAME = "Maya";
export const DEMO_PARTNER_EMAIL = "maya@demo.invalid";

/**
 * SQLSTATEs the demo functions and guards raise
 * (supabase/migrations/20261213140000_demo_households.sql; ADR 0015's table
 * lists every SL code).
 */
export const DEMO_ERROR_CODES = {
  /** create_household / redeem_invite called by an anonymous (demo) user. */
  anonymousRefused: "SL006",
  /** create_invite in a demo household. */
  invitesOffInDemo: "SL007",
  /** start_demo with no partner seeded. */
  demoUnavailable: "SL008",
  /** start_demo / end_demo outside an anonymous demo session. */
  notADemo: "SL009",
} as const;

/**
 * A small first-party cookie set when a demo starts and cleared when it
 * ends: "this browser's session is (or was) a demo". It carries no
 * identity and grants nothing. The proxy reads it for one decision only:
 * when the session is gone, or its user has been deleted, a request for an
 * app page goes to "Your demo has ended" instead of the sign-in page
 * (src/server/db/update-session.ts). Without it, an expired session that
 * belonged to a deleted demo user looks exactly like any signed-out visitor.
 */
export const DEMO_MARKER_COOKIE = "stuff-locator-demo";

/** A week: longer than a demo can live (24h, plus up to a day until the cron). */
export const DEMO_MARKER_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/**
 * Request header the proxy sets (and strips from anything a client sent)
 * when the session is a live anonymous demo session, so the (app) layout
 * can show the "Demo household" marker without a database read.
 */
export const DEMO_SESSION_HEADER = "x-stuff-locator-demo-session";
