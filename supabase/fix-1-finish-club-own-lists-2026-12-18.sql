-- FIX 1 of 2 (drafted 18 Dec 2026, NOT applied). Finishes the 27 Oct "club-own-lists" job.
--
-- Found 18 Dec (read-only audit, docs/team-lineups-commercial-audit.md #1): step 1 (club columns) and
-- step 2 (app release, commit d559383) are live, but step 3 (club-own-lists-2-lockdown-2026-10-27.sql)
-- was never run. On the live project today:
--   * opponent_clubs: insert + delete policies for EVERY role -> the public key can add/delete any
--     club's opposition list.
--   * venues: "authenticated write" using(true) -> any signed-in account can change any club's grounds.
--   * lineups / lineup_positions: "public read" using(true) -> the public key can read all DRAFT teams.
--
-- This file is the same rules as club-own-lists-2-lockdown-2026-10-27.sql, plus:
--   - a pre-flight that ABORTS (changes nothing) if the live state is not what the audit saw,
--   - a check that fails loudly if anything is still open afterwards (a check that cannot pass vacuously).
--
-- Safe for the live app (checked 18 Dec against main @ 94bebcb):
--   - the app always writes club_id on new opposition clubs and grounds (src/lib/source.ts addOpponentClub,
--     venue insert), and only reads opposition clubs from the signed-in editor;
--   - public pages and embeds load with publishedOnly, so they never needed drafts;
--   - SportsWeb One never reads lineups directly (it goes through its team-lineups-link function).
-- What it does NOT fix: any signed-in account can still read drafts and edit any club's lists (no
-- club_members yet; audit #3). Today there is one account (SportsWeb's).
--
-- Paste in the AFL Team Line-Ups project (wnxaydyhzwwrdwdmimab) SQL Editor. NOT SportsWeb One.
-- Safe to run twice. Pure ASCII.

begin;

-- 0. Pre-flight: stop if step 1 isn't in place (rows without a club would vanish from the editor).
do $$
declare v_opp int; v_ven int;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'opponent_clubs' and column_name = 'club_id')
     or not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'venues' and column_name = 'club_id') then
    raise exception 'ABORT: club_id columns missing - run club-own-lists-1 first. Nothing changed.';
  end if;
  select count(*) into v_opp from public.opponent_clubs where club_id is null;
  select count(*) into v_ven from public.venues where club_id is null;
  raise notice 'Rows with no club (will be hidden from every editor, not deleted): opposition %, grounds %', v_opp, v_ven;
end $$;

-- 1. opponent_clubs: signed-in only, rows with a club only.
drop policy if exists "opponent_clubs read"   on public.opponent_clubs;
drop policy if exists "opponent_clubs insert" on public.opponent_clubs;
drop policy if exists "opponent_clubs delete" on public.opponent_clubs;
drop policy if exists "own club opposition"   on public.opponent_clubs;
revoke all on public.opponent_clubs from public, anon;
grant select, insert, update, delete on public.opponent_clubs to authenticated;
create policy "own club opposition" on public.opponent_clubs for all to authenticated
  using (club_id is not null) with check (club_id is not null);

-- 2. venues: still readable (published teams show the ground); writes need sign-in and a club.
drop policy if exists "authenticated write" on public.venues;
drop policy if exists "club venue write"    on public.venues;
revoke insert, update, delete on public.venues from public, anon;
create policy "club venue write" on public.venues for all to authenticated
  using (club_id is not null) with check (club_id is not null);

-- 3. Drafts private: the public reads published teams only.
drop policy if exists "public read"             on public.lineups;
drop policy if exists "published or signed in" on public.lineups;
create policy "published or signed in" on public.lineups for select
  using (published or (select auth.role()) = 'authenticated');

drop policy if exists "public read"             on public.lineup_positions;
drop policy if exists "published or signed in" on public.lineup_positions;
create policy "published or signed in" on public.lineup_positions for select
  using ((select auth.role()) = 'authenticated'
         or exists (select 1 from public.lineups l where l.id = lineup_positions.lineup_id and l.published));

-- 4. Post-check inside the transaction: roll everything back if anything is still open.
do $$
begin
  if exists (select 1 from pg_policy p
              where p.polrelid = 'public.opponent_clubs'::regclass
                and (p.polroles = '{0}' or 'anon'::regrole::oid = any(p.polroles))) then
    raise exception 'ROLLED BACK: opponent_clubs still has a policy for the public/anon role.';
  end if;
  if has_table_privilege('anon', 'public.opponent_clubs', 'select')
     or has_table_privilege('anon', 'public.opponent_clubs', 'insert')
     or has_table_privilege('anon', 'public.opponent_clubs', 'delete')
     or has_table_privilege('anon', 'public.venues', 'insert') then
    raise exception 'ROLLED BACK: anon still has a write/read grant it should not.';
  end if;
  if exists (select 1 from pg_policy where polrelid in ('public.lineups'::regclass, 'public.lineup_positions'::regclass)
                                       and polname = 'public read') then
    raise exception 'ROLLED BACK: a "public read" policy is still on lineups/lineup_positions.';
  end if;
  if exists (select 1 from pg_policy where polrelid = 'public.venues'::regclass and polname = 'authenticated write') then
    raise exception 'ROLLED BACK: venues still has the open "authenticated write" policy.';
  end if;
end $$;

commit;

-- 5. Proof as the PUBLIC KEY would see it (run after commit; read only). Want: drafts_visible = 0,
--    published_visible = the real published count (so embeds still work), opposition_visible = 0.
--    The counts are non-zero-checked: if published_visible is 0 while published teams exist, STOP -
--    embeds would be blank.
begin;
set local role anon;
select (select count(*) from public.lineups where not published) as drafts_visible_to_public,
       (select count(*) from public.lineups where published)     as published_visible_to_public;
select count(*) as opposition_visible_to_public from public.opponent_clubs;  -- expect: permission denied, or 0
rollback;
select count(*) filter (where published) as published_total, count(*) filter (where not published) as drafts_total
  from public.lineups;

-- ROLLBACK (only if the live app breaks): restores the exact pre-18-Dec policies.
--   begin;
--   drop policy if exists "own club opposition" on public.opponent_clubs;
--   grant select, insert, delete on public.opponent_clubs to anon;
--   create policy "opponent_clubs read"   on public.opponent_clubs for select using (true);
--   create policy "opponent_clubs insert" on public.opponent_clubs for insert with check (true);
--   create policy "opponent_clubs delete" on public.opponent_clubs for delete using (true);
--   drop policy if exists "club venue write" on public.venues;
--   create policy "authenticated write" on public.venues for all to authenticated using (true) with check (true);
--   drop policy if exists "published or signed in" on public.lineups;
--   drop policy if exists "published or signed in" on public.lineup_positions;
--   create policy "public read" on public.lineups for select using (true);
--   create policy "public read" on public.lineup_positions for select using (true);
--   commit;
