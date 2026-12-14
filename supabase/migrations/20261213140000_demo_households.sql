-- Demo households: one throwaway real household per reviewer (ADR 0017).
--
-- A reviewer opens /demo, passes Turnstile, signs in anonymously (Supabase
-- Auth gives them a real auth.users row with is_anonymous = true and the
-- ordinary `authenticated` role), and calls start_demo(). That creates their
-- own household from one constant template, with a partner ("Maya") already
-- in it. Everything else is the real app: the same tables, RLS and writers.
-- A demo is deleted when the reviewer signs out (end_demo) or, at the
-- latest, by the daily keep-alive cron once it is 24 hours old
-- (cleanup_demos).
--
-- This migration:
--   1. adds households.demo_expires_at (NULL = a real household);
--   2. narrows what `authenticated` may write on households to
--      (name, onboarding_completed_at), so a reviewer can't extend or clear
--      their own expiry, or delete their household out from under cleanup;
--   3. adds demo_partner, the one-row table naming Maya (seeded by
--      `npm run seed:demo-partner` through the Auth Admin API, never here);
--   4. guards: anonymous callers can't create or join a household (SL006),
--      demo households can't create invites (SL007);
--   5. adds seed_demo_household (the template), start_demo, end_demo,
--      delete_demo_household and cleanup_demos.
--
-- New SQLSTATEs (ADR 0015's table lists them all):
--   SL006  anonymous caller refused (create_household, redeem_invite)
--   SL007  invites are off in a demo household (create_invite)
--   SL008  the demo isn't available: no partner seeded (start_demo)
--   SL009  demo-only function called outside a demo (start_demo, end_demo)

-- ---------------------------------------------------------------------------
-- 1. households.demo_expires_at
-- ---------------------------------------------------------------------------

-- Set once by start_demo to creation + 24h (not "last activity + 24h": a
-- fixed lifetime is simpler to reason about and to test). The partial index
-- keeps cleanup_demos' scan to demo rows only.
alter table public.households
  add column demo_expires_at timestamptz;

create index households_demo_expires_at_idx
  on public.households (demo_expires_at)
  where demo_expires_at is not null;

-- ---------------------------------------------------------------------------
-- 2. What a member may write on households
-- ---------------------------------------------------------------------------

-- Until now `authenticated` held INSERT/UPDATE/DELETE on households under
-- the FOR ALL member policy. Nothing in the app uses that except the
-- onboarding flag update: households are created by create_household and
-- deleted by redeem_invite, both SECURITY DEFINER. With demos, the
-- table-wide UPDATE would let a reviewer set demo_expires_at to NULL (a
-- "real" household with invites on, never cleaned up) or push it out
-- forever, and DELETE would orphan their anonymous user. So: column-level
-- UPDATE on the two columns a member legitimately writes, nothing else.
revoke insert, update, delete on public.households from authenticated;
grant update (name, onboarding_completed_at) on public.households to authenticated;

-- ---------------------------------------------------------------------------
-- 3. demo_partner
-- ---------------------------------------------------------------------------

-- One row: the user every demo household gets as its second member. Created
-- by scripts/seed-demo-partner.mts through the Auth Admin API, because
-- auth.users belongs to Supabase Auth and a migration writing into it would
-- depend on that table's internals. ON DELETE RESTRICT: deleting Maya by
-- accident (from the dashboard, or a future cleanup bug) fails loudly
-- instead of silently breaking every new demo.
create table public.demo_partner (
  singleton boolean primary key default true check (singleton),
  user_id uuid not null references auth.users (id) on delete restrict
);

alter table public.demo_partner enable row level security;

-- No policies: only service_role (which bypasses RLS) and SECURITY DEFINER
-- functions read or write it.
revoke all on public.demo_partner from anon, authenticated, service_role;
grant select, insert, update, delete on public.demo_partner to service_role;

-- ---------------------------------------------------------------------------
-- 4. Guards
-- ---------------------------------------------------------------------------

-- True when the caller's JWT is an anonymous session. Anonymous users get
-- the ordinary `authenticated` Postgres role, so grants can't tell them
-- apart; the claim can. Internal: called only from definer functions.
create function public.caller_is_anonymous()
returns boolean
language sql
stable
set search_path = public
as $$
  select coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false);
$$;

revoke all on function public.caller_is_anonymous() from public, anon, authenticated, service_role;

-- create_household: unchanged from 20261124124200_household_name_is_optional.sql
-- apart from the anonymous guard. An anonymous user's only household is the
-- demo start_demo makes for them.
create or replace function public.create_household(p_name text default null)
returns public.households
language plpgsql
security definer
set search_path = public
as $$
declare
  v_household public.households;
begin
  if auth.uid() is null then
    raise exception 'create_household: authentication required';
  end if;

  if public.caller_is_anonymous() then
    raise exception 'create_household: a real account is required'
      using errcode = 'SL006';
  end if;

  if p_name is not null and p_name !~ '\S' then
    raise exception 'create_household: name must not be empty or whitespace-only';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('create_household:' || auth.uid()::text, 0));

  if exists (select 1 from public.household_members where user_id = auth.uid()) then
    raise exception 'create_household: the caller already belongs to a household'
      using errcode = 'SL004';
  end if;

  insert into public.households (name)
  values (trim(p_name))
  returning * into v_household;

  insert into public.household_members (household_id, user_id, role)
  values (v_household.id, auth.uid(), 'owner');

  return v_household;
end;
$$;

-- redeem_invite: unchanged from 20261124121107_create_invite.sql apart from
-- the anonymous guard. A demo reviewer can't join a real household.
create or replace function public.redeem_invite(p_code text)
returns public.invites
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.invites;
  v_result public.invites;
  v_household_id uuid;
  v_other_household_id uuid;
begin
  if auth.uid() is null then
    raise exception 'redeem_invite: authentication required';
  end if;

  if public.caller_is_anonymous() then
    raise exception 'redeem_invite: a real account is required'
      using errcode = 'SL006';
  end if;

  select * into v_invite from public.invites where code = p_code;
  if not found then
    raise exception 'redeem_invite: invite not found';
  end if;

  if v_invite.redeemed_at is not null then
    raise exception 'redeem_invite: invite already redeemed';
  end if;

  if v_invite.expires_at is not null and v_invite.expires_at < now() then
    raise exception 'redeem_invite: invite expired';
  end if;

  for v_household_id in
    select v_invite.household_id
    union
    select m.household_id from public.household_members m where m.user_id = auth.uid()
    order by 1
  loop
    perform public.lock_household(v_household_id);
  end loop;

  select * into v_invite from public.invites where id = v_invite.id;
  if v_invite.redeemed_at is not null then
    raise exception 'redeem_invite: invite was redeemed concurrently';
  end if;

  if not exists (
       select 1 from public.household_members
       where household_id = v_invite.household_id and user_id = auth.uid()
     )
     and (select count(*) from public.household_members where household_id = v_invite.household_id) >= 2
  then
    raise exception 'redeem_invite: household full: a household has at most 2 members'
      using errcode = 'SL005';
  end if;

  insert into public.household_members (household_id, user_id)
  values (v_invite.household_id, auth.uid())
  on conflict (household_id, user_id) do nothing;

  update public.invites
  set redeemed_at = now(), redeemed_by = auth.uid()
  where id = v_invite.id
    and redeemed_at is null
  returning * into v_result;

  if not found then
    raise exception 'redeem_invite: invite was redeemed concurrently';
  end if;

  for v_other_household_id in
    select m.household_id
    from public.household_members m
    where m.user_id = auth.uid()
      and m.household_id <> v_invite.household_id
    order by m.household_id
  loop
    perform 1 from public.households where id = v_other_household_id for update;
    if not found then
      continue;
    end if;

    if not exists (
         select 1 from public.household_members
         where household_id = v_other_household_id and user_id <> auth.uid()
       )
       and not exists (
         select 1 from public.items where household_id = v_other_household_id
       )
       and not exists (
         select 1 from public.locations where household_id = v_other_household_id
       )
    then
      delete from public.households where id = v_other_household_id;
    end if;
  end loop;

  return v_result;
end;
$$;

-- create_invite: unchanged from 20261124121107_create_invite.sql apart from
-- the demo check. A demo household already has its two members, so SL005
-- would refuse it anyway; SL007 says why, so the invite screen can show
-- "invites are off in the demo" rather than "your household is complete".
create or replace function public.create_invite()
returns public.invites
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_household_id uuid;
  v_invite public.invites;
begin
  if v_uid is null then
    raise exception 'create_invite: authentication required';
  end if;

  select household_id into v_household_id
  from public.household_members
  where user_id = v_uid
  order by joined_at asc
  limit 1;

  if v_household_id is null then
    raise exception 'create_invite: caller is not a member of any household';
  end if;

  if exists (select 1 from public.households where id = v_household_id and demo_expires_at is not null) then
    raise exception 'create_invite: invites are off in a demo household'
      using errcode = 'SL007';
  end if;

  perform public.lock_household(v_household_id);

  if (select count(*) from public.household_members where household_id = v_household_id) >= 2 then
    raise exception 'create_invite: household full: a household has at most 2 members'
      using errcode = 'SL005';
  end if;

  select * into v_invite
  from public.invites
  where household_id = v_household_id
    and redeemed_at is null
    and (expires_at is null or expires_at > now())
  order by created_at desc
  limit 1;

  if found then
    return v_invite;
  end if;

  insert into public.invites (household_id, created_by)
  values (v_household_id, v_uid)
  returning * into v_invite;

  return v_invite;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5a. The template
-- ---------------------------------------------------------------------------

-- Every demo household is seeded from this one function, so the template is
-- reviewable in one place. Kept well under the caps (ADR 0015: 100 items,
-- 100 places, 8 per path): 12 items, 19 places, at most 4 per path.
--
-- What it has to show:
--   - nested places, down to Bedroom › Wardrobe › Top shelf › Shoebox;
--   - the three places the onboarding wizard's hints suggest:
--     Office › Cabinet, Garage › Shelf and Hallway › Key hook;
--   - a Find query that only matches on meaning: "something to cut wood"
--     finds the Hand saw, sharing no word with it;
--   - Activity from both members: adds, two moves (each with where it
--     moved from) and a detail change, spread over three weeks.
--
-- Every timestamp is now() minus an interval, so a demo started today reads
-- "3 weeks ago … 2 hours ago" whenever it is started.
--
-- Actor and time. The writers (stash_item, move_item, …) record their event
-- through record_activity_event, which takes the actor from auth.uid() and
-- the time from clock_timestamp(), so nobody can forge either. A seed has to
-- do exactly that: write events by Maya, who isn't the caller, at times in
-- the past. So this function inserts into activity_events and items
-- directly. That is safe because it is internal: granted to no Data API
-- role, callable only from start_demo, which hands it the caller's own new
-- household. It is the one place outside record_activity_event that writes
-- the log.
--
-- items.added_by: the items_location_household_consistency trigger refuses
-- an INSERT whose added_by isn't auth.uid() (the reviewer, here). Rather
-- than weaken that trigger for everyone, Maya's items are inserted as the
-- reviewer's and then re-attributed with an UPDATE of added_by, which that
-- trigger doesn't watch (it fires on location_id/household_id changes only).
create function public.seed_demo_household(p_household_id uuid, p_you uuid, p_maya uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  r record;
  v_location uuid;
  v_item public.items;
  v_actor uuid;
  v_at timestamptz;
  v_from text;
begin
  -- Places. Created through ensure_location_path so they get the same
  -- normalisation, uniqueness and caps as places made in the app. Listed
  -- leaf by leaf; shared prefixes are reused.
  for r in
    select path from (values
      (array['Office', 'Cabinet', 'Top drawer']),
      (array['Office', 'Desk']),
      (array['Garage', 'Shelf']),
      (array['Garage', 'Closet', 'Toolbox']),
      (array['Hallway', 'Key hook']),
      (array['Hallway', 'Shoe cabinet']),
      (array['Bedroom', 'Wardrobe', 'Top shelf', 'Shoebox']),
      (array['Kitchen', 'Drawer by the oven']),
      (array['Living room', 'TV cabinet'])
    ) as places(path)
  loop
    perform public.ensure_location_path(p_household_id, null, r.path);
  end loop;

  -- Items, each with the path and detail it was ADDED with. Moves and
  -- detail changes below take it from there to where it is now.
  for r in
    select * from (values
      ('Passports',            'In the blue folder',                 array['Office', 'Cabinet', 'Top drawer'],                   'maya', interval '21 days'),
      ('Birth certificates',   'Plastic sleeve, behind the passports', array['Office', 'Cabinet', 'Top drawer'],                 'you',  interval '21 days' - interval '10 minutes'),
      ('Warranty papers',      'TV and washing machine',             array['Office', 'Cabinet'],                                 'maya', interval '19 days'),
      ('Camping stove',        'With two gas canisters',             array['Garage', 'Closet'],                                  'maya', interval '18 days'),
      ('Hand saw',             'Blade guard on',                     array['Garage', 'Closet', 'Toolbox'],                       'you',  interval '16 days'),
      ('Spare car key',        'Grey fob',                           array['Office', 'Desk'],                                    'you',  interval '14 days'),
      ('Bike lock key',        null,                                 array['Hallway', 'Key hook'],                               'maya', interval '12 days'),
      ('Grandma''s earrings',  'Small velvet pouch',                 array['Bedroom', 'Wardrobe', 'Top shelf', 'Shoebox'],       'maya', interval '10 days'),
      ('Spare phone charger',  'USB-C',                              array['Office', 'Desk'],                                    'you',  interval '7 days'),
      ('Tape measure',         null,                                 array['Kitchen', 'Drawer by the oven'],                     'you',  interval '5 days'),
      ('HDMI cable',           'The long one',                       array['Living room', 'TV cabinet'],                         'maya', interval '3 days'),
      ('Winter gloves',        'Both pairs',                         array['Hallway', 'Shoe cabinet'],                           'you',  interval '2 days')
    ) as items(name, detail, path, who, ago)
  loop
    v_location := public.ensure_location_path(p_household_id, null, r.path);
    v_actor := case r.who when 'maya' then p_maya else p_you end;
    v_at := now() - r.ago;

    insert into public.items (household_id, location_id, name, detail, added_by, added_at)
    values (p_household_id, v_location, r.name, r.detail, p_you, v_at)
    returning * into v_item;

    if v_actor <> p_you then
      update public.items set added_by = v_actor where id = v_item.id;
    end if;

    insert into public.activity_events (household_id, actor_id, kind, subject_id, subject_name, to_text, detail_text, created_at)
    values (p_household_id, v_actor, 'item_added', v_item.id, v_item.name,
            public.location_path_text(v_location), v_item.detail, v_at);
  end loop;

  -- Moves: the item ends up at the new place, with last_moved_* to match,
  -- and the event keeps where it moved from.
  for r in
    select * from (values
      ('Camping stove', array['Garage', 'Shelf'],        'you',  interval '4 days'),
      ('Spare car key', array['Hallway', 'Key hook'],    'maya', interval '1 day')
    ) as moves(name, path, who, ago)
  loop
    v_location := public.ensure_location_path(p_household_id, null, r.path);
    v_actor := case r.who when 'maya' then p_maya else p_you end;
    v_at := now() - r.ago;

    select * into v_item from public.items where household_id = p_household_id and name = r.name;
    v_from := public.location_path_text(v_item.location_id);

    update public.items
    set location_id = v_location, last_moved_by = v_actor, last_moved_at = v_at
    where id = v_item.id;

    insert into public.activity_events (household_id, actor_id, kind, subject_id, subject_name, from_text, to_text, created_at)
    values (p_household_id, v_actor, 'item_moved', v_item.id, v_item.name,
            v_from, public.location_path_text(v_location), v_at);
  end loop;

  -- A detail change.
  for r in
    select * from (values
      ('Passports', 'In the blue folder, with the travel insurance', 'you', interval '6 hours')
    ) as changes(name, detail, who, ago)
  loop
    v_actor := case r.who when 'maya' then p_maya else p_you end;
    v_at := now() - r.ago;

    select * into v_item from public.items where household_id = p_household_id and name = r.name;

    update public.items set detail = r.detail where id = v_item.id;

    insert into public.activity_events (household_id, actor_id, kind, subject_id, subject_name, from_text, detail_text, created_at)
    values (p_household_id, v_actor, 'item_detail_changed', v_item.id, v_item.name, v_item.detail, r.detail, v_at);
  end loop;
end;
$$;

revoke all on function public.seed_demo_household(uuid, uuid, uuid) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5b. start_demo
-- ---------------------------------------------------------------------------

-- Creates the caller's demo household and returns its id. Only for an
-- anonymous session (a real account never gets a demo; /demo offers to sign
-- out first). Idempotent per user: a caller who already has their demo gets
-- the same id back and nothing is seeded twice, so a retry after a dropped
-- response is safe.
--
-- The advisory lock is the same key create_household takes, so two tabs
-- starting the same demo at once serialise and the second finds the first's
-- household.
--
-- No cleanup in here: sign-out (end_demo) and the daily cron
-- (cleanup_demos) are the only deletes (ADR 0017).
create function public.start_demo()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_household_id uuid;
  v_demo_expires_at timestamptz;
  v_maya uuid;
begin
  if v_uid is null then
    raise exception 'start_demo: authentication required';
  end if;

  if not public.caller_is_anonymous() then
    raise exception 'start_demo: only an anonymous demo session can start a demo'
      using errcode = 'SL009';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('create_household:' || v_uid::text, 0));

  select m.household_id, h.demo_expires_at into v_household_id, v_demo_expires_at
  from public.household_members m
  join public.households h on h.id = m.household_id
  where m.user_id = v_uid
  order by m.joined_at asc
  limit 1;

  if v_household_id is not null then
    if v_demo_expires_at is null then
      -- Unreachable today (anonymous users can't create or join a real
      -- household), but never hand a real household to the demo flow.
      raise exception 'start_demo: the caller belongs to a household that is not a demo'
        using errcode = 'SL009';
    end if;
    return v_household_id;
  end if;

  select p.user_id into v_maya
  from public.demo_partner p
  join auth.users u on u.id = p.user_id;

  if v_maya is null then
    raise exception 'start_demo: the demo partner is missing; run `npm run seed:demo-partner`'
      using errcode = 'SL008';
  end if;

  insert into public.households (name, demo_expires_at)
  values (null, now() + interval '24 hours')
  returning id into v_household_id;

  insert into public.household_members (household_id, user_id, role)
  values (v_household_id, v_uid, 'owner'),
         (v_household_id, v_maya, 'member');

  perform public.seed_demo_household(v_household_id, v_uid, v_maya);

  return v_household_id;
end;
$$;

revoke all on function public.start_demo() from public, anon, authenticated, service_role;
grant execute on function public.start_demo() to authenticated;

-- ---------------------------------------------------------------------------
-- 5c. Deleting a demo
-- ---------------------------------------------------------------------------

-- Deletes one demo household and its anonymous member, in the only order
-- the foreign keys allow:
--   1. items: items.location_id is RESTRICT (a place can't go while things
--      are in it), and items.added_by references auth.users with no ON
--      DELETE action (the user can't go while their items exist);
--   2. places, leaves first: locations.parent_id is RESTRICT;
--   3. the household: cascades to household_members, invites (whose
--      created_by/redeemed_by also reference auth.users with no action) and
--      activity_events;
--   4. the anonymous user: cascades to profiles and Auth's own sessions and
--      refresh tokens, so the reviewer's browser session dies with it.
--
-- Only anonymous members are deleted. The partner is excluded by id as well
-- (she isn't anonymous, but a second guard costs nothing), and a real user
-- can never be a member of a demo (create_household/redeem_invite refuse
-- anonymous callers; start_demo adds only the caller and the partner).
--
-- Internal; the caller takes whatever lock it needs first.
create function public.delete_demo_household(p_household_id uuid)
returns void
language plpgsql
set search_path = public
as $$
declare
  v_users uuid[];
begin
  if not exists (select 1 from public.households where id = p_household_id and demo_expires_at is not null) then
    raise exception 'delete_demo_household: % is not a demo household', p_household_id;
  end if;

  select coalesce(array_agg(m.user_id), '{}') into v_users
  from public.household_members m
  join auth.users u on u.id = m.user_id
  where m.household_id = p_household_id
    and u.is_anonymous
    and m.user_id is distinct from (select user_id from public.demo_partner);

  delete from public.items where household_id = p_household_id;

  -- Leaves first, a level per pass; bounded by the depth cap (8).
  loop
    delete from public.locations l
    where l.household_id = p_household_id
      and not exists (select 1 from public.locations c where c.parent_id = l.id);
    exit when not found;
  end loop;

  delete from public.households where id = p_household_id;

  delete from auth.users where id = any (v_users) and is_anonymous;
end;
$$;

revoke all on function public.delete_demo_household(uuid) from public, anon, authenticated, service_role;

-- Sign-out in a demo: the reviewer's household and their anonymous user go
-- now, rather than waiting for the cron. Called by the app just before
-- auth.signOut(). Only for an anonymous caller in a demo household (SL009
-- otherwise). An anonymous caller with no household left (a retry after the
-- first call succeeded but its response was lost, or a demo that never got
-- seeded) still has their own user deleted, so ending always ends.
create function public.end_demo()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_household_id uuid;
  v_demo_expires_at timestamptz;
begin
  if v_uid is null then
    raise exception 'end_demo: authentication required';
  end if;

  if not public.caller_is_anonymous() then
    raise exception 'end_demo: only an anonymous demo session can end a demo'
      using errcode = 'SL009';
  end if;

  select m.household_id, h.demo_expires_at into v_household_id, v_demo_expires_at
  from public.household_members m
  join public.households h on h.id = m.household_id
  where m.user_id = v_uid
  order by m.joined_at asc
  limit 1;

  if v_household_id is null then
    delete from auth.users where id = v_uid and is_anonymous;
    return;
  end if;

  if v_demo_expires_at is null then
    raise exception 'end_demo: the caller''s household is not a demo'
      using errcode = 'SL009';
  end if;

  perform public.lock_household(v_household_id);
  perform public.delete_demo_household(v_household_id);
end;
$$;

revoke all on function public.end_demo() from public, anon, authenticated, service_role;
grant execute on function public.end_demo() to authenticated;

-- The daily sweep, called by GET /api/keep-alive after keep_alive().
--
--   1. every demo past demo_expires_at, with its anonymous user;
--   2. orphaned anonymous users: no household, created more than 24 hours
--      ago. These are sign-ins whose start_demo never ran or never
--      succeeded (the tab closed in between, the partner was missing).
--      Without this they would pile up forever: nothing else ever reaches a
--      user with no household.
--
-- Never the partner, never a non-anonymous user: both deletes filter on
-- is_anonymous, and the partner is excluded by id too.
--
-- Granted to anon, like keep_alive(): the cron request is signed out, so it
-- reaches PostgREST as anon through the app's ordinary server client, and
-- this app holds no service-role key (ADR 0005). Anyone with the
-- publishable key can therefore call it, which is safe by construction: it
-- deletes only what is already past its expiry, so an early caller just
-- does the cron's job sooner; it takes no input; and it returns nothing, so
-- a caller learns nothing about how many demos exist. `skip locked` lets a
-- second concurrent sweep pass over a demo the first is already deleting
-- (or one its reviewer is ending at that moment) instead of waiting.
create function public.cleanup_demos()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_household_id uuid;
begin
  for v_household_id in
    select id
    from public.households
    where demo_expires_at is not null
      and demo_expires_at < now()
    order by id
    for update skip locked
  loop
    perform public.delete_demo_household(v_household_id);
  end loop;

  delete from auth.users u
  where u.is_anonymous
    and u.created_at < now() - interval '24 hours'
    and not exists (select 1 from public.household_members m where m.user_id = u.id)
    and u.id is distinct from (select user_id from public.demo_partner);
end;
$$;

revoke all on function public.cleanup_demos() from public, anon, authenticated, service_role;
grant execute on function public.cleanup_demos() to anon;
