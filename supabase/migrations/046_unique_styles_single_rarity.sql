-- 046: единая редкость подарков (5 уровней) и выбивание всех уникальных стилей на колесе

-- Единая шкала редкости подарков: 1 Обычная, 2 Необычная, 3 Редкая, 4 Эпическая, 5 Легендарная.
-- Роза — обычная, Галактика — легендарная.
update public.gifts set tier = case code
  when 'rose' then 1
  when 'heart' then 2
  when 'star' then 2
  when 'snowman' then 2
  when 'ginger' then 2
  when 'newyear' then 3
  when 'crown' then 3
  when 'bell' then 3
  when 'snowglobe' then 3
  when 'rocket' then 4
  when 'sleigh' then 4
  when 'firework' then 4
  when 'starnight' then 4
  when 'diamond' then 4
  when 'phoenix' then 5
  when 'holidaybox' then 5
  when 'galaxy' then 5
  else least(greatest(tier, 1), 5) end
 where active;

-- Колесо стилей: можно выбить любой другой уникальный стиль (кроме классического и текущего).
-- Чем выше класс стиля, тем реже он выпадает; шанс потерять подарок — около 30%.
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
  sum_factor numeric := 0;
  w numeric;
begin
  select * into cur from public.gift_styles
   where code = coalesce(nullif(btrim(p_style), ''), 'classic');
  if cur is null then
    select * into cur from public.gift_styles where code = 'classic';
  end if;

  select coalesce(sum(power(0.5::numeric, (rarity - 2)::numeric)), 0) into sum_factor
    from public.gift_styles
   where active and code <> 'classic' and code <> cur.code;

  if sum_factor <= 0 then
    return jsonb_build_object('can_spin', false, 'outcomes', '[]'::jsonb, 'loss_weight', 0, 'total_weight', 0);
  end if;

  for s in
    select * from public.gift_styles
     where active and code <> 'classic' and code <> cur.code
     order by rarity asc, multiplier asc, sort asc, code asc
  loop
    w := round(70.0 * power(0.5::numeric, (s.rarity - 2)::numeric) / sum_factor, 2);
    arr := arr || jsonb_build_array(jsonb_build_object(
      'code', s.code, 'name', s.name, 'weight', w
    ));
    total := total + w;
  end loop;

  loss_w := greatest(0, round(100 - total, 2));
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

grant execute on function public.gift_wheel_plan(bigint, text) to authenticated;
grant execute on function public.gift_wheel_info(bigint) to authenticated;
