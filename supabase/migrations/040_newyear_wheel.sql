-- 040: новогодний подарок и колесо улучшений (апгрейдер) с шансами и риском потери

-- Новогодний подарок за среднюю стоимость
insert into public.gifts(code, price, vip_only, tier, description, emoji, upgrade_to) values
  ('newyear', 120, false, 4, 'Новогодний подарок: снежная анимация, серийный номер уже в базовом виде и улучшения на колесе', '🎄', 'crown')
on conflict (code) do update set
  price = excluded.price, vip_only = excluded.vip_only, tier = excluded.tier,
  description = excluded.description, emoji = excluded.emoji, upgrade_to = excluded.upgrade_to, active = true;

-- Перенумеруем редкость подарков, чтобы новогодний занял ступень между Звездой и Короной
update public.gifts set tier = case code
  when 'rose' then 1
  when 'heart' then 2
  when 'star' then 3
  when 'newyear' then 4
  when 'crown' then 5
  when 'rocket' then 6
  when 'diamond' then 7
  when 'phoenix' then 8
  when 'galaxy' then 9
  else tier end;

update public.gifts set upgrade_to = case code
  when 'rose' then 'heart'
  when 'heart' then 'star'
  when 'star' then 'newyear'
  when 'newyear' then 'crown'
  when 'crown' then 'rocket'
  when 'rocket' then 'diamond'
  when 'diamond' then 'phoenix'
  when 'phoenix' then 'galaxy'
  else null end;

-- План колеса: какие стили можно выиграть и веса шансов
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
  w numeric;
  loss_w numeric := 30;
  total numeric := 0;
begin
  select * into cur from public.gift_styles where code = coalesce(nullif(btrim(p_style), ''), 'classic');
  if cur is null then
    select * into cur from public.gift_styles where code = 'classic';
  end if;
  for s in
    select * from public.gift_styles
     where active and rarity > cur.rarity
     order by rarity asc
  loop
    -- чем ближе стиль по редкости, тем выше шанс; шансы всегда разные
    w := round((70.0 / (s.rarity - cur.rarity + 1))::numeric, 2);
    arr := arr || jsonb_build_array(jsonb_build_object(
      'code', s.code, 'name', s.name, 'rarity', s.rarity,
      'rarity_name', s.rarity_name, 'weight', w
    ));
    total := total + w;
  end loop;
  if jsonb_array_length(arr) = 0 then
    return jsonb_build_object('can_spin', false, 'outcomes', '[]'::jsonb, 'loss_weight', 0, 'total_weight', 0);
  end if;
  total := total + loss_w;
  return jsonb_build_object('can_spin', true, 'outcomes', arr, 'loss_weight', loss_w, 'total_weight', total);
end;
$$;

-- Информация о колесе для подарка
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
    'serial', gs.serial,
    'spin_cost', greatest(1, g.price),
    'can_spin', plan->'can_spin',
    'outcomes', plan->'outcomes',
    'loss_weight', plan->'loss_weight',
    'total_weight', plan->'total_weight'
  );
end;
$$;

-- Вращение колеса: фиксированная цена (не растёт от стиля), шансы разные, есть шанс потерять подарок,
-- каждый успешный апгрейд получает новый серийный номер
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
    -- проигрыш: подарок исчезает
    insert into public.gift_log(gift_send_id, from_id, to_id, kind, amount)
    values (gs.id, me, me, 'wheel_lose', spin_cost);
    delete from public.gift_sends where id = gs.id;
    return jsonb_build_object(
      'outcome', 'lose',
      'coins', bal,
      'spent', spin_cost,
      'code', g.code,
      'style', old_style,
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
    'serial', new_serial
  );
end;
$$;

grant execute on function public.gift_wheel_plan(bigint, text) to authenticated;
grant execute on function public.gift_wheel_info(bigint) to authenticated;
grant execute on function public.spin_gift_upgrade(bigint) to authenticated;
