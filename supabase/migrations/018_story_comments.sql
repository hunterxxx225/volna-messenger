create table if not exists public.story_comments (
  id bigint generated always as identity primary key,
  story_id bigint not null references public.stories(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now()
);

create index if not exists story_comments_story_idx
  on public.story_comments (story_id, id);

alter table public.story_comments enable row level security;

drop policy if exists story_comments_read on public.story_comments;
drop policy if exists story_comments_insert on public.story_comments;

create policy story_comments_read on public.story_comments
  for select to authenticated using (true);

create policy story_comments_insert on public.story_comments
  for insert to authenticated
  with check (user_id = auth.uid());