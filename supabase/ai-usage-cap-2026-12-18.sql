-- AI usage cap and log (Carson, 18 Dec 2026). Apply in the Supabase SQL Editor before adding ANTHROPIC_API_KEY.
--
-- Every AI call (team entry, website import) claims a slot here first. The slot is refused when:
--   - the club has used its daily allowance for that kind of call (day = Melbourne time), or
--   - all clubs together have used the SportsWeb-wide daily allowance (a backstop against runaway cost).
-- Failed AI calls still count, so a stuck button can't run up cost.
--
-- Defaults: 30 team entries and 5 website imports per club per day; 600 calls a day across every club.
-- A club can be given different numbers with a row in ai_limits (staff only, via the SQL Editor).
--
-- The edge functions call ai_usage_claim with the caller's own sign-in, so the database decides
-- who may claim (can_edit_club) - no service-role key in the functions.
-- Without this SQL applied, both AI functions refuse every call ("usage limit not set up").

begin;

create table if not exists public.ai_usage (
  id            bigint generated always as identity primary key,
  club_id       uuid not null references public.clubs(id) on delete cascade,
  user_id       uuid default auth.uid(),
  kind          text not null check (kind in ('team_entry', 'squad_import')),
  created_at    timestamptz not null default now(),
  input_tokens  integer,
  output_tokens integer,
  ok            boolean
);
create index if not exists ai_usage_club_kind_time on public.ai_usage (club_id, kind, created_at desc);
create index if not exists ai_usage_time on public.ai_usage (created_at desc);

create table if not exists public.ai_limits (
  club_id               uuid primary key references public.clubs(id) on delete cascade,
  team_entry_per_day    integer not null default 30 check (team_entry_per_day >= 0),
  squad_import_per_day  integer not null default 5  check (squad_import_per_day >= 0),
  note                  text
);

alter table public.ai_usage  enable row level security;
alter table public.ai_limits enable row level security;
revoke all on public.ai_usage  from anon, authenticated;
revoke all on public.ai_limits from anon, authenticated;
-- A club's editors can read their own club's usage (for a future "used today" display). No writes.
grant select on public.ai_usage to authenticated;
drop policy if exists ai_usage_read_own on public.ai_usage;
create policy ai_usage_read_own on public.ai_usage for select to authenticated
  using (public.can_edit_club(club_id));

-- Claim one AI call. Returns the new usage row id, or raises with a plain-English message.
create or replace function public.ai_usage_claim(p_club uuid, p_kind text)
returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Australia/Melbourne') at time zone 'Australia/Melbourne';
  v_limit integer;
  v_used integer;
  v_all integer;
  v_id bigint;
  c_global constant integer := 600;
begin
  if p_kind not in ('team_entry', 'squad_import') then
    raise exception 'unknown AI call type' using errcode = '22023';
  end if;
  if not public.can_edit_club(p_club) then
    raise exception 'This login can''t edit this club.' using errcode = '42501';
  end if;

  -- One claim at a time per club and kind, so two quick clicks can't both slip under the limit.
  perform pg_advisory_xact_lock(hashtext('ai_usage:' || p_club::text || ':' || p_kind));

  select case p_kind when 'team_entry' then l.team_entry_per_day else l.squad_import_per_day end
    into v_limit from public.ai_limits l where l.club_id = p_club;
  v_limit := coalesce(v_limit, case p_kind when 'team_entry' then 30 else 5 end);

  select count(*) into v_used from public.ai_usage
   where club_id = p_club and kind = p_kind and created_at >= v_day_start;
  if v_used >= v_limit then
    raise exception 'Your club has used today''s % AI %. It resets at midnight.',
      v_limit, case p_kind when 'team_entry' then 'team entries' else 'website imports' end
      using errcode = 'P0001', hint = 'ai_limit_club';
  end if;

  select count(*) into v_all from public.ai_usage where created_at >= v_day_start;
  if v_all >= c_global then
    raise exception 'AI is busy today. Please try again tomorrow, or enter the team by hand.'
      using errcode = 'P0001', hint = 'ai_limit_global';
  end if;

  insert into public.ai_usage (club_id, kind) values (p_club, p_kind) returning id into v_id;
  return v_id;
end;
$$;

-- Record what a claimed call actually used. Only the person who claimed it, only once, only within an hour.
create or replace function public.ai_usage_record(p_id bigint, p_ok boolean, p_input integer, p_output integer)
returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  update public.ai_usage
     set ok = p_ok,
         input_tokens = greatest(coalesce(p_input, 0), 0),
         output_tokens = greatest(coalesce(p_output, 0), 0)
   where id = p_id
     and user_id = auth.uid()
     and ok is null
     and created_at > now() - interval '1 hour';
$$;

revoke all on function public.ai_usage_claim(uuid, text) from public, anon;
revoke all on function public.ai_usage_record(bigint, boolean, integer, integer) from public, anon;
grant execute on function public.ai_usage_claim(uuid, text) to authenticated;
grant execute on function public.ai_usage_record(bigint, boolean, integer, integer) to authenticated;

commit;

-- Handy for you afterwards: today's usage and rough cost by club (Opus 5.5: $4 in / $20 out per million tokens).
-- select c.name, u.kind, count(*) calls,
--        round(sum(coalesce(u.input_tokens,0))*4/1e6 + sum(coalesce(u.output_tokens,0))*20/1e6, 2) usd
--   from ai_usage u join clubs c on c.id = u.club_id
--  where u.created_at > now() - interval '1 day'
--  group by 1, 2 order by usd desc;
