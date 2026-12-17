-- MEMBERSHIP STEP A2 (drafted 18 Dec 2026). Plan: docs/club-membership-plan.md
--
-- Found 18 Dec while testing step C: the four clubs called "Geelong" are ONE real club (Geelong AFL
-- Masters: same colours and logo, same grade names, sponsor links to geelongaflmasters) split over four
-- rows. The live app holds them together by treating every club with the same NAME as one club. Step C
-- removes name matching, which would quietly change what their website embeds show.
--
-- This file makes the grouping explicit instead of by name:
--   clubs.merged_into = the main row a club belongs with (null for a normal club).
--   The three smaller Geelong rows point at the main row 699462d5 (most players, latest teams).
--   The app (branch club-membership) treats a club plus the rows merged into it as one family,
--   wherever it used to match by name. A future, unrelated club called "Geelong" will NOT join.
--   my_clubs() lists only main rows, so the editor's club picker shows Geelong once.
--
-- No team, player, fixture or image moves. All four embed links keep working. Reversible (bottom).
-- Must be applied BEFORE the club-membership app release.
--
-- Paste in the AFL Team Line-Ups project (wnxaydyhzwwrdwdmimab) SQL Editor. Safe to run twice. Pure ASCII.

begin;

-- 0. Pre-flight: the four rows are exactly the ones found on 18 Dec, all named Geelong, none linked to
--    SportsWeb 360. Anything different -> stop, change nothing.
do $$
declare v int;
begin
  select count(*) into v from public.clubs
   where id in ('699462d5-6935-4968-a5bb-dc66baf60886', 'f7f626a6-0d39-4466-8ec2-895b0bae0c6d',
                '683d325c-baae-4dbe-b70b-da9b5bdd77e9', 'e8a89075-13ef-4ca6-ae90-9257e0247e0b')
     and lower(btrim(name)) = 'geelong' and sportsweb_club_id is null;
  if v <> 4 then
    raise exception 'ABORT: expected the 4 unlinked Geelong rows, found %. Nothing changed.', v;
  end if;
end $$;

-- 1. The column. A club can't merge into itself, and (trigger below) only into a main row.
alter table public.clubs add column if not exists merged_into uuid references public.clubs(id) on delete restrict;
alter table public.clubs drop constraint if exists clubs_not_merged_into_self;
alter table public.clubs add constraint clubs_not_merged_into_self check (merged_into is null or merged_into <> id);
create index if not exists clubs_merged_into_idx on public.clubs (merged_into) where merged_into is not null;
comment on column public.clubs.merged_into is
  'Main club row this row belongs with (one real club split over several rows). Null = a normal club. One level only.';

create or replace function public.clubs_merge_one_level()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if new.merged_into is not null then
    if exists (select 1 from public.clubs where id = new.merged_into and merged_into is not null) then
      raise exception 'A club can only merge into a main club, not into one that is itself merged.';
    end if;
    if exists (select 1 from public.clubs where merged_into = new.id) then
      raise exception 'This club has other clubs merged into it, so it cannot itself be merged.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists clubs_merge_one_level on public.clubs;
create trigger clubs_merge_one_level before insert or update of merged_into on public.clubs
  for each row execute function public.clubs_merge_one_level();

-- 2. Group Geelong.
update public.clubs set merged_into = '699462d5-6935-4968-a5bb-dc66baf60886'
 where id in ('f7f626a6-0d39-4466-8ec2-895b0bae0c6d', '683d325c-baae-4dbe-b70b-da9b5bdd77e9',
              'e8a89075-13ef-4ca6-ae90-9257e0247e0b');

-- 3. The editor's club list shows main rows only (same as step A otherwise).
create or replace function public.my_clubs()
returns table (club_id uuid, name text, role text, entitled boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select c.id, c.name,
         case when public.is_platform_staff() then 'staff' else m.role end,
         public.club_is_entitled(c.id)
    from public.clubs c
    left join public.club_members m on m.club_id = c.id and m.user_id = (select auth.uid())
   where (select auth.uid()) is not null
     and c.merged_into is null
     and (m.user_id is not null or public.is_platform_staff())
   order by c.name, c.id;
$$;
revoke all on function public.my_clubs() from public, anon;
grant execute on function public.my_clubs() to authenticated, service_role;

-- 4. Post-check: roll back unless exactly the three rows point at the main row, the main row is a
--    main row, and nothing else in the table is merged.
do $$
begin
  if (select count(*) from public.clubs where merged_into = '699462d5-6935-4968-a5bb-dc66baf60886') <> 3 then
    raise exception 'ROLLED BACK: expected 3 rows merged into the main Geelong row.';
  end if;
  if (select merged_into from public.clubs where id = '699462d5-6935-4968-a5bb-dc66baf60886') is not null then
    raise exception 'ROLLED BACK: the main Geelong row is itself merged.';
  end if;
  if (select count(*) from public.clubs where merged_into is not null) <> 3 then
    raise exception 'ROLLED BACK: some other club is merged.';
  end if;
  if has_function_privilege('anon', 'public.my_clubs()', 'execute') then
    raise exception 'ROLLED BACK: anon can run my_clubs().';
  end if;
end $$;

commit;

-- CHECK (read only). Want: 4 rows; main row merged_into empty; the other three -> 699462d5...
select id, name, merged_into, (select count(*) from public.teams t where t.club_id = c.id) as teams
  from public.clubs c where lower(btrim(name)) = 'geelong' order by merged_into nulls first, id;

-- ROLLBACK (back to exactly before this file):
--   begin;
--   update public.clubs set merged_into = null where merged_into is not null;
--   drop trigger if exists clubs_merge_one_level on public.clubs;
--   drop function if exists public.clubs_merge_one_level();
--   alter table public.clubs drop constraint if exists clubs_not_merged_into_self;
--   alter table public.clubs drop column if exists merged_into;
--   -- and re-run section 3 of membership-A-tables-2026-12-18.sql to restore my_clubs()
--   commit;
