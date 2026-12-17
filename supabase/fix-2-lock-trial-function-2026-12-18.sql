-- FIX 2 of 2 (drafted 18 Dec 2026, NOT applied). Stop anyone granting a club free access.
--
-- Found 18 Dec (read-only audit, docs/team-lineups-commercial-audit.md #2): start_lineup_trial(p_club, p_days)
-- is SECURITY DEFINER and executable by anon + authenticated via /rest/v1/rpc/start_lineup_trial. It only
-- refuses when a subscription row exists, and p_days has no upper bound. So the public key could give any
-- club without a subscription row a 'trialing' row lasting centuries -> club_is_entitled() true -> every
-- entitlement-gated write policy opens for that club.
--
-- Nothing legitimate calls it with a user key (checked 18 Dec): not this app (src/), not SportsWeb One
-- develop, not the landing site. Trials for real buyers come from Stripe (the webhook, service role).
--
-- After this file:
--   1. Only service_role (and the SQL editor) can run it.
--   2. p_days must be 1..30. Out of range is an ERROR, not a silent clamp, so a mistake is seen.
--      (Note the mismatch to settle separately: Stripe Checkout gives 7 days, this defaults to 14.)
--   3. club_entitlement() is left callable by signed-in users: the editor uses it to explain a refused save
--      (src/lib/source.ts). Its anon access and club_is_entitled() are minor and left for the
--      club_members job.
--
-- Paste in the AFL Team Line-Ups project (wnxaydyhzwwrdwdmimab) SQL Editor. Safe to run twice. Pure ASCII.

-- 0. BEFORE (read only): was it ever abused? On 18 Dec there were 0 'trialing' rows (7 rows, all 'active').
--    Any row here that you did not create is a trial someone started with the public key.
select s.club_id, c.name, s.status, s.trial_ends_at, s.created_at
  from public.lineup_subscriptions s left join public.clubs c on c.id = s.club_id
 where s.status = 'trialing' or s.trial_ends_at > now() + interval '31 days'
 order by s.created_at;

begin;

create or replace function public.start_lineup_trial(p_club uuid, p_days integer default 14)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_ends timestamptz;
begin
  if p_days is null or p_days < 1 or p_days > 30 then
    raise exception 'Trial length must be 1 to 30 days (got %).', p_days using errcode = '22023';
  end if;
  if not exists (select 1 from public.clubs where id = p_club) then
    raise exception 'No such club.' using errcode = '22023';
  end if;
  if exists (select 1 from public.lineup_subscriptions where club_id = p_club) then
    raise exception 'This club already has a subscription or trial.';
  end if;
  v_ends := now() + make_interval(days => p_days);
  insert into public.lineup_subscriptions (club_id, status, trial_ends_at)
  values (p_club, 'trialing', v_ends);
  return v_ends;
end
$$;

-- create or replace keeps old grants, so revoke explicitly every time.
revoke all on function public.start_lineup_trial(uuid, integer) from public, anon, authenticated;
grant execute on function public.start_lineup_trial(uuid, integer) to service_role;

-- Post-check inside the transaction: roll back if anon or authenticated can still run it.
do $$
begin
  if has_function_privilege('anon', 'public.start_lineup_trial(uuid, integer)', 'execute')
     or has_function_privilege('authenticated', 'public.start_lineup_trial(uuid, integer)', 'execute') then
    raise exception 'ROLLED BACK: start_lineup_trial is still executable by anon/authenticated.';
  end if;
  if not has_function_privilege('service_role', 'public.start_lineup_trial(uuid, integer)', 'execute') then
    raise exception 'ROLLED BACK: service_role lost execute.';
  end if;
end $$;

commit;

-- AFTER (read only). Want: anon false, authenticated false, service_role true.
select has_function_privilege('anon',          'public.start_lineup_trial(uuid, integer)', 'execute') as anon,
       has_function_privilege('authenticated', 'public.start_lineup_trial(uuid, integer)', 'execute') as authenticated,
       has_function_privilege('service_role',  'public.start_lineup_trial(uuid, integer)', 'execute') as service_role;

-- Optional proof from outside (should return 401/403, not a date):
--   curl -s -X POST "$SUPABASE_URL/rest/v1/rpc/start_lineup_trial" \
--     -H "apikey: $ANON_KEY" -H "Content-Type: application/json" \
--     -d '{"p_club":"00000000-0000-0000-0000-000000000000","p_days":1}'

-- ROLLBACK (restores the old, open behaviour - only if something legitimate turns out to need it):
--   grant execute on function public.start_lineup_trial(uuid, integer) to anon, authenticated;
