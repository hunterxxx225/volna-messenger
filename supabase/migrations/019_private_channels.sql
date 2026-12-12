-- 019: приватные каналы и группы + предпросмотр канала

alter table public.chats add column if not exists is_private boolean not null default false;

-- создание канала с приватностью
drop function if exists public.create_channel(text, text, boolean);
create or replace function public.create_channel(ctitle text, cabout text default '', cprivate boolean default false)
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
  insert into chats(type, title, about, created_by, is_private)
  values ('channel', coalesce(nullif(ctitle, ''), 'Канал'), nullif(cabout, ''), me, coalesce(cprivate, false))
  returning id into cid;
  insert into chat_members(chat_id, user_id, role) values (cid, me, 'owner');
  return cid;
end;
$$;

-- создание группы с приватностью
drop function if exists public.create_group(text, uuid[], boolean);
create or replace function public.create_group(gtitle text, members uuid[], gprivate boolean default false)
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

  insert into chats(type, title, created_by, is_private)
  values ('group', coalesce(nullif(gtitle, ''), 'Группа'), me, coalesce(gprivate, false))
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

-- вступление в канал: приватный — только по приглашению
create or replace function public.join_channel(cid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  priv boolean;
begin
  if me is null then raise exception 'Нужно войти'; end if;
  select is_private into priv from chats where id = cid and type = 'channel';
  if priv is null then raise exception 'Это не канал'; end if;
  if priv and not exists (select 1 from chat_members where chat_id = cid and user_id = me) then
    raise exception 'Канал приватный — вступить можно только по приглашению';
  end if;
  insert into chat_members(chat_id, user_id, role) values (cid, me, 'member')
  on conflict do nothing;
end;
$$;

-- каталог каналов: публичные + приватные, где я уже участник
drop function if exists public.channel_list(text);
create or replace function public.channel_list(q text default '')
returns table (id uuid, title text, about text, members int, joined boolean, is_private boolean)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.title, c.about,
         (select count(*)::int from chat_members m where m.chat_id = c.id),
         exists (select 1 from chat_members m2
                  where m2.chat_id = c.id and m2.user_id = auth.uid()),
         coalesce(c.is_private, false)
    from chats c
   where c.type = 'channel'
     and (coalesce(c.is_private, false) = false
          or exists (select 1 from chat_members m3
                      where m3.chat_id = c.id and m3.user_id = auth.uid()))
     and (coalesce(q, '') = '' or c.title ilike '%' || q || '%' or coalesce(c.about, '') ilike '%' || q || '%')
   order by c.created_at desc
   limit 50;
$$;

-- предпросмотр канала без подписки: только шапка, без сообщений
drop function if exists public.channel_preview(uuid);
create or replace function public.channel_preview(cid uuid)
returns table (
  id uuid, title text, about text, members int,
  is_private boolean, joined boolean, owner_name text, owner_id uuid
)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.title, c.about,
         (select count(*)::int from chat_members m where m.chat_id = c.id),
         coalesce(c.is_private, false),
         exists (select 1 from chat_members m2
                  where m2.chat_id = c.id and m2.user_id = auth.uid()),
         p.display_name,
         c.created_by
    from chats c
    left join profiles p on p.id = c.created_by
   where c.id = cid and c.type = 'channel';
$$;

-- список чатов с is_private (поверх последней версии из 011)
drop function if exists public.api_chats();

create or replace function public.api_chats()
returns table (
  chat_id uuid,
  ctype text,
  title text,
  about text,
  role text,
  avatar text,
  avatar_url text,
  color text,
  peer_id uuid,
  peer_username text,
  peer_badges text,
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
  typing_names text[],
  is_private boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select auth.uid() as uid),
  mine as (
    select c.id, c.type, c.title, c.about, c.avatar, c.avatar_url, cm.role, coalesce(c.is_private, false) as is_private
      from chats c
      join chat_members cm on cm.chat_id = c.id
      join me on me.uid = cm.user_id
  ),
  peer as (
    select cm.chat_id, p.id, p.username, p.color, p.badges
      from chat_members cm
      join chats c on c.id = cm.chat_id and c.type = 'dm'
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
    mine.about,
    mine.role,
    mine.avatar,
    mine.avatar_url,
    coalesce(peer.color, '#65aadd'),
    peer.id,
    peer.username,
    peer.badges,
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
                and t.user_id <> (select uid from me)), '{}'::text[]),
    mine.is_private
  from mine
  left join peer on peer.chat_id = mine.id
  left join lastm on lastm.chat_id = mine.id
  left join profiles pr on pr.id = lastm.user_id
  where mine.type in ('group', 'channel') or peer.id is not null
  order by coalesce(lastm.id, 0) desc;
$$;