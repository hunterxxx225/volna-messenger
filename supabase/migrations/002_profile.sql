-- Профили «Волны»: описание и аватарка.
-- Выполнить в Supabase → SQL Editor → New query → Run.

alter table public.profiles add column if not exists bio text;
alter table public.profiles add column if not exists avatar text;

-- Ограничения на длину (не обязательны, но берегут от мусора)
alter table public.profiles drop constraint if exists profiles_bio_len;
alter table public.profiles add constraint profiles_bio_len
  check (bio is null or char_length(bio) <= 200);

alter table public.profiles drop constraint if exists profiles_avatar_len;
alter table public.profiles add constraint profiles_avatar_len
  check (avatar is null or char_length(avatar) <= 8);
