-- 012: отметка присутствия по серверному времени (не зависит от часов телефона).
create or replace function public.touch_presence()
returns void
language sql
security definer
set search_path = public
as $$
  update profiles set last_seen = now() where id = auth.uid();
$$;
