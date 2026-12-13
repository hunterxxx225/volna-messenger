-- 028: настройка автоудаления сообщений в чате

create or replace function public.set_chat_ttl(p_chat uuid, p_hours integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  ctype text;
  role text;
  h integer := coalesce(p_hours, 0);
begin
  if not public.is_member(p_chat) then
    raise exception 'E_NO_ACCESS';
  end if;
  if h < 0 or h > 720 then
    raise exception 'E_HOURS_RANGE';
  end if;

  select type into ctype from public.chats where id = p_chat;
  if ctype is distinct from 'dm' then
    select cm.role into role
      from public.chat_members cm
     where cm.chat_id = p_chat and cm.user_id = auth.uid();
    if role is null or (role <> 'owner' and role <> 'admin') then
      raise exception 'E_OWNER_ONLY';
    end if;
  end if;

  update public.chats set ttl_hours = h where id = p_chat;
  return h;
end;
$$;

grant execute on function public.set_chat_ttl(uuid, integer) to authenticated;

-- жалобы: быстрый просмотр для админа (через service_role не нужно, но полезно)
create or replace function public.my_reports_count()
returns integer
language sql
stable
security definer
set search_path = public
as $$
  select count(*)::integer from public.reports
   where reporter_id = auth.uid() and status = 'new';
$$;
