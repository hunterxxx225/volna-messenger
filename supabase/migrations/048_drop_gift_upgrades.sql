-- 048: убираем платные улучшения подарков — сменить стиль можно только на колесе стилей

drop function if exists public.upgrade_gift(bigint, bigint);
drop function if exists public.upgrade_gift_style(bigint, text);
drop function if exists public.upgrade_gift_level(bigint);
