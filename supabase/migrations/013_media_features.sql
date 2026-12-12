-- 013: видео, закреплённые сообщения, личный канал и музыка профиля.

alter table public.chats add column if not exists pinned_id bigint;
alter table public.profiles add column if not exists music_url text;
alter table public.profiles add column if not exists music_title text;

alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('text', 'photo', 'video_note', 'file', 'voice', 'video'));

-- ---------- закреплённое сообщение ----------
create or replace function public.set_pinned(cid uuid, mid bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
  myrole text;
  ctype text;
  target bigint;
begin
  if me is null then raise exception 'Нужно войти'; end if;
  select c.type, m.role into ctype, myrole
    from chats c join chat_members m on m.chat_id = c.id and m.user_id = me
   where c.id = cid;
  if ctype is null then raise exception 'Нет доступа'; end if;
  if ctype in ('group', 'channel') and myrole not in ('owner', 'admin') then
    raise exception 'Закреплять могут админы';
  end if;
  target := nullif(mid, 0);
  if target is not null then
    if not exists (select 1 from messages where id = target and chat_id = cid and not deleted) then
      raise exception 'Сообщение не найдено';
    end if;
  end if;
  update chats set pinned_id = target where id = cid;
end;
$$;

-- ---------- личный канал ----------
create or replace function public.my_channel()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from chats
   where type = 'channel' and created_by = auth.uid()
   order by created_at
   limit 1;
$$;

create or replace function public.user_channel(uid uuid)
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
   where c.type = 'channel' and c.created_by = uid
   order by c.created_at
   limit 1;
$$;
