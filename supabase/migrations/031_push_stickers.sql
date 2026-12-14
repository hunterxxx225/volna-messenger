-- 031: image stickers, anonymous bug reports, push delivery log

-- sticker messages
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('text', 'photo', 'video_note', 'file', 'voice', 'video', 'poll', 'sticker'));

-- reports: allow anonymous bug reports from the site
alter table public.reports alter column reporter_id drop not null;

drop policy if exists reports_anon_bug on public.reports;
create policy reports_anon_bug on public.reports
  for insert to anon with check (reporter_id is null and kind = 'bug');

grant insert on public.reports to anon;

-- push delivery log (dedupe)
create table if not exists public.push_sent (
  message_id bigint not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

alter table public.push_sent enable row level security;
