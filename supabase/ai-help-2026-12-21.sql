-- Ask for help, answered by AI (Carson, 21 Dec 2026: "the ask help is useless, we need to give it info").
--
-- Adds a third kind of AI call, 'help', to the daily allowance in ai-usage-cap-2026-12-18.sql:
--   - 60 help questions per club per Melbourne day (a club can be given a different number in ai_limits);
--   - help has its own 1500-a-day ceiling across every club, so questions can't use up the 600 a day
--     kept for team entries and website imports (and those can't block help).
-- Run once in the Supabase SQL Editor, after ai-usage-cap-2026-12-18.sql. Safe to run twice.
-- Without it, Ask for help still works: it falls back to the built-in answers (no AI).

begin;

alter table public.ai_usage drop constraint if exists ai_usage_kind_check;
alter table public.ai_usage add constraint ai_usage_kind_check
  check (kind in ('team_entry', 'squad_import', 'help'));

alter table public.ai_limits add column if not exists help_per_day integer not null default 60
  check (help_per_day >= 0);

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
  c_global constant integer := 600;        -- team entries + website imports, all clubs
  c_global_help constant integer := 1500;  -- help questions, all clubs
begin
  if p_kind not in ('team_entry', 'squad_import', 'help') then
    raise exception 'unknown AI call type' using errcode = '22023';
  end if;
  if not public.can_edit_club(p_club) then
    raise exception 'This login can''t edit this club.' using errcode = '42501';
  end if;

  -- One claim at a time per club and kind, so two quick clicks can't both slip under the limit.
  perform pg_advisory_xact_lock(hashtext('ai_usage:' || p_club::text || ':' || p_kind));

  select case p_kind when 'team_entry' then l.team_entry_per_day
                     when 'squad_import' then l.squad_import_per_day
                     else l.help_per_day end
    into v_limit from public.ai_limits l where l.club_id = p_club;
  v_limit := coalesce(v_limit, case p_kind when 'team_entry' then 30 when 'squad_import' then 5 else 60 end);

  select count(*) into v_used from public.ai_usage
   where club_id = p_club and kind = p_kind and created_at >= v_day_start;
  if v_used >= v_limit then
    raise exception 'Your club has used today''s % AI %. It resets at midnight.',
      v_limit, case p_kind when 'team_entry' then 'team entries'
                           when 'squad_import' then 'website imports'
                           else 'help answers' end
      using errcode = 'P0001', hint = 'ai_limit_club';
  end if;

  if p_kind = 'help' then
    select count(*) into v_all from public.ai_usage where kind = 'help' and created_at >= v_day_start;
    if v_all >= c_global_help then
      raise exception 'AI help is busy today. Try again tomorrow.' using errcode = 'P0001', hint = 'ai_limit_global';
    end if;
  else
    select count(*) into v_all from public.ai_usage where kind <> 'help' and created_at >= v_day_start;
    if v_all >= c_global then
      raise exception 'AI is busy today. Please try again tomorrow, or enter the team by hand.'
        using errcode = 'P0001', hint = 'ai_limit_global';
    end if;
  end if;

  insert into public.ai_usage (club_id, kind) values (p_club, p_kind) returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.ai_usage_claim(uuid, text) from public, anon;
grant execute on function public.ai_usage_claim(uuid, text) to authenticated;

commit;
