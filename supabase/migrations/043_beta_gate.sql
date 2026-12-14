-- 043: бета-гейт для новых регистраций и авто-заявка на бету
alter table public.profiles add column if not exists beta_pending boolean not null default false;
alter table public.profiles alter column beta_pending set default true;

-- Для уже существующих аккаунтов гейт не включаем (beta_pending у них false),
-- а всем новым профилям по умолчанию ставим true.

create or replace function public.profile_auto_beta_request()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(new.beta_pending, false) and not coalesce(new.beta, false) then
    insert into public.beta_requests(user_id, contact, about, status)
    values (new.id, '@' || coalesce(new.username, ''), 'Регистрация в приложении «Волна» — ожидает одобрения беты', 'new');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profile_auto_beta on public.profiles;
create trigger trg_profile_auto_beta
after insert on public.profiles
for each row execute function public.profile_auto_beta_request();

-- При одобрении заявки владелец/система сможет снять beta_pending;
-- на всякий случай при установке beta=true сбрасываем ожидание.
create or replace function public.sync_beta_pending()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(new.beta, false) then
    new.beta_pending := false;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profile_beta_sync on public.profiles;
create trigger trg_profile_beta_sync
before update of beta on public.profiles
for each row execute function public.sync_beta_pending();
