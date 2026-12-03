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
