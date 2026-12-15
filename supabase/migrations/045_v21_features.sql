-- 045: Волна 2.1 — 25 стилей подарков, 32 рамки, 3 уровня подарков и лимитированные новогодние подарки

-- ============================================================
-- 1. Стили подарков: 20 новых (всего 25) по 5 ступеням редкости
-- ============================================================
update public.gift_styles set sort = case code
    when 'classic' then 1
    when 'neon' then 2
    when 'gold' then 8
    when 'ice' then 14
    when 'legend' then 20
    else sort end
 where code in ('classic', 'neon', 'gold', 'ice', 'legend');

insert into public.gift_styles(code, name, rarity, rarity_name, multiplier, animation, sort, active) values
  -- Необычная (2)
  ('candy',    'Карамель',       2, 'Необычная',     1.50, 'candy',    3,  true),
  ('snow',     'Снежная',        2, 'Необычная',     1.55, 'snow',     4,  true),
  ('emerald',  'Изумруд',        2, 'Необычная',     1.60, 'emerald',  5,  true),
  ('ocean',    'Океан',          2, 'Необычная',     1.65, 'ocean',    6,  true),
  ('bubble',   'Пузырьки',       2, 'Необычная',     1.70, 'bubble',   7,  true),
  -- Редкая (3)
  ('sunset',   'Закат',          3, 'Редкая',        2.60, 'sunset',   9,  true),
  ('aurora',   'Аврора',         3, 'Редкая',        2.70, 'aurora',   10, true),
  ('royal',    'Королевская',    3, 'Редкая',        2.80, 'royal',    11, true),
  ('sakura',   'Сакура',         3, 'Редкая',        2.90, 'sakura',   12, true),
  ('crimson',  'Багровая',       3, 'Редкая',        3.00, 'crimson',  13, true),
  -- Эпическая (4)
  ('frost',    'Мороз',          4, 'Эпическая',     4.20, 'frost',    15, true),
  ('galaxy',   'Галактика',      4, 'Эпическая',     4.40, 'galaxy',   16, true),
  ('crystal',  'Кристалл',       4, 'Эпическая',     4.60, 'crystal',  17, true),
  ('storm',    'Гроза',          4, 'Эпическая',     4.80, 'storm',    18, true),
  ('mystic',   'Мистика',        4, 'Эпическая',     5.00, 'mystic',   19, true),
  -- Легендарная (5)
  ('divine',   'Божественная',   5, 'Легендарная',   5.50, 'divine',   21, true),
  ('cosmos',   'Космос',         5, 'Легендарная',   6.00, 'cosmos',   22, true),
  ('prism',    'Призма',         5, 'Легендарная',   6.50, 'prism',    23, true),
  ('infinity', 'Бесконечность',  5, 'Легендарная',   8.00, 'infinity', 24, true),
  ('holiday',  'Праздничная',    5, 'Легендарная',   9.00, 'holiday',  25, true)
on conflict (code) do update set
  name = excluded.name,
  rarity = excluded.rarity,
  rarity_name = excluded.rarity_name,
  multiplier = excluded.multiplier,
  animation = excluded.animation,
  sort = excluded.sort,
  active = true;

-- ============================================================
-- 2. Подарки: уровни, лимитированные тиражи и новые новогодние
-- ============================================================
alter table public.gifts add column if not exists stock_total integer;
alter table public.gifts add column if not exists stock_used integer not null default 0;

alter table public.gifts drop constraint if exists gifts_stock_total_check;
alter table public.gifts add constraint gifts_stock_total_check check (stock_total is null or stock_total > 0);
alter table public.gifts drop constraint if exists gifts_stock_used_check;
alter table public.gifts add constraint gifts_stock_used_check check (stock_used >= 0);

insert into public.gifts(code, price, vip_only, tier, description, emoji, upgrade_to, active, stock_total, stock_used) values
  ('snowman',    85,   false, 4, 'Новогодний снеговик с морковкой и тёплым шарфом — милый праздничный подарок', '☃️', null, true, null, 0),
  ('ginger',     110,  false, 4, 'Пряничный человечек в глазури: пахнет праздником и поднимает настроение', '🍪', null, true, null, 0),
  ('bell',       190,  false, 5, 'Праздничный колокольчик с золотой лентой — звенит в честь Нового года', '🔔', null, true, null, 0),
  ('snowglobe',  260,  false, 5, 'Снежный шар с зимним городком внутри. Лимитированный тираж — 1000 штук', '🔮', null, true, 1000, 0),
  ('sleigh',     420,  false, 6, 'Расписные сани, запряжённые тройкой, — подарок для самых близких', '🛷', null, true, null, 0),
  ('firework',   520,  false, 6, 'Праздничный фейерверк в подарок: салют для особого вечера. Лимитированный тираж — 1000 штук', '🎆', null, true, 1000, 0),
  ('starnight',  780,  false, 7, 'Звёздная ночь над зимним лесом. Лимитированный тираж — всего 100 штук', '🌟', null, true, 100, 0),
  ('holidaybox', 1100, false, 8, 'Праздничная шкатулка с сюрпризом — вершина новогодней коллекции. Лимитированный тираж — всего 100 штук', '🎁', null, true, 100, 0)
on conflict (code) do update set
  price = excluded.price,
  vip_only = excluded.vip_only,
  tier = excluded.tier,
  description = excluded.description,
  emoji = excluded.emoji,
  active = true,
  stock_total = coalesce(public.gifts.stock_total, excluded.stock_total);

update public.gifts set tier = case code
  when 'rose' then 1
  when 'heart' then 2
  when 'star' then 3
  when 'newyear' then 4
  when 'snowman' then 4
  when 'ginger' then 4
  when 'crown' then 5
  when 'bell' then 5
  when 'snowglobe' then 5
  when 'rocket' then 6
  when 'sleigh' then 6
  when 'firework' then 6
  when 'diamond' then 7
  when 'starnight' then 7
  when 'phoenix' then 8
  when 'holidaybox' then 8
  when 'galaxy' then 9
  else tier end
 where active;

-- цепочка улучшений: каждый подарок ведёт к следующему по цене
with ranked as (
  select id, lead(code) over (order by price asc, id asc) as next_code
    from public.gifts
   where active
)
update public.gifts g
   set upgrade_to = r.next_code
  from ranked r
 where r.id = g.id;

-- ============================================================
-- 3. Уровни подарков: 1 — базовый, 2 — улучшенный, 3 — максимум
-- ============================================================
alter table public.gift_sends add column if not exists level integer not null default 1;
alter table public.gift_sends drop constraint if exists gift_sends_level_check;
alter table public.gift_sends add constraint gift_sends_level_check check (level between 1 and 3);

create or replace function public.upgrade_gift_level(p_gift_send bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  gs record;
  g record;
  lvl integer;
  next_lvl integer;
  cost integer;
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

  lvl := coalesce(gs.level, 1);
  if lvl >= 3 then raise exception 'E_MAX_LEVEL'; end if;
  next_lvl := lvl + 1;
  if next_lvl = 2 then
    cost := greatest(5, ceil(g.price * 0.5)::int);
  else
    cost := greatest(10, ceil(g.price * 1.0)::int);
  end if;

  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < cost then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - cost where id = me returning coins into bal;
  update public.gift_sends set level = next_lvl where id = gs.id;
  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (gs.id, me, me, 'level_up', cost);

  return jsonb_build_object(
    'gift_send_id', gs.id,
    'coins', bal,
    'level', next_lvl,
    'spent', cost
  );
end;
$$;
grant execute on function public.upgrade_gift_level(bigint) to authenticated;

-- ============================================================
-- 4. Лимитированные тиражи: списание при выдаче подарка
-- ============================================================
create or replace function public.gift_stock_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  st record;
begin
  if tg_op = 'UPDATE' and new.gift_id is not distinct from old.gift_id then
    return new;
  end if;
  select id, stock_total, coalesce(stock_used, 0) as used
    into st
    from public.gifts
   where id = new.gift_id
   for update;
  if st.id is null or st.stock_total is null then
    return new;
  end if;
  if st.used >= st.stock_total then
    raise exception 'E_SOLD_OUT';
  end if;
  update public.gifts set stock_used = st.used + 1 where id = new.gift_id;
  return new;
end;
$$;

drop trigger if exists trg_gift_stock on public.gift_sends;
create trigger trg_gift_stock
  before insert or update of gift_id on public.gift_sends
  for each row execute function public.gift_stock_guard();

-- ============================================================
-- 5. Колесо: только следующая ступень редкости, шансы norm 70/30
-- ============================================================
create or replace function public.gift_wheel_plan(p_gift bigint, p_style text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  cur record;
  s record;
  arr jsonb := '[]'::jsonb;
  loss_w numeric := 30;
  total numeric := 0;
  next_rarity integer;
  cnt integer;
  rn integer := 0;
  w numeric;
begin
  select * into cur from public.gift_styles
   where code = coalesce(nullif(btrim(p_style), ''), 'classic');
  if cur is null then
    select * into cur from public.gift_styles where code = 'classic';
  end if;

  select min(rarity) into next_rarity
    from public.gift_styles
   where active and rarity > cur.rarity;
  if next_rarity is null then
    return jsonb_build_object('can_spin', false, 'outcomes', '[]'::jsonb, 'loss_weight', 0, 'total_weight', 0);
  end if;

  select count(*) into cnt
    from public.gift_styles
   where active and rarity = next_rarity;

  for s in
    select * from public.gift_styles
     where active and rarity = next_rarity
     order by multiplier asc, sort asc, code asc
  loop
    rn := rn + 1;
    -- более доступные стили выпадают чуть чаще, сумма весов = 70
    w := round(70.0 * (cnt - rn + 1) / (cnt * (cnt + 1) / 2.0), 2);
    arr := arr || jsonb_build_array(jsonb_build_object(
      'code', s.code, 'name', s.name, 'rarity', s.rarity,
      'rarity_name', s.rarity_name, 'weight', w
    ));
    total := total + w;
  end loop;

  total := total + loss_w;
  return jsonb_build_object('can_spin', true, 'outcomes', arr, 'loss_weight', loss_w, 'total_weight', total);
end;
$$;

create or replace function public.gift_wheel_info(p_gift_send bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  gs record;
  g record;
  plan jsonb;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into gs from public.gift_sends where id = p_gift_send;
  if gs is null or gs.to_id is distinct from me then raise exception 'E_NOT_OWNER'; end if;
  if exists (select 1 from public.market_listings where gift_send_id = p_gift_send and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;
  select * into g from public.gifts where id = gs.gift_id;
  if g is null then raise exception 'E_NO_GIFT'; end if;
  plan := public.gift_wheel_plan(gs.gift_id, gs.style);
  return jsonb_build_object(
    'gift_send_id', gs.id,
    'gift_id', g.id,
    'code', g.code,
    'style', coalesce(gs.style, 'classic'),
    'level', coalesce(gs.level, 1),
    'serial', gs.serial,
    'spin_cost', greatest(1, g.price),
    'can_spin', plan->'can_spin',
    'outcomes', plan->'outcomes',
    'loss_weight', plan->'loss_weight',
    'total_weight', plan->'total_weight'
  );
end;
$$;

create or replace function public.spin_gift_upgrade(p_gift_send bigint)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  gs record;
  g record;
  plan jsonb;
  spin_cost integer;
  bal integer;
  total numeric;
  rnd numeric;
  acc numeric := 0;
  chosen jsonb := null;
  el jsonb;
  new_serial bigint;
  old_style text;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into gs from public.gift_sends where id = p_gift_send for update;
  if gs is null or gs.to_id is distinct from me then raise exception 'E_NOT_OWNER'; end if;
  if exists (select 1 from public.market_listings where gift_send_id = p_gift_send and status = 'active') then
    raise exception 'E_ALREADY_LISTED';
  end if;
  select * into g from public.gifts where id = gs.gift_id;
  if g is null then raise exception 'E_NO_GIFT'; end if;

  plan := public.gift_wheel_plan(gs.gift_id, gs.style);
  if not (plan->>'can_spin')::boolean then raise exception 'E_MAX_STYLE'; end if;

  spin_cost := greatest(1, g.price);
  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < spin_cost then raise exception 'E_NO_MONEY'; end if;
  update public.profiles set coins = coins - spin_cost where id = me returning coins into bal;

  total := (plan->>'total_weight')::numeric;
  rnd := random() * total;
  for el in select value from jsonb_array_elements(plan->'outcomes') loop
    acc := acc + (el->>'weight')::numeric;
    if chosen is null and rnd < acc then
      chosen := el;
    end if;
  end loop;

  old_style := coalesce(gs.style, 'classic');

  if chosen is null then
    insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
    values (gs.id, me, me, 'wheel_lose', spin_cost);
    delete from public.gift_sends where id = gs.id;
    return jsonb_build_object(
      'outcome', 'lose',
      'coins', bal,
      'spent', spin_cost,
      'code', g.code,
      'style', old_style,
      'level', coalesce(gs.level, 1),
      'serial', gs.serial
    );
  end if;

  new_serial := public.next_gift_serial(gs.gift_id);
  update public.gift_sends
     set style = chosen->>'code',
         serial = new_serial,
         upgraded_from = g.code || ':' || old_style
   where id = gs.id;

  insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
  values (gs.id, me, me, 'wheel_upgrade', spin_cost);

  return jsonb_build_object(
    'outcome', 'win',
    'coins', bal,
    'spent', spin_cost,
    'gift_send_id', gs.id,
    'code', g.code,
    'style', chosen->>'code',
    'style_name', chosen->>'name',
    'rarity_name', chosen->>'rarity_name',
    'old_style', old_style,
    'level', coalesce(gs.level, 1),
    'serial', new_serial
  );
end;
$$;

grant execute on function public.gift_wheel_plan(bigint, text) to authenticated;
grant execute on function public.gift_wheel_info(bigint) to authenticated;
grant execute on function public.spin_gift_upgrade(bigint) to authenticated;

-- ============================================================
-- 6. Рамки: ещё 16 новых (всего 32)
-- ============================================================
insert into public.market_items(code, kind, price, vip_only, active) values
  ('frame_silver',   'frame', 90,   false, true),
  ('frame_coral',    'frame', 150,  false, true),
  ('frame_wine',     'frame', 260,  false, true),
  ('frame_candy',    'frame', 430,  false, true),
  ('frame_sapphire', 'frame', 620,  false, true),
  ('frame_lemon',    'frame', 720,  false, true),
  ('frame_angel',    'frame', 980,  false, true),
  ('frame_moon',     'frame', 1280, false, true),
  ('frame_mars',     'frame', 1580, false, true),
  ('frame_nebula',   'frame', 1980, false, true),
  ('frame_titanium', 'frame', 2380, false, true),
  ('frame_jade',     'frame', 2980, false, true),
  ('frame_sungod',   'frame', 3580, false, true),
  ('frame_void',     'frame', 5200, false, true),
  ('frame_nova',     'frame', 6400, false, true),
  ('frame_eternal',  'frame', 8000, false, true)
on conflict (code) do update set
  kind = 'frame',
  price = excluded.price,
  vip_only = false,
  active = true;
