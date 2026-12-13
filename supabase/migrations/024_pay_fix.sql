-- 024: исправление неоднозначных имён параметров в pay-функциях

drop function if exists public.confirm_order_payment(bigint, text, text, integer);
drop function if exists public.da_mark_processed(bigint, bigint);

create or replace function public.confirm_order_payment(
  p_order bigint,
  p_provider text,
  p_txn text default null,
  p_paid_amount integer default null
)
returns table (ok boolean, until timestamptz, reason text)
language plpgsql
security definer
set search_path = public
as $$
declare
  o record;
  base_ts timestamptz;
  p_until timestamptz;
begin
  select * into o from premium_orders where premium_orders.id = p_order for update;
  if o is null then
    return query select false, null::timestamptz, 'Заказ не найден';
    return;
  end if;

  if o.status = 'paid' then
    select premium_until into p_until from profiles where profiles.id = o.user_id;
    return query select true, p_until, 'Уже оплачен';
    return;
  end if;

  if p_paid_amount is not null and p_paid_amount < o.amount then
    return query select false, null::timestamptz, 'Сумма меньше стоимости заказа';
    return;
  end if;

  select greatest(coalesce(premium_until, now()), now()) into base_ts
    from profiles where profiles.id = o.user_id;

  p_until := base_ts + (o.days || ' days')::interval;

  update profiles
     set premium = true, premium_until = p_until
   where profiles.id = o.user_id;

  update premium_orders
     set status = 'paid',
         paid_via = p_provider,
         txn = p_txn,
         paid_amount = coalesce(p_paid_amount, premium_orders.amount),
         paid_at = now(),
         updated_at = now()
   where premium_orders.id = p_order;

  return query select true, p_until, 'Оплачено';
end;
$$;

create or replace function public.da_mark_processed(p_donation bigint, p_order bigint default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into da_processed(donation_id, order_id)
  values (p_donation, p_order)
  on conflict (donation_id) do nothing;
  return found;
end;
$$;

revoke all on function public.confirm_order_payment(bigint, text, text, integer) from public;
revoke all on function public.confirm_order_payment(bigint, text, text, integer) from anon;
revoke all on function public.confirm_order_payment(bigint, text, text, integer) from authenticated;
grant execute on function public.confirm_order_payment(bigint, text, text, integer) to service_role;

revoke all on function public.da_mark_processed(bigint, bigint) from public;
revoke all on function public.da_mark_processed(bigint, bigint) from anon;
revoke all on function public.da_mark_processed(bigint, bigint) from authenticated;
grant execute on function public.da_mark_processed(bigint, bigint) to service_role;