
create or replace function public.admin_dashboard()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
with days as (
  select generate_series(current_date - 6, current_date, interval '1 day')::date d
),
m as (
  select created_at::date d, count(*) n from public.messages
   where created_at >= current_date - 6 group by 1
),
u as (
  select created_at::date d, count(*) n from public.profiles
   where created_at >= current_date - 6 group by 1
)
select jsonb_build_object(
  'users', (select count(*) from public.profiles),
  'chats', (select count(*) from public.chats),
  'messages', (select count(*) from public.messages where deleted = false),
  'vip', (select count(*) from public.profiles where premium and (premium_until is null or premium_until > now())),
  'orders_open', (select count(*) from public.premium_orders where status in ('pending','review')),
  'orders_paid', (select count(*) from public.premium_orders where status = 'paid'),
  'revenue', (select coalesce(sum(coalesce(paid_amount, amount)), 0) from public.premium_orders where status = 'paid'),
  'reports_new', (select count(*) from public.reports where status = 'new'),
  'beta_new', (select count(*) from public.beta_requests where status = 'new'),
  'coins_total', (select coalesce(sum(coins), 0) from public.profiles),
  'gifts_sent', (select count(*) from public.gift_sends),
  'listings_active', (select count(*) from public.market_listings where status = 'active'),
  'sticker_packs', (select count(*) from public.sticker_packs),
  'messages_7d', (
    select coalesce(jsonb_agg(jsonb_build_object('d', to_char(days.d, 'DD.MM'), 'n', coalesce(m.n, 0)) order by days.d), '[]'::jsonb)
      from days left join m on m.d = days.d
  ),
  'users_7d', (
    select coalesce(jsonb_agg(jsonb_build_object('d', to_char(days.d, 'DD.MM'), 'n', coalesce(u.n, 0)) order by days.d), '[]'::jsonb)
      from days left join u on u.d = days.d
  ),
  'top_users', (
    select coalesce(jsonb_agg(x), '[]'::jsonb)
      from (select id, username, display_name, coins from public.profiles order by coins desc limit 5) x
  )
);
$$;
revoke all on function public.admin_dashboard() from public, anon, authenticated;
grant execute on function public.admin_dashboard() to service_role;
