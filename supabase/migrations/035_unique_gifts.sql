-- 035: уникальные подарки (серийники, обмен, улучшение), рамки и профиль
-- Подарки: редкость, описание, эмодзи, цепочка улучшения
alter table public.gifts add column if not exists tier integer not null default 0;
alter table public.gifts add column if not exists description text not null default '';
alter table public.gifts add column if not exists emoji text not null default '🎁';
alter table public.gifts add column if not exists upgrade_to text;

insert into public.gifts(code, price, vip_only, tier, description, emoji) values
  ('rose', 10, false, 1, 'Первая ступень коллекции', '🌹'),
  ('heart', 25, false, 2, 'Тёплый знак внимания', '❤️'),
  ('star', 60, false, 3, 'Сияет в профиле', '⭐'),
  ('crown', 150, true, 4, 'Королевский подарок', '👑'),
  ('rocket', 300, true, 5, 'Стремительный взлёт', '🚀'),
  ('diamond', 1000, true, 6, 'Редкий алмаз коллекции', '💎'),
  ('phoenix', 2500, true, 7, 'Уникальный подарок: Феникс', '🔥'),
  ('galaxy', 5000, true, 8, 'Максимальная ступень: Галактика', '🌌')
on conflict (code) do update set
  price = excluded.price,
  vip_only = excluded.vip_only,
  tier = excluded.tier,
  description = excluded.description,
  emoji = excluded.emoji;

update public.gifts set upgrade_to = case code
  when 'rose' then 'heart'
  when 'heart' then 'star'
  when 'star' then 'crown'
  when 'crown' then 'rocket'
  when 'rocket' then 'diamond'
  when 'diamond' then 'phoenix'
  when 'phoenix' then 'galaxy'
  else null end;

-- Уникальность каждого экземпляра подарка: серийный номер внутри подарка
alter table public.gift_sends add column if not exists serial bigint;
alter table public.gift_sends add column if not exists upgraded_from text;

create table if not exists public.gift_counters (
  gift_id bigint primary key references public.gifts(id) on delete cascade,
  n bigint not null default 0
);

with ranked as (
  select id, gift_id, row_number() over (partition by gift_id order by id) rn
    from public.gift_sends
)
update public.gift_sends s set serial = r.rn
  from ranked r where s.id = r.id and s.serial is null;

insert into public.gift_counters(gift_id, n)
select gift_id, count(*) from public.gift_sends group by gift_id
on conflict (gift_id) do update set n = greatest(public.gift_counters.n, excluded.n);

create or replace function public.next_gift_serial(p_gift bigint)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v bigint;
begin
  update public.gift_counters set n = n + 1 where gift_id = p_gift returning n into v;
  if v is null then
    insert into public.gift_counters(gift_id, n) values (p_gift, 1)
    on conflict (gift_id) do update set n = public.gift_counters.n + 1
    returning n into v;
  end if;
  return v;
end;
$$;

create or replace function public.assign_gift_serial()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.serial is null then
    new.serial := public.next_gift_serial(new.gift_id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_gift_serial on public.gift_sends;
create trigger trg_gift_serial
before insert on public.gift_sends
for each row execute function public.assign_gift_serial();

-- Обмен подарка обратно в монеты по базовой цене (не через магазин)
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

  update public.profiles set coins = coins + g.price where id = me returning coins into bal;

  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (p_gift_send, me, me, 'exchange', g.price);
  delete from public.gift_sends where id = p_gift_send;
  return bal;
end;
$$;

-- Улучшение подарка: доплата разницы, серийник выдаётся заново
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

  diff := tgt.price - cur.price;
  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < diff then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - diff where id = me returning coins into bal;
  v_serial := public.next_gift_serial(tgt.id);
  update public.gift_sends
     set gift_id = tgt.id, serial = v_serial, upgraded_from = cur.code
   where id = gs.id;

  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (gs.id, me, me, 'upgrade', diff);

  -- бонусные рамки за улучшение до редких подарков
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
    'serial', v_serial,
    'spent', diff,
    'bonus_frame', bonus_frame
  );
end;
$$;

-- Профиль: фон (VIP) и акцентный цвет (обычный)
alter table public.profiles add column if not exists cover text not null default 'brand';
alter table public.profiles add column if not exists accent text not null default '#3f7bff';

-- Экипировка купленной/полученной рамки
create or replace function public.equip_frame(p_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c text := nullif(btrim(coalesce(p_code, '')), '');
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  if c is null then
    update public.profiles set frame = null where id = me;
    return '';
  end if;
  if not exists (
    select 1 from public.purchases pu
      join public.market_items mi on mi.id = pu.item_id
     where pu.user_id = me and mi.kind = 'frame' and mi.code = c
  ) then
    raise exception 'E_NOT_OWNED';
  end if;
  update public.profiles set frame = c where id = me;
  return c;
end;
$$;
grant execute on function public.equip_frame(text) to authenticated;

-- Улучшение рамки (доплата разницы между рамками)
create or replace function public.upgrade_frame(p_from text, p_to text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  f record;
  t record;
  diff integer;
  bal integer;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select mi.* into f from public.purchases pu
    join public.market_items mi on mi.id = pu.item_id
   where pu.user_id = me and mi.kind = 'frame' and mi.code = p_from;
  if f is null then raise exception 'E_NOT_OWNED'; end if;
  select * into t from public.market_items where code = p_to and kind = 'frame' and active;
  if t is null then raise exception 'E_NO_ITEM'; end if;
  if t.price <= f.price then raise exception 'E_NOT_UPGRADE'; end if;
  if exists (select 1 from public.purchases where user_id = me and item_id = t.id) then
    raise exception 'E_OWNED';
  end if;
  if t.vip_only and not exists (
    select 1 from public.profiles
     where id = me and premium and (premium_until is null or premium_until > now())
  ) then
    raise exception 'E_VIP_ONLY';
  end if;

  diff := t.price - f.price;
  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < diff then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - diff where id = me returning coins into bal;
  delete from public.purchases where user_id = me and item_id = f.id;
  insert into public.purchases(user_id, item_id) values (me, t.id)
  on conflict (user_id, item_id) do nothing;
  update public.profiles set frame = t.code where id = me;
  return jsonb_build_object('frame', t.code, 'coins', bal, 'spent', diff);
end;
$$;
grant execute on function public.upgrade_frame(text, text) to authenticated;

create or replace function public.admin_grant_frame(p_uid uuid, p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  it record;
begin
  if p_uid is null then raise exception 'E_NO_USER'; end if;
  select * into it from public.market_items where code = p_code and kind = 'frame' and active;
  if it is null then raise exception 'E_NO_ITEM'; end if;
  insert into public.purchases(user_id, item_id) values (p_uid, it.id)
  on conflict (user_id, item_id) do nothing;
end;
$$;
revoke all on function public.admin_grant_frame(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_grant_frame(uuid, text) to service_role;

create or replace function public.admin_revoke_frame(p_uid uuid, p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  it record;
begin
  select * into it from public.market_items where code = p_code and kind = 'frame';
  if it is null then raise exception 'E_NO_ITEM'; end if;
  delete from public.purchases where user_id = p_uid and item_id = it.id;
  update public.profiles set frame = null where id = p_uid and frame = p_code;
end;
$$;
revoke all on function public.admin_revoke_frame(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_revoke_frame(uuid, text) to service_role;

-- Рамки больше нельзя купить напрямую в магазине
create or replace function public.buy_market_item(p_item bigint)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  raise exception 'E_FRAME_NS';
end;
$$;

grant execute on function public.exchange_gift(bigint) to authenticated;
grant execute on function public.upgrade_gift(bigint, bigint) to authenticated;
grant execute on function public.buy_market_item(bigint) to authenticated;
