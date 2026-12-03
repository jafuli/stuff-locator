-- invite_status(code): what /join/[code] needs to know before it shows a
-- form, so nobody creates an account only to be refused afterwards.
--
-- Until now the join page showed sign-up to everyone and found out what
-- was wrong with the invite only when redeem_invite failed, after an
-- account existed. A third person opening a used link was refused, and the
-- fallback bootstrap then gave them an unrelated household.
--
-- This function returns facts, never data:
--
--   state           'live' | 'used' | 'expired' | 'unknown'
--   household_full  the invite's household already has 2 members
--   is_member       the caller (signed in) already belongs to it
--
-- Never the household's id, name or members. The UI turns the facts into
-- copy (src/lib/invite-landing.ts), so a cap above two later only changes
-- that mapping, not this function.
--
-- The checks mirror redeem_invite's own, in its order (not found →
-- redeemed_at → expires_at, then the SL005 member count), so the two can't
-- disagree about the same row. invite_status takes no lock: it answers
-- "what would happen now", and redeem_invite re-checks under the household
-- lock, so a join between the two calls is still refused there (the client
-- then shows the same message).
--
-- SECURITY DEFINER because anon has no table privileges (ADR 0005) and a
-- signed-out visitor is exactly who opens an invite link; authenticated
-- can only read invites of households it already belongs to.
--
-- Enumeration: codes are 12 hex characters, 48 random bits from
-- gen_random_bytes. Guessing one live code among a few thousand would take
-- on the order of 10^10 requests, and a hit reveals only "live" and
-- "full", nothing that identifies the household.

create function public.invite_status(p_code text)
returns table (state text, household_full boolean, is_member boolean)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_invite public.invites;
  v_member_count integer;
begin
  select * into v_invite from public.invites where code = p_code;
  if not found then
    return query select 'unknown'::text, false, false;
    return;
  end if;

  select count(*) into v_member_count
  from public.household_members
  where household_id = v_invite.household_id;

  return query select
    case
      when v_invite.redeemed_at is not null then 'used'
      when v_invite.expires_at is not null and v_invite.expires_at < now() then 'expired'
      else 'live'
    end,
    -- The same cap redeem_invite enforces with SL005 (ADR 0015).
    v_member_count >= 2,
    auth.uid() is not null and exists (
      select 1 from public.household_members
      where household_id = v_invite.household_id and user_id = auth.uid()
    );
end;
$$;

-- Grants named explicitly (ADR 0005): EXECUTE is PUBLIC by default.
revoke all on function public.invite_status(text) from public, anon, authenticated;
grant execute on function public.invite_status(text) to anon, authenticated;
