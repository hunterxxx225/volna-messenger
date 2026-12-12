-- 021: недостающая колонка avatar_url в profiles (миграция 004 не была применена к облаку)
alter table public.profiles add column if not exists avatar_url text;