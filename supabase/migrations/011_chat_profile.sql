-- 011: аватар и название групп/каналов + фикс дублей групп в списке чатов.
-- Выполнить в Supabase -> SQL Editor -> Run (один раз).

alter table public.chats add column if not exists avatar text;
alter table public.chats add column if not exists avatar_url text;

-- ---------- редактирование чата владельцем/админом ----------
create or replace function public.update_chat_info(
  cid uuid,
  ctitle text default null,
  cabout text default null,
  cavatar text default null,
  cavatar_url text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  myrole text;
  ctype text;
begin
  if me is null then raise exception 'Нужно войти'; end if;
  select c.type, m.role into ctype, myrole
    from chats c
    join chat_members m on m.chat_id = c.id and m.user_id = me
   where c.id = cid;
  if ctype is null then raise exception 'Чат не найден'; end if;
  if ctype = 'dm' then raise exception 'Личный чат менять нельзя'; end if;
  if myrole not in ('owner', 'admin') then
    raise exception 'Менять чат могут владелец и админы';
  end if;
  if ctitle is not null and length(btrim(ctitle)) = 0 then
    raise exception 'Название не может быть пустым';
  end if;

  update chats set
    title = case when ctitle is not null then left(btrim(ctitle), 60) else title end,
    about = case when cabout is not null then nullif(left(btrim(cabout), 200), '') else about end,
    avatar = case when cavatar is not null then nullif(cavatar, '') else avatar end,
    avatar_url = case when cavatar_url is not null then nullif(cavatar_url, '') else avatar_url end
  where id = cid;
end;
$$;

-- ---------- список чатов без дублей ----------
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
  typing_names text[]
)
language sql
stable
security definer
set search_path = public
as $$
  with me as (select auth.uid() as uid),
  mine as (
    select c.id, c.type, c.title, c.about, c.avatar, c.avatar_url, cm.role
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
                and t.user_id <> (select uid from me)), '{}'::text[])
  from mine
  left join peer on peer.chat_id = mine.id
  left join lastm on lastm.chat_id = mine.id
  left join profiles pr on pr.id = lastm.user_id
  where mine.type in ('group', 'channel') or peer.id is not null
  order by coalesce(lastm.id, 0) desc;
$$;
