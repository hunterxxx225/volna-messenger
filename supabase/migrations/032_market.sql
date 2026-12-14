-- 032: рынок подарков (продажа/покупка/передача) и админ-выдача

alter table public.gift_sends alter column from_id drop not null;

create table if not exists public.market_listings (
  id bigserial primary key,
  seller_id uuid not null references public.profiles(id) on delete cascade,
  gift_send_id bigint not null unique references public.gift_sends(id) on delete cascade,
  price integer not null check (price between 1 and 1000000),
  status text not null default 'active' check (status in ('active', 'sold', 'cancelled')),
  buyer_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  sold_at timestamptz
);
create index if not exists market_listings_status_idx on public.market_listings(status, created_at desc);
create index if not exists market_listings_seller_idx on public.market_listings(seller_id);

alter table public.market_listings enable row level security;
drop policy if exists market_listings_read on public.market_listings;
create policy market_listings_read on public.market_listings
  for select to authenticated
  using (status = 'active' or seller_id = auth.uid() or buyer_id = auth.uid());

create table if not exists public.gift_log (
  id bigserial primary key,
  gift_send_id bigint references public.gift_sends(id) on delete set null,
  from_id uuid references public.profiles(id) on delete set null,
  to_id uuid references public.profiles(id) on delete set null,
  kind text not null,
  amount integer,
  created_at timestamptz not null default now()
);
alter table public.gift_log enable row level security;
drop policy if exists gift_log_read on public.gift_log;
create policy gift_log_read on public.gift_log
  for select to authenticated using (from_id = auth.uid() or to_id = auth.uid());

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
begin
  if auth.uid() is null then raise exception 'E_NO_USER'; end if;
  if price < 1 or price > 1000000 then raise exception 'E_PRICE_RANGE'; end if;

  select * into g from public.gift_sends where id = p_gift_send for update;
  if g is null or g.to_id <> auth.uid() then raise exception 'E_NOT_OWNER'; end if;

  if exists (select 1 from public.market_listings
              where gift_send_id = p_gift_send and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;

  insert into public.market_listings(seller_id, gift_send_id, price)
  values (auth.uid(), p_gift_send, price)
  returning id into lid;

  return lid;
end;
$$;

create or replace function public.cancel_listing(p_listing bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.market_listings
     set status = 'cancelled'
   where id = p_listing and seller_id = auth.uid() and status = 'active';
  if not found then raise exception 'E_NOT_LISTING'; end if;
end;
$$;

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
  seller_bal integer;
  code text;
begin
  if buyer is null then raise exception 'E_NO_USER'; end if;

  select * into l from public.market_listings where id = p_listing for update;
  if l is null or l.status <> 'active' then raise exception 'E_NOT_LISTING'; end if;
  if l.seller_id = buyer then raise exception 'E_SELF_BUY'; end if;

  select coins into bal from public.profiles where id = buyer for update;
  if bal is null or bal < l.price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - l.price where id = buyer;
  update public.profiles set coins = coins + l.price where id = l.seller_id;

  update public.market_listings
     set status = 'sold', buyer_id = buyer, sold_at = now()
   where id = p_listing;

  update public.gift_sends set to_id = buyer where id = l.gift_send_id;

  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (l.gift_send_id, l.seller_id, buyer, 'market', l.price);

  select g.code into code
    from public.gift_sends s join public.gifts g on g.id = s.gift_id
   where s.id = l.gift_send_id;

  return coalesce(code, 'gift');
end;
$$;

create or replace function public.transfer_gift(p_gift_send bigint, p_to uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  g record;
begin
  if auth.uid() is null or p_to is null then raise exception 'E_NO_USER'; end if;
  if p_to = auth.uid() then raise exception 'E_SELF_GIFT'; end if;

  select * into g from public.gift_sends where id = p_gift_send for update;
  if g is null or g.to_id <> auth.uid() then raise exception 'E_NOT_OWNER'; end if;

  if exists (select 1 from public.market_listings
              where gift_send_id = p_gift_send and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;

  update public.gift_sends set to_id = p_to where id = p_gift_send;
  insert into public.gift_log(gift_send_id, from_id, to_id, kind)
  values (p_gift_send, auth.uid(), p_to, 'transfer');
end;
$$;

create or replace function public.admin_grant_gift(p_uid uuid, p_code text, p_from uuid default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  gid bigint;
  sid bigint;
begin
  if p_uid is null then raise exception 'E_NO_USER'; end if;
  select id into gid from public.gifts where code = lower(btrim(coalesce(p_code, ''))) and active;
  if gid is null then raise exception 'E_NO_GIFT'; end if;

  insert into public.gift_sends(gift_id, from_id, to_id)
  values (gid, p_from, p_uid)
  returning id into sid;

  insert into public.gift_log(gift_send_id, from_id, to_id, kind)
  values (sid, p_from, p_uid, 'admin');

  return sid;
end;
$$;

revoke all on function public.admin_grant_gift(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.admin_grant_gift(uuid, text, uuid) to service_role;

grant execute on function public.list_gift(bigint, integer) to authenticated;
grant execute on function public.cancel_listing(bigint) to authenticated;
grant execute on function public.buy_listing(bigint) to authenticated;
grant execute on function public.transfer_gift(bigint, uuid) to authenticated;
