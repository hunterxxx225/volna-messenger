-- 014: ответы на сообщения.
alter table public.messages add column if not exists reply_id bigint;
