-- 044: Волна 3.0 — галочки каналов, экономика со стриком, RPC уведомлений для Android
alter table public.chats add column if not exists verified boolean not null default false;

alter table public.profiles add column if not exists bonus_streak integer not null default 0;
alter table public.profiles alter column coins set default 200;

create or replace function public.claim_daily()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  last_ts timestamptz;
  streak integer := 0;
  bonus integer;
  rewards integer[] := array[50, 75, 100, 150, 200, 300, 500];
begin
  if uid is null then raise exception 'E_NO_USER'; end if;
  select last_bonus, coalesce(bonus_streak, 0) into last_ts, streak
    from public.profiles where id = uid for update;
  if last_ts is not null and last_ts > now() - interval '20 hours' then
    raise exception 'E_ALREADY_CLAIMED';
  end if;
  if last_ts is not null and last_ts > now() - interval '44 hours' then
    streak := (streak % 7) + 1;
  else
    streak := 1;
  end if;
  bonus := rewards[streak];
  update public.profiles
     set coins = coins + bonus, last_bonus = now(), bonus_streak = streak
   where id = uid;
  return bonus;
end;
$$;
grant execute on function public.claim_daily() to authenticated;

drop function if exists public.notifications_poll(bigint);
create function public.notifications_poll(p_after bigint default 0)
returns table (
  id bigint,
  chat_id uuid,
  chat_title text,
  author text,
  kind text,
  body text,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select m.id,
         m.chat_id,
         case when c.type = 'dm'
              then coalesce(p.display_name, p.username, 'Волна')
              else coalesce(nullif(c.title, ''), 'Чат')
         end as chat_title,
         coalesce(p.display_name, p.username, 'Волна') as author,
         m.kind,
         coalesce(nullif(m.text, ''),
           case m.kind
             when 'photo' then 'Фото'
             when 'video' then 'Видео'
             when 'video_note' then 'Кружок'
             when 'voice' then 'Голосовое сообщение'
             when 'file' then 'Файл'
             when 'poll' then 'Опрос'
             when 'sticker' then 'Стикер'
             else 'Сообщение'
           end) as body,
         m.created_at
    from public.messages m
    join public.chat_members cm on cm.chat_id = m.chat_id and cm.user_id = auth.uid()
    join public.chats c on c.id = m.chat_id
    left join public.profiles p on p.id = m.user_id
   where m.id > coalesce(p_after, 0)
     and m.user_id <> auth.uid()
     and coalesce(m.deleted, false) = false
   order by m.id asc
   limit 20;
$$;
grant execute on function public.notifications_poll(bigint) to authenticated;
create or replace function public.notifications_max_id()
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(max(m.id), 0)
    from public.messages m
    join public.chat_members cm on cm.chat_id = m.chat_id and cm.user_id = auth.uid()
   where m.user_id <> auth.uid()
     and coalesce(m.deleted, false) = false;
$$;
grant execute on function public.notifications_max_id() to authenticated;
