#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Волна — небольшой мессенджер для своей компании.

Один файл, только стандартная библиотека Python 3.9+.
Запуск:  py -3 server.py            (порт 8765)
         py -3 server.py --port 9000
"""

import argparse
import hashlib
import json
import mimetypes
import os
import re
import secrets
import socket
import sys
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse, parse_qs
import urllib.request

BASE = os.path.dirname(os.path.abspath(__file__))
STATIC = os.path.join(BASE, "static")
DATA_DIR = os.environ.get("VOLNA_DATA", BASE)
UPLOADS = os.path.join(DATA_DIR, "uploads")
DB_PATH = os.path.join(DATA_DIR, "data.db")

os.makedirs(UPLOADS, exist_ok=True)

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("text/javascript", ".js")

MAX_UPLOAD = 60 * 1024 * 1024
MAX_FREE_UPLOAD = 50 * 1024 * 1024
MAX_PREMIUM_UPLOAD = 200 * 1024 * 1024
MAX_BODY = 2 * 1024 * 1024
SESSION_DAYS = 365
LONG_POLL = 20.0
TYPING_TTL = 6.0

# отправка писем с кодом входа (Resend)
RESEND_KEY = os.environ.get("RESEND_API_KEY", "").strip()
MAIL_FROM = os.environ.get("VOLNA_MAIL_FROM", "Волна <onboarding@resend.dev>")
CODE_TTL = 600          # код живёт 10 минут
PENDING = {}            # token -> {user_id, exp, tries}

# админка: пароль и владелец задаются переменными окружения
ADMIN_PASSWORD = os.environ.get("VOLNA_ADMIN_PASSWORD", "loxi1029")
ADMIN_USER = os.environ.get("VOLNA_ADMIN_USER", "hunterxxx")

PALETTE = ["#e17076", "#7bc862", "#e5ca77", "#65aadd", "#a695e7",
           "#ee7aae", "#6ec9cb", "#faa774", "#97b3d6", "#c99e6b"]

CONN = sqlite3.connect(DB_PATH, check_same_thread=False)
CONN.row_factory = sqlite3.Row
CONN.execute("PRAGMA journal_mode=WAL")
CONN.execute("PRAGMA synchronous=NORMAL")
COND = threading.Condition(threading.RLock())
TYPING = {}
FAILS = {}
LAST_SEEN = {}


def touch_seen(u):
    """Отметить пользователя «в сети» (кроме режима призрака)."""
    if not u:
        return
    if u["hide_online"] if "hide_online" in u.keys() else False:
        return
    LAST_SEEN[u["id"]] = time.time()


def online_for(uid):
    ts = LAST_SEEN.get(uid)
    if not ts:
        return False, None
    return (time.time() - ts) < 60, int(ts * 1000)


def init_db():
    with CONN:
        CONN.executescript(
            """
            CREATE TABLE IF NOT EXISTS users(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT UNIQUE NOT NULL,
                display_name TEXT NOT NULL,
                pw_hash TEXT NOT NULL,
                salt TEXT NOT NULL,
                color TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions(
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS chats(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                type TEXT NOT NULL,
                title TEXT,
                created_by INTEGER,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS members(
                chat_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                joined_at INTEGER NOT NULL,
                PRIMARY KEY(chat_id, user_id)
            );
            CREATE TABLE IF NOT EXISTS messages(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                chat_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                kind TEXT NOT NULL,
                text TEXT,
                media TEXT,
                duration REAL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reads(
                chat_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                last_id INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY(chat_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_msg_chat ON messages(chat_id, id);
            CREATE INDEX IF NOT EXISTS idx_members_user ON members(user_id);
            CREATE TABLE IF NOT EXISTS stories(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                kind TEXT NOT NULL,
                media TEXT NOT NULL,
                text TEXT,
                created_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                deleted INTEGER DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS story_views(
                story_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                viewed_at INTEGER NOT NULL,
                PRIMARY KEY(story_id, user_id)
            );
            CREATE INDEX IF NOT EXISTS idx_stories_user ON stories(user_id, expires_at);
            CREATE TABLE IF NOT EXISTS story_comments(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                story_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                text TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_story_comments ON story_comments(story_id, id);
            CREATE TABLE IF NOT EXISTS vip_codes(
                code TEXT PRIMARY KEY,
                days INTEGER NOT NULL,
                used_by INTEGER,
                used_at INTEGER,
                created_at INTEGER NOT NULL
            );
            """
        )
        # мягкие миграции: добавляем поля профиля, если их ещё нет
        for stmt in ("ALTER TABLE users ADD COLUMN bio TEXT",
                     "ALTER TABLE users ADD COLUMN avatar TEXT",
                     "ALTER TABLE users ADD COLUMN avatar_url TEXT",
                     "ALTER TABLE users ADD COLUMN hide_online INTEGER DEFAULT 0",
                     "ALTER TABLE users ADD COLUMN email TEXT",
                     "ALTER TABLE users ADD COLUMN twofa INTEGER DEFAULT 0",
                     "ALTER TABLE users ADD COLUMN device_id TEXT",
                     "ALTER TABLE users ADD COLUMN banned INTEGER DEFAULT 0",
                     "ALTER TABLE messages ADD COLUMN edited_at INTEGER",
                     "ALTER TABLE messages ADD COLUMN deleted INTEGER DEFAULT 0",
                     "ALTER TABLE messages ADD COLUMN forwarded_from TEXT",
                     "ALTER TABLE users ADD COLUMN badges TEXT DEFAULT ''",
                     "ALTER TABLE members ADD COLUMN role TEXT DEFAULT 'member'",
                     "ALTER TABLE chats ADD COLUMN about TEXT",
                     "ALTER TABLE chats ADD COLUMN avatar TEXT",
                     "ALTER TABLE chats ADD COLUMN avatar_url TEXT",
                     "ALTER TABLE chats ADD COLUMN pinned_id INTEGER",
                     "ALTER TABLE users ADD COLUMN music_url TEXT",
                     "ALTER TABLE users ADD COLUMN music_title TEXT",
                     "ALTER TABLE users ADD COLUMN status TEXT",
                     "ALTER TABLE messages ADD COLUMN reply_id INTEGER",
                     "ALTER TABLE users ADD COLUMN premium INTEGER DEFAULT 0",
                     "ALTER TABLE users ADD COLUMN premium_until INTEGER"):
            try:
                CONN.execute(stmt)
            except sqlite3.OperationalError:
                pass
        CONN.execute(
            """
            CREATE TABLE IF NOT EXISTS email_codes(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                code_hash TEXT NOT NULL,
                expires_at INTEGER NOT NULL,
                used INTEGER DEFAULT 0
            )
            """
        )
        CONN.execute(
            """
            CREATE TABLE IF NOT EXISTS reactions(
                message_id INTEGER NOT NULL,
                user_id INTEGER NOT NULL,
                emoji TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                PRIMARY KEY(message_id, user_id)
            )
            """
        )
        # роли в существующих чатах: создатель группы/канала становится владельцем
        try:
            CONN.execute(
                "UPDATE members SET role = 'owner' WHERE role IS NULL OR role = 'member' AND user_id IN "
                "(SELECT created_by FROM chats WHERE chats.id = members.chat_id)"
            )
            CONN.execute("UPDATE users SET badges = 'owner,verified' WHERE username = 'hunterxxx' AND (badges IS NULL OR badges = '')")
        except sqlite3.OperationalError:
            pass


def now_ms() -> int:
    return int(time.time() * 1000)


def hash_pw(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 200_000).hex()


_READ_LOCAL = threading.local()


def _reader():
    """Отдельное соединение на поток: чтения не ждут друг друга."""
    c = getattr(_READ_LOCAL, "conn", None)
    if c is None:
        c = sqlite3.connect(DB_PATH, check_same_thread=False, timeout=10)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA busy_timeout=5000")
        c.execute("PRAGMA journal_mode=WAL")
        _READ_LOCAL.conn = c
    return c


def rows(sql, args=()):
    return _reader().execute(sql, args).fetchall()


def row(sql, args=()):
    return _reader().execute(sql, args).fetchone()


WATCHERS = {}
WATCH_LOCK = threading.Lock()
CHAT_LAST = {}
CHATS_SENT = {}


PENDING = set()
PENDING_LOCK = threading.Lock()
FLUSH_SCHEDULED = [False]


def _flush_watchers():
    with PENDING_LOCK:
        chats_now = set(PENDING)
        PENDING.clear()
        FLUSH_SCHEDULED[0] = False
    if not chats_now:
        return
    with WATCH_LOCK:
        items = list(WATCHERS.values())
    for chats, ev in items:
        if chats & chats_now:
            ev.set()


def notify_chat(chat_id, mid=0):
    """Разбудить long-poll только тех, кто ждет этот чат (с группировкой)."""
    if mid:
        CHAT_LAST[chat_id] = mid
    with PENDING_LOCK:
        PENDING.add(chat_id)
        if FLUSH_SCHEDULED[0]:
            return
        FLUSH_SCHEDULED[0] = True
    t = threading.Timer(0.08, _flush_watchers)
    t.daemon = True
    t.start()


def wait_chat(chats, timeout):
    ev = threading.Event()
    key = id(ev)
    with WATCH_LOCK:
        WATCHERS[key] = (set(chats), ev)
    try:
        ev.wait(timeout)
    finally:
        with WATCH_LOCK:
            WATCHERS.pop(key, None)


def write(sql, args=()):
    with COND:
        cur = CONN.execute(sql, args)
        CONN.commit()
        COND.notify_all()
        return cur.lastrowid


def user_json(r):
    peer_online = False
    peer_last_seen = None
    hide = bool(r["hide_online"]) if "hide_online" in r.keys() else False
    if not hide:
        peer_online, peer_last_seen = online_for(r["id"])
    return {
        "id": r["id"],
        "username": r["username"],
        "name": r["display_name"],
        "color": r["color"],
        "bio": r["bio"] if "bio" in r.keys() else None,
        "avatar": r["avatar"] if "avatar" in r.keys() else None,
        "avatar_url": r["avatar_url"] if "avatar_url" in r.keys() else None,
        "badges": (r["badges"] or "") if "badges" in r.keys() else "",
        "music_url": (r["music_url"] or "") if "music_url" in r.keys() else "",
        "music_title": (r["music_title"] or "") if "music_title" in r.keys() else "",
        "status": (r["status"] or "") if "status" in r.keys() else "",
        "online": peer_online,
        "last_seen": peer_last_seen,
        "hide_online": hide,
    }


def _is_premium(r):
    prem = r["premium"] if "premium" in r.keys() else 0
    until = r["premium_until"] if "premium_until" in r.keys() else None
    return bool(prem) and (not until or until > now_ms())


def _upload_limit(me):
    return MAX_PREMIUM_UPLOAD if _is_premium(me) else MAX_FREE_UPLOAD


def me_json(r):
    """Свой профиль: добавляет email и признак 2FA (другим не отдаём)."""
    u = user_json(r)
    u["email"] = r["email"] if "email" in r.keys() else None
    u["twofa"] = bool(r["twofa"]) if "twofa" in r.keys() else False
    u["premium"] = _is_premium(r)
    return u


def mask_email(email):
    """ab***@mail.ru — чтобы не светить адрес целиком."""
    try:
        name, _, domain = str(email).partition("@")
        if not domain:
            return "почту"
        return (name[:2] if len(name) > 2 else name[:1]) + "***@" + domain
    except Exception:  # noqa: BLE001
        return "почту"


def send_email(to_addr, subject, text):
    """Письмо через Resend. Без ключа возвращает False (код пишем в консоль)."""
    if not RESEND_KEY:
        return False
    try:
        payload = json.dumps({
            "from": MAIL_FROM,
            "to": [to_addr],
            "subject": subject,
            "text": text,
        }).encode("utf-8")
        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=payload,
            headers={
                "Authorization": "Bearer " + RESEND_KEY,
                "Content-Type": "application/json",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            return 200 <= resp.status < 300
    except Exception as e:  # noqa: BLE001
        print("Resend error:", e, file=sys.stderr)
        return False


def issue_code(user_id, email):
    """Создаёт код, сохраняет хеш и пытается отправить письмо."""
    code = "%06d" % secrets.randbelow(1000000)
    digest = hashlib.sha256((str(user_id) + ":" + code).encode()).hexdigest()
    write("UPDATE email_codes SET used = 1 WHERE user_id = ? AND used = 0", (user_id,))
    write("INSERT INTO email_codes(user_id, code_hash, expires_at) VALUES(?,?,?)",
          (user_id, digest, int(time.time()) + CODE_TTL))
    text = (
        "Код для входа в «Волну»: %s\n\n"
        "Код действует 10 минут. Если вы не пытались войти — просто проигнорируйте письмо."
        % code
    )
    sent = send_email(email, "Волна — код входа", text)
    if not sent:
        print("=== КОД ВХОДА для %s: %s ===" % (email, code), file=sys.stderr)
    return sent


def check_code(user_id, code):
    """Проверяет код и гасит его при успехе."""
    code = re.sub(r"\D", "", str(code or ""))[:6]
    if len(code) != 6:
        return False
    digest = hashlib.sha256((str(user_id) + ":" + code).encode()).hexdigest()
    r = row(
        "SELECT * FROM email_codes WHERE user_id = ? AND used = 0 "
        "ORDER BY id DESC LIMIT 1",
        (user_id,),
    )
    if not r or r["expires_at"] < int(time.time()):
        return False
    if not secrets.compare_digest(r["code_hash"], digest):
        return False
    write("UPDATE email_codes SET used = 1 WHERE id = ?", (r["id"],))
    return True


def other_member(chat_id, me):
    return row(
        "SELECT u.* FROM members m JOIN users u ON u.id = m.user_id "
        "WHERE m.chat_id = ? AND m.user_id <> ? LIMIT 1",
        (chat_id, me),
    )


def message_json(r, reactions=None):
    return {
        "id": r["id"],
        "chat_id": r["chat_id"],
        "user_id": r["user_id"],
        "author": r["author"],
        "author_badges": (r["author_badges"] or "") if "author_badges" in r.keys() else "",
        "color": r["color"] if "color" in r.keys() else "#9db2c5",
        "kind": r["kind"],
        "text": r["text"],
        "media": ("/media/" + r["media"]) if r["media"] else None,
        "duration": r["duration"],
        "ts": r["created_at"],
        "edited": bool(r["edited_at"]) if "edited_at" in r.keys() else False,
        "deleted": bool(r["deleted"]) if "deleted" in r.keys() else False,
        "forwarded": r["forwarded_from"] if "forwarded_from" in r.keys() else None,
        "reactions": reactions or [],
        "reply_to_id": r["reply_id"] if "reply_id" in r.keys() else None,
    }


def reactions_map(ids, me):
    """{'<message_id>': [{'emoji': '❤️', 'count': 2, 'me': True}]}"""
    if not ids:
        return {}
    marks = ",".join("?" * len(ids))
    q = ("SELECT message_id, emoji, COUNT(*) AS c, "
         "SUM(CASE WHEN user_id = ? THEN 1 ELSE 0 END) AS own "
         "FROM reactions WHERE message_id IN (%s) GROUP BY message_id, emoji "
         "ORDER BY MIN(created_at)" % marks)
    out = {}
    for r in rows(q, [me] + list(ids)):
        out.setdefault(r["message_id"], []).append({
            "emoji": r["emoji"],
            "count": r["c"],
            "me": bool(r["own"]),
        })
    return out


MSG_SELECT = ("SELECT m.*, u.display_name AS author, u.color AS color, u.badges AS author_badges "
              "FROM messages m "
              "JOIN users u ON u.id = m.user_id ")


def last_message(chat_id):
    return row(MSG_SELECT + "WHERE m.chat_id = ? ORDER BY m.id DESC LIMIT 1", (chat_id,))


def typing_names(chat_id, me):
    now = time.time()
    names = []
    for (cid, uid), ts in list(TYPING.items()):
        if cid != chat_id or now - ts > TYPING_TTL or uid == me:
            continue
        u = row("SELECT display_name FROM users WHERE id = ?", (uid,))
        if u:
            names.append(u["display_name"])
    return names


def chat_json(c, me):
    cid = c["id"]
    title, color, peer_id, peer_username, peer_last_read = c["title"] or "Чат", "#65aadd", None, None, 0
    avatar, avatar_url, bio = None, None, None
    if c["type"] != "dm":
        avatar = c["avatar"] if "avatar" in c.keys() else None
        avatar_url = c["avatar_url"] if "avatar_url" in c.keys() else None
    peer_badges = ""
    peer_status = ""
    peer_online, peer_last_seen, peer_hide_online = False, None, False
    if c["type"] == "dm":
        peer = other_member(cid, me)
        if peer:
            title, color, peer_id = peer["display_name"], peer["color"], peer["id"]
            peer_badges = (peer["badges"] or "") if "badges" in peer.keys() else ""
            peer_status = (peer["status"] or "") if "status" in peer.keys() else ""
            peer_username = peer["username"]
            avatar = peer["avatar"] if "avatar" in peer.keys() else None
            avatar_url = peer["avatar_url"] if "avatar_url" in peer.keys() else None
            peer_hide_online = bool(peer["hide_online"]) if "hide_online" in peer.keys() else False
            if not peer_hide_online:
                peer_online, peer_last_seen = online_for(peer["id"])
            bio = peer["bio"] if "bio" in peer.keys() else None
            pr = row("SELECT last_id FROM reads WHERE chat_id = ? AND user_id = ?", (cid, peer_id))
            peer_last_read = pr["last_id"] if pr else 0
    members = row("SELECT COUNT(*) AS c FROM members WHERE chat_id = ?", (cid,))["c"]
    r = row("SELECT last_id FROM reads WHERE chat_id = ? AND user_id = ?", (cid, me))
    last_read = r["last_id"] if r else 0
    unread = row(
        "SELECT COUNT(*) AS c FROM messages WHERE chat_id = ? AND id > ? AND user_id <> ?",
        (cid, last_read, me),
    )["c"]
    lm = last_message(cid)
    pin = None
    if "pinned_id" in c.keys() and c["pinned_id"]:
        pm = row(MSG_SELECT + "WHERE m.id = ? AND m.chat_id = ?", (c["pinned_id"], cid))
        if pm and not pm["deleted"]:
            pin = message_json(pm)
    mine = row("SELECT role FROM members WHERE chat_id = ? AND user_id = ?", (cid, me))
    return {
        "id": cid,
        "type": c["type"],
        "title": title,
        "about": (c["about"] or "") if "about" in c.keys() else "",
        "role": (mine["role"] if mine and mine["role"] else "member"),
        "pinned": pin,
        "color": color,
        "peer_id": peer_id,
        "peer_username": peer_username,
        "peer_badges": peer_badges,
        "peer_status": peer_status,
        "avatar": avatar,
        "avatar_url": avatar_url,
        "bio": bio,
        "peer_online": peer_online,
        "peer_last_seen": peer_last_seen,
        "peer_hide_online": peer_hide_online,
        "members": members,
        "unread": unread,
        "last": message_json(lm) if lm else None,
        "peer_last_read": peer_last_read,
        "typing": typing_names(cid, me),
    }


def chat_display_title(chat_id, me):
    c = row("SELECT * FROM chats WHERE id = ?", (chat_id,))
    if not c:
        return "Чат"
    if c["type"] == "dm":
        peer = other_member(chat_id, me)
        return peer["display_name"] if peer else "Чат"
    return c["title"] or ("Канал" if c["type"] == "channel" else "Группа")


def chat_list(me):
    cs = rows(
        "SELECT c.* FROM chats c JOIN members m ON m.chat_id = c.id "
        "WHERE m.user_id = ?",
        (me,),
    )
    out = [chat_json(c, me) for c in cs]
    out.sort(key=lambda x: (x["last"]["id"] if x["last"] else 0), reverse=True)
    return out


def is_member(chat_id, user_id) -> bool:
    return row("SELECT 1 FROM members WHERE chat_id = ? AND user_id = ?", (chat_id, user_id)) is not None


def role_in(chat_id, user_id) -> str:
    r = row("SELECT role FROM members WHERE chat_id = ? AND user_id = ?", (chat_id, user_id))
    if not r:
        return ""
    return r["role"] or "member"


def chat_type(chat_id) -> str:
    r = row("SELECT type FROM chats WHERE id = ?", (chat_id,))
    return (r["type"] if r else "") or ""


def can_post(chat_id, user_id) -> bool:
    """В каналах писать могут только владелец и администраторы."""
    if not is_member(chat_id, user_id):
        return False
    if chat_type(chat_id) != "channel":
        return True
    return role_in(chat_id, user_id) in ("owner", "admin")


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "Volna/1.0"

    # ---------- низкий уровень ----------

    def log_message(self, fmt, *args):
        pass

    def setup(self):
        super().setup()
        try:
            self.connection.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        except OSError:
            pass

    def send_json(self, status, obj, cookie=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def body(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return b""
        if length > MAX_BODY:
            raise ValueError("Слишком большой запрос")
        return self.rfile.read(length)

    def json_body(self):
        raw = self.body()
        if not raw:
            return {}
        return json.loads(raw.decode("utf-8"))

    def cookies(self):
        out = {}
        for part in (self.headers.get("Cookie") or "").split(";"):
            if "=" in part:
                k, v = part.split("=", 1)
                out[k.strip()] = v.strip()
        return out

    def me(self):
        token = self.cookies().get("sid")
        if not token:
            return None
        s = row("SELECT user_id FROM sessions WHERE token = ?", (token,))
        if not s:
            return None
        return row("SELECT * FROM users WHERE id = ?", (s["user_id"],))

    def need(self):
        u = self.me()
        if not u:
            self.send_json(401, {"error": "Нужно войти в аккаунт"})
            return None
        if ("banned" in u.keys()) and u["banned"]:
            self.send_json(403, {"error": "Аккаунт заблокирован администратором"})
            return None
        touch_seen(u)
        return u

    # ---------- маршрутизация ----------

    def do_GET(self):
        try:
            self.route_get()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa: BLE001
            self.fail(e)

    def do_POST(self):
        try:
            self.route_post()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:  # noqa: BLE001
            self.fail(e)

    def fail(self, e):
        try:
            self.send_json(400, {"error": str(e) or "Ошибка запроса"})
        except Exception:  # noqa: BLE001
            pass

    def route_get(self):
        parsed = urlparse(self.path)
        path = parsed.path
        q = parse_qs(parsed.query)

        if path == "/api/me":
            u = self.me()
            touch_seen(u)
            return self.send_json(200, {"user": me_json(u) if u else None})

        if path == "/api/sync":
            return self.api_sync(q)

        if path.startswith("/media/"):
            name = unquote(path[len("/media/"):])
            if not re.fullmatch(r"[A-Za-z0-9_.-]+", name):
                return self.send_error(404)
            return self.serve_file(os.path.join(UPLOADS, name))

        if not path.startswith("/api/"):
            return self.serve_static(path)

        if path == "/api/admin/users":
            return self.api_admin_users() if self.admin_guard() else None
        if path == "/api/admin/chats":
            return self.api_admin_chats() if self.admin_guard() else None
        if path == "/api/admin/messages":
            return self.api_admin_messages(q) if self.admin_guard() else None
        if path == "/api/admin/check":
            return self.api_admin_login_route()
        u = self.need()
        if not u:
            return

        if path == "/api/messages":
            return self.api_messages(u, q)
        if path == "/api/chats":
            return self.send_json(200, {"chats": chat_list(u["id"])})
        if path == "/api/stories":
            return self.api_stories(u)
        if path == "/api/story/comments":
            return self.api_story_comments(u, q)
        if path == "/api/users":
            return self.api_users(u, q)
        if path == "/api/channels":
            return self.api_channels(u, q)
        if path == "/api/search":
            return self.api_search(u, q)
        if path == "/api/media/search":
            return self.api_media_search(u, q)
        if path == "/api/user/stats":
            return self.api_user_stats(u, q)
        if path == "/api/chat/media":
            return self.api_chat_media(u, q)
        if path == "/api/chat/stats":
            return self.api_chat_stats(u, q)
        if path == "/api/channels/mine":
            return self.api_my_channel(u)
        if path == "/api/user/channel":
            return self.api_user_channel(u, q)
        if path == "/api/chat/members":
            return self.api_chat_members(u, q)
        if path == "/api/user":
            uid = (q.get("id") or ["0"])[0]
            try:
                uid = int(uid)
            except ValueError:
                return self.send_json(400, {"error": "Не указан пользователь"})
            target = row("SELECT * FROM users WHERE id = ?", (uid,))
            if not target:
                return self.send_json(404, {"error": "Профиль не найден"})
            return self.send_json(200, {"user": user_json(target)})

        return self.send_json(404, {"error": "Не найдено"})

    def route_post(self):
        parsed = urlparse(self.path)
        path = parsed.path
        q = parse_qs(parsed.query)

        if path == "/api/register":
            return self.api_register()
        if path == "/api/admin/login":
            return self.api_admin_login()
        if path == "/api/admin/ban":
            return self.api_admin_ban() if self.admin_guard() else None
        if path == "/api/admin/device-reset":
            return self.api_admin_device_reset() if self.admin_guard() else None
        if path == "/api/admin/badge":
            return self.api_admin_badge() if self.admin_guard() else None
        if path == "/api/admin/premium":
            return self.api_admin_premium() if self.admin_guard() else None
        if path == "/api/admin/vipcode":
            return self.api_admin_vipcode() if self.admin_guard() else None

        if path == "/api/login":
            return self.api_login()
        if path == "/api/login/code":
            return self.api_login_code()
        if path == "/api/login/resend":
            return self.api_login_resend()
        if path == "/api/logout":
            tok = self.cookies().get("sid")
            if tok:
                write("DELETE FROM sessions WHERE token = ?", (tok,))
            return self.send_json(200, {"ok": True},
                                  "sid=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax")

        u = self.need()
        if not u:
            return

        if path == "/api/messages":
            return self.api_send(u)
        if path == "/api/upload":
            return self.api_upload(u, q)
        if path == "/api/story/upload":
            return self.api_story_upload(u, q)
        if path == "/api/story/create":
            return self.api_story_create(u)
        if path == "/api/story/view":
            return self.api_story_view(u)
        if path == "/api/story/delete":
            return self.api_story_delete(u)
        if path == "/api/story/comment":
            return self.api_story_comment(u)
        if path == "/api/vip/activate":
            return self.api_vip_activate(u)
        if path == "/api/chats/dm":
            return self.api_dm(u)
        if path == "/api/chats/group":
            return self.api_group(u)
        if path == "/api/chats/join":
            return self.api_join_channel(u)
        if path == "/api/chat/role":
            return self.api_set_role(u)
        if path == "/api/chat/member":
            return self.api_add_member(u)
        if path == "/api/chat/leave":
            return self.api_leave_chat(u)
        if path == "/api/chat/pin":
            return self.api_pin(u)
        if path == "/api/profile/music":
            return self.api_music(u)
        if path == "/api/profile/music/remove":
            return self.api_music_remove(u)
        if path == "/api/chat/update":
            return self.api_chat_update(u)
        if path == "/api/chat/avatar":
            return self.api_chat_avatar(u)
        if path == "/api/read":
            return self.api_read(u)
        if path == "/api/typing":
            return self.api_typing(u)
        if path == "/api/profile":
            return self.api_profile(u)
        if path == "/api/avatar":
            return self.api_avatar(u)
        if path == "/api/message/edit":
            return self.api_message_edit(u)
        if path == "/api/message/delete":
            return self.api_message_delete(u)
        if path == "/api/message/forward":
            return self.api_message_forward(u)
        if path == "/api/reaction":
            return self.api_reaction(u)

    # ---------- аккаунты ----------

    def _start_session(self, user):
        token = secrets.token_urlsafe(32)
        write("INSERT INTO sessions(token, user_id, created_at) VALUES(?,?,?)",
              (token, user["id"], now_ms()))
        cookie = ("sid=%s; Path=/; Max-Age=%d; HttpOnly; SameSite=Lax"
                  % (token, SESSION_DAYS * 86400))
        self.send_json(200, {"user": me_json(user)}, cookie)

    # ---------- админка ----------

    def admin_guard(self):
        got = (self.headers.get("X-Admin-Password") or "").strip()
        if not ADMIN_PASSWORD or not secrets.compare_digest(got, ADMIN_PASSWORD):
            self.send_json(403, {"error": "Неверный пароль администратора"})
            return False
        u = self.me()
        if not u or u["username"] != ADMIN_USER:
            self.send_json(403, {"error": "Админка доступна только владельцу"})
            return False
        return True

    def api_admin_login(self):
        d = self.json_body()
        got = str(d.get("password", ""))
        if not secrets.compare_digest(got, ADMIN_PASSWORD):
            return self.send_json(403, {"error": "Неверный пароль"})
        u = self.me()
        if not u or u["username"] != ADMIN_USER:
            return self.send_json(403, {"error": "Админка доступна только владельцу"})
        return self.send_json(200, {"ok": True})

    def api_admin_login_route(self):
        if not self.admin_guard():
            return None
        return self.send_json(200, {"ok": True})

    def api_admin_users(self):
        rs = rows("SELECT * FROM users ORDER BY id")
        out = []
        for r in rs:
            online, seen = online_for(r["id"])
            out.append({
                "id": r["id"],
                "username": r["username"],
                "name": r["display_name"],
                "email": r["email"] if "email" in r.keys() else None,
                "banned": bool(r["banned"]) if "banned" in r.keys() else False,
                "badges": (r["badges"] or "") if "badges" in r.keys() else "",
                "premium": _is_premium(r),
                "device": (r["device_id"] or "")[:10] if "device_id" in r.keys() else "",
                "online": online,
                "last_seen": seen,
            })
        return self.send_json(200, {"users": out})

    def api_admin_premium(self):
        d = self.json_body()
        try:
            uid = int(d.get("user_id"))
            days = int(d.get("days") or 0)
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан пользователь или срок"})
        u = row("SELECT * FROM users WHERE id = ?", (uid,))
        if not u:
            return self.send_json(404, {"error": "Пользователь не найден"})
        if days <= 0:
            write("UPDATE users SET premium = 0, premium_until = NULL WHERE id = ?", (uid,))
            return self.send_json(200, {"ok": True, "premium": False})
        until = now_ms() + days * 86400000
        write("UPDATE users SET premium = 1, premium_until = ? WHERE id = ?", (until, uid))
        return self.send_json(200, {"ok": True, "premium": True, "until": until})

    def api_admin_vipcode(self):
        d = self.json_body()
        try:
            days = int(d.get("days") or 0)
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Укажите срок кода"})
        if days <= 0:
            return self.send_json(400, {"error": "Неверный срок"})
        code = "VIP" + secrets.token_hex(4).upper()
        write("INSERT INTO vip_codes(code, days, created_at) VALUES(?,?,?)",
              (code, days, now_ms()))
        return self.send_json(200, {"code": code, "days": days})

    def api_vip_activate(self, me):
        d = self.json_body()
        code = str(d.get("code") or "").strip().upper()
        if not code:
            return self.send_json(400, {"error": "Введите код"})
        c = row("SELECT * FROM vip_codes WHERE code = ?", (code,))
        if not c:
            return self.send_json(404, {"error": "Код не найден"})
        if c["used_by"]:
            return self.send_json(403, {"error": "Код уже использован"})
        write("UPDATE vip_codes SET used_by = ?, used_at = ? WHERE code = ?",
              (me["id"], now_ms(), code))
        until = now_ms() + int(c["days"]) * 86400000
        write("UPDATE users SET premium = 1, premium_until = ? WHERE id = ?", (until, me["id"]))
        return self.send_json(200, {"ok": True, "until": until})

    def api_admin_chats(self):
        rs = rows(
            "SELECT c.id, c.type, c.title, c.created_at, "
            "(SELECT COUNT(*) FROM members m WHERE m.chat_id = c.id) AS members, "
            "(SELECT COUNT(*) FROM messages ms WHERE ms.chat_id = c.id) AS msgs, "
            "(SELECT MAX(created_at) FROM messages ms WHERE ms.chat_id = c.id) AS last_ts "
            "FROM chats c ORDER BY COALESCE(last_ts, c.created_at) DESC"
        )
        out = []
        for r in rs:
            members = rows(
                "SELECT u.display_name FROM members m JOIN users u ON u.id = m.user_id "
                "WHERE m.chat_id = ? ORDER BY u.display_name LIMIT 6",
                (r["id"],),
            )
            names = [m["display_name"] for m in members]
            title = r["title"] or (", ".join(names[:3]) if names else "Чат")
            out.append({
                "id": r["id"],
                "type": r["type"],
                "title": title,
                "members": r["members"],
                "msgs": r["msgs"],
                "last_ts": r["last_ts"],
            })
        return self.send_json(200, {"chats": out})

    def api_admin_messages(self, q):
        cid = int((q.get("chat_id") or ["0"])[0])
        rs = rows(MSG_SELECT + "WHERE m.chat_id = ? ORDER BY m.id DESC LIMIT 200", (cid,))[::-1]
        return self.send_json(200, {"messages": [message_json(r) for r in rs]})

    def api_admin_badge(self):
        d = self.json_body()
        try:
            uid = int(d.get("user_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан пользователь"})
        badge = str(d.get("badge") or "")
        if badge not in ("owner", "verified"):
            return self.send_json(400, {"error": "Неизвестная галочка"})
        on = bool(d.get("on"))
        r = row("SELECT badges FROM users WHERE id = ?", (uid,))
        if not r:
            return self.send_json(404, {"error": "Пользователь не найден"})
        cur = [b for b in ((r["badges"] or "") if "badges" in r.keys() else "").split(",") if b]
        if on and badge not in cur:
            cur.append(badge)
        if not on and badge in cur:
            cur.remove(badge)
        write("UPDATE users SET badges = ? WHERE id = ?", (",".join(cur), uid))
        return self.send_json(200, {"ok": True, "badges": ",".join(cur)})

    def api_admin_ban(self):
        d = self.json_body()
        try:
            uid = int(d.get("user_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан пользователь"})
        banned = 1 if d.get("banned") else 0
        write("UPDATE users SET banned = ? WHERE id = ?", (banned, uid))
        if banned:
            write("DELETE FROM sessions WHERE user_id = ?", (uid,))
        return self.send_json(200, {"ok": True, "banned": bool(banned)})

    def api_admin_device_reset(self):
        d = self.json_body()
        try:
            uid = int(d.get("user_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан пользователь"})
        write("UPDATE users SET device_id = NULL WHERE id = ?", (uid,))
        return self.send_json(200, {"ok": True})

    def api_register(self):
        d = self.json_body()
        username = str(d.get("username", "")).strip().lower()
        name = str(d.get("name", "")).strip()
        password = str(d.get("password", ""))
        if not re.fullmatch(r"[a-z0-9_]{3,20}", username):
            return self.send_json(400, {"error": "Логин: 3–20 символов, латиница, цифры и _"})
        if not (1 <= len(name) <= 40):
            return self.send_json(400, {"error": "Имя: от 1 до 40 символов"})
        if len(password) < 6:
            return self.send_json(400, {"error": "Пароль — не короче 6 символов"})
        if row("SELECT 1 FROM users WHERE username = ?", (username,)):
            return self.send_json(409, {"error": "Такой логин уже занят"})
        salt = secrets.token_hex(16)
        color = PALETTE[int(hashlib.md5(username.encode()).hexdigest(), 16) % len(PALETTE)]
        device = str(d.get("device", ""))[:64] or None
        uid = write(
            "INSERT INTO users(username, display_name, pw_hash, salt, color, created_at, device_id) "
            "VALUES(?,?,?,?,?,?,?)",
            (username, name, hash_pw(password, salt), salt, color, now_ms(), device),
        )
        self._start_session(row("SELECT * FROM users WHERE id = ?", (uid,)))

    def api_login(self):
        d = self.json_body()
        username = str(d.get("username", "")).strip().lower()
        password = str(d.get("password", ""))
        ip = self.client_address[0]
        key = ip + "|" + username
        fails, ts = FAILS.get(key, (0, 0.0))
        if time.time() - ts > 300:
            fails = 0
        if fails >= 10:
            return self.send_json(429, {"error": "Слишком много попыток. Подождите минуту."})
        u = row("SELECT * FROM users WHERE username = ?", (username,))
        if not u or hash_pw(password, u["salt"]) != u["pw_hash"]:
            FAILS[key] = (fails + 1, time.time())
            return self.send_json(401, {"error": "Неверный логин или пароль"})
        FAILS.pop(key, None)

        if ("banned" in u.keys()) and u["banned"]:
            return self.send_json(403, {"error": "Аккаунт заблокирован администратором"})

        # один аккаунт — одно устройство
        device = str(d.get("device", ""))[:64]
        if device:
            write("UPDATE users SET device_id = ? WHERE id = ?", (device, u["id"]))
            u = row("SELECT * FROM users WHERE id = ?", (u["id"],))

        # второй фактор: код на почту
        if ("twofa" in u.keys()) and u["twofa"] and u["email"]:
            for tkn in [k for k, v in PENDING.items() if v["exp"] < time.time()]:
                PENDING.pop(tkn, None)
            token = secrets.token_urlsafe(24)
            PENDING[token] = {"user_id": u["id"], "exp": time.time() + CODE_TTL,
                              "tries": 0, "email": u["email"]}
            sent = issue_code(u["id"], u["email"])
            return self.send_json(200, {
                "twofa": True,
                "token": token,
                "sent": bool(sent),
                "email": mask_email(u["email"]),
            })

        self._start_session(u)

    def api_login_code(self):
        d = self.json_body()
        token = str(d.get("token", ""))
        code = str(d.get("code", ""))
        p = PENDING.get(token)
        if not p or p["exp"] < time.time():
            PENDING.pop(token, None)
            return self.send_json(400, {"error": "Код устарел — войдите заново"})
        if p["tries"] >= 5:
            PENDING.pop(token, None)
            return self.send_json(429, {"error": "Слишком много попыток — войдите заново"})
        if not check_code(p["user_id"], code):
            p["tries"] += 1
            return self.send_json(401, {"error": "Неверный код"})
        PENDING.pop(token, None)
        u = row("SELECT * FROM users WHERE id = ?", (p["user_id"],))
        if not u:
            return self.send_json(404, {"error": "Профиль не найден"})
        self._start_session(u)

    def api_login_resend(self):
        d = self.json_body()
        token = str(d.get("token", ""))
        p = PENDING.get(token)
        if not p or p["exp"] < time.time():
            PENDING.pop(token, None)
            return self.send_json(400, {"error": "Сессия входа истекла — войдите заново"})
        if p.get("last_sent") and time.time() - p["last_sent"] < 30:
            return self.send_json(429, {"error": "Новый код можно запросить через 30 секунд"})
        p["last_sent"] = time.time()
        sent = issue_code(p["user_id"], p["email"])
        return self.send_json(200, {"ok": True, "sent": bool(sent)})

    def api_users(self, me, q):
        s = (q.get("q", [""])[0] or "").strip().lower()
        if s:
            like = "%" + s + "%"
            rs = rows(
                "SELECT * FROM users WHERE id <> ? AND (lower(username) LIKE ? OR lower(display_name) LIKE ?) "
                "ORDER BY display_name LIMIT 30",
                (me["id"], like, like),
            )
        else:
            rs = rows("SELECT * FROM users WHERE id <> ? ORDER BY display_name LIMIT 30", (me["id"],))
        return self.send_json(200, {"users": [user_json(r) for r in rs]})

    # ---------- чаты ----------

    def api_dm(self, me):
        d = self.json_body()
        try:
            peer = int(d.get("user_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан собеседник"})
        if peer == me["id"]:
            return self.send_json(400, {"error": "Нельзя начать чат с собой"})
        if not row("SELECT 1 FROM users WHERE id = ?", (peer,)):
            return self.send_json(404, {"error": "Пользователь не найден"})
        existing = row(
            "SELECT c.id FROM chats c "
            "JOIN members a ON a.chat_id = c.id AND a.user_id = ? "
            "JOIN members b ON b.chat_id = c.id AND b.user_id = ? "
            "WHERE c.type = 'dm' LIMIT 1",
            (me["id"], peer),
        )
        if existing:
            return self.send_json(200, {"chat_id": existing["id"]})
        cid = write("INSERT INTO chats(type, title, created_by, created_at) VALUES('dm', NULL, ?, ?)",
                    (me["id"], now_ms()))
        write("INSERT INTO members(chat_id, user_id, joined_at) VALUES(?,?,?)", (cid, me["id"], now_ms()))
        write("INSERT INTO members(chat_id, user_id, joined_at) VALUES(?,?,?)", (cid, peer, now_ms()))
        return self.send_json(200, {"chat_id": cid})

    def api_group(self, me):
        d = self.json_body()
        kind = "channel" if str(d.get("type") or "") == "channel" else "group"
        title = str(d.get("title", "")).strip() or ("Канал" if kind == "channel" else "Группа")
        about = str(d.get("about", "")).strip()[:200]
        ids = []
        for m in (d.get("members") or []):
            try:
                ids.append(int(m))
            except (TypeError, ValueError):
                pass
        ids = [i for i in dict.fromkeys(ids) if i != me["id"]]
        ids = [i for i in ids if row("SELECT 1 FROM users WHERE id = ?", (i,))]
        if kind == "group" and not ids:
            return self.send_json(400, {"error": "Выберите хотя бы одного участника"})
        cid = write("INSERT INTO chats(type, title, about, created_by, created_at) VALUES(?,?,?,?,?)",
                    (kind, title[:60], about or None, me["id"], now_ms()))
        write("INSERT INTO members(chat_id, user_id, joined_at, role) VALUES(?,?,?,?)",
              (cid, me["id"], now_ms(), "owner"))
        for uid in ids:
            write("INSERT OR IGNORE INTO members(chat_id, user_id, joined_at, role) VALUES(?,?,?,?)",
                  (cid, uid, now_ms(), "member"))
        return self.send_json(200, {"chat_id": cid})

    def api_join_channel(self, me):
        d = self.json_body()
        try:
            cid = int(d.get("chat_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан канал"})
        if chat_type(cid) != "channel":
            return self.send_json(400, {"error": "Это не канал"})
        if not is_member(cid, me["id"]):
            write("INSERT INTO members(chat_id, user_id, joined_at, role) VALUES(?,?,?,?)",
                  (cid, me["id"], now_ms(), "member"))
        return self.send_json(200, {"chat_id": cid})

    def api_channels(self, me, q):
        s = (q.get("q", [""])[0] or "").strip().lower()
        rs = rows("SELECT * FROM chats WHERE type = 'channel' ORDER BY created_at DESC LIMIT 50")
        out = []
        for c in rs:
            if s and s not in ((c["title"] or "") + " " + ((c["about"] or "") if "about" in c.keys() else "")).lower():
                continue
            out.append({
                "id": c["id"],
                "title": c["title"] or "Канал",
                "about": c["about"] if "about" in c.keys() else "",
                "members": row("SELECT COUNT(*) AS c FROM members WHERE chat_id = ?", (c["id"],))["c"],
                "joined": is_member(c["id"], me["id"]),
            })
        return self.send_json(200, {"channels": out})

    def api_pin(self, me):
        d = self.json_body()
        try:
            cid = int(d.get("chat_id"))
            mid = int(d.get("message_id") or 0)
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан чат"})
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        ctype = chat_type(cid)
        if ctype in ("group", "channel") and role_in(cid, me["id"]) not in ("owner", "admin"):
            return self.send_json(403, {"error": "Закреплять могут админы"})
        if mid:
            m = row("SELECT id, chat_id, deleted FROM messages WHERE id = ?", (mid,))
            if not m or m["chat_id"] != cid or m["deleted"]:
                return self.send_json(404, {"error": "Сообщение не найдено"})
        write("UPDATE chats SET pinned_id = ? WHERE id = ?", (mid or None, cid))
        c = row("SELECT * FROM chats WHERE id = ?", (cid,))
        return self.send_json(200, {"chat": chat_json(c, me["id"])})

    def api_my_channel(self, me):
        c = row("SELECT * FROM chats WHERE type = 'channel' AND created_by = ? "
                "ORDER BY created_at LIMIT 1", (me["id"],))
        if not c:
            return self.send_json(200, {"channel": None})
        return self.send_json(200, {"channel": chat_json(c, me["id"])})

    def api_user_channel(self, me, q):
        try:
            uid = int((q.get("user_id") or ["0"])[0])
        except ValueError:
            return self.send_json(400, {"error": "Не указан пользователь"})
        c = row("SELECT * FROM chats WHERE type = 'channel' AND created_by = ? "
                "ORDER BY created_at LIMIT 1", (uid,))
        if not c:
            return self.send_json(200, {"channel": None})
        members = row("SELECT COUNT(*) AS c FROM members WHERE chat_id = ?", (c["id"],))["c"]
        return self.send_json(200, {"channel": {
            "id": c["id"], "title": c["title"] or "Канал", "about": c["about"] or "",
            "members": members, "joined": is_member(c["id"], me["id"]),
        }})

    def api_music(self, me):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self.send_json(400, {"error": "Пустой файл"})
        if length > 25 * 1024 * 1024:
            self.close_connection = True
            return self.send_json(413, {"error": "Файл больше 25 МБ"})
        ctype = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0]
        if not ctype.startswith("audio/"):
            return self.send_json(400, {"error": "Нужен аудиофайл"})
        ext = {"audio/mpeg": ".mp3", "audio/mp4": ".m4a", "audio/ogg": ".ogg",
               "audio/webm": ".webm", "audio/wav": ".wav", "audio/x-wav": ".wav",
               "audio/aac": ".aac", "audio/flac": ".flac"}.get(ctype, ".mp3")
        name = "music_%d_%s%s" % (me["id"], secrets.token_hex(6), ext)
        path = os.path.join(UPLOADS, name)
        remaining = length
        with open(path, "wb") as f:
            while remaining > 0:
                chunk = self.rfile.read(min(262144, remaining))
                if not chunk:
                    break
                f.write(chunk)
                remaining -= len(chunk)
        if os.path.getsize(path) == 0:
            os.remove(path)
            return self.send_json(400, {"error": "Не удалось загрузить файл"})
        raw_title = self.headers.get("X-File-Name") or "Трек"
        title = unquote(raw_title)[:80]
        write("UPDATE users SET music_url = ?, music_title = ? WHERE id = ?",
              ("/media/" + name, title, me["id"]))
        u = row("SELECT * FROM users WHERE id = ?", (me["id"],))
        return self.send_json(200, {"user": me_json(u)})

    def api_music_remove(self, me):
        write("UPDATE users SET music_url = NULL, music_title = NULL WHERE id = ?", (me["id"],))
        u = row("SELECT * FROM users WHERE id = ?", (me["id"],))
        return self.send_json(200, {"user": me_json(u)})

    def api_user_stats(self, me, q):
        try:
            uid = int((q.get("user_id") or ["0"])[0])
        except ValueError:
            return self.send_json(400, {"error": "Не указан пользователь"})
        u = row("SELECT * FROM users WHERE id = ?", (uid,))
        if not u:
            return self.send_json(404, {"error": "Пользователь не найден"})
        total = row("SELECT COUNT(*) AS c FROM messages WHERE user_id = ? AND deleted = 0", (uid,))["c"]
        media = row("SELECT COUNT(*) AS c FROM messages WHERE user_id = ? AND deleted = 0 "
                    "AND kind IN ('photo','video','video_note','voice','file')", (uid,))["c"]
        chats_n = row("SELECT COUNT(DISTINCT chat_id) AS c FROM members WHERE user_id = ?", (uid,))["c"]
        days = max(1, int((now_ms() - (u["created_at"] or now_ms())) / 86400000) + 1)
        return self.send_json(200, {"stats": {
            "messages": total, "media": media, "chats": chats_n, "days": days,
            "created": u["created_at"],
        }})

    def api_chat_media(self, me, q):
        try:
            cid = int((q.get("chat_id") or ["0"])[0])
        except ValueError:
            return self.send_json(400, {"error": "Не указан чат"})
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        rs = rows("SELECT id, kind, media, created_at FROM messages "
                  "WHERE chat_id = ? AND deleted = 0 AND media IS NOT NULL "
                  "AND kind IN ('photo','video','video_note') ORDER BY id DESC LIMIT 120", (cid,))
        return self.send_json(200, {"media": [{
            "id": r["id"], "kind": r["kind"],
            "url": "/media/" + r["media"], "ts": r["created_at"]
        } for r in rs]})

    def api_chat_stats(self, me, q):
        try:
            cid = int((q.get("chat_id") or ["0"])[0])
        except ValueError:
            return self.send_json(400, {"error": "Не указан чат"})
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        total = row("SELECT COUNT(*) AS c FROM messages WHERE chat_id = ? AND deleted = 0", (cid,))["c"]
        media = row("SELECT COUNT(*) AS c FROM messages WHERE chat_id = ? AND deleted = 0 "
                    "AND kind IN ('photo','video','video_note','voice','file')", (cid,))["c"]
        first = row("SELECT MIN(created_at) AS t FROM messages WHERE chat_id = ?", (cid,))
        members = row("SELECT COUNT(*) AS c FROM members WHERE chat_id = ?", (cid,))["c"]
        return self.send_json(200, {"stats": {
            "messages": total,
            "media": media,
            "members": members,
            "created": first["t"] if first and first["t"] else None,
        }})

    def api_search(self, me, q):
        s = (q.get("q") or [""])[0].strip()
        if len(s) < 2:
            return self.send_json(200, {"chats": [], "messages": []})
        low = s.lower()
        try:
            only_chat = int((q.get("chat_id") or ["0"])[0])
        except ValueError:
            only_chat = 0
        found = []
        if only_chat:
            chat_list_all = []
        else:
            chat_list_all = chat_list(me["id"])
        for c in chat_list_all:
            if low in (c["title"] or "").lower():
                found.append(c)
            if len(found) >= 10:
                break
        like = "%" + low + "%"
        if only_chat:
            rs = rows(
                MSG_SELECT +
                "JOIN members mb ON mb.chat_id = m.chat_id AND mb.user_id = ? "
                "WHERE m.deleted = 0 AND m.chat_id = ? AND m.text IS NOT NULL "
                "AND lower(m.text) LIKE ? ORDER BY m.id DESC LIMIT 50",
                (me["id"], only_chat, like),
            )
        else:
            rs = rows(
                MSG_SELECT +
                "JOIN members mb ON mb.chat_id = m.chat_id AND mb.user_id = ? "
                "WHERE m.deleted = 0 AND m.text IS NOT NULL AND lower(m.text) LIKE ? "
                "ORDER BY m.id DESC LIMIT 30",
                (me["id"], like),
            )
        msgs = []
        for r in rs:
            msgs.append({
                "id": r["id"],
                "chat_id": r["chat_id"],
                "chat_title": chat_display_title(r["chat_id"], me["id"]),
                "author": r["author"],
                "color": r["color"] or "#5288c1",
                "text": r["text"],
                "ts": r["created_at"],
            })
        return self.send_json(200, {"chats": found, "messages": msgs})

    def api_media_search(self, me, q):
        s = (q.get("q") or [""])[0].strip().lower()
        try:
            only_chat = int((q.get("chat_id") or ["0"])[0])
        except ValueError:
            only_chat = 0
        like = "%" + s + "%" if s else None
        sql = (MSG_SELECT +
               "JOIN members mb ON mb.chat_id = m.chat_id AND mb.user_id = ? "
               "WHERE m.deleted = 0 AND m.media IS NOT NULL "
               "AND m.kind IN ('photo','video','video_note','voice','file')")
        args = [me["id"]]
        if only_chat:
            sql += " AND m.chat_id = ?"
            args.append(only_chat)
        if like:
            sql += " AND (lower(COALESCE(m.text,'')) LIKE ? OR lower(m.kind) LIKE ?)"
            args += [like, like]
        sql += " ORDER BY m.id DESC LIMIT 80"
        rs = rows(sql, args)
        return self.send_json(200, {"media": [{
            "id": r["id"], "chat_id": r["chat_id"],
            "chat_title": chat_display_title(r["chat_id"], me["id"]),
            "author": r["author"], "color": r["color"] or "#5288c1",
            "kind": r["kind"], "media": ("/media/" + r["media"]) if r["media"] else None,
            "text": r["text"] or "", "ts": r["created_at"],
        } for r in rs]})

    def api_chat_members(self, me, q):
        try:
            cid = int((q.get("chat_id") or ["0"])[0])
        except ValueError:
            return self.send_json(400, {"error": "Не указан чат"})
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        rs = rows("SELECT u.*, m.role AS role FROM members m JOIN users u ON u.id = m.user_id "
                  "WHERE m.chat_id = ? ORDER BY CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, "
                  "u.display_name", (cid,))
        out = []
        for r in rs:
            u = user_json(r)
            u["role"] = r["role"] or "member"
            out.append(u)
        return self.send_json(200, {"members": out, "my_role": role_in(cid, me["id"]),
                                    "type": chat_type(cid)})

    def api_set_role(self, me):
        d = self.json_body()
        try:
            cid = int(d.get("chat_id"))
            uid = int(d.get("user_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан участник"})
        role = str(d.get("role") or "member")
        if role not in ("admin", "member", "owner"):
            return self.send_json(400, {"error": "Неизвестная роль"})
        if role_in(cid, me["id"]) != "owner":
            return self.send_json(403, {"error": "Менять роли может только владелец"})
        if uid == me["id"] and role != "owner":
            return self.send_json(400, {"error": "Владелец не может снять роль с себя"})
        if not is_member(cid, uid):
            return self.send_json(404, {"error": "Такого участника нет"})
        write("UPDATE members SET role = ? WHERE chat_id = ? AND user_id = ?", (role, cid, uid))
        return self.send_json(200, {"ok": True, "role": role})

    def api_chat_update(self, me):
        d = self.json_body()
        try:
            cid = int(d.get("chat_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан чат"})
        if chat_type(cid) == "dm":
            return self.send_json(400, {"error": "Личный чат менять нельзя"})
        if role_in(cid, me["id"]) not in ("owner", "admin"):
            return self.send_json(403, {"error": "Менять чат могут владелец и админы"})
        sets, args = [], []
        if "title" in d:
            title = str(d.get("title") or "").strip()[:60]
            if not title:
                return self.send_json(400, {"error": "Название не может быть пустым"})
            sets.append("title = ?")
            args.append(title)
        if "about" in d:
            sets.append("about = ?")
            args.append(str(d.get("about") or "").strip()[:200] or None)
        if d.get("remove_avatar"):
            sets.append("avatar_url = NULL")
            sets.append("avatar = NULL")
        if "avatar" in d:
            sets.append("avatar = ?")
            args.append(str(d.get("avatar") or "").strip()[:8] or None)
        if not sets:
            return self.send_json(400, {"error": "Нечего менять"})
        args.append(cid)
        write("UPDATE chats SET %s WHERE id = ?" % ", ".join(sets), tuple(args))
        c = row("SELECT * FROM chats WHERE id = ?", (cid,))
        return self.send_json(200, {"chat": chat_json(c, me["id"])})

    def api_chat_avatar(self, me):
        parsed = urlparse(self.path)
        q = parse_qs(parsed.query)
        try:
            cid = int((q.get("chat_id") or ["0"])[0])
        except ValueError:
            return self.send_json(400, {"error": "Не указан чат"})
        if role_in(cid, me["id"]) not in ("owner", "admin"):
            return self.send_json(403, {"error": "Менять аватар могут владелец и админы"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self.send_json(400, {"error": "Пустой файл"})
        if length > 20 * 1024 * 1024:
            self.close_connection = True
            return self.send_json(413, {"error": "Файл больше 20 МБ"})
        ctype = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0]
        ext = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
               "image/gif": ".gif", "video/webm": ".webm", "video/mp4": ".mp4"}.get(ctype)
        if not ext:
            return self.send_json(400, {"error": "Нужно фото или короткое видео"})
        name = "chat_%d_%s%s" % (cid, secrets.token_hex(6), ext)
        path = os.path.join(UPLOADS, name)
        remaining = length
        with open(path, "wb") as f:
            while remaining > 0:
                chunk = self.rfile.read(min(262144, remaining))
                if not chunk:
                    break
                f.write(chunk)
                remaining -= len(chunk)
        if os.path.getsize(path) == 0:
            os.remove(path)
            return self.send_json(400, {"error": "Не удалось загрузить файл"})
        write("UPDATE chats SET avatar_url = ?, avatar = NULL WHERE id = ?",
              ("/media/" + name, cid))
        c = row("SELECT * FROM chats WHERE id = ?", (cid,))
        return self.send_json(200, {"chat": chat_json(c, me["id"])})

    def api_leave_chat(self, me):
        d = self.json_body()
        try:
            cid = int(d.get("chat_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан чат"})
        if role_in(cid, me["id"]) == "owner":
            return self.send_json(400, {"error": "Владелец не может покинуть свой канал"})
        write("DELETE FROM members WHERE chat_id = ? AND user_id = ?", (cid, me["id"]))
        return self.send_json(200, {"ok": True})

    def api_add_member(self, me):
        d = self.json_body()
        try:
            cid = int(d.get("chat_id"))
            uid = int(d.get("user_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указан участник"})
        if role_in(cid, me["id"]) not in ("owner", "admin"):
            return self.send_json(403, {"error": "Добавлять участников могут админы"})
        if not row("SELECT 1 FROM users WHERE id = ?", (uid,)):
            return self.send_json(404, {"error": "Пользователь не найден"})
        write("INSERT OR IGNORE INTO members(chat_id, user_id, joined_at, role) VALUES(?,?,?,?)",
              (cid, uid, now_ms(), "member"))
        return self.send_json(200, {"ok": True})

    def api_read(self, me):
        d = self.json_body()
        cid = int(d.get("chat_id"))
        last = int(d.get("last_id") or 0)
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        write(
            "INSERT INTO reads(chat_id, user_id, last_id) VALUES(?,?,?) "
            "ON CONFLICT(chat_id, user_id) DO UPDATE SET last_id = MAX(last_id, excluded.last_id)",
            (cid, me["id"], last),
        )
        return self.send_json(200, {"ok": True})

    def api_typing(self, me):
        d = self.json_body()
        cid = int(d.get("chat_id"))
        if is_member(cid, me["id"]):
            TYPING[(cid, me["id"])] = time.time()
            with COND:
                COND.notify_all()
        return self.send_json(200, {"ok": True})

    def api_profile(self, me):
        d = self.json_body()
        name = str(d.get("name", "")).strip()
        bio = str(d.get("bio", "")).strip()[:200]
        avatar = str(d.get("avatar", "")).strip()[:8]
        status = str(d.get("status", me["status"] or "")).strip()[:60]
        if not (1 <= len(name) <= 40):
            return self.send_json(400, {"error": "Имя: от 1 до 40 символов"})

        email = str(d.get("email", "")).strip()[:120]
        if email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}", email):
            return self.send_json(400, {"error": "Похоже, email указан неверно"})
        want_twofa = bool(d.get("twofa"))
        if want_twofa and not email:
            return self.send_json(400, {"error": "Для кода на почту нужен email"})

        hide = 1 if d.get("hide_online") else 0
        write("UPDATE users SET display_name = ?, bio = ?, avatar = ?, hide_online = ?, "
              "email = ?, twofa = ?, status = ? WHERE id = ?",
              (name, bio or None, avatar or None, hide, email or None,
               1 if want_twofa else 0, status or None, me["id"]))
        if d.get("remove_avatar"):
            write("UPDATE users SET avatar_url = NULL WHERE id = ?", (me["id"],))
        u = row("SELECT * FROM users WHERE id = ?", (me["id"],))
        return self.send_json(200, {"user": me_json(u)})

    def api_avatar(self, me):
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self.send_json(400, {"error": "Пустой файл"})
        if length > 20 * 1024 * 1024:
            self.close_connection = True
            return self.send_json(413, {"error": "Файл больше 20 МБ"})
        ctype = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0]
        ext = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
               "image/gif": ".gif", "video/webm": ".webm", "video/mp4": ".mp4"}.get(ctype)
        if not ext:
            return self.send_json(400, {"error": "Нужно фото или короткое видео"})
        name = "avatar_%d_%s%s" % (me["id"], secrets.token_hex(6), ext)
        path = os.path.join(UPLOADS, name)
        remaining = length
        with open(path, "wb") as f:
            while remaining > 0:
                chunk = self.rfile.read(min(262144, remaining))
                if not chunk:
                    break
                f.write(chunk)
                remaining -= len(chunk)
        if os.path.getsize(path) == 0:
            os.remove(path)
            return self.send_json(400, {"error": "Не удалось загрузить файл"})
        write("UPDATE users SET avatar_url = ? WHERE id = ?", ("/media/" + name, me["id"]))
        u = row("SELECT * FROM users WHERE id = ?", (me["id"],))
        return self.send_json(200, {"user": me_json(u)})

    # ---------- действия с сообщениями ----------

    def _message_by_id(self, mid):
        return row(MSG_SELECT + "WHERE m.id = ?", (mid,))

    def _message_payload(self, mid, me):
        m = self._message_by_id(mid)
        rm = reactions_map([mid], me["id"])
        return message_json(m, rm.get(mid)) if m else None

    def api_message_edit(self, me):
        d = self.json_body()
        mid = int(d.get("id") or 0)
        text = str(d.get("text") or "").strip()
        m = self._message_by_id(mid)
        if not m:
            return self.send_json(404, {"error": "Сообщение не найдено"})
        if m["user_id"] != me["id"]:
            return self.send_json(403, {"error": "Можно изменять только свои сообщения"})
        if m["kind"] != "text":
            return self.send_json(400, {"error": "Изменять можно только текст"})
        if m["deleted"]:
            return self.send_json(400, {"error": "Сообщение удалено"})
        if not text:
            return self.send_json(400, {"error": "Пустое сообщение"})
        if len(text) > 4000:
            return self.send_json(400, {"error": "Слишком длинное сообщение"})
        write("UPDATE messages SET text = ?, edited_at = ? WHERE id = ?", (text, now_ms(), mid))
        return self.send_json(200, {"message": self._message_payload(mid, me)})

    def api_message_delete(self, me):
        d = self.json_body()
        mid = int(d.get("id") or 0)
        m = self._message_by_id(mid)
        if not m:
            return self.send_json(404, {"error": "Сообщение не найдено"})
        if m["user_id"] != me["id"]:
            return self.send_json(403, {"error": "Можно удалять только свои сообщения"})
        write("UPDATE messages SET deleted = 1, text = NULL, media = NULL, edited_at = ? WHERE id = ?",
              (now_ms(), mid))
        write("DELETE FROM reactions WHERE message_id = ?", (mid,))
        return self.send_json(200, {"message": self._message_payload(mid, me)})

    def api_message_forward(self, me):
        d = self.json_body()
        mid = int(d.get("id") or 0)
        cid = int(d.get("chat_id") or 0)
        src = self._message_by_id(mid)
        if not src or src["deleted"]:
            return self.send_json(404, {"error": "Сообщение не найдено"})
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа к чату"})
        if not can_post(cid, me["id"]):
            return self.send_json(403, {"error": "В канале пишут только администраторы"})
        new_id = write(
            "INSERT INTO messages(chat_id, user_id, kind, text, media, duration, forwarded_from, created_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (cid, me["id"], src["kind"], src["text"], src["media"], src["duration"],
             src["author"], now_ms()),
        )
        write(
            "INSERT INTO reads(chat_id, user_id, last_id) VALUES(?,?,?) "
            "ON CONFLICT(chat_id, user_id) DO UPDATE SET last_id = excluded.last_id",
            (cid, me["id"], new_id),
        )
        notify_chat(cid, new_id)
        return self.send_json(200, {"message": self._message_payload(new_id, me)})

    def api_reaction(self, me):
        d = self.json_body()
        mid = int(d.get("message_id") or 0)
        emoji = str(d.get("emoji") or "").strip()[:8]
        m = self._message_by_id(mid)
        if not m or m["deleted"]:
            return self.send_json(404, {"error": "Сообщение не найдено"})
        if not is_member(m["chat_id"], me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        if not emoji:
            return self.send_json(400, {"error": "Не выбрана реакция"})
        ex = row("SELECT emoji FROM reactions WHERE message_id = ? AND user_id = ?", (mid, me["id"]))
        if ex and ex["emoji"] == emoji:
            write("DELETE FROM reactions WHERE message_id = ? AND user_id = ?", (mid, me["id"]))
        elif ex:
            write("UPDATE reactions SET emoji = ? WHERE message_id = ? AND user_id = ?",
                  (emoji, mid, me["id"]))
        else:
            write("INSERT INTO reactions(message_id, user_id, emoji, created_at) VALUES(?,?,?,?)",
                  (mid, me["id"], emoji, now_ms()))
        rm = reactions_map([mid], me["id"])
        return self.send_json(200, {"message_id": mid, "reactions": rm.get(mid, [])})

    # ---------- сообщения ----------

    def api_messages(self, me, q):
        cid = int((q.get("chat_id") or ["0"])[0])
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        before = (q.get("before_id") or [None])[0]
        sql = MSG_SELECT + "WHERE m.chat_id = ?"
        args = [cid]
        if before:
            sql += " AND m.id < ?"
            args.append(int(before))
        sql += " ORDER BY m.id DESC LIMIT 60"
        rs = rows(sql, args)[::-1]
        rm = reactions_map([r["id"] for r in rs], me["id"])
        return self.send_json(200, {
            "messages": [message_json(r, rm.get(r["id"])) for r in rs],
            "chat": chat_json(row("SELECT * FROM chats WHERE id = ?", (cid,)), me["id"]),
        })

    def _store_message(self, chat_id, user_id, kind, text=None, media=None, duration=None,
                       reply_id=None):
        mid = write(
            "INSERT INTO messages(chat_id, user_id, kind, text, media, duration, created_at, reply_id) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (chat_id, user_id, kind, text, media, duration, now_ms(), reply_id),
        )
        write(
            "INSERT INTO reads(chat_id, user_id, last_id) VALUES(?,?,?) "
            "ON CONFLICT(chat_id, user_id) DO UPDATE SET last_id = excluded.last_id",
            (chat_id, user_id, mid),
        )
        notify_chat(chat_id, mid)
        r = row(MSG_SELECT + "WHERE m.id = ?", (mid,))
        return message_json(r)

    def api_send(self, me):
        d = self.json_body()
        cid = int(d.get("chat_id"))
        text = str(d.get("text") or "").strip()
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        if not can_post(cid, me["id"]):
            return self.send_json(403, {"error": "В канале пишут только администраторы"})
        if not text:
            return self.send_json(400, {"error": "Пустое сообщение"})
        if len(text) > 4000:
            return self.send_json(400, {"error": "Слишком длинное сообщение"})
        reply_id = None
        try:
            reply_id = int(d.get("reply_to") or 0) or None
        except (TypeError, ValueError):
            reply_id = None
        if reply_id:
            src = row("SELECT chat_id, deleted FROM messages WHERE id = ?", (reply_id,))
            if not src or src["chat_id"] != cid or src["deleted"]:
                reply_id = None
        kind = d.get("kind") == "sticker" and "sticker" or "text"
        msg = self._store_message(cid, me["id"], kind, text=text, reply_id=reply_id)
        TYPING.pop((cid, me["id"]), None)
        return self.send_json(200, {"message": msg})

    def story_groups(self, me):
        now = now_ms()
        rs = rows(
            "SELECT s.*, u.display_name AS name, u.color, u.avatar, u.avatar_url, u.badges, "
            "(SELECT COUNT(*) FROM story_views v WHERE v.story_id = s.id) AS views, "
            "(SELECT COUNT(*) FROM story_views v WHERE v.story_id = s.id AND v.user_id = ?) AS viewed, "
            "(SELECT COUNT(*) FROM story_comments c WHERE c.story_id = s.id) AS comments "
            "FROM stories s JOIN users u ON u.id = s.user_id "
            "WHERE s.deleted = 0 AND s.expires_at > ? AND (s.user_id = ? OR s.user_id IN ("
            "SELECT DISTINCT m2.user_id FROM members m1 "
            "JOIN members m2 ON m2.chat_id = m1.chat_id WHERE m1.user_id = ?)) "
            "ORDER BY s.created_at",
            (me["id"], now, me["id"], me["id"]),
        )
        groups = {}
        for r in rs:
            uid = r["user_id"]
            g = groups.get(uid)
            if not g:
                g = {
                    "user": {
                        "id": uid, "name": r["name"], "color": r["color"],
                        "avatar": r["avatar"], "avatar_url": r["avatar_url"],
                        "badges": r["badges"] or "",
                    },
                    "stories": [],
                    "unseen": 0,
                }
                groups[uid] = g
            viewed = bool(r["viewed"])
            if uid != me["id"] and not viewed:
                g["unseen"] += 1
            g["stories"].append({
                "id": r["id"], "kind": r["kind"], "media": r["media"],
                "text": r["text"] or "", "ts": r["created_at"],
                "views": r["views"] if "views" in r.keys() else 0,
                "comments": r["comments"] if "comments" in r.keys() else 0,
                "viewed": viewed,
            })
        out = list(groups.values())
        out.sort(key=lambda g: (
            0 if g["user"]["id"] == me["id"] else 1,
            0 if g["unseen"] else 1,
            -(g["stories"][-1]["ts"] if g["stories"] else 0),
        ))
        return out

    def api_stories(self, me):
        return self.send_json(200, {"groups": self.story_groups(me), "now": now_ms()})

    def api_story_upload(self, me, q):
        kind = (q.get("kind") or ["photo"])[0]
        if kind not in ("photo", "video"):
            return self.send_json(400, {"error": "История может быть фото или видео"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self.send_json(400, {"error": "Пустой файл"})
        limit = _upload_limit(me)
        if length > limit:
            self.close_connection = True
            return self.send_json(413, {"error": "Файл больше 50 МБ — лимит бесплатного тарифа" if limit == MAX_FREE_UPLOAD else "Файл слишком большой"})
        ctype = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0]
        ext = {
            "video/webm": ".webm", "video/mp4": ".mp4", "video/ogg": ".ogv",
            "image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif",
            "image/webp": ".webp",
        }.get(ctype)
        if not ext:
            given = self.headers.get("X-File-Name") or ""
            ext = os.path.splitext(given)[1][:8] or mimetypes.guess_extension(ctype) or ".bin"
        ext = re.sub(r"[^A-Za-z0-9.]", "", ext) or ".bin"
        fname = secrets.token_hex(10) + ext
        path = os.path.join(UPLOADS, fname)
        remaining = length
        with open(path, "wb") as f:
            while remaining > 0:
                chunk = self.rfile.read(min(262144, remaining))
                if not chunk:
                    break
                f.write(chunk)
                remaining -= len(chunk)
        if os.path.getsize(path) == 0:
            os.remove(path)
            return self.send_json(400, {"error": "Не удалось загрузить файл"})
        return self.send_json(200, {"media": "/media/" + fname, "kind": kind})

    def api_story_create(self, me):
        d = self.json_body()
        media = str(d.get("media") or "")
        kind = str(d.get("kind") or "photo")
        text = str(d.get("text") or "").strip()[:200]
        if kind not in ("photo", "video"):
            return self.send_json(400, {"error": "Неизвестный тип истории"})
        if not media.startswith("/media/"):
            return self.send_json(400, {"error": "Нет медиа"})
        fname = media[len("/media/"):]
        if not re.fullmatch(r"[A-Za-z0-9_.-]+", fname):
            return self.send_json(400, {"error": "Нет медиа"})
        if not os.path.isfile(os.path.join(UPLOADS, fname)):
            return self.send_json(400, {"error": "Файл не найден"})
        active = row(
            "SELECT COUNT(*) AS c FROM stories WHERE user_id = ? AND deleted = 0 AND expires_at > ?",
            (me["id"], now_ms()),
        )
        if active and active["c"] >= 20:
            return self.send_json(400, {"error": "Слишком много историй"})
        today = row(
            "SELECT COUNT(*) AS c FROM stories WHERE user_id = ? AND deleted = 0 AND created_at >= ?",
            (me["id"], now_ms() - (now_ms() % 86400000)),
        )
        limit_st = 20 if _is_premium(me) else 1
        if today and today["c"] >= limit_st:
            return self.send_json(403, {"error": "Лимит: 1 история в день для обычных. Включите VIP"})
        ts = now_ms()
        sid = write(
            "INSERT INTO stories(user_id, kind, media, text, created_at, expires_at) "
            "VALUES(?,?,?,?,?,?)",
            (me["id"], kind, media, text or None, ts, ts + 24 * 3600 * 1000),
        )
        return self.send_json(200, {"story": {
            "id": sid, "kind": kind, "media": media, "text": text,
            "ts": ts, "views": 0, "viewed": False,
        }})

    def api_story_view(self, me):
        d = self.json_body()
        try:
            sid = int(d.get("story_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указана история"})
        story = row(
            "SELECT * FROM stories WHERE id = ? AND deleted = 0 AND expires_at > ?",
            (sid, now_ms()),
        )
        if not story:
            return self.send_json(404, {"error": "История не найдена"})
        if story["user_id"] != me["id"]:
            allowed = row(
                "SELECT 1 FROM members m1 JOIN members m2 ON m2.chat_id = m1.chat_id "
                "WHERE m1.user_id = ? AND m2.user_id = ? LIMIT 1",
                (me["id"], story["user_id"]),
            )
            if not allowed:
                return self.send_json(403, {"error": "Нет доступа"})
            write(
                "INSERT OR IGNORE INTO story_views(story_id, user_id, viewed_at) VALUES(?,?,?)",
                (sid, me["id"], now_ms()),
            )
        views = row("SELECT COUNT(*) AS c FROM story_views WHERE story_id = ?", (sid,))
        return self.send_json(200, {"views": views["c"] if views else 0})

    def api_story_comments(self, me, q):
        try:
            sid = int((q.get("story_id") or ["0"])[0])
        except ValueError:
            return self.send_json(400, {"error": "Не указана история"})
        story = row("SELECT * FROM stories WHERE id = ? AND deleted = 0", (sid,))
        if not story:
            return self.send_json(404, {"error": "История не найдена"})
        rs = rows(
            "SELECT c.*, u.display_name AS name, u.color, u.avatar, u.avatar_url, u.badges "
            "FROM story_comments c JOIN users u ON u.id = c.user_id "
            "WHERE c.story_id = ? ORDER BY c.id LIMIT 100",
            (sid,),
        )
        out = []
        for r in rs:
            out.append({
                "id": r["id"], "user_id": r["user_id"], "text": r["text"],
                "ts": r["created_at"], "name": r["name"], "color": r["color"] or "#5288c1",
                "avatar": r["avatar"], "avatar_url": r["avatar_url"],
            })
        return self.send_json(200, {"comments": out})

    def api_story_comment(self, me):
        d = self.json_body()
        try:
            sid = int(d.get("story_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указана история"})
        text = str(d.get("text") or "").strip()[:500]
        if not text:
            return self.send_json(400, {"error": "Пустой комментарий"})
        story = row("SELECT * FROM stories WHERE id = ? AND deleted = 0 AND expires_at > ?",
                    (sid, now_ms()))
        if not story:
            return self.send_json(404, {"error": "История не найдена"})
        cid = write("INSERT INTO story_comments(story_id, user_id, text, created_at) VALUES(?,?,?,?)",
                    (sid, me["id"], text, now_ms()))
        return self.send_json(200, {"id": cid})

    def api_story_delete(self, me):
        d = self.json_body()
        try:
            sid = int(d.get("story_id"))
        except (TypeError, ValueError):
            return self.send_json(400, {"error": "Не указана история"})
        story = row("SELECT * FROM stories WHERE id = ? AND user_id = ?", (sid, me["id"]))
        if not story:
            return self.send_json(404, {"error": "История не найдена"})
        write("UPDATE stories SET deleted = 1 WHERE id = ?", (sid,))
        try:
            name = (story["media"] or "").replace("/media/", "")
            if name and re.fullmatch(r"[A-Za-z0-9_.-]+", name):
                p = os.path.join(UPLOADS, name)
                if os.path.isfile(p):
                    os.remove(p)
        except OSError:
            pass
        return self.send_json(200, {"ok": True})

    def api_upload(self, me, q):
        cid = int((q.get("chat_id") or ["0"])[0])
        kind = (q.get("kind") or ["photo"])[0]
        if kind not in ("photo", "video_note", "file", "voice", "video"):
            return self.send_json(400, {"error": "Неизвестный тип вложения"})
        if not is_member(cid, me["id"]):
            return self.send_json(403, {"error": "Нет доступа"})
        if not can_post(cid, me["id"]):
            return self.send_json(403, {"error": "В канале пишут только администраторы"})
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0:
            return self.send_json(400, {"error": "Пустой файл"})
        limit = _upload_limit(me)
        if length > limit:
            self.close_connection = True
            return self.send_json(413, {"error": "Файл больше 50 МБ — лимит бесплатного тарифа" if limit == MAX_FREE_UPLOAD else "Файл слишком большой"})
        ctype = (self.headers.get("Content-Type") or "application/octet-stream").split(";")[0]
        ext = {
            "video/webm": ".webm", "video/mp4": ".mp4", "video/ogg": ".ogv",
            "image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif",
            "image/webp": ".webp", "audio/webm": ".webm", "audio/ogg": ".ogg",
        }.get(ctype)
        if not ext:
            given = self.headers.get("X-File-Name") or ""
            ext = os.path.splitext(given)[1][:8] or mimetypes.guess_extension(ctype) or ".bin"
        ext = re.sub(r"[^A-Za-z0-9.]", "", ext) or ".bin"
        fname = secrets.token_hex(10) + ext
        path = os.path.join(UPLOADS, fname)
        remaining = length
        with open(path, "wb") as f:
            while remaining > 0:
                chunk = self.rfile.read(min(262144, remaining))
                if not chunk:
                    break
                f.write(chunk)
                remaining -= len(chunk)
        if os.path.getsize(path) == 0:
            os.remove(path)
            return self.send_json(400, {"error": "Не удалось загрузить файл"})
        try:
            duration = float((q.get("duration") or ["0"])[0])
        except ValueError:
            duration = 0.0
        label = (self.headers.get("X-File-Name") or "")[:120]
        msg = self._store_message(cid, me["id"], kind, text=label or None,
                                  media=fname, duration=duration or None)
        return self.send_json(200, {"message": msg})

    # ---------- длинный опрос ----------

    def api_sync(self, q):
        me = self.me()
        if not me:
            return self.send_json(401, {"error": "Нужно войти в аккаунт"})
        touch_seen(me)
        try:
            after = int((q.get("after") or ["0"])[0])
        except ValueError:
            after = 0
        chats = {r["chat_id"] for r in rows("SELECT chat_id FROM members WHERE user_id = ?", (me["id"],))}
        deadline = time.time() + LONG_POLL
        while True:
            top = 0
            for cid in chats:
                v = CHAT_LAST.get(cid, 0)
                if v > top:
                    top = v
            msgs = []
            if top > after or after == 0:
                msgs = rows(
                    MSG_SELECT +
                    "JOIN members mb ON mb.chat_id = m.chat_id AND mb.user_id = ? "
                    "WHERE m.id > ? ORDER BY m.id LIMIT 200",
                    (me["id"], after),
                )
            if msgs or time.time() >= deadline:
                rm = reactions_map([r["id"] for r in msgs], me["id"])
                payload = {
                    "messages": [message_json(r, rm.get(r["id"])) for r in msgs],
                    "now": now_ms(),
                }
                last = CHATS_SENT.get(me["id"], 0)
                if time.time() - last > 5.0:
                    CHATS_SENT[me["id"]] = time.time()
                    payload["chats"] = chat_list(me["id"])
                return self.send_json(200, payload)
            wait_chat(chats, max(0.05, min(5.0, deadline - time.time())))

    # ---------- файлы ----------

    def serve_file(self, path):
        if not os.path.isfile(path):
            return self.send_error(404)
        size = os.path.getsize(path)
        ctype = mimetypes.guess_type(path)[0] or "application/octet-stream"
        start, end, status = 0, size - 1, 200
        rng = self.headers.get("Range")
        if rng:
            m = re.match(r"bytes=(\d*)-(\d*)", rng)
            if m:
                if m.group(1):
                    start = int(m.group(1))
                if m.group(2):
                    end = min(int(m.group(2)), size - 1)
                if start > end or start >= size:
                    self.send_response(416)
                    self.send_header("Content-Range", "bytes */%d" % size)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                status = 206
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "private, max-age=86400")
        if status == 206:
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, size))
        self.end_headers()
        with open(path, "rb") as f:
            f.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = f.read(min(65536, left))
                if not chunk:
                    break
                self.wfile.write(chunk)
                left -= len(chunk)

    def serve_static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        rel = unquote(path.lstrip("/"))
        if ".." in rel or rel.startswith("/") or "\x00" in rel:
            return self.send_error(404)
        full = os.path.join(STATIC, rel.replace("/", os.sep))
        if not os.path.isfile(full):
            if "." not in rel:
                full = os.path.join(STATIC, "index.html")
            else:
                return self.send_error(404)
        with open(full, "rb") as f:
            data = f.read()
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype == "application/javascript":
            ctype += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        if rel == "sw.js":
            self.send_header("Cache-Control", "no-store")
            self.send_header("Service-Worker-Allowed", "/")
        elif rel.endswith(".html") or rel.endswith(".js") or rel.endswith(".css") or rel.endswith(".webmanifest"):
            self.send_header("Cache-Control", "no-cache")
        else:
            self.send_header("Cache-Control", "public, max-age=300")
        self.end_headers()
        self.wfile.write(data)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 256
    daemon_threads = True

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def local_ips():
    ips = set()
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.add(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if not ip.startswith("127."):
                ips.add(ip)
    except OSError:
        pass
    return sorted(ips)


def main():
    try:
        threading.stack_size(512 * 1024)
    except (ValueError, RuntimeError):
        pass
    ap = argparse.ArgumentParser(description="Волна — мессенджер для своих")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", "8765")))
    ap.add_argument("--host", default="0.0.0.0")
    args = ap.parse_args()

    init_db()
    httpd = Server((args.host, args.port), Handler)

    print("=" * 58)
    print("  Волна — мессенджер запущен")
    print("=" * 58)
    print("  На этом компьютере:  http://localhost:%d" % args.port)
    for ip in local_ips():
        print("  Друзьям в Wi-Fi:     http://%s:%d" % (ip, args.port))
    print("  Данные: %s" % DB_PATH)
    print("  Файлы:  %s" % UPLOADS)
    print("  Остановить: Ctrl+C")
    print("=" * 58)
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nОстановлено.")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
