-- 036: приватные чаты/группы/каналы по @юзернейму и volna://, заявки на вступление
alter table public.chats add column if not exists username text;
alter table public.chats add column if not exists is_private boolean not null default true;
update public.chats set is_private = true where type in ('group', 'channel') and is_private is not true;
alter table public.chats alter column is_private set default true;

create unique index if not exists chats_username_uq on public.chats (lower(username)) where username is not null;

create table if not exists public.chat_join_requests (
  id bigserial primary key,
  chat_id uuid not null references public.chats(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null
);
create unique index if not exists chat_join_pending_uq
  on public.chat_join_requests(chat_id, user_id) where status = 'pending';
create index if not exists chat_join_chat_idx on public.chat_join_requests(chat_id, status);
alter table public.chat_join_requests enable row level security;
drop policy if exists chat_join_read on public.chat_join_requests;
create policy chat_join_read on public.chat_join_requests
  for select to authenticated using (user_id = auth.uid() or public.is_member(chat_id));

-- Нормализация адреса чата
create or replace function public.norm_chat_username(p text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  s text := lower(btrim(coalesce(p, '')));
begin
  if s like 'volna://%' then s := substr(s, 9); end if;
  if s like '@%' then s := substr(s, 2); end if;
  s := regexp_replace(s, '[^a-z0-9_]', '', 'g');
  return nullif(s, '');
end;
$$;

create or replace function public.chat_username_free(p text, p_ignore uuid default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1 from public.chats c
     where lower(c.username) = lower(p) and (p_ignore is null or c.id <> p_ignore)
  );
$$;

-- Создание канала: всегда приватный, с волновым адресом
drop function if exists public.create_channel(text, text, boolean);
create or replace function public.create_channel(
  ctitle text,
  cabout text default '',
  cprivate boolean default true,
  cusername text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  cid uuid;
  uname text := public.norm_chat_username(cusername);
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  if uname is null then
    uname := 'ch_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  end if;
  if uname !~ '^[a-z0-9_]{3,24}$' then raise exception 'E_CHATNAME'; end if;
  if not public.chat_username_free(uname, null) then raise exception 'E_CHAT_TAKEN'; end if;

  insert into public.chats(type, title, about, created_by, is_private, username, is_official)
  values ('channel', coalesce(nullif(btrim(ctitle), ''), 'Канал'),
          nullif(btrim(coalesce(cabout, '')), ''), me, true, uname, false)
  returning id into cid;
  insert into public.chat_members(chat_id, user_id, role) values (cid, me, 'owner');
  return cid;
end;
$$;

-- Создание группы: всегда приватная, можно без участников, вступление по заявке
drop function if exists public.create_group(text, uuid[], boolean);
drop function if exists public.create_group(text, uuid[]);
create or replace function public.create_group(
  gtitle text,
  members uuid[] default '{}',
  gprivate boolean default true,
  gusername text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  cid uuid;
  m uuid;
  uname text := public.norm_chat_username(gusername);
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  if uname is null then
    uname := 'grp_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 9);
  end if;
  if uname !~ '^[a-z0-9_]{3,24}$' then raise exception 'E_CHATNAME'; end if;
  if not public.chat_username_free(uname, null) then raise exception 'E_CHAT_TAKEN'; end if;

  insert into public.chats(type, title, created_by, is_private, username, is_official)
  values ('group', coalesce(nullif(btrim(gtitle), ''), 'Группа'), me, true, uname, false)
  returning id into cid;
  insert into public.chat_members(chat_id, user_id, role) values (cid, me, 'owner');

  if members is not null then
    foreach m in array members loop
      if m is not null and m <> me then
        insert into public.chat_members(chat_id, user_id, role) values (cid, m, 'member')
        on conflict do nothing;
      end if;
    end loop;
  end if;
  return cid;
end;
$$;

-- Установка/смена адреса чата владельцем или админом
create or replace function public.set_chat_username(cid uuid, p_username text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  uname text := public.norm_chat_username(p_username);
  myrole text;
  ctype text;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select c.type, cm.role into ctype, myrole
    from public.chats c
    join public.chat_members cm on cm.chat_id = c.id and cm.user_id = me
   where c.id = cid;
  if ctype is null or ctype = 'dm' then raise exception 'E_NOT_CHAT'; end if;
  if myrole not in ('owner', 'admin') then raise exception 'E_OWNER_ONLY'; end if;
  if uname is null or uname !~ '^[a-z0-9_]{3,24}$' then raise exception 'E_CHATNAME'; end if;
  if not public.chat_username_free(uname, cid) then raise exception 'E_CHAT_TAKEN'; end if;
  update public.chats set username = uname where id = cid;
  return uname;
end;
$$;
grant execute on function public.set_chat_username(uuid, text) to authenticated;

-- Заявка на вступление в группу/канал (или сразу вступление, если чат вдруг публичный)
create or replace function public.request_join(p_chat uuid)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c record;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into c from public.chats where id = p_chat and type in ('group', 'channel');
  if c is null then raise exception 'E_NOT_CHAT'; end if;
  if exists (select 1 from public.chat_members where chat_id = p_chat and user_id = me) then
    return 'joined';
  end if;
  if coalesce(c.is_private, true) = false then
    insert into public.chat_members(chat_id, user_id, role) values (p_chat, me, 'member')
    on conflict do nothing;
    return 'joined';
  end if;
  if exists (select 1 from public.chat_join_requests
              where chat_id = p_chat and user_id = me and status = 'pending') then
    return 'pending';
  end if;
  insert into public.chat_join_requests(chat_id, user_id) values (p_chat, me);
  return 'pending';
end;
$$;
grant execute on function public.request_join(uuid) to authenticated;

-- Прямое вступление в приватный чат запрещено — только по заявке
create or replace function public.join_channel(cid uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  c record;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into c from public.chats where id = cid and type in ('channel', 'group');
  if c is null then raise exception 'E_NOT_CHAT'; end if;
  if exists (select 1 from public.chat_members where chat_id = cid and user_id = me) then return; end if;
  if coalesce(c.is_private, true) then raise exception 'E_REQUEST_ONLY'; end if;
  insert into public.chat_members(chat_id, user_id, role) values (cid, me, 'member')
  on conflict do nothing;
end;
$$;

-- Список заявок для владельца/админа
create or replace function public.chat_join_requests_list(cid uuid)
returns table (
  id bigint, user_id uuid, username text, display_name text,
  color text, avatar text, created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select r.id, r.user_id, p.username, p.display_name, p.color, p.avatar, r.created_at
    from public.chat_join_requests r
    join public.profiles p on p.id = r.user_id
   where r.chat_id = cid
     and r.status = 'pending'
     and exists (select 1 from public.chat_members m
                  where m.chat_id = cid and m.user_id = auth.uid() and m.role in ('owner', 'admin'))
   order by r.id;
$$;

create or replace function public.decide_join_request(p_request bigint, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  r record;
  myrole text;
begin
  if me is null then raise exception 'E_NO_USER'; end if;
  select * into r from public.chat_join_requests where id = p_request for update;
  if r is null then raise exception 'E_NOT_LISTING'; end if;
  select role into myrole from public.chat_members where chat_id = r.chat_id and user_id = me;
  if myrole not in ('owner', 'admin') then raise exception 'E_OWNER_ONLY'; end if;
  update public.chat_join_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_at = now(), decided_by = me
   where id = p_request;
  if p_approve then
    insert into public.chat_members(chat_id, user_id, role) values (r.chat_id, r.user_id, 'member')
    on conflict do nothing;
  end if;
end;
$$;
grant execute on function public.chat_join_requests_list(uuid) to authenticated;
grant execute on function public.decide_join_request(bigint, boolean) to authenticated;

-- Поиск по @юзернейму / volna://адресу
create or replace function public.resolve_ref(p_ref text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  raw text := lower(btrim(coalesce(p_ref, '')));
  uname text;
  ch record;
  pr record;
  mem boolean;
  req boolean;
begin
  if raw = '' then return null; end if;

  if raw like 'volna://%' then
    uname := substr(raw, 9);
    uname := regexp_replace(uname, '[^a-z0-9_]', '', 'g');
    select c.*, (select count(*)::int from public.chat_members m where m.chat_id = c.id) as members_count
      into ch
      from public.chats c
     where lower(c.username) = uname and c.type in ('group', 'channel')
     limit 1;
    if ch.id is not null then
      mem := exists (select 1 from public.chat_members where chat_id = ch.id and user_id = auth.uid());
      req := exists (select 1 from public.chat_join_requests where chat_id = ch.id and user_id = auth.uid() and status = 'pending');
      return jsonb_build_object(
        'kind', ch.type,
        'chat_id', ch.id,
        'title', coalesce(nullif(ch.title, ''), 'Чат'),
        'about', coalesce(ch.about, ''),
        'username', ch.username,
        'members', ch.members_count,
        'joined', mem,
        'requested', req,
        'private', coalesce(ch.is_private, true),
        'official', coalesce(ch.is_official, false),
        'owner_id', ch.created_by
      );
    end if;
    return null;
  end if;

  if raw like '@%' then
    uname := substr(raw, 2);
    uname := regexp_replace(uname, '[^a-z0-9_]', '', 'g');
    select p.* into pr from public.profiles p where lower(p.username) = uname limit 1;
    if pr.id is not null then
      return jsonb_build_object(
        'kind', 'user',
        'user_id', pr.id,
        'username', pr.username,
        'name', pr.display_name,
        'color', pr.color,
        'avatar', coalesce(pr.avatar, ''),
        'avatar_url', coalesce(pr.avatar_url, ''),
        'bio', coalesce(pr.bio, ''),
        'badges', coalesce(pr.badges, ''),
        'status', coalesce(pr.status, '')
      );
    end if;
    return null;
  end if;

  -- без префикса: сначала чат по адресу, затем пользователь
  uname := regexp_replace(raw, '[^a-z0-9_]', '', 'g');
  select c.*, (select count(*)::int from public.chat_members m where m.chat_id = c.id) as members_count
    into ch
    from public.chats c
   where lower(c.username) = uname and c.type in ('group', 'channel')
   limit 1;
  if ch.id is not null then
    mem := exists (select 1 from public.chat_members where chat_id = ch.id and user_id = auth.uid());
    req := exists (select 1 from public.chat_join_requests where chat_id = ch.id and user_id = auth.uid() and status = 'pending');
    return jsonb_build_object(
      'kind', ch.type, 'chat_id', ch.id,
      'title', coalesce(nullif(ch.title, ''), 'Чат'), 'about', coalesce(ch.about, ''),
      'username', ch.username, 'members', ch.members_count,
      'joined', mem, 'requested', req,
      'private', coalesce(ch.is_private, true), 'official', coalesce(ch.is_official, false),
      'owner_id', ch.created_by
    );
  end if;
  select p.* into pr from public.profiles p where lower(p.username) = uname limit 1;
  if pr.id is not null then
    return jsonb_build_object(
      'kind', 'user', 'user_id', pr.id, 'username', pr.username,
      'name', pr.display_name, 'color', pr.color,
      'avatar', coalesce(pr.avatar, ''), 'avatar_url', coalesce(pr.avatar_url, ''),
      'bio', coalesce(pr.bio, ''), 'badges', coalesce(pr.badges, ''), 'status', coalesce(pr.status, '')
    );
  end if;
  return null;
end;
$$;
grant execute on function public.resolve_ref(text) to authenticated;

-- Каталог каналов: только мои каналы/каналы, где я участник (все приватные)
drop function if exists public.channel_list(text);
create or replace function public.channel_list(q text default '')
returns table (id uuid, title text, about text, members int, joined boolean, is_private boolean, is_official boolean, username text)
language sql
stable
security definer
set search_path = public
as $$
  select c.id, c.title, c.about,
         (select count(*)::int from public.chat_members m where m.chat_id = c.id),
         true,
         true,
         coalesce(c.is_official, false),
         c.username
    from public.chats c
   where c.type = 'channel'
     and exists (select 1 from public.chat_members m2
                  where m2.chat_id = c.id and m2.user_id = auth.uid())
     and (coalesce(q, '') = '' or c.title ilike '%' || q || '%' or coalesce(c.about, '') ilike '%' || q || '%'
          or coalesce(c.username, '') ilike '%' || q || '%')
   order by coalesce(c.is_official, false) desc, c.created_at desc
   limit 50;
$$;
