create table if not exists public.stories (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('photo', 'video')),
  media text not null,
  text text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  deleted boolean not null default false
);

create index if not exists stories_active_idx
  on public.stories (user_id, expires_at)
  where deleted = false;

create table if not exists public.story_views (
  story_id bigint not null references public.stories(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key (story_id, user_id)
);

alter table public.stories enable row level security;
alter table public.story_views enable row level security;

drop policy if exists stories_read on public.stories;
drop policy if exists stories_insert on public.stories;
drop policy if exists stories_update on public.stories;

create policy stories_read on public.stories
  for select to authenticated
  using (deleted = false and expires_at > now());

create policy stories_insert on public.stories
  for insert to authenticated
  with check (user_id = auth.uid());

create policy stories_update on public.stories
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists story_views_read on public.story_views;
drop policy if exists story_views_insert on public.story_views;

create policy story_views_read on public.story_views
  for select to authenticated using (true);

create policy story_views_insert on public.story_views
  for insert to authenticated
  with check (user_id = auth.uid());
