-- Статус «в сети» и режим призрака.
-- Выполнить в Supabase → SQL Editor → New query → Run.

alter table public.profiles add column if not exists last_seen timestamptz;
alter table public.profiles add column if not exists hide_online boolean not null default false;

-- пользователь обновляет только свою строку (политика из schema.sql уже разрешает)