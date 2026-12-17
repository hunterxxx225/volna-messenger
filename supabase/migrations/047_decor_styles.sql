-- 047: 15 нарядных стилей с собственной редкостью и колесо без классического стиля

insert into public.gift_styles(code, name, rarity, rarity_name, multiplier, animation, sort, active) values
  ('garland',     'Гирлянда',      2, 'Необычная',    2.0, 'garland',     26, true),
  ('flakes',      'Снежинки',      2, 'Необычная',    2.0, 'flakes',      27, true),
  ('bells',       'Колокольчики',  2, 'Необычная',    2.0, 'bells',       28, true),
  ('lights',      'Огоньки',       2, 'Необычная',    2.0, 'lights',      29, true),
  ('baubles',     'Шары',          3, 'Редкая',       2.5, 'baubles',     30, true),
  ('ribbon',      'Ленты',         3, 'Редкая',       2.5, 'ribbon',      31, true),
  ('gingerbread', 'Прянички',      3, 'Редкая',       2.5, 'gingerbread', 32, true),
  ('tangerine',   'Мандарины',     3, 'Редкая',       2.5, 'tangerine',   33, true),
  ('giftboxes',   'Подарочки',     4, 'Эпическая',    3.5, 'giftboxes',   34, true),
  ('cracker',     'Хлопушка',      4, 'Эпическая',    3.5, 'cracker',     35, true),
  ('wreath',      'Венок',         4, 'Эпическая',    3.5, 'wreath',      36, true),
  ('candles',     'Свечи',         4, 'Эпическая',    3.5, 'candles',     37, true),
  ('star',        'Звёздочка',     5, 'Легендарная',  5.0, 'star',        38, true),
  ('confetti',    'Конфетти',      5, 'Легендарная',  5.0, 'confetti',    39, true),
  ('salute',      'Салют',         5, 'Легендарная',  5.0, 'salute',      40, true)
on conflict (code) do update set
  name = excluded.name,
  rarity = excluded.rarity,
  rarity_name = excluded.rarity_name,
  multiplier = excluded.multiplier,
  animation = excluded.animation,
  sort = excluded.sort,
  active = true;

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
  total numeric := 0;
  sum_factor numeric := 0;
  weight_by_rarity numeric[] := array[3.0, 2.0, 1.2, 0.55, 0.25];
  r integer;
  f numeric;
begin
  select * into cur from public.gift_styles
   where code = coalesce(nullif(btrim(p_style), ''), 'classic');
  if cur is null then
    select * into cur from public.gift_styles where code = 'classic';
  end if;

  for s in
    select * from public.gift_styles
     where active and code <> 'classic' and code <> cur.code
     order by sort asc, code asc
  loop
    r := least(greatest(coalesce(s.rarity, 1), 1), 5);
    f := weight_by_rarity[r];
    arr := arr || jsonb_build_array(jsonb_build_object(
      'code', s.code, 'name', s.name, 'rarity', s.rarity,
      'rarity_name', s.rarity_name, 'factor', f
    ));
    sum_factor := sum_factor + f;
  end loop;

  if jsonb_array_length(arr) = 0 then
    return jsonb_build_object('can_spin', false, 'outcomes', '[]'::jsonb, 'loss_weight', 0, 'total_weight', 0);
  end if;

  arr := (
    select jsonb_agg(jsonb_build_object(
      'code', e->>'code', 'name', e->>'name', 'rarity', e->'rarity',
      'rarity_name', e->>'rarity_name',
      'weight', round(70.0 * (e->>'factor')::numeric / sum_factor, 2)
    ))
    from jsonb_array_elements(arr) e
  );

  select coalesce(sum((e->>'weight')::numeric), 0) into total
    from jsonb_array_elements(arr) e;

  return jsonb_build_object(
    'can_spin', true,
    'outcomes', arr,
    'loss_weight', greatest(0, round(100 - total, 2)),
    'total_weight', 100
  );
end;
$$;
grant execute on function public.gift_wheel_plan(bigint, text) to authenticated;

drop function if exists public.upgrade_gift_level(bigint);
