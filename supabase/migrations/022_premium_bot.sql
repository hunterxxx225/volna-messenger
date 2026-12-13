-- 022: бот «Волна Премиум» — заказы подписки

create table if not exists public.premium_orders (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null,
  days integer not null,
  amount integer not null,
  status text not null default 'pending' check (status in ('pending','review','paid','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists premium_orders_user_idx on public.premium_orders(user_id, created_at desc);
create index if not exists premium_orders_status_idx on public.premium_orders(status, created_at desc);

alter table public.premium_orders enable row level security;

drop policy if exists premium_orders_select on public.premium_orders;
drop policy if exists premium_orders_insert on public.premium_orders;

create policy premium_orders_select on public.premium_orders
  for select to authenticated using (user_id = auth.uid());

create policy premium_orders_insert on public.premium_orders
  for insert to authenticated with check (user_id = auth.uid());

-- создание заказа: план проверяется на сервере, цена не приходит из клиента
create or replace function public.create_premium_order(plan_code text)
returns table (id bigint, plan text, days integer, amount integer, status text)
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  p_days integer;
  p_amount integer;
  oid bigint;
begin
  if me is null then raise exception 'Нужно войти'; end if;

  if plan_code = 'month' then
    p_days := 30; p_amount := 199;
  elsif plan_code = 'quarter' then
    p_days := 90; p_amount := 499;
  elsif plan_code = 'forever' then
    p_days := 36500; p_amount := 1499;
  else
    raise exception 'Неизвестный тариф';
  end if;

  insert into premium_orders(user_id, plan, days, amount, status)
  values (me, plan_code, p_days, p_amount, 'pending')
  returning premium_orders.id into oid;

  return query
    select o.id, o.plan, o.days, o.amount, o.status
      from premium_orders o where o.id = oid;
end;
$$;

-- пользователь нажал «Я оплатил»
create or replace function public.mark_order_review(oid bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Нужно войти'; end if;
  update premium_orders
     set status = 'review', updated_at = now()
   where id = oid and user_id = me and status = 'pending';
  if not found then
    raise exception 'Заказ не найден';
  end if;
end;
$$;

-- админ: список заказов
create or replace function public.admin_premium_orders()
returns table (
  id bigint, user_id uuid, username text, display_name text,
  plan text, days integer, amount integer, status text, created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.user_id, p.username, p.display_name,
         o.plan, o.days, o.amount, o.status, o.created_at
    from premium_orders o
    join profiles p on p.id = o.user_id
   where exists (
           select 1 from profiles a
            where a.id = auth.uid()
              and (a.badges like '%owner%' or a.badges like '%verified%')
         )
   order by case o.status when 'review' then 0 when 'pending' then 1 else 2 end,
            o.created_at desc
   limit 100;
$$;

-- админ: подтвердить оплату и выдать премиум
create or replace function public.admin_confirm_order(oid bigint)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin boolean;
  o record;
  base timestamptz;
  until timestamptz;
begin
  select exists (
           select 1 from profiles a
            where a.id = auth.uid()
              and (a.badges like '%owner%' or a.badges like '%verified%')
         ) into is_admin;
  if not is_admin then raise exception 'Недостаточно прав'; end if;

  select * into o from premium_orders where id = oid;
  if o is null then raise exception 'Заказ не найден'; end if;
  if o.status = 'paid' then raise exception 'Заказ уже оплачен'; end if;

  select greatest(coalesce(premium_until, now()), now()) into base
    from profiles where id = o.user_id;

  until := base + (o.days || ' days')::interval;

  update profiles
     set premium = true, premium_until = until
   where id = o.user_id;

  update premium_orders
     set status = 'paid', updated_at = now()
   where id = oid;

  return until;
end;
$$;