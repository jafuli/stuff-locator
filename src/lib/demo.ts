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
