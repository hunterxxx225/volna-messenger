-- 008: вход по коду с почты (2FA).
-- Добавляет почту и признак 2FA в профиль и таблицу одноразовых кодов.
-- Сами коды создаются и проверяются только в Edge Functions (send-otp, check-otp).

alter table public.profiles add column if not exists email text;
alter table public.profiles add column if not exists twofa boolean not null default false;

create table if not exists public.otp_codes(
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  used boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists otp_codes_user_idx on public.otp_codes(user_id, created_at desc);

-- политик нет: клиент к таблице не обращается, только серверная функция
alter table public.otp_codes enable row level security;
