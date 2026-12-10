-- «Волна» в Supabase: таблицы, доступ, функции.
-- Выполнить целиком в Supabase → SQL Editor → New query → Run.

create extension if not exists pgcrypto;

-- ---------- таблицы ----------

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text not null,
  color text not null default '#65aadd',
  created_at timestamptz not null default now()
);

create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  type text not null check (type in ('dm', 'group')),
  title text,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.chat_members (
  chat_id uuid not null references public.chats(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (chat_id, user_id)
);

create table if not exists public.messages (
  id bigint generated always as identity primary key,
  chat_id uuid not null references public.chats(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'text' check (kind in ('text', 'photo', 'video_note', 'file')),
  text text,
  media_url text,
  duration double precision,
  created_at timestamptz not null default now()
);
create index if not exists messages_chat_idx on public.messages (chat_id, id desc);

create table if not exists public.reads (
  chat_id uuid not null references public.chats(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_id bigint not null default 0,
  primary key (chat_id, user_id)
);

create table if not exists public.typing (
  chat_id uuid not null references public.chats(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  ts timestamptz not null default now(),
  primary key (chat_id, user_id)
);

-- ---------- вспомогательное ----------

create or replace function public.is_member(c uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from chat_members where chat_id = c and user_id = auth.uid()
  );
$$;

-- ---------- доступ ----------

alter table public.profiles enable row level security;
alter table public.chats enable row level security;
alter table public.chat_members enable row level security;
alter table public.messages enable row level security;
alter table public.reads enable row level security;
alter table public.typing enable row level security;

drop policy if exists profiles_read on public.profiles;
drop policy if exists profiles_insert on public.profiles;
drop policy if exists profiles_update on public.profiles;
create policy profiles_read on public.profiles
  for select to authenticated using (true);
create policy profiles_insert on public.profiles
  for insert to authenticated with check (id = auth.uid());
create policy profiles_update on public.profiles
  for update to authenticated using (id = auth.uid());

drop policy if exists chats_read on public.chats;
drop policy if exists chats_insert on public.chats;
create policy chats_read on public.chats
  for select to authenticated using (public.is_member(id));
create policy chats_insert on public.chats
  for insert to authenticated with check (created_by = auth.uid());

drop policy if exists members_read on public.chat_members;
drop policy if exists members_insert on public.chat_members;
create policy members_read on public.chat_members
  for select to authenticated using (public.is_member(chat_id));
create policy members_insert on public.chat_members
  for insert to authenticated with check (
    exists (select 1 from public.chats c
            where c.id = chat_id and c.created_by = auth.uid())
  );

drop policy if exists messages_read on public.messages;
drop policy if exists messages_insert on public.messages;
create policy messages_read on public.messages
  for select to authenticated using (public.is_member(chat_id));
create policy messages_insert on public.messages
  for insert to authenticated with check (
    user_id = auth.uid() and public.is_member(chat_id)
  );

drop policy if exists reads_read on public.reads;
drop policy if exists reads_insert on public.reads;
drop policy if exists reads_update on public.reads;
create policy reads_read on public.reads
  for select to authenticated using (public.is_member(chat_id));
create policy reads_insert on public.reads
  for insert to authenticated with check (
    user_id = auth.uid() and public.is_member(chat_id)
  );
create policy reads_update on public.reads
  for update to authenticated using (user_id = auth.uid());

drop policy if exists typing_read on public.typing;
drop policy if exists typing_insert on public.typing;
drop policy if exists typing_update on public.typing;
create policy typing_read on public.typing
  for select to authenticated using (public.is_member(chat_id));
create policy typing_insert on public.typing
  for insert to authenticated with check (
    user_id = auth.uid() and public.is_member(chat_id)
  );
create policy typing_update on public.typing
  for update to authenticated using (user_id = auth.uid());

-- ---------- чаты ----------

create or replace function public.create_dm(other uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  cid uuid;
begin
  if me is null then raise exception 'Нужно войти'; end if;
  if other = me then raise exception 'Нельзя начать чат с собой'; end if;
  select c.id into cid
    from chats c
    join chat_members a on a.chat_id = c.id and a.user_id = me
    join chat_members b on b.chat_id = c.id and b.user_id = other
   where c.type = 'dm'
   limit 1;
  if cid is not null then return cid; end if;

  insert into chats(type, created_by) values ('dm', me) returning id into cid;
  insert into chat_members(chat_id, user_id) values (cid, me), (cid, other);
  return cid;
end;
$$;

create or replace function public.create_group(gtitle text, members uuid[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  cid uuid;
  m uuid;
begin
  if me is null then raise exception 'Нужно войти'; end if;

  insert into chats(type, title, created_by)
  values ('group', coalesce(nullif(gtitle, ''), 'Группа'), me)
  returning id into cid;

  insert into chat_members(chat_id, user_id) values (cid, me);

  foreach m in array members loop
    if m is not null and m <> me then
      insert into chat_members(chat_id, user_id) values (cid, m)
      on conflict do nothing;
    end if;
  end loop;

  return cid;
end;
$$;

-- Список чатов с последним сообщением, непрочитанными и «печатает…»
create or replace function public.api_chats()
returns table (
  chat_id uuid,
  ctype text,
  title text,
  color text,
  peer_id uuid,
  peer_username text,
  member_count int,
  unread int,
  peer_last_read bigint,
  last_id bigint,
  last_user_id uuid,
  last_author text,
  last_kind text,
  last_text text,
  last_media text,
  last_duration double precision,
  last_ts timestamptz,
  typing_names text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select auth.uid() as uid),
  mine as (
    select c.id, c.type, c.title
      from chats c
      join chat_members cm on cm.chat_id = c.id
      join me on me.uid = cm.user_id
  ),
  peer as (
    select cm.chat_id, p.id, p.username, p.color
      from chat_members cm
      join profiles p on p.id = cm.user_id
      cross join me
     where cm.user_id <> me.uid
  ),
  lastm as (
    select distinct on (m.chat_id) m.*
      from messages m
      join mine on mine.id = m.chat_id
     order by m.chat_id, m.id desc
  ),
  myread as (
    select r.chat_id, r.last_id from reads r join me on me.uid = r.user_id
  )
  select
    mine.id,
    mine.type,
    mine.title,
    coalesce(peer.color, '#65aadd'),
    peer.id,
    peer.username,
    (select count(*)::int from chat_members cm2 where cm2.chat_id = mine.id),
    (select count(*)::int from messages msg
      where msg.chat_id = mine.id
        and msg.id > coalesce((select myread.last_id from myread where myread.chat_id = mine.id), 0)
        and msg.user_id <> (select uid from me)),
    coalesce((select r2.last_id from reads r2
              where r2.chat_id = mine.id and r2.user_id = peer.id), 0),
    lastm.id,
    lastm.user_id,
    pr.display_name,
    lastm.kind,
    lastm.text,
    lastm.media_url,
    lastm.duration,
    lastm.created_at,
    coalesce((select array_agg(p2.display_name)
              from typing t
              join profiles p2 on p2.id = t.user_id
              where t.chat_id = mine.id
                and t.ts > now() - interval '6 seconds'
                and t.user_id <> (select uid from me)), '{}'::text[])
  from mine
  left join peer on peer.chat_id = mine.id
  left join lastm on lastm.chat_id = mine.id
  left join profiles pr on pr.id = lastm.user_id
  where mine.type = 'group' or peer.id is not null
  order by coalesce(lastm.id, 0) desc;
$$;

-- ---------- файлы (кружки, фото, вложения) ----------

insert into storage.buckets (id, name, public)
values ('media', 'media', true)
on conflict (id) do nothing;

drop policy if exists media_read on storage.objects;
drop policy if exists media_write on storage.objects;
create policy media_read on storage.objects
  for select using (bucket_id = 'media');
create policy media_write on storage.objects
  for insert to authenticated with check (bucket_id = 'media');
