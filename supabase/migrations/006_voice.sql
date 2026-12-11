-- 006: голосовые сообщения
-- Разрешаем тип kind = 'voice' (без этого Supabase отклонит загрузку голосового).

alter table public.messages drop constraint if exists messages_kind_check;

alter table public.messages
  add constraint messages_kind_check
  check (kind in ('text', 'photo', 'video_note', 'file', 'voice'));
