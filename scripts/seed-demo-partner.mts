// npm run seed:demo-partner — creates the demo partner ("Maya") and records
// her id in public.demo_partner (ADR 0017). start_demo() adds her to every
// demo household and refuses to run without her (SL008).
//
// Why a script and not a migration: auth.users belongs to Supabase Auth, and
// its columns and triggers can change between Auth versions. The Auth Admin
// API is the supported way to create a user, so the migration only creates
// the table and this script fills it.
//
// Idempotent: run it as often as you like.
//   - demo_partner already names a user that exists → nothing to do;
//   - otherwise Maya is looked up by email (a reset database may have lost
//     the row but kept her, or the other way round) or created, and the row
//     is upserted.
//
// Maya has no password and an email on the reserved .invalid domain, so
// nobody can ever sign in as her or receive mail for her. email_confirm is
// set only so Auth doesn't try to send her a confirmation.
//
// Runs:
//   - locally, automatically after `npm run supabase:start`
//     (postsupabase:start), reading the gitignored .env.rls.local;
//   - in CI after `supabase start`, with the env the workflow exports;
//   - against production once, by hand (DEPLOYMENT.md), with the project's
//     URL and service-role key in the environment for that one command. The
//     app itself never holds the service-role key.
//
// Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. With NEITHER set (a fresh
// clone with no .env.rls.local yet), it asks the local CLI
// (`supabase status -o env`) instead, so `npm run supabase:start` works
// before anything is configured. It never falls back when either is set:
// a production run gets exactly the project it was given.
// TypeScript run directly by Node's type stripping: only erasable syntax here.
import { execFileSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "../src/lib/database.types";

// Keep in step with DEMO_PARTNER_NAME / DEMO_PARTNER_EMAIL in src/lib/demo.ts.
const PARTNER_NAME = "Maya";
const PARTNER_EMAIL = "maya@demo.invalid";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(
      `seed:demo-partner: ${name} is not set. Locally, put it in .env.rls.local (see README); ` +
        "for production, pass it for this one command (DEPLOYMENT.md).",
    );
    process.exit(1);
  }
  return value;
}

function localStackEnv(): void {
  if (process.env.SUPABASE_URL || process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return;
  }
  let status: string;
  try {
    status = execFileSync("npx", ["supabase", "status", "-o", "env"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return; // requireEnv below explains what's missing.
  }
  const read = (key: string) => new RegExp(`^${key}="?([^"\\n]*)"?$`, "m").exec(status)?.[1];
  process.env.SUPABASE_URL = read("API_URL");
  process.env.SUPABASE_SERVICE_ROLE_KEY = read("SERVICE_ROLE_KEY");
  console.log("seed:demo-partner: no SUPABASE_* env set; using the local stack from `supabase status`.");
}

localStackEnv();
const url = requireEnv("SUPABASE_URL");
const serviceRoleKey = requireEnv("SUPABASE_SERVICE_ROLE_KEY");
const admin = createClient<Database>(url, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

async function userExists(userId: string): Promise<boolean> {
  const { data, error } = await admin.auth.admin.getUserById(userId);
  if (error && error.status !== 404) {
    throw new Error(`could not read user ${userId}: ${error.message}`);
  }
  return data.user !== null;
}

async function findPartnerByEmail(): Promise<string | null> {
  // The Admin API has no lookup by email; page through. A demo project has
  // a handful of real users plus short-lived anonymous ones.
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) {
      throw new Error(`could not list users: ${error.message}`);
    }
    const match = data.users.find((user) => user.email === PARTNER_EMAIL);
    if (match) {
      return match.id;
    }
    if (data.users.length < 1000) {
      return null;
    }
  }
}

async function createPartner(): Promise<string> {
  const { data, error } = await admin.auth.admin.createUser({
    email: PARTNER_EMAIL,
    email_confirm: true,
    user_metadata: { display_name: PARTNER_NAME },
  });
  if (error) {
    throw new Error(`could not create ${PARTNER_EMAIL}: ${error.message}`);
  }
  return data.user.id;
}

async function main(): Promise<void> {
  const { data: row, error: readError } = await admin.from("demo_partner").select("user_id").maybeSingle();
  if (readError) {
    throw new Error(`could not read demo_partner (are the migrations applied?): ${readError.message}`);
  }

  if (row && (await userExists(row.user_id))) {
    console.log(`seed:demo-partner: ${PARTNER_NAME} is already seeded (${row.user_id}).`);
    return;
  }

  const existing = await findPartnerByEmail();
  const userId = existing ?? (await createPartner());

  const { error: writeError } = await admin.from("demo_partner").upsert({ singleton: true, user_id: userId });
  if (writeError) {
    throw new Error(`could not record the partner in demo_partner: ${writeError.message}`);
  }

  console.log(`seed:demo-partner: ${existing ? "recorded existing" : "created"} ${PARTNER_NAME} (${userId}).`);
}

main().catch((error: unknown) => {
  console.error("seed:demo-partner:", error instanceof Error ? error.message : error);
  process.exit(1);
});
