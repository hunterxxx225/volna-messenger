# Волна — мессенджер для своих

Маленький мессенджер в духе Telegram: аккаунты, личные чаты, группы и каналы, текст, фото, файлы и **кружки** — круглые видеосообщения с камеры.

Волна работает через облако (Supabase + GitHub Pages): интерфейс лежит на GitHub Pages, данные — в Supabase. Свой сервер и включённый компьютер не нужны.

## Где взять

- Сайт: https://hunterxxx225.github.io/volna-messenger/
- Android APK (облачный): `android/build.ps1 -Cloud` → `Volna-cloud.apk`
- Windows: `desktop/build.ps1 -Install` → устанавливает ПК-версию (WebView2)

## Сборка

```
py -3 build-pages.py            # пересобирает docs/ из messenger/static
powershell -File android/build.ps1 -Cloud
powershell -File desktop/build.ps1 -Install
```

## Облачная настройка

- `cloud/config.js` — Project URL и anon key из Supabase;
- схема базы: `supabase/schema.sql` (выполнить в SQL Editor);
- миграции: `supabase/migrations/` — применять по порядку;
- edge-функции (`supabase/functions/`) — задеплоить через Supabase CLI.

## Возможности

- аккаунты, логин/пароль, профиль с фото или видео-аватаркой;
- личные чаты, группы, каналы (публичные и приватные);
- текст, фото, файлы, кружки, голосовые;
- реакции, пересылка, редактирование, ответы, закреп сообщений;
- стикеры и эмодзи-сеты, экспорт переписки (TXT/PDF/JSON);
- истории (24 часа), тёмная тема по расписанию, папки чатов;
- настройка автозагрузки медиа (только по Wi-Fi и т.п.).

## Лицензии ключей

Секретный ключ Supabase (service_role) не должен попадать в `cloud/config.js` — только публичный (anon/publishable) ключ.