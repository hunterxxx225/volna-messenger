-- 009: бан пользователей и привязка аккаунта к устройству.

alter table public.profiles add column if not exists banned boolean not null default false;
alter table public.profiles add column if not exists device_id text;

-- забаненный не может отправлять сообщения (проверка на уровне базы)
create or replace function public.block_banned_messages()
returns trigger
language plpgsql
security definer
as $$
begin
  if exists (select 1 from public.profiles p where p.id = new.user_id and p.banned) then
    raise exception 'Аккаунт заблокирован администратором';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_block_banned on public.messages;
create trigger trg_block_banned
  before insert on public.messages
  for each row execute function public.block_banned_messages();
