-- 037: рынок v2 — обобщённые лоты (подарки и рамки), смена цены, публичная заявка на бету
alter table public.market_listings alter column gift_send_id drop not null;
alter table public.market_listings add column if not exists kind text not null default 'gift';
alter table public.market_listings add column if not exists frame_code text;
alter table public.market_listings add column if not exists title text;
alter table public.market_listings add column if not exists updated_at timestamptz not null default now();

alter table public.market_listings drop constraint if exists market_listings_kind_check;
alter table public.market_listings add constraint market_listings_kind_check check (kind in ('gift', 'frame'));

alter table public.market_listings drop constraint if exists market_listings_gift_send_id_key;
create unique index if not exists market_listings_active_gift_uq
  on public.market_listings(gift_send_id) where status = 'active' and gift_send_id is not null;
create unique index if not exists market_listings_active_frame_uq
  on public.market_listings(seller_id, frame_code) where status = 'active' and frame_code is not null;

-- Продажа подарка: можно выставлять повторно после снятия
create or replace function public.list_gift(p_gift_send bigint, p_price integer)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
  lid bigint;
  price integer := coalesce(p_price, 0);
  gcode text;
begin
  if auth.uid() is null then raise exception 'E_NO_USER'; end if;
  if price < 1 or price > 1000000 then raise exception 'E_PRICE_RANGE'; end if;

  select * into g from public.gift_sends where id = p_gift_send for update;
  if g is null or g.to_id <> auth.uid() then raise exception 'E_NOT_OWNER'; end if;

  if exists (select 1 from public.market_listings
              where gift_send_id = p_gift_send and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;
  select code into gcode from public.gifts where id = g.gift_id;

  insert into public.market_listings(seller_id, gift_send_id, price, kind, title)
  values (auth.uid(), p_gift_send, price, 'gift', coalesce(gcode, 'gift'))
  returning id into lid;
  return lid;
end;
$$;

-- Продажа рамки из инвентаря
create or replace function public.list_frame(p_frame text, p_price integer)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  it record;
  lid bigint;
  price integer := coalesce(p_price, 0);
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  if price < 1 or price > 1000000 then raise exception 'E_PRICE_RANGE'; end if;
  select mi.* into it from public.purchases pu
    join public.market_items mi on mi.id = pu.item_id
   where pu.user_id = me and mi.kind = 'frame' and mi.code = p_frame;
  if it is null then raise exception 'E_NOT_OWNED'; end if;
  if exists (select 1 from public.market_listings
              where seller_id = me and kind = 'frame' and frame_code = p_frame and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;
  insert into public.market_listings(seller_id, gift_send_id, price, kind, frame_code, title)
  values (me, null, price, 'frame', p_frame, p_frame)
  returning id into lid;
  return lid;
end;
$$;

create or replace function public.update_listing(p_listing bigint, p_price integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_price integer := coalesce(p_price, 0);
begin
  if auth.uid() is null then raise exception 'E_NO_USER'; end if;
  if v_price < 1 or v_price > 1000000 then raise exception 'E_PRICE_RANGE'; end if;
  update public.market_listings
     set price = v_price, updated_at = now()
   where id = p_listing and seller_id = auth.uid() and status = 'active';
  if not found then raise exception 'E_NOT_LISTING'; end if;
end;
$$;

-- Покупка лота: подарок или рамка
create or replace function public.buy_listing(p_listing bigint)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  l record;
  buyer uuid := auth.uid();
  bal integer;
  code text;
  it record;
begin
  if buyer is null then raise exception 'E_NO_USER'; end if;
  select * into l from public.market_listings where id = p_listing for update;
  if l is null or l.status <> 'active' then raise exception 'E_NOT_LISTING'; end if;
  if l.seller_id = buyer then raise exception 'E_SELF_BUY'; end if;

  select coins into bal from public.profiles where id = buyer for update;
  if bal is null or bal < l.price then raise exception 'E_NO_MONEY'; end if;

  if l.kind = 'frame' then
    select mi.* into it from public.market_items mi where mi.code = l.frame_code and mi.kind = 'frame';
    if it is null then raise exception 'E_NO_ITEM'; end if;
    if exists (select 1 from public.purchases where user_id = buyer and item_id = it.id) then
      raise exception 'E_OWNED';
    end if;
    if not exists (select 1 from public.purchases where user_id = l.seller_id and item_id = it.id) then
      raise exception 'E_NOT_OWNER';
    end if;
    update public.profiles set coins = coins - l.price where id = buyer;
    update public.profiles set coins = coins + l.price where id = l.seller_id;
    delete from public.purchases where user_id = l.seller_id and item_id = it.id;
    insert into public.purchases(user_id, item_id) values (buyer, it.id)
    on conflict (user_id, item_id) do nothing;
    update public.profiles set frame = null where id = l.seller_id and frame = l.frame_code;
    update public.profiles set frame = l.frame_code where id = buyer;
    update public.market_listings set status = 'sold', buyer_id = buyer, sold_at = now() where id = p_listing;
    insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
    values (null, l.seller_id, buyer, 'market_frame', l.price);
    return l.frame_code;
  end if;

  -- подарок
  update public.profiles set coins = coins - l.price where id = buyer;
  update public.profiles set coins = coins + l.price where id = l.seller_id;
  update public.market_listings set status = 'sold', buyer_id = buyer, sold_at = now() where id = p_listing;
  update public.gift_sends set to_id = buyer where id = l.gift_send_id;
  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (l.gift_send_id, l.seller_id, buyer, 'market', l.price);
  select g.code into code
    from public.gift_sends s join public.gifts g on g.id = s.gift_id
   where s.id = l.gift_send_id;
  return coalesce(code, 'gift');
end;
$$;

-- После продажи подарок можно снова выставить (частичный уникальный индекс уже есть)
grant execute on function public.list_gift(bigint, integer) to authenticated;
grant execute on function public.list_frame(text, integer) to authenticated;
grant execute on function public.update_listing(bigint, integer) to authenticated;
grant execute on function public.buy_listing(bigint) to authenticated;

-- Публичная заявка на бету с сайта (без входа)
drop policy if exists beta_insert_public on public.beta_requests;
create policy beta_insert_public on public.beta_requests
  for insert to anon, authenticated
  with check (user_id is null and status = 'new');
grant insert on public.beta_requests to anon;
grant usage, select on sequence public.beta_requests_id_seq to anon;
