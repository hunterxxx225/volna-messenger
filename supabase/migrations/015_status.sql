-- 015: короткий статус профиля и статистика пользователя.
alter table public.profiles add column if not exists status text;

create or replace function public.user_stats(uid uuid)
returns table (messages int, media int, chats int, days int, created timestamptz)
language sql
stable
security definer
set search_path = public
as $$
  select
    (select count(*)::int from messages m where m.user_id = uid and not m.deleted),
    (select count(*)::int from messages m where m.user_id = uid and not m.deleted
       and m.kind in ('photo','video','video_note','voice','file')),
    (select count(distinct cm.chat_id)::int from chat_members cm where cm.user_id = uid),
    greatest(1, (now()::date - p.created_at::date) + 1),
    p.created_at
  from profiles p where p.id = uid;
$$;
