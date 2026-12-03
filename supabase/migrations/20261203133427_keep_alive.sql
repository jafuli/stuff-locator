-- keep_alive(): the daily Vercel Cron's one database call, so the Free
-- Supabase project never sees seven quiet days and pauses (DEPLOYMENT.md §6).
--
-- The cron request is signed out, so it reaches PostgREST as `anon`
-- through the app's normal server client. No service-role key is involved,
-- in the app or on Vercel. That is why this is SECURITY DEFINER: anon holds
-- no table privileges at all (ADR 0005), and the function needs one.
--
-- It does a real, cheap read on a table rather than a table-less
-- `select 1`. Supabase's pause rule speaks of "requests to the database",
-- and a read on a real table leaves no doubt that this is one. The read
-- is `perform`ed in plpgsql so the planner can't fold it away, and the
-- result is discarded: the function always returns true, so a caller
-- learns nothing about the data, not even whether any household exists.
--
-- Anyone holding the publishable key can call this (it ships in the
-- browser bundle). That's acceptable because the function reveals nothing
-- and costs one index-only probe. The route handler's CRON_SECRET check
-- keeps strangers from making Vercel invoke it, but does not need to make
-- the function itself secret.

create function public.keep_alive()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform exists (select 1 from public.households);
  return true;
end;
$$;

-- Grants named explicitly (ADR 0005). Functions are executable by PUBLIC
-- by default; take that away, then give it to anon alone. authenticated
-- doesn't need it: the cron never carries a user session.
revoke all on function public.keep_alive() from public, anon, authenticated;
grant execute on function public.keep_alive() to anon;
