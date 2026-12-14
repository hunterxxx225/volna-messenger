-- 030: currency, gifts, market, user sticker packs, beta, push, reports upgrade

-- ---------- wallet ----------
alter table public.profiles add column if not exists coins integer not null default 0;
alter table public.profiles add column if not exists last_bonus timestamptz;
alter table public.profiles add column if not exists frame text;
alter table public.profiles add column if not exists beta boolean not null default false;
alter table public.profiles add column if not exists push_enabled boolean not null default true;

-- ---------- helper: admin check ----------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
     where id = auth.uid()
       and (badges like '%owner%' or badges like '%verified%')
  );
$$;

-- ---------- gifts catalog ----------
create table if not exists public.gifts (
  id bigserial primary key,
  code text not null unique,
  price integer not null check (price > 0),
  vip_only boolean not null default false,
  active boolean not null default true
);

insert into public.gifts(code, price, vip_only) values
  ('rose', 10, false),
  ('heart', 25, false),
  ('star', 60, false),
  ('crown', 150, true),
  ('rocket', 300, true),
  ('diamond', 1000, true)
on conflict (code) do nothing;

alter table public.gifts enable row level security;
drop policy if exists gifts_read on public.gifts;
create policy gifts_read on public.gifts for select to authenticated using (active);

create table if not exists public.gift_sends (
  id bigserial primary key,
  gift_id bigint not null references public.gifts(id) on delete cascade,
  from_id uuid not null references public.profiles(id) on delete cascade,
  to_id uuid not null references public.profiles(id) on delete cascade,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists gift_sends_to_idx on public.gift_sends(to_id, created_at desc);

alter table public.gift_sends enable row level security;
drop policy if exists gift_sends_read on public.gift_sends;
create policy gift_sends_read on public.gift_sends
  for select to authenticated using (from_id = auth.uid() or to_id = auth.uid());

-- ---------- market ----------
create table if not exists public.market_items (
  id bigserial primary key,
  code text not null unique,
  kind text not null check (kind in ('frame', 'gift', 'status')),
  price integer not null check (price > 0),
  vip_only boolean not null default false,
  active boolean not null default true
);

insert into public.market_items(code, kind, price, vip_only) values
  ('frame_gold', 'frame', 400, true),
  ('frame_neon', 'frame', 250, false),
  ('frame_fire', 'frame', 600, true),
  ('frame_ocean', 'frame', 200, false)
on conflict (code) do nothing;

alter table public.market_items enable row level security;
drop policy if exists market_read on public.market_items;
create policy market_read on public.market_items for select to authenticated using (active);

create table if not exists public.purchases (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  item_id bigint not null references public.market_items(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, item_id)
);

alter table public.purchases enable row level security;
drop policy if exists purchases_read on public.purchases;
create policy purchases_read on public.purchases
  for select to authenticated using (user_id = auth.uid());

-- ---------- sticker packs ----------
create table if not exists public.sticker_packs (
  id bigserial primary key,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  cover text,
  is_public boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists sticker_packs_owner_idx on public.sticker_packs(owner_id);

create table if not exists public.stickers (
  id bigserial primary key,
  pack_id bigint not null references public.sticker_packs(id) on delete cascade,
  url text not null,
  emoji text,
  pos integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists stickers_pack_idx on public.stickers(pack_id, pos);

alter table public.sticker_packs enable row level security;
alter table public.stickers enable row level security;

drop policy if exists sticker_packs_read on public.sticker_packs;
create policy sticker_packs_read on public.sticker_packs
  for select to authenticated using (is_public or owner_id = auth.uid());

drop policy if exists stickers_read on public.stickers;
create policy stickers_read on public.stickers
  for select to authenticated using (
    exists (select 1 from public.sticker_packs p
             where p.id = pack_id and (p.is_public or p.owner_id = auth.uid()))
  );

-- ---------- beta ----------
create table if not exists public.beta_requests (
  id bigserial primary key,
  user_id uuid references public.profiles(id) on delete set null,
  contact text not null default '',
  about text not null default '',
  status text not null default 'new' check (status in ('new', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);
alter table public.beta_requests enable row level security;
drop policy if exists beta_insert on public.beta_requests;
create policy beta_insert on public.beta_requests
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists beta_read on public.beta_requests;
create policy beta_read on public.beta_requests
  for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- ---------- push subscriptions ----------
create table if not exists public.push_subs (
  id bigserial primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  ua text,
  created_at timestamptz not null default now(),
  last_ok timestamptz
);
create index if not exists push_subs_user_idx on public.push_subs(user_id);

alter table public.push_subs enable row level security;
drop policy if exists push_subs_own on public.push_subs;
create policy push_subs_own on public.push_subs
  for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- reports upgrade ----------
alter table public.reports add column if not exists kind text not null default 'message';
alter table public.reports add column if not exists target_user uuid references public.profiles(id) on delete set null;
alter table public.reports add column if not exists contact text;
alter table public.reports add column if not exists meta jsonb;

alter table public.reports drop constraint if exists reports_kind_check;
alter table public.reports add constraint reports_kind_check
  check (kind in ('message', 'user', 'bug', 'other'));

drop policy if exists reports_insert on public.reports;
create policy reports_insert on public.reports
  for insert to authenticated with check (reporter_id = auth.uid());

-- ---------- wallet ops ----------
create or replace function public.claim_daily()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  last_ts timestamptz;
  bonus integer := 50;
begin
  select last_bonus into last_ts from public.profiles where id = auth.uid() for update;
  if last_ts is not null and last_ts > now() - interval '20 hours' then
    raise exception 'E_ALREADY_CLAIMED';
  end if;
  update public.profiles
     set coins = coins + bonus, last_bonus = now()
   where id = auth.uid();
  return bonus;
end;
$$;

create or replace function public.send_gift(p_gift bigint, p_to uuid, p_note text default null)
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
begin
  if me is null or p_to is null then raise exception 'E_BAD_TARGET'; end if;
  if me = p_to then raise exception 'E_SELF_GIFT'; end if;

  select * into g from public.gifts where id = p_gift and active;
  if g is null then raise exception 'E_NO_GIFT'; end if;

  if g.vip_only and not exists (
    select 1 from public.profiles
     where id = me and premium and (premium_until is null or premium_until > now())
  ) then
    raise exception 'E_VIP_ONLY';
  end if;

  select coins into bal from public.profiles where id = me for update;
  price := g.price;
  if bal is null or bal < price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - price where id = me;
  insert into public.gift_sends(gift_id, from_id, to_id, note)
  values (p_gift, me, p_to, nullif(btrim(coalesce(p_note, '')), ''));
  return bal - price;
end;
$$;

create or replace function public.buy_market_item(p_item bigint)
returns text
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
  select * into it from public.market_items where id = p_item and active;
  if it is null then raise exception 'E_NO_ITEM'; end if;

  if it.vip_only and not exists (
    select 1 from public.profiles
     where id = me and premium and (premium_until is null or premium_until > now())
  ) then
    raise exception 'E_VIP_ONLY';
  end if;

  if exists (select 1 from public.purchases where user_id = me and item_id = p_item) then
    raise exception 'E_OWNED';
  end if;

  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < it.price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - it.price where id = me;
  insert into public.purchases(user_id, item_id) values (me, p_item);
  if it.kind = 'frame' then
    update public.profiles set frame = it.code where id = me;
  end if;
  return it.code;
end;
$$;

create or replace function public.grant_coins(p_uid uuid, p_amount integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  bal integer;
begin
  if p_uid is null then raise exception 'E_NO_USER'; end if;
  update public.profiles
     set coins = greatest(0, coins + coalesce(p_amount, 0))
   where id = p_uid
  returning coins into bal;
  return bal;
end;
$$;

revoke all on function public.grant_coins(uuid, integer) from public, anon, authenticated;
grant execute on function public.grant_coins(uuid, integer) to service_role;

create or replace function public.remove_frame()
returns void
language sql
security definer
set search_path = public
as $$
  update public.profiles set frame = null where id = auth.uid();
$$;

-- ---------- stickers ----------
create or replace function public.create_sticker_pack(p_title text, p_public boolean default false)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  pid bigint;
  t text := btrim(coalesce(p_title, ''));
begin
  if auth.uid() is null then raise exception 'E_NO_USER'; end if;
  if length(t) < 1 or length(t) > 40 then raise exception 'E_TITLE_LEN'; end if;
  if (select count(*) from public.sticker_packs where owner_id = auth.uid()) >= 20 then
    raise exception 'E_TOO_MANY_PACKS';
  end if;
  insert into public.sticker_packs(owner_id, title, is_public)
  values (auth.uid(), t, coalesce(p_public, false))
  returning id into pid;
  return pid;
end;
$$;

create or replace function public.add_sticker(p_pack bigint, p_url text, p_emoji text default null)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  sid bigint;
  n integer;
begin
  if auth.uid() is null then raise exception 'E_NO_USER'; end if;
  if not exists (select 1 from public.sticker_packs where id = p_pack and owner_id = auth.uid()) then
    raise exception 'E_NOT_OWNER';
  end if;
  if p_url is null or length(p_url) < 8 then raise exception 'E_NO_URL'; end if;
  select count(*) into n from public.stickers where pack_id = p_pack;
  if n >= 40 then raise exception 'E_PACK_FULL'; end if;
  insert into public.stickers(pack_id, url, emoji, pos)
  values (p_pack, p_url, left(coalesce(p_emoji, ''), 8), n)
  returning id into sid;
  return sid;
end;
$$;

-- ---------- beta ----------
create or replace function public.apply_beta(p_contact text, p_about text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'E_NO_USER'; end if;
  if exists (select 1 from public.beta_requests where user_id = auth.uid() and status = 'new') then
    raise exception 'E_ALREADY';
  end if;
  insert into public.beta_requests(user_id, contact, about)
  values (auth.uid(), left(coalesce(p_contact, ''), 120), left(coalesce(p_about, ''), 500));
end;
$$;
