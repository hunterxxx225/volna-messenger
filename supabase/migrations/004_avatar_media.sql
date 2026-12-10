-- Аватарка-медиа: фото или короткое видео.
-- Выполнить в Supabase → SQL Editor → New query → Run.

alter table public.profiles add column if not exists avatar_url text;

-- ссылка может быть длинной — старый лимит в 8 символов относился к эмодзи
alter table public.profiles drop constraint if exists profiles_avatar_len;
alter table public.profiles add constraint profiles_avatar_len
  check (avatar is null or char_length(avatar) <= 8);
