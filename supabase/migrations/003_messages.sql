-- «Волна»: изменение, удаление, пересылка и реакции на сообщения.
-- Выполнить в Supabase → SQL Editor → New query → Run.

alter table public.messages add column if not exists edited_at timestamptz;
alter table public.messages add column if not exists deleted boolean not null default false;
alter table public.messages add column if not exists forwarded_from text;

create table if not exists public.message_reactions (
  message_id bigint not null references public.messages(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

alter table public.message_reactions enable row level security;

drop policy if exists reactions_read on public.message_reactions;
create policy reactions_read on public.message_reactions
  for select to authenticated using (
    exists (select 1 from public.messages m
            where m.id = message_id and public.is_member(m.chat_id))
  );

drop policy if exists reactions_insert on public.message_reactions;
create policy reactions_insert on public.message_reactions
  for insert to authenticated with check (
    user_id = auth.uid()
    and exists (select 1 from public.messages m
                where m.id = message_id and public.is_member(m.chat_id))
  );

drop policy if exists reactions_update on public.message_reactions;
create policy reactions_update on public.message_reactions
  for update to authenticated using (user_id = auth.uid());

drop policy if exists reactions_delete on public.message_reactions;
create policy reactions_delete on public.message_reactions
  for delete to authenticated using (user_id = auth.uid());

-- править и удалять можно только свои сообщения
drop policy if exists messages_update on public.messages;
create policy messages_update on public.messages
  for update to authenticated
  using (user_id = auth.uid() and public.is_member(chat_id))
  with check (user_id = auth.uid() and public.is_member(chat_id));

-- защита от пустого собеседника (иначе падает chat_members_user_id_not_null)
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
  if other is null then raise exception 'Не указан собеседник'; end if;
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

  foreach m in array coalesce(members, '{}'::uuid[]) loop
    if m is not null and m <> me then
      insert into chat_members(chat_id, user_id) values (cid, m)
      on conflict do nothing;
    end if;
  end loop;

  return cid;
end;
$$;
