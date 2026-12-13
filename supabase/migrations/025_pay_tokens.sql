-- 025: авто-подтверждение без вебхуков — токены провайдеров и журнал платежей

-- токены хранятся отдельно и недоступны клиентам
create table if not exists public.payment_secrets (
  id integer primary key default 1 check (id = 1),
  yoomoney_token text not null default '',
  donationalerts_token text not null default '',
  updated_at timestamptz not null default now()
);

insert into public.payment_secrets(id) values (1) on conflict (id) do nothing;

alter table public.payment_secrets enable row level security;
-- намеренно без политик: читает только service_role

-- журнал обработанных платежей (идемпотентность)
create table if not exists public.pay_processed (
  txn text primary key,
  provider text not null,
  order_id bigint,
  created_at timestamptz not null default now()
);

alter table public.pay_processed enable row level security;

create or replace function public.pay_mark_processed(p_txn text, p_provider text, p_order bigint default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into pay_processed(txn, provider, order_id)
  values (p_txn, p_provider, p_order)
  on conflict (txn) do nothing;
  return found;
end;
$$;

revoke all on function public.pay_mark_processed(text, text, bigint) from public;
revoke all on function public.pay_mark_processed(text, text, bigint) from anon;
revoke all on function public.pay_mark_processed(text, text, bigint) from authenticated;
grant execute on function public.pay_mark_processed(text, text, bigint) to service_role;

-- админ сохраняет токены из бота
create or replace function public.admin_set_payment_tokens(ym_token text, da_token text)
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

  update payment_secrets
     set yoomoney_token = coalesce(trim(ym_token), ''),
         donationalerts_token = coalesce(trim(da_token), ''),
         updated_at = now()
   where id = 1;
end;
$$;

-- служебное чтение токенов (только service_role)
create or replace function public.payment_tokens()
returns table (yoomoney_token text, donationalerts_token text)
language sql
stable
security definer
set search_path = public
as $$
  select yoomoney_token, donationalerts_token from payment_secrets where id = 1;
$$;

revoke all on function public.payment_tokens() from public;
revoke all on function public.payment_tokens() from anon;
revoke all on function public.payment_tokens() from authenticated;
grant execute on function public.payment_tokens() to service_role;

-- заказы, ожидающие оплаты (для сверки платежей)
create or replace function public.pending_orders()
returns table (id bigint, user_id uuid, amount integer, days integer, status text, created_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select o.id, o.user_id, o.amount, o.days, o.status, o.created_at
    from premium_orders o
   where o.status in ('pending', 'review')
   order by o.id desc
   limit 200;
$$;

revoke all on function public.pending_orders() from public;
revoke all on function public.pending_orders() from anon;
revoke all on function public.pending_orders() from authenticated;
grant execute on function public.pending_orders() to service_role;