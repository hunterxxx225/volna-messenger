alter table public.profiles add column if not exists premium boolean not null default false;
alter table public.profiles add column if not exists premium_until timestamptz;

create table if not exists public.vip_codes (
  code text primary key,
  days integer not null,
  used_by uuid references auth.users(id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.vip_codes enable row level security;

drop policy if exists vip_codes_select on public.vip_codes;
drop policy if exists vip_codes_insert on public.vip_codes;

create policy vip_codes_select on public.vip_codes
  for select to authenticated using (false);

create policy vip_codes_insert on public.vip_codes
  for insert to authenticated with check (false);