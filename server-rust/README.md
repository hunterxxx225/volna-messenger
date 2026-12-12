# Волна — сервер на Rust

Самостоятельный сервер мессенджера «Волна», написанный на Rust (axum + SQLite).
Раздаёт тот же веб-интерфейс (`messenger/static`) и обслуживает API — чаты,
сообщения, медиа, сторис — локально или на вашем сервере.

## Сборка

Требуется Rust toolchain. На Windows можно поставить через
[Rustup](https://rustup.rs) с GNU-таргетом (MinGW-w64).

```sh
cargo build --release
```

## Запуск

```sh
# данные и загрузки — в ./volna-data
./volna-server

# свой порт и папку данных
VOLNA_DATA=/srv/volna BIND_ADDR=0.0.0.0:8765 ./volna-server
```

Переменные окружения:

- `VOLNA_DATA` — папка данных (SQLite `data.db` + `uploads/`), по умолчанию `./volna-data`;
- `BIND_ADDR` — адрес и порт, по умолчанию `0.0.0.0:8765`;
- `VOLNA_WEB` — папка веб-интерфейса, по умолчанию `../messenger/static`.

## API (основное)

| Метод | Путь | Назначение |
|---|---|---|
| POST | `/api/register` | регистрация (username, name, password) → cookie |
| POST | `/api/login` | вход (username, password) → cookie |
| GET | `/api/me` | текущий пользователь |
| GET | `/api/chats` | список чатов |
| POST | `/api/chats/dm` | личный чат (user_id) |
| POST | `/api/chats/group` | группа или канал (title, type, members) |
| POST | `/api/chats/join` | подписка на канал (chat_id) |
| GET | `/api/messages?chat_id=` | сообщения чата (before_id — пагинация) |
| POST | `/api/messages` | отправить сообщение (chat_id, text) |
| GET | `/api/sync?after=` | новые сообщения / список чатов |
| GET | `/api/users?q=` | поиск пользователей |
| GET | `/api/search?q=` | поиск по чатам и сообщениям |
| GET | `/api/channels?q=` | каталог каналов |
| POST | `/api/read` | отметить прочитанным (chat_id, last_id) |
| POST | `/api/typing` | «печатает…» (chat_id) |
| POST | `/api/upload` | загрузка файла (multipart: chat_id, kind, file) |
| GET | `/media/{name}` | скачивание файла |

Сессии — cookie `session`, пароли — SHA-256 с солью.