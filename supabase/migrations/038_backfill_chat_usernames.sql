-- 038: выдать адреса уже существующим группам и каналам
update public.chats
   set username = 'ch_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)
 where type in ('group', 'channel') and username is null;

update public.chats
   set username = 'volna'
 where type = 'channel' and is_official = true
   and not exists (select 1 from public.chats c2 where c2.username = 'volna' and c2.id <> public.chats.id)
   and (username is null or username like 'ch_%');
