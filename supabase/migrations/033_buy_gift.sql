
create or replace function public.buy_gift(p_gift bigint)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  g record;
  bal integer;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into g from public.gifts where id = p_gift and active;
  if g is null then raise exception 'E_NO_GIFT'; end if;
  if g.vip_only and not exists (
    select 1 from public.profiles where id = me and premium
      and (premium_until is null or premium_until > now())
  ) then raise exception 'E_VIP_ONLY'; end if;

  select coins into bal from public.profiles where id = me for update;
  if bal is null or bal < g.price then raise exception 'E_NO_MONEY'; end if;

  update public.profiles set coins = coins - g.price where id = me;
  insert into public.gift_sends(gift_id, from_id, to_id) values (p_gift, null, me);
  return bal - g.price;
end;
$$;
grant execute on function public.buy_gift(bigint) to authenticated;
