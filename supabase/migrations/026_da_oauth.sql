-- 026: OAuth-подключение DonationAlerts с авто-продлением токена

alter table public.payment_secrets add column if not exists da_client_id text not null default '';
alter table public.payment_secrets add column if not exists da_client_secret text not null default '';
alter table public.payment_secrets add column if not exists da_refresh_token text not null default '';
alter table public.payment_secrets add column if not exists da_expires_at timestamptz;

-- админ сохраняет данные приложения DonationAlerts
create or replace function public.admin_set_da_app(da_client_id text, da_secret text)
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
     set da_client_id = coalesce(trim(da_client_id), ''),
         da_client_secret = coalesce(trim(da_secret), ''),
         updated_at = now()
   where id = 1;
end;
$$;

-- статус подключения для админа (без раскрытия секретов)
create or replace function public.admin_da_status()
returns table (has_app boolean, has_token boolean, expires_at timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select
    coalesce(length(trim(s.da_client_id)) > 0 and length(trim(s.da_client_secret)) > 0, false),
    coalesce(length(trim(s.donationalerts_token)) > 0, false),
    s.da_expires_at
  from payment_secrets s
  where s.id = 1
    and exists (
      select 1 from profiles a
       where a.id = auth.uid()
         and (a.badges like '%owner%' or a.badges like '%verified%')
    );
$$;

-- служебное чтение OAuth-данных (только service_role)
create or replace function public.da_oauth_data()
returns table (
  client_id text, client_secret text, access_token text,
  refresh_token text, expires_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select da_client_id, da_client_secret, donationalerts_token, da_refresh_token, da_expires_at
    from payment_secrets where id = 1;
$$;

revoke all on function public.da_oauth_data() from public;
revoke all on function public.da_oauth_data() from anon;
revoke all on function public.da_oauth_data() from authenticated;
grant execute on function public.da_oauth_data() to service_role;