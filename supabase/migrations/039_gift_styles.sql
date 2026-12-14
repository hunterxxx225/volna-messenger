-- 039: стили подарков с редкостью, анимациями и улучшением стиля
create table if not exists public.gift_styles (
  code text primary key,
  name text not null,
  rarity integer not null check (rarity between 1 and 5),
  rarity_name text not null,
  multiplier numeric(6,2) not null check (multiplier >= 1),
  animation text not null default 'classic',
  sort integer not null default 0,
  active boolean not null default true
);

insert into public.gift_styles(code, name, rarity, rarity_name, multiplier, animation, sort) values
  ('classic', 'Классический', 1, 'Обычная', 1.00, 'classic', 1),
  ('neon', 'Неон', 2, 'Необычная', 1.50, 'neon', 2),
  ('gold', 'Золото', 3, 'Редкая', 2.50, 'gold', 3),
  ('ice', 'Лёд', 4, 'Эпическая', 4.00, 'ice', 4),
  ('legend', 'Легенда', 5, 'Легендарная', 7.00, 'legend', 5)
on conflict (code) do update set
  name = excluded.name, rarity = excluded.rarity, rarity_name = excluded.rarity_name,
  multiplier = excluded.multiplier, animation = excluded.animation, sort = excluded.sort;

alter table public.gift_styles enable row level security;
drop policy if exists gift_styles_read on public.gift_styles;
create policy gift_styles_read on public.gift_styles
  for select to authenticated using (active);

alter table public.gift_sends add column if not exists style text not null default 'classic';

create or replace function public.gift_style_mult(p_style text)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select multiplier from public.gift_styles
      where code = coalesce(nullif(btrim(p_style), ''), 'classic') and active),
    1.0
  );
$$;

create or replace function public.gift_price_with_style(p_gift bigint, p_style text default 'classic')
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select ceil(g.price * public.gift_style_mult(p_style))::int
    from public.gifts g where g.id = p_gift;
$$;

create or replace function public.gift_style_exists(p_style text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.gift_styles
                 where code = coalesce(nullif(btrim(p_style), ''), 'classic') and active);
$$;

-- Подарить подарок с выбранным стилем
drop function if exists public.send_gift(bigint, uuid, text);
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
  if not public.gift_style_exists(st) then raise exception 'E_NO_STYLE'; end if;

  select * into g from public.gifts where id = p_gift and active;
  if g is null then raise exception 'E_NO_GIFT'; end if;

  if g.vip_only and not exists (
    select 1 from public.profiles
     where id = me and premium and (premium_until is null or premium_until > now())
  ) then
    raise exception 'E_VIP_ONLY';
  end if;

  select coins into bal from public.profiles where id = me for update;
  price := ceil(g.price * public.gift_style_mult(st))::int;
  if bal is null or bal < price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - price where id = me;
  insert into public.gift_sends(gift_id, from_id, to_id, note, style)
  values (p_gift, me, p_to, nullif(btrim(coalesce(p_note, '')), ''), st);
  return bal - price;
end;
$$;

-- Купить подарок себе в выбранном стиле
drop function if exists public.buy_gift(bigint);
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
  if not public.gift_style_exists(st) then raise exception 'E_NO_STYLE'; end if;
  select * into g from public.gifts where id = p_gift and active;
  if g is null then raise exception 'E_NO_GIFT'; end if;
  if g.vip_only and not exists (
    select 1 from public.profiles where id = me and premium
      and (premium_until is null or premium_until > now())
  ) then raise exception 'E_VIP_ONLY'; end if;

  select coins into bal from public.profiles where id = me for update;
  price := ceil(g.price * public.gift_style_mult(st))::int;
  if bal is null or bal < price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - price where id = me;
  insert into public.gift_sends(gift_id, from_id, to_id, style) values (p_gift, null, me, st);
  return bal - price;
end;
$$;

-- Обмен подарка в монеты по цене подарка с учётом стиля
create or replace function public.exchange_gift(p_gift_send bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  gs record;
  g record;
  bal integer;
  price integer;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into gs from public.gift_sends where id = p_gift_send for update;
  if gs is null or gs.to_id is distinct from me then raise exception 'E_NOT_OWNER'; end if;
  if exists (select 1 from public.market_listings
              where gift_send_id = p_gift_send and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;
  select * into g from public.gifts where id = gs.gift_id;
  if g is null then raise exception 'E_NO_GIFT'; end if;

  price := ceil(g.price * public.gift_style_mult(gs.style))::int;
  update public.profiles set coins = coins + price where id = me returning coins into bal;
  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (p_gift_send, me, me, 'exchange', price);
  delete from public.gift_sends where id = p_gift_send;
  return bal;
end;
$$;

-- Улучшение подарка до более ценного подарка (стиль сохраняется)
create or replace function public.upgrade_gift(p_gift_send bigint, p_to bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  gs record;
  cur record;
  tgt record;
  mult numeric;
  cur_price integer;
  tgt_price integer;
  diff integer;
  bal integer;
  v_serial bigint;
  bonus_frame text;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into gs from public.gift_sends where id = p_gift_send for update;
  if gs is null or gs.to_id is distinct from me then raise exception 'E_NOT_OWNER'; end if;
  if exists (select 1 from public.market_listings
              where gift_send_id = p_gift_send and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;

  select * into cur from public.gifts where id = gs.gift_id;
  select * into tgt from public.gifts where id = p_to and active;
  if cur is null or tgt is null then raise exception 'E_NO_GIFT'; end if;
  if tgt.price <= cur.price then raise exception 'E_NOT_UPGRADE'; end if;

  if tgt.vip_only and not exists (
    select 1 from public.profiles
     where id = me and premium and (premium_until is null or premium_until > now())
  ) then
    raise exception 'E_VIP_ONLY';
  end if;

  mult := public.gift_style_mult(gs.style);
  cur_price := ceil(cur.price * mult)::int;
  tgt_price := ceil(tgt.price * mult)::int;
  diff := tgt_price - cur_price;
  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < diff then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - diff where id = me returning coins into bal;
  v_serial := public.next_gift_serial(tgt.id);
  update public.gift_sends
     set gift_id = tgt.id, serial = v_serial,
         upgraded_from = cur.code || ':' || coalesce(gs.style, 'classic')
   where id = gs.id;

  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (gs.id, me, me, 'upgrade', diff);

  bonus_frame := case tgt.code
    when 'crown' then 'frame_neon'
    when 'rocket' then 'frame_ocean'
    when 'diamond' then 'frame_gold'
    when 'phoenix' then 'frame_fire'
    else null end;
  if bonus_frame is not null then
    insert into public.purchases(user_id, item_id)
    select me, mi.id from public.market_items mi
     where mi.code = bonus_frame and mi.kind = 'frame' and mi.active
    on conflict (user_id, item_id) do nothing;
  end if;

  return jsonb_build_object(
    'coins', bal,
    'gift_send_id', gs.id,
    'gift_id', tgt.id,
    'code', tgt.code,
    'style', coalesce(gs.style, 'classic'),
    'serial', v_serial,
    'spent', diff,
    'bonus_frame', bonus_frame
  );
end;
$$;

-- Улучшение стиля того же подарка (более редкий стиль)
create or replace function public.upgrade_gift_style(p_gift_send bigint, p_style text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  gs record;
  g record;
  cur_style record;
  tgt_style record;
  cur_price integer;
  tgt_price integer;
  diff integer;
  bal integer;
  st text := coalesce(nullif(btrim(p_style), ''), '');
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  if st = '' or not public.gift_style_exists(st) then raise exception 'E_NO_STYLE'; end if;

  select * into gs from public.gift_sends where id = p_gift_send for update;
  if gs is null or gs.to_id is distinct from me then raise exception 'E_NOT_OWNER'; end if;
  if exists (select 1 from public.market_listings
              where gift_send_id = p_gift_send and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;

  select * into g from public.gifts where id = gs.gift_id;
  if g is null then raise exception 'E_NO_GIFT'; end if;
  select * into cur_style from public.gift_styles where code = coalesce(gs.style, 'classic');
  select * into tgt_style from public.gift_styles where code = st and active;
  if cur_style is null then cur_style := (select * from public.gift_styles where code = 'classic'); end if;
  if tgt_style.rarity <= cur_style.rarity or tgt_style.multiplier <= cur_style.multiplier then
    raise exception 'E_NOT_UPGRADE';
  end if;

  cur_price := ceil(g.price * cur_style.multiplier)::int;
  tgt_price := ceil(g.price * tgt_style.multiplier)::int;
  diff := tgt_price - cur_price;
  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < diff then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - diff where id = me returning coins into bal;
  update public.gift_sends
     set style = st,
         upgraded_from = g.code || ':' || coalesce(gs.style, 'classic')
   where id = gs.id;

  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (gs.id, me, me, 'upgrade_style', diff);

  return jsonb_build_object(
    'coins', bal,
    'gift_send_id', gs.id,
    'gift_id', g.id,
    'code', g.code,
    'style', st,
    'style_name', tgt_style.name,
    'rarity', tgt_style.rarity,
    'rarity_name', tgt_style.rarity_name,
    'serial', gs.serial,
    'spent', diff
  );
end;
$$;

grant execute on function public.gift_style_mult(text) to authenticated;
grant execute on function public.gift_price_with_style(bigint, text) to authenticated;
grant execute on function public.gift_style_exists(text) to authenticated;
grant execute on function public.send_gift(bigint, uuid, text, text) to authenticated;
grant execute on function public.buy_gift(bigint, text) to authenticated;
grant execute on function public.exchange_gift(bigint) to authenticated;
grant execute on function public.upgrade_gift(bigint, bigint) to authenticated;
grant execute on function public.upgrade_gift_style(bigint, text) to authenticated;
