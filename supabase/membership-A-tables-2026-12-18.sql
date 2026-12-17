-- MEMBERSHIP STEP A of D (drafted 18 Dec 2026). Plan: docs/club-membership-plan.md
--
-- Adds the record of "which login belongs to which club" and "who is SportsWeb staff", plus the
-- three checks later rules will use. ADDITIVE ONLY: no existing rule, table or column changes, and
-- nothing calls these yet, so the live app behaves exactly as before. Step D (after the app release)
-- is what switches the rules over.
--
-- Decided (Carson, 18 Dec): the one existing login is platform staff. This file adds it WITHOUT
-- naming it: it takes the only row in auth.users and refuses if there is not exactly one, so it can
-- never quietly pick the wrong person.
--
-- Note for step D: these functions are NOT executable by anon. Every public-read rule in step D must be
-- its own policy that never calls them (e.g. "published" as one policy, "member reads drafts" as
-- another, to authenticated only), or public pages would get a permission error.
--
-- Paste in the AFL Team Line-Ups project (wnxaydyhzwwrdwdmimab) SQL Editor. NOT SportsWeb 360.
-- Safe to run twice. Pure ASCII. Results: one row from the final CHECK, all "ok".

begin;

-- 1. Tables ------------------------------------------------------------------------------------

create table if not exists public.platform_staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);

create table if not exists public.club_members (
  user_id    uuid not null references auth.users(id) on delete cascade,
  club_id    uuid not null references public.clubs(id) on delete cascade,
  role       text not null default 'editor' check (role in ('owner', 'editor')),
  -- how the membership came about; sw360 rows are kept in step with SportsWeb 360 automatically
  source     text not null default 'staff' check (source in ('staff', 'stripe', 'sw360', 'invite')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  primary key (user_id, club_id)
);
create index if not exists club_members_club_idx on public.club_members (club_id);

comment on table public.club_members is
  'Which login may edit which club. Written only by the server (Stripe webhook, SW360 sign-in, staff). Never trust user_metadata for this.';
comment on table public.platform_staff is
  'SportsWeb staff: may see and edit every club. Written only by staff in the SQL editor.';

-- 2. Nobody writes these from a browser. A signed-in user may see only their own rows. --------

alter table public.platform_staff enable row level security;
alter table public.club_members   enable row level security;
revoke all on public.platform_staff from public, anon, authenticated;
revoke all on public.club_members   from public, anon, authenticated;
grant select on public.platform_staff to authenticated;
grant select on public.club_members   to authenticated;

drop policy if exists "see own staff row" on public.platform_staff;
create policy "see own staff row" on public.platform_staff for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "see own memberships" on public.club_members;
create policy "see own memberships" on public.club_members for select to authenticated
  using (user_id = (select auth.uid()));

-- 3. The checks later rules will use. ----------------------------------------------------------

create or replace function public.is_platform_staff()
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.platform_staff s where s.user_id = (select auth.uid()));
$$;

create or replace function public.is_club_member(p_club uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select p_club is not null and (
    public.is_platform_staff()
    or exists (select 1 from public.club_members m
                where m.user_id = (select auth.uid()) and m.club_id = p_club)
  );
$$;

create or replace function public.can_edit_club(p_club uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select public.is_club_member(p_club) and public.club_is_entitled(p_club);
$$;

-- What the editor shows after sign-in: my clubs (staff: every club).
create or replace function public.my_clubs()
returns table (club_id uuid, name text, role text, entitled boolean)
language sql stable security definer set search_path = public, pg_temp as $$
  select c.id, c.name,
         case when public.is_platform_staff() then 'staff' else m.role end,
         public.club_is_entitled(c.id)
    from public.clubs c
    left join public.club_members m on m.club_id = c.id and m.user_id = (select auth.uid())
   where (select auth.uid()) is not null
     and (m.user_id is not null or public.is_platform_staff())
   order by c.name, c.id;
$$;

do $$
declare f text;
begin
  foreach f in array array['public.is_platform_staff()', 'public.is_club_member(uuid)',
                           'public.can_edit_club(uuid)', 'public.my_clubs()']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end $$;

-- 4. The one existing login becomes staff (decision 1). -----------------------------------------

do $$
declare v_users int;
begin
  if exists (select 1 from public.platform_staff) then
    raise notice 'platform_staff already has a row - left as is.';
    return;
  end if;
  select count(*) into v_users from auth.users;
  if v_users <> 1 then
    raise exception 'ABORT: expected exactly 1 login, found %. Add the staff row by hand: insert into public.platform_staff (user_id, note) values (''<uuid>'', ''Carson''). Nothing changed.', v_users;
  end if;
  insert into public.platform_staff (user_id, note)
  select id, 'SportsWeb staff - the original Line-Ups login (Carson, 18 Dec 2026)' from auth.users;
end $$;

-- 5. Post-check inside the transaction: roll everything back if any of this is wrong. ----------

do $$
begin
  if (select count(*) from public.platform_staff) < 1 then
    raise exception 'ROLLED BACK: no staff row - step D would lock everyone out.';
  end if;
  if has_table_privilege('anon', 'public.club_members', 'select')
     or has_table_privilege('anon', 'public.platform_staff', 'select')
     or has_table_privilege('authenticated', 'public.club_members', 'insert')
     or has_table_privilege('authenticated', 'public.club_members', 'update')
     or has_table_privilege('authenticated', 'public.club_members', 'delete')
     or has_table_privilege('authenticated', 'public.platform_staff', 'insert') then
    raise exception 'ROLLED BACK: anon can read, or a signed-in user can write, the membership tables.';
  end if;
  if has_function_privilege('anon', 'public.is_club_member(uuid)', 'execute')
     or has_function_privilege('anon', 'public.can_edit_club(uuid)', 'execute')
     or has_function_privilege('anon', 'public.my_clubs()', 'execute') then
    raise exception 'ROLLED BACK: anon can run a membership check.';
  end if;
  -- Additive only: no existing rule may use the new checks yet (that is step D).
  if exists (select 1 from pg_policy p
              where p.polrelid <> 'public.club_members'::regclass and p.polrelid <> 'public.platform_staff'::regclass
                and (pg_get_expr(p.polqual, p.polrelid) ~ '(is_club_member|can_edit_club|is_platform_staff)'
                     or pg_get_expr(p.polwithcheck, p.polrelid) ~ '(is_club_member|can_edit_club|is_platform_staff)')) then
    raise exception 'ROLLED BACK: an existing rule already uses the new checks - this file must not change behaviour.';
  end if;
end $$;

commit;

-- CHECK (read only). Want every column = ok.
select case when (select count(*) from public.platform_staff) = 1 then 'ok' else 'CHECK' end as staff_row,
       case when not has_table_privilege('anon', 'public.club_members', 'select') then 'ok' else 'OPEN' end as anon_cant_read_members,
       case when not has_function_privilege('anon', 'public.is_club_member(uuid)', 'execute') then 'ok' else 'OPEN' end as anon_cant_run_check,
       case when (select count(*) from public.club_members) = 0 then 'ok' else 'has rows' end as members_empty_for_now;

-- ROLLBACK (removes step A entirely; safe until step D uses it):
--   begin;
--   drop function if exists public.my_clubs(), public.can_edit_club(uuid), public.is_club_member(uuid), public.is_platform_staff();
--   drop table if exists public.club_members, public.platform_staff;
--   commit;
