import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

export type KeepAliveResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

/**
 * The daily keep-alive: one cheap real read through public.keep_alive()
 * (see its migration), so the Free Supabase project never goes seven days
 * without database activity and pauses.
 *
 * Takes the client as an argument, like ensureHousehold, so a unit test
 * can pass a fake and an integration test a real anon client.
 */
export async function pingDatabase(supabase: SupabaseClient<Database>): Promise<KeepAliveResult> {
  const { data, error } = await supabase.rpc("keep_alive");
  if (error) {
    return { ok: false, error: error.message };
  }
  if (!data) {
    return { ok: false, error: `keep_alive returned ${JSON.stringify(data)}` };
  }
  return { ok: true };
}

/**
 * The daily demo sweep (ADR 0017): public.cleanup_demos() deletes every
 * demo household past its 24-hour expiry with its anonymous user, and any
 * anonymous user left without a household for more than a day. Granted to
 * anon like keep_alive(), because the cron is signed out; see its migration
 * for why that is safe. It returns nothing, so success is "no error".
 */
export async function cleanUpDemos(supabase: SupabaseClient<Database>): Promise<KeepAliveResult> {
  const { error } = await supabase.rpc("cleanup_demos");
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
