-- 049: ежедневный бонус монетами только для VIP

create or replace function public.claim_daily()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  last_ts timestamptz;
  streak integer := 0;
  bonus integer;
  rewards integer[] := array[50, 75, 100, 150, 200, 300, 500];
  v_premium boolean;
  v_until timestamptz;
begin
  if uid is null then raise exception 'E_NO_USER'; end if;

  select coalesce(premium, false), premium_until into v_premium, v_until
    from public.profiles where id = uid for update;
  if not found then raise exception 'E_NO_USER'; end if;
  if not (v_premium and (v_until is null or v_until > now())) then
    raise exception 'E_VIP_BONUS';
  end if;

  select last_bonus, coalesce(bonus_streak, 0) into last_ts, streak
    from public.profiles where id = uid for update;
  if last_ts is not null and last_ts > now() - interval '20 hours' then
    raise exception 'E_ALREADY_CLAIMED';
  end if;
  if last_ts is not null and last_ts > now() - interval '44 hours' then
    streak := (streak % 7) + 1;
  else
    streak := 1;
  end if;
  bonus := rewards[streak];
  update public.profiles
     set coins = coins + bonus, last_bonus = now(), bonus_streak = streak
   where id = uid;
  return bonus;
end;
$$;
grant execute on function public.claim_daily() to authenticated;
