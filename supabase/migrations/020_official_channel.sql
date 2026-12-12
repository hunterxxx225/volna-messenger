-- 020: официальный канал Волны

alter table public.chats add column if not exists is_official boolean not null default false;

-- отметить канал «Volna» официальным
update public.chats set is_official = true
 where id = 'a1ace123-f9a8-449d-89b3-becc75d1a1f1'
   and type = 'channel';

-- список чатов: добавить признак официального канала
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
  is_private boolean,
  is_official boolean
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select auth.uid() as uid),
  mine as (
    select c.id, c.type, c.title, c.about, c.avatar, c.avatar_url, cm.role,
           coalesce(c.is_private, false) as is_private, coalesce(c.is_official, false) as is_official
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
    mine.is_private,
    mine.is_official
  from mine
  left join peer on peer.chat_id = mine.id
  left join lastm on lastm.chat_id = mine.id
  left join profiles pr on pr.id = lastm.user_id
  where mine.type in ('group', 'channel') or peer.id is not null
  order by coalesce(lastm.id, 0) desc;
$$;

-- каталог каналов: показывать официальные первыми
drop function if exists public.channel_list(text);
create or replace function public.channel_list(q text default '')
returns table (id uuid, title text, about text, members int, joined boolean, is_private boolean, is_official boolean)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.title, c.about,
         (select count(*)::int from chat_members m where m.chat_id = c.id),
         exists (select 1 from chat_members m2
                  where m2.chat_id = c.id and m2.user_id = auth.uid()),
         coalesce(c.is_private, false),
         coalesce(c.is_official, false)
    from chats c
   where c.type = 'channel'
     and (coalesce(c.is_private, false) = false
          or exists (select 1 from chat_members m3
                      where m3.chat_id = c.id and m3.user_id = auth.uid()))
     and (coalesce(q, '') = '' or c.title ilike '%' || q || '%' or coalesce(c.about, '') ilike '%' || q || '%')
   order by coalesce(c.is_official, false) desc, c.created_at desc
   limit 50;
$$;

-- предпросмотр: признак официальности
drop function if exists public.channel_preview(uuid);
create or replace function public.channel_preview(cid uuid)
returns table (
  id uuid, title text, about text, members int,
  is_private boolean, joined boolean, is_official boolean, owner_name text, owner_id uuid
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
         coalesce(c.is_official, false),
         p.display_name,
         c.created_by
    from chats c
    left join profiles p on p.id = c.created_by
   where c.id = cid and c.type = 'channel';
$$;