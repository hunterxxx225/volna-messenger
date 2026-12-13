-- 023: приём оплаты (ЮMoney / DonationAlerts) и авто-подтверждение

-- реквизиты, куда приходят деньги
create table if not exists public.payment_settings (
  id integer primary key default 1 check (id = 1),
  yoomoney_wallet text not null default '',
  donationalerts_link text not null default '',
  updated_at timestamptz not null default now()
);

insert into public.payment_settings(id) values (1) on conflict (id) do nothing;

alter table public.payment_settings enable row level security;

drop policy if exists payment_settings_read on public.payment_settings;
create policy payment_settings_read on public.payment_settings
  for select to authenticated using (true);

-- новые поля заказа
alter table public.premium_orders add column if not exists paid_via text;
alter table public.premium_orders add column if not exists txn text;
alter table public.premium_orders add column if not exists paid_at timestamptz;
alter table public.premium_orders add column if not exists paid_amount integer;

-- служебная таблица обработанных донатов DonationAlerts (идемпотентность)
create table if not exists public.da_processed (
  donation_id bigint primary key,
  order_id bigint,
  created_at timestamptz not null default now()
);

alter table public.da_processed enable row level security;

-- админ задаёт реквизиты
create or replace function public.admin_set_payment_settings(wallet text, dalink text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin boolean;
begin
  select exists (
           select 1 from profiles a
            where a.id = auth.uid()
              and (a.badges like '%owner%' or a.badges like '%verified%')
         ) into is_admin;
  if not is_admin then raise exception 'Недостаточно прав'; end if;

  update payment_settings
     set yoomoney_wallet = coalesce(trim(wallet), ''),
         donationalerts_link = coalesce(trim(dalink), ''),
         updated_at = now()
   where id = 1;
end;
$$;

-- атомарное подтверждение оплаты (вызывается только service_role из edge-функций)
create or replace function public.confirm_order_payment(
  oid bigint,
  provider text,
  txn text default null,
  paid_amount integer default null
)
returns table (ok boolean, until timestamptz, reason text)
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
  base timestamptz;
  p_until timestamptz;
begin
  select * into o from premium_orders where id = oid for update;
  if o is null then
    return query select false, null::timestamptz, 'Заказ не найден';
    return;
  end if;

  if o.status = 'paid' then
    select premium_until into p_until from profiles where id = o.user_id;
    return query select true, p_until, 'Уже оплачен';
    return;
  end if;

  if paid_amount is not null and paid_amount < o.amount then
    return query select false, null::timestamptz, 'Сумма меньше стоимости заказа';
    return;
  end if;

  select greatest(coalesce(premium_until, now()), now()) into base
    from profiles where id = o.user_id;

  p_until := base + (o.days || ' days')::interval;

  update profiles
     set premium = true, premium_until = p_until
   where id = o.user_id;

  update premium_orders
     set status = 'paid',
         paid_via = provider,
         txn = txn,
         paid_amount = coalesce(paid_amount, amount),
         paid_at = now(),
         updated_at = now()
   where id = oid;

  return query select true, p_until, 'Оплачено';
end;
$$;

-- служебные функции не должны быть доступны клиентам
revoke all on function public.confirm_order_payment(bigint, text, text, integer) from public;
revoke all on function public.confirm_order_payment(bigint, text, text, integer) from anon;
revoke all on function public.confirm_order_payment(bigint, text, text, integer) from authenticated;

-- идемпотентная регистрация доната DonationAlerts
create or replace function public.da_mark_processed(donation_id bigint, oid bigint default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  inserted boolean := false;
begin
  insert into da_processed(donation_id, order_id)
  values (donation_id, oid)
  on conflict (donation_id) do nothing;
  if found then inserted := true; end if;
  return inserted;
end;
$$;

revoke all on function public.da_mark_processed(bigint, bigint) from public;
revoke all on function public.da_mark_processed(bigint, bigint) from anon;
revoke all on function public.da_mark_processed(bigint, bigint) from authenticated;

-- заказ по номеру (для сверки вебхуком)
create or replace function public.order_by_label(label_id bigint)
returns table (id bigint, user_id uuid, amount integer, days integer, status text)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.user_id, o.amount, o.days, o.status
    from premium_orders o where o.id = label_id;
$$;

revoke all on function public.order_by_label(bigint) from public;
revoke all on function public.order_by_label(bigint) from anon;
revoke all on function public.order_by_label(bigint) from authenticated;