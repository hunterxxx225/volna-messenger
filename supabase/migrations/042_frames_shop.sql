-- 042: рамки продаются напрямую, много новых рамок и скорректированные цены
update public.market_items set price = 180, vip_only = false, active = true where code = 'frame_ocean';
update public.market_items set price = 300, vip_only = false, active = true where code = 'frame_neon';
update public.market_items set price = 500, vip_only = false, active = true where code = 'frame_gold';
update public.market_items set price = 950, vip_only = false, active = true where code = 'frame_fire';

insert into public.market_items(code, kind, price, vip_only, active) values
  ('frame_rose', 'frame', 120, false, true),
  ('frame_mint', 'frame', 220, false, true),
  ('frame_violet', 'frame', 380, false, true),
  ('frame_sun', 'frame', 650, false, true),
  ('frame_aurora', 'frame', 800, false, true),
  ('frame_emerald', 'frame', 1150, false, true),
  ('frame_galaxy', 'frame', 1400, false, true),
  ('frame_ruby', 'frame', 1700, false, true),
  ('frame_ice', 'frame', 2100, false, true),
  ('frame_royal', 'frame', 2700, false, true),
  ('frame_rainbow', 'frame', 3400, false, true),
  ('frame_phoenix', 'frame', 4500, false, true)
on conflict (code) do update set
  kind = 'frame', price = excluded.price, vip_only = false, active = true;

-- Прямая покупка рамки
create or replace function public.buy_frame(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  it record;
  bal integer;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into it from public.market_items
   where code = btrim(coalesce(p_code, '')) and kind = 'frame' and active;
  if it is null then raise exception 'E_NO_ITEM'; end if;
  if it.vip_only and not exists (
    select 1 from public.profiles
     where id = me and premium and (premium_until is null or premium_until > now())
  ) then raise exception 'E_VIP_ONLY'; end if;
  if exists (select 1 from public.purchases where user_id = me and item_id = it.id) then
    raise exception 'E_OWNED';
  end if;

  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < it.price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles
     set coins = coins - it.price, frame = it.code
   where id = me
  returning coins into bal;
  insert into public.purchases(user_id, item_id) values (me, it.id)
  on conflict (user_id, item_id) do nothing;

  return jsonb_build_object('code', it.code, 'price', it.price, 'coins', bal, 'frame', it.code);
end;
$$;
grant execute on function public.buy_frame(text) to authenticated;
