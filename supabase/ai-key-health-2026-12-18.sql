-- AI key health (Carson, 18 Dec 2026). Apply in the Supabase SQL Editor (after ai-usage-cap-2026-12-18.sql).
--
-- 1. Remembers when the Anthropic key expires (25 Dec 2027 for the key made on 18 Dec 2026).
--    SportsWeb staff see a warning bar in the editor from 30 days before; after renewing, they enter
--    the new expiry date in that bar and it goes away. Club logins never see it.
-- 2. When an AI call fails because the key was rejected (expired, deleted) or the Anthropic account
--    is out of credit, the AI function records it here, and the staff bar shows it at once in red.
--    The next AI call that works clears it.

begin;

create table if not exists public.ai_settings (
  id             boolean primary key default true check (id),   -- one row only
  key_expires_on date,
  problem        text check (problem in ('key_rejected', 'no_credit')),
  problem_at     timestamptz,
  updated_at     timestamptz not null default now()
);
insert into public.ai_settings (id, key_expires_on) values (true, date '2027-12-25')
  on conflict (id) do nothing;

alter table public.ai_settings enable row level security;
revoke all on public.ai_settings from anon, authenticated;

-- For the staff bar. Returns nothing at all to anyone who isn't SportsWeb staff.
create or replace function public.ai_key_status()
returns table (expires_on date, days_left integer, problem text, problem_at timestamptz)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.key_expires_on,
         (s.key_expires_on - (now() at time zone 'Australia/Melbourne')::date)::integer,
         s.problem,
         s.problem_at
    from public.ai_settings s
   where public.is_platform_staff();
$$;

-- Staff only: after renewing the key, record its new expiry date (also clears a key problem).
create or replace function public.ai_key_set_expiry(p_expires_on date)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_staff() then
    raise exception 'Only SportsWeb staff can change this.' using errcode = '42501';
  end if;
  if p_expires_on is null or p_expires_on <= current_date or p_expires_on > current_date + 800 then
    raise exception 'Use the expiry date shown in the Anthropic Console.' using errcode = '22023';
  end if;
  update public.ai_settings
     set key_expires_on = p_expires_on,
         problem = case when problem = 'key_rejected' then null else problem end,
         problem_at = case when problem = 'key_rejected' then null else problem_at end,
         updated_at = now()
   where id;
end;
$$;

-- Called by the AI functions with the caller's own sign-in. Only someone who claimed an AI call in
-- the last 10 minutes can report, so this can't be used to raise or hide alarms at will.
-- p_problem: 'key_rejected' or 'no_credit' after a failure; null after a call that worked.
create or replace function public.ai_key_report(p_problem text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_problem is not null and p_problem not in ('key_rejected', 'no_credit') then
    return;
  end if;
  if not exists (select 1 from public.ai_usage u
                  where u.user_id = auth.uid() and u.created_at > now() - interval '10 minutes') then
    return;
  end if;
  if p_problem is null then
    update public.ai_settings set problem = null, problem_at = null, updated_at = now()
     where id and problem is not null;
  else
    update public.ai_settings set problem = p_problem, problem_at = now(), updated_at = now()
     where id and (problem is distinct from p_problem or problem_at < now() - interval '1 hour');
  end if;
end;
$$;

revoke all on function public.ai_key_status() from public, anon;
revoke all on function public.ai_key_set_expiry(date) from public, anon;
revoke all on function public.ai_key_report(text) from public, anon;
grant execute on function public.ai_key_status() to authenticated;
grant execute on function public.ai_key_set_expiry(date) to authenticated;
grant execute on function public.ai_key_report(text) to authenticated;

commit;
