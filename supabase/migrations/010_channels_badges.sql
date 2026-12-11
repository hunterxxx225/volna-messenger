-- 010: каналы, роли в чатах, галочки владельца/подтверждения.
-- Выполнить в Supabase -> SQL Editor -> Run (один раз).

-- ---------- структура ----------
alter table public.chats drop constraint if exists chats_type_check;
alter table public.chats add constraint chats_type_check check (type in ('dm', 'group', 'channel'));
alter table public.chats add column if not exists about text;
alter table public.chat_members add column if not exists role text not null default 'member';
alter table public.profiles add column if not exists badges text not null default '';

update public.chat_members cm
   set role = 'owner'
  from public.chats c
 where c.id = cm.chat_id
   and c.created_by = cm.user_id
   and c.type in ('group', 'channel')
   and cm.role = 'member';

update public.profiles set badges = 'owner,verified' where username = 'hunterxxx';

-- ---------- кто может писать ----------
create or replace function public.can_post(c uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from chats ch
      join chat_members m on m.chat_id = ch.id and m.user_id = auth.uid()
     where ch.id = c
       and (ch.type <> 'channel' or m.role in ('owner', 'admin'))
  );
$$;

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages
  for insert to authenticated with check (user_id = auth.uid() and public.can_post(chat_id));

-- ---------- каналы ----------
create or replace function public.create_channel(ctitle text, cabout text default '')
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
  insert into chats(type, title, about, created_by)
  values ('channel', coalesce(nullif(ctitle, ''), 'Канал'), nullif(cabout, ''), me)
  returning id into cid;
  insert into chat_members(chat_id, user_id, role) values (cid, me, 'owner');
  return cid;
end;
$$;

create or replace function public.join_channel(cid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Нужно войти'; end if;
  if not exists (select 1 from chats where id = cid and type = 'channel') then
    raise exception 'Это не канал';
  end if;
  insert into chat_members(chat_id, user_id, role) values (cid, me, 'member')
  on conflict do nothing;
end;
$$;

create or replace function public.leave_channel(cid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  r text;
begin
  if me is null then raise exception 'Нужно войти'; end if;
  select role into r from chat_members where chat_id = cid and user_id = me;
  if r = 'owner' then raise exception 'Владелец не может покинуть канал'; end if;
  delete from chat_members where chat_id = cid and user_id = me;
end;
$$;

create or replace function public.set_member_role(cid uuid, uid uuid, newrole text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  myrole text;
begin
  select role into myrole from chat_members where chat_id = cid and user_id = me;
  if myrole is distinct from 'owner' then raise exception 'Менять роли может только владелец'; end if;
  if newrole not in ('admin', 'member') then raise exception 'Неизвестная роль'; end if;
  if uid = me then raise exception 'Нельзя менять свою роль'; end if;
  update chat_members set role = newrole where chat_id = cid and user_id = uid;
end;
$$;

create or replace function public.add_chat_member(cid uuid, uid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  myrole text;
begin
  select role into myrole from chat_members where chat_id = cid and user_id = me;
  if myrole not in ('owner', 'admin') then raise exception 'Добавлять участников могут админы'; end if;
  insert into chat_members(chat_id, user_id, role) values (cid, uid, 'member')
  on conflict do nothing;
end;
$$;

-- ---------- списки ----------
drop function if exists public.api_chats();

create or replace function public.api_chats()
returns table (
  chat_id uuid,
  ctype text,
  title text,
  about text,
  role text,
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
    select c.id, c.type, c.title, c.about, cm.role
      from chats c
      join chat_members cm on cm.chat_id = c.id
      join me on me.uid = cm.user_id
  ),
  peer as (
    select cm.chat_id, p.id, p.username, p.color, p.badges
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
    mine.about,
    mine.role,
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

create or replace function public.channel_list(q text default '')
returns table (id uuid, title text, about text, members int, joined boolean)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.title, c.about,
         (select count(*)::int from chat_members m where m.chat_id = c.id),
         exists (select 1 from chat_members m2
                  where m2.chat_id = c.id and m2.user_id = auth.uid())
    from chats c
   where c.type = 'channel'
     and (coalesce(q, '') = '' or c.title ilike '%' || q || '%' or coalesce(c.about, '') ilike '%' || q || '%')
   order by c.created_at desc
   limit 50;
$$;

create or replace function public.chat_members_list(cid uuid)
returns table (
  id uuid, username text, display_name text, color text,
  avatar text, badges text, role text
)
language sql
stable
security definer
set search_path = public
as $$
  select p.id, p.username, p.display_name, p.color, p.avatar, p.badges, cm.role
    from chat_members cm
    join profiles p on p.id = cm.user_id
   where cm.chat_id = cid
     and exists (select 1 from chat_members me
                  where me.chat_id = cid and me.user_id = auth.uid())
   order by case cm.role when 'owner' then 0 when 'admin' then 1 else 2 end, p.display_name;
$$;
