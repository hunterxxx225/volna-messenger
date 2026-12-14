-- 041: прямую покупку/отправку не-классических стилей убираем — только рынок и колесо
create or replace function public.send_gift(p_gift bigint, p_to uuid, p_note text default null, p_style text default 'classic')
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  g record;
  price integer;
  bal integer;
  st text := coalesce(nullif(btrim(p_style), ''), 'classic');
begin
  if me is null or p_to is null then raise exception 'E_BAD_TARGET'; end if;
  if me = p_to then raise exception 'E_SELF_GIFT'; end if;
  if st <> 'classic' then raise exception 'E_STYLE_MARKET'; end if;

  select * into g from public.gifts where id = p_gift and active;
  if g is null then raise exception 'E_NO_GIFT'; end if;
  if g.vip_only and not exists (
    select 1 from public.profiles
     where id = me and premium and (premium_until is null or premium_until > now())
  ) then raise exception 'E_VIP_ONLY'; end if;

  select coins into bal from public.profiles where id = me for update;
  price := g.price;
  if bal is null or bal < price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - price where id = me;
  insert into public.gift_sends(gift_id, from_id, to_id, note, style)
  values (p_gift, me, p_to, nullif(btrim(coalesce(p_note, '')), ''), 'classic');
  return bal - price;
end;
$$;

create or replace function public.buy_gift(p_gift bigint, p_style text default 'classic')
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  g record;
  bal integer;
  price integer;
  st text := coalesce(nullif(btrim(p_style), ''), 'classic');
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  if st <> 'classic' then raise exception 'E_STYLE_MARKET'; end if;
  select * into g from public.gifts where id = p_gift and active;
  if g is null then raise exception 'E_NO_GIFT'; end if;
  if g.vip_only and not exists (
    select 1 from public.profiles where id = me and premium
      and (premium_until is null or premium_until > now())
  ) then raise exception 'E_VIP_ONLY'; end if;

  select coins into bal from public.profiles where id = me for update;
  price := g.price;
  if bal is null or bal < price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - price where id = me;
  insert into public.gift_sends(gift_id, from_id, to_id, style) values (p_gift, null, me, 'classic');
  return bal - price;
end;
$$;

-- Прямое платное улучшение стиля без колеса отключено
create or replace function public.upgrade_gift_style(p_gift_send bigint, p_style text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'E_STYLE_MARKET';
end;
$$;

grant execute on function public.send_gift(bigint, uuid, text, text) to authenticated;
grant execute on function public.buy_gift(bigint, text) to authenticated;
grant execute on function public.upgrade_gift_style(bigint, text) to authenticated;
