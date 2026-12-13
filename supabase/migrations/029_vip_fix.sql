-- 029: нормальная выдача/снятие VIP
-- 1) продление от текущей даты, а не «от сегодня»
-- 2) автоснятие по истечении срока
-- 3) атомарная активация кодов

create or replace function public.admin_grant_premium(p_uid uuid, p_days integer)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  base timestamptz;
  until_ts timestamptz;
  days integer := coalesce(p_days, 0);
begin
  if p_uid is null then raise exception 'E_NO_USER'; end if;
  if days <= 0 then raise exception 'E_DAYS_RANGE'; end if;
  if days > 36500 then days := 36500; end if;

  select greatest(coalesce(premium_until, now()), now()) into base
    from public.profiles where id = p_uid;
  if base is null then raise exception 'E_NO_USER'; end if;

  until_ts := base + (days || ' days')::interval;

  update public.profiles
     set premium = true,
         premium_until = until_ts
   where id = p_uid;

  return until_ts;
end;
$$;

revoke all on function public.admin_grant_premium(uuid, integer) from public;
revoke all on function public.admin_grant_premium(uuid, integer) from anon;
revoke all on function public.admin_grant_premium(uuid, integer) from authenticated;
grant execute on function public.admin_grant_premium(uuid, integer) to service_role;

create or replace function public.admin_revoke_premium(p_uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_uid is null then raise exception 'E_NO_USER'; end if;
  update public.profiles
     set premium = false,
         premium_until = null
   where id = p_uid;
end;
$$;

revoke all on function public.admin_revoke_premium(uuid) from public;
revoke all on function public.admin_revoke_premium(uuid) from anon;
revoke all on function public.admin_revoke_premium(uuid) from authenticated;
grant execute on function public.admin_revoke_premium(uuid) to service_role;

-- снятие истёкшего VIP (вызывается по cron)
create or replace function public.sync_premium_expired()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
begin
  update public.profiles
     set premium = false
   where premium = true
     and premium_until is not null
     and premium_until <= now();
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.sync_premium_expired() from public;
revoke all on function public.sync_premium_expired() from anon;
revoke all on function public.sync_premium_expired() from authenticated;
grant execute on function public.sync_premium_expired() to service_role;
