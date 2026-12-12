use axum::{
    body::Bytes,
    extract::{DefaultBodyLimit, Multipart, Path, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tower_http::cors::CorsLayer;
use tower_http::services::ServeDir;

type Db = Arc<Mutex<Connection>>;

#[derive(Clone)]
struct AppState {
    db: Db,
    uploads: PathBuf,
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64
}

fn hash_pw(password: &str, salt: &str) -> String {
    let mut h = Sha256::new();
    h.update(salt.as_bytes());
    h.update(password.as_bytes());
    h.update(salt.as_bytes());
    format!("{:x}", h.finalize())
}

fn rand_hex(len: usize) -> String {
    use rand::Rng;
    let mut rng = rand::thread_rng();
    (0..len).map(|_| format!("{:02x}", rng.gen::<u8>())).collect()
}

fn color_for(username: &str) -> String {
    let palette = [
        "#e17076", "#7bc862", "#e5ca77", "#65aadd", "#a695e7", "#ee7aae", "#6ec9cb", "#faa774",
        "#97b3d6", "#c99e6b",
    ];
    let mut h: u64 = 0;
    for b in username.bytes() {
        h = (h * 31 + b as u64) % 100000;
    }
    palette[(h % palette.len() as u64) as usize].to_string()
}

fn init_db(path: &str) -> Connection {
    let conn = Connection::open(path).expect("open db");
    conn.execute_batch(
        r#"
        PRAGMA journal_mode=WAL;
        CREATE TABLE IF NOT EXISTS users(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            username TEXT UNIQUE NOT NULL,
            display_name TEXT NOT NULL,
            pw_hash TEXT NOT NULL,
            salt TEXT NOT NULL,
            color TEXT NOT NULL,
            bio TEXT,
            avatar TEXT,
            badges TEXT NOT NULL DEFAULT '',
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
            about TEXT,
            created_by INTEGER,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS members(
            chat_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            role TEXT NOT NULL DEFAULT 'member',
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
        CREATE TABLE IF NOT EXISTS typing_events(
            chat_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            ts INTEGER NOT NULL,
            PRIMARY KEY(chat_id, user_id)
        );
        "#,
    )
    .expect("schema");
    conn
}

#[derive(Serialize)]
struct UserJson {
    id: i64,
    username: String,
    name: String,
    color: String,
    bio: Option<String>,
    avatar: Option<String>,
    badges: String,
    online: bool,
    last_seen: Option<i64>,
}

fn user_json(conn: &Connection, id: i64) -> Option<UserJson> {
    conn.query_row(
        "SELECT id, username, display_name, color, bio, avatar, badges, created_at FROM users WHERE id = ?1",
        params![id],
        |r| {
            Ok(UserJson {
                id: r.get(0)?,
                username: r.get(1)?,
                name: r.get(2)?,
                color: r.get(3)?,
                bio: r.get(4)?,
                avatar: r.get(5)?,
                badges: r.get(6)?,
                online: false,
                last_seen: None,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
}

fn require_user(conn: &Connection, headers: &HeaderMap) -> Result<i64, Response> {
    let tok = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_start_matches("Bearer ").to_string())
        .or_else(|| {
            headers
                .get(header::COOKIE)
                .and_then(|v| v.to_str().ok())
                .and_then(|c| {
                    c.split(';').find_map(|part| {
                        let part = part.trim();
                        part.strip_prefix("session=").map(|s| s.to_string())
                    })
                })
        })
        .unwrap_or_default();
    if tok.is_empty() {
        return Err(err_json(401, "Нужно войти в аккаунт"));
    }
    conn.query_row(
        "SELECT user_id FROM sessions WHERE token = ?1",
        params![tok],
        |r| r.get::<_, i64>(0),
    )
    .optional()
    .ok()
    .flatten()
    .ok_or_else(|| err_json(401, "Сессия недействительна"))
}

fn session_cookie(token: &str) -> (header::HeaderName, header::HeaderValue) {
    (
        header::SET_COOKIE,
        header::HeaderValue::from_str(&format!("session={}; Path=/; HttpOnly; SameSite=Lax", token)).unwrap(),
    )
}

fn with_session(mut resp: Response, token: &str) -> Response {
    let (name, value) = session_cookie(token);
    resp.headers_mut().insert(name, value);
    resp
}

fn err_json(status: u16, message: &str) -> Response {
    (StatusCode::from_u16(status).unwrap(), Json(serde_json::json!({ "error": message }))).into_response()
}

fn ok_json(v: serde_json::Value) -> Response {
    (StatusCode::OK, Json(v)).into_response()
}

#[derive(Serialize)]
struct MessageJson {
    id: i64,
    chat_id: i64,
    user_id: i64,
    author: String,
    color: String,
    kind: String,
    text: Option<String>,
    media: Option<String>,
    duration: Option<f64>,
    ts: i64,
}

fn message_json(conn: &Connection, id: i64) -> Option<MessageJson> {
    conn.query_row(
        "SELECT m.id, m.chat_id, m.user_id, u.display_name, u.color, m.kind, m.text, m.media, m.duration, m.created_at
         FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?1",
        params![id],
        |r| {
            let media: Option<String> = r.get(7)?;
            Ok(MessageJson {
                id: r.get(0)?,
                chat_id: r.get(1)?,
                user_id: r.get(2)?,
                author: r.get(3)?,
                color: r.get(4)?,
                kind: r.get(5)?,
                text: r.get(6)?,
                media: media.map(|m| format!("/media/{}", m)),
                duration: r.get(8)?,
                ts: r.get(9)?,
            })
        },
    )
    .optional()
    .ok()
    .flatten()
}

fn is_member(conn: &Connection, chat_id: i64, user_id: i64) -> bool {
    conn.query_row(
        "SELECT 1 FROM members WHERE chat_id = ?1 AND user_id = ?2",
        params![chat_id, user_id],
        |_| Ok(()),
    )
    .optional()
    .ok()
    .flatten()
    .is_some()
}

#[derive(Serialize)]
struct ChatJson {
    id: i64,
    #[serde(rename = "type")]
    typ: String,
    title: String,
    about: String,
    role: String,
    color: String,
    members: i64,
    unread: i64,
    peer_id: Option<i64>,
    peer_username: Option<String>,
    peer_badges: String,
    peer_online: bool,
    peer_last_seen: Option<i64>,
    last: Option<MessageJson>,
    typing: Vec<String>,
}

fn chat_json(conn: &Connection, cid: i64, me: i64) -> Option<ChatJson> {
    let c = conn
        .query_row(
            "SELECT type, title, about, created_by FROM chats WHERE id = ?1",
            params![cid],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<i64>>(3)?)),
        )
        .optional()
        .ok()
        .flatten()?;
    let role: String = conn
        .query_row(
            "SELECT role FROM members WHERE chat_id = ?1 AND user_id = ?2",
            params![cid, me],
            |r| r.get(0),
        )
        .unwrap_or("member".into());
    let members: i64 = conn
        .query_row("SELECT COUNT(*) FROM members WHERE chat_id = ?1", params![cid], |r| r.get(0))
        .unwrap_or(0);
    let last_read: i64 = conn
        .query_row(
            "SELECT last_id FROM reads WHERE chat_id = ?1 AND user_id = ?2",
            params![cid, me],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let unread: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM messages WHERE chat_id = ?1 AND id > ?2 AND user_id <> ?3",
            params![cid, last_read, me],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let last_id: Option<i64> = conn
        .query_row(
            "SELECT id FROM messages WHERE chat_id = ?1 ORDER BY id DESC LIMIT 1",
            params![cid],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let last = last_id.and_then(|id| message_json(conn, id));
    let typing: Vec<String> = conn
        .prepare(
            "SELECT u.display_name FROM typing_events t JOIN users u ON u.id = t.user_id
             WHERE t.chat_id = ?1 AND t.ts > ?2 AND t.user_id <> ?3",
        )
        .and_then(|mut st| {
            let rows = st
                .query_map(params![cid, now_ms() - 6000, me], |r| r.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .unwrap_or_default();

    let (peer_id, peer_username, peer_badges, peer_online, peer_last_seen) = if c.0 == "dm" {
        let pid: Option<i64> = conn
            .query_row(
                "SELECT user_id FROM members WHERE chat_id = ?1 AND user_id <> ?2 LIMIT 1",
                params![cid, me],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten();
        match pid {
            Some(pid) => {
                let u = user_json(conn, pid);
                (
                    Some(pid),
                    u.as_ref().map(|x| x.username.clone()),
                    u.as_ref().map(|x| x.badges.clone()).unwrap_or_default(),
                    false,
                    None,
                )
            }
            None => (None, None, String::new(), false, None),
        }
    } else {
        (None, None, String::new(), false, None)
    };

    let title = if c.0 == "dm" {
        if let Some(pid) = peer_id {
            user_json(conn, pid).map(|x| x.name).unwrap_or_else(|| "Чат".into())
        } else {
            "Чат".into()
        }
    } else {
        c.1.unwrap_or_else(|| if c.0 == "channel" { "Канал".into() } else { "Группа".into() })
    };

    Some(ChatJson {
        id: cid,
        typ: c.0.clone(),
        title,
        about: c.2.unwrap_or_default(),
        role,
        color: "#65aadd".into(),
        members,
        unread,
        peer_id,
        peer_username,
        peer_badges,
        peer_online,
        peer_last_seen,
        last,
        typing,
    })
}

fn chat_list_json(conn: &Connection, me: i64) -> Vec<ChatJson> {
    let ids: Vec<i64> = conn
        .prepare("SELECT chat_id FROM members WHERE user_id = ?1")
        .and_then(|mut st| {
            let rows = st
                .query_map(params![me], |r| r.get::<_, i64>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .unwrap_or_default();
    let mut out = Vec::new();
    for id in ids {
        if let Some(c) = chat_json(conn, id, me) {
            out.push(c);
        }
    }
    out
}

#[derive(Deserialize)]
struct RegisterBody {
    username: String,
    name: String,
    password: String,
}

async fn api_register(State(st): State<AppState>, Json(body): Json<RegisterBody>) -> Response {
    let username = body.username.trim().to_lowercase();
    let name = body.name.trim().to_string();
    if !(3..=20).contains(&username.len()) || !username.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_') {
        return err_json(400, "Логин: 3–20 символов, латиница, цифры и _");
    }
    if name.is_empty() || name.len() > 40 {
        return err_json(400, "Имя: от 1 до 40 символов");
    }
    if body.password.len() < 6 {
        return err_json(400, "Пароль — не короче 6 символов");
    }
    let conn = st.db.lock().unwrap();
    let exists: bool = conn
        .query_row("SELECT 1 FROM users WHERE username = ?1", params![username], |_| Ok(()))
        .optional()
        .ok()
        .flatten()
        .is_some();
    if exists {
        return err_json(409, "Такой логин уже занят");
    }
    let salt = rand_hex(16);
    let color = color_for(&username);
    conn.execute(
        "INSERT INTO users(username, display_name, pw_hash, salt, color, created_at) VALUES(?1,?2,?3,?4,?5,?6)",
        params![username, name, hash_pw(&body.password, &salt), salt, color, now_ms()],
    )
    .ok();
    let uid = conn.last_insert_rowid();
    let token = rand_hex(32);
    conn.execute(
        "INSERT INTO sessions(token, user_id, created_at) VALUES(?1,?2,?3)",
        params![token, uid, now_ms()],
    )
    .ok();
    let u = user_json(&conn, uid).unwrap();
    let body = serde_json::json!({ "user": u, "token": token });
    with_session(ok_json(body), &token)
}

#[derive(Deserialize)]
struct LoginBody {
    username: String,
    password: String,
}

async fn api_login(State(st): State<AppState>, Json(body): Json<LoginBody>) -> Response {
    let username = body.username.trim().to_lowercase();
    let conn = st.db.lock().unwrap();
    let row = conn
        .query_row(
            "SELECT id, pw_hash, salt FROM users WHERE username = ?1",
            params![username],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)),
        )
        .optional()
        .ok()
        .flatten();
    let Some((uid, pw_hash, salt)) = row else {
        return err_json(401, "Неверный логин или пароль");
    };
    if hash_pw(&body.password, &salt) != pw_hash {
        return err_json(401, "Неверный логин или пароль");
    }
    let token = rand_hex(32);
    conn.execute(
        "INSERT INTO sessions(token, user_id, created_at) VALUES(?1,?2,?3)",
        params![token, uid, now_ms()],
    )
    .ok();
    let u = user_json(&conn, uid).unwrap();
    let body = serde_json::json!({ "user": u, "token": token });
    with_session(ok_json(body), &token)
}

async fn api_me(State(st): State<AppState>, headers: HeaderMap) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(uid) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let Some(u) = user_json(&conn, uid) else {
        return err_json(404, "Пользователь не найден");
    };
    ok_json(serde_json::json!({ "user": u }))
}

async fn api_logout(State(st): State<AppState>, headers: HeaderMap) -> Response {
    let conn = st.db.lock().unwrap();
    let tok = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim_start_matches("Bearer "))
        .unwrap_or("");
    if !tok.is_empty() {
        conn.execute("DELETE FROM sessions WHERE token = ?1", params![tok]).ok();
    }
    ok_json(serde_json::json!({ "ok": true }))
}

async fn api_chats(State(st): State<AppState>, headers: HeaderMap) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(uid) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    ok_json(serde_json::json!({ "chats": chat_list_json(&conn, uid) }))
}

#[derive(Deserialize)]
struct DmBody {
    user_id: i64,
}

async fn api_dm(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<DmBody>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    if body.user_id == me {
        return err_json(400, "Нельзя начать чат с собой");
    }
    let exists: Option<i64> = conn
        .query_row(
            "SELECT c.id FROM chats c
             JOIN members a ON a.chat_id = c.id AND a.user_id = ?1
             JOIN members b ON b.chat_id = c.id AND b.user_id = ?2
             WHERE c.type = 'dm' LIMIT 1",
            params![me, body.user_id],
            |r| r.get(0),
        )
        .optional()
        .ok()
        .flatten();
    let cid = match exists {
        Some(cid) => cid,
        None => {
            conn.execute(
                "INSERT INTO chats(type, created_by, created_at) VALUES('dm', ?1, ?2)",
                params![me, now_ms()],
            )
            .ok();
            let cid = conn.last_insert_rowid();
            conn.execute(
                "INSERT INTO members(chat_id, user_id, role, joined_at) VALUES(?1,?2,'member',?3),(?1,?4,'member',?3)",
                params![cid, me, now_ms(), body.user_id],
            )
            .ok();
            cid
        }
    };
    ok_json(serde_json::json!({ "chat_id": cid }))
}

#[derive(Deserialize)]
struct GroupBody {
    title: Option<String>,
    about: Option<String>,
    #[serde(rename = "type")]
    typ: Option<String>,
    members: Option<Vec<i64>>,
}

async fn api_group(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<GroupBody>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let is_channel = body.typ.as_deref() == Some("channel");
    let title = body
        .title
        .unwrap_or_default()
        .trim()
        .to_string();
    let title = if title.is_empty() {
        if is_channel { "Канал" } else { "Группа" }.to_string()
    } else {
        title
    };
    let kind = if is_channel { "channel" } else { "group" };

    let members = body.members.unwrap_or_default();
    if !is_channel && members.is_empty() {
        return err_json(400, "Выберите хотя бы одного участника");
    }

    conn.execute(
        "INSERT INTO chats(type, title, about, created_by, created_at) VALUES(?1,?2,?3,?4,?5)",
        params![kind, title, body.about.unwrap_or_default(), me, now_ms()],
    )
    .ok();
    let cid = conn.last_insert_rowid();
    let role = if is_channel { "owner" } else { "member" };
    conn.execute(
        "INSERT INTO members(chat_id, user_id, role, joined_at) VALUES(?1,?2,?3,?4)",
        params![cid, me, role, now_ms()],
    )
    .ok();
    for m in members {
        if m != me {
            conn.execute(
                "INSERT OR IGNORE INTO members(chat_id, user_id, role, joined_at) VALUES(?1,?2,'member',?3)",
                params![cid, m, now_ms()],
            )
            .ok();
        }
    }
    ok_json(serde_json::json!({ "chat_id": cid }))
}

async fn api_join(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<serde_json::Value>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let cid = body.get("chat_id").and_then(|v| v.as_i64()).unwrap_or(0);
    let typ: Option<String> = conn
        .query_row("SELECT type FROM chats WHERE id = ?1", params![cid], |r| r.get(0))
        .optional()
        .ok()
        .flatten();
    if typ.as_deref() != Some("channel") {
        return err_json(400, "Это не канал");
    }
    conn.execute(
        "INSERT OR IGNORE INTO members(chat_id, user_id, role, joined_at) VALUES(?1,?2,'member',?3)",
        params![cid, me, now_ms()],
    )
    .ok();
    ok_json(serde_json::json!({ "chat_id": cid }))
}

async fn api_messages_get(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let cid: i64 = q.get("chat_id").and_then(|v| v.parse().ok()).unwrap_or(0);
    if cid == 0 || !is_member(&conn, cid, me) {
        return err_json(403, "Нет доступа");
    }
    let before: i64 = q.get("before_id").and_then(|v| v.parse().ok()).unwrap_or(0);
    let ids: Vec<i64> = if before > 0 {
        conn.prepare("SELECT id FROM messages WHERE chat_id = ?1 AND id < ?2 ORDER BY id DESC LIMIT 60")
            .and_then(|mut st| {
                let rows = st
                    .query_map(params![cid, before], |r| r.get::<_, i64>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(rows)
            })
            .unwrap_or_default()
    } else {
        conn.prepare("SELECT id FROM messages WHERE chat_id = ?1 ORDER BY id DESC LIMIT 60")
            .and_then(|mut st| {
                let rows = st
                    .query_map(params![cid], |r| r.get::<_, i64>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(rows)
            })
            .unwrap_or_default()
    };
    let msgs: Vec<MessageJson> = ids.iter().rev().filter_map(|&id| message_json(&conn, id)).collect();
    let chat = chat_json(&conn, cid, me);
    ok_json(serde_json::json!({ "messages": msgs, "chat": chat }))
}

#[derive(Deserialize)]
struct SendBody {
    chat_id: i64,
    text: Option<String>,
}

async fn api_messages_post(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<SendBody>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    if !is_member(&conn, body.chat_id, me) {
        return err_json(403, "Нет доступа");
    }
    let text = body.text.unwrap_or_default().trim().to_string();
    conn.execute(
        "INSERT INTO messages(chat_id, user_id, kind, text, created_at) VALUES(?1,?2,'text',?3,?4)",
        params![body.chat_id, me, text, now_ms()],
    )
    .ok();
    let mid = conn.last_insert_rowid();
    conn.execute(
        "INSERT INTO reads(chat_id, user_id, last_id) VALUES(?1,?2,?3)
         ON CONFLICT(chat_id, user_id) DO UPDATE SET last_id = excluded.last_id",
        params![body.chat_id, me, mid],
    )
    .ok();
    conn.execute("DELETE FROM typing_events WHERE chat_id = ?1 AND user_id = ?2", params![body.chat_id, me]).ok();
    let m = message_json(&conn, mid).unwrap();
    ok_json(serde_json::json!({ "message": m }))
}

async fn api_read(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<serde_json::Value>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let cid = body.get("chat_id").and_then(|v| v.as_i64()).unwrap_or(0);
    let last = body.get("last_id").and_then(|v| v.as_i64()).unwrap_or(0);
    conn.execute(
        "INSERT INTO reads(chat_id, user_id, last_id) VALUES(?1,?2,?3)
         ON CONFLICT(chat_id, user_id) DO UPDATE SET last_id = excluded.last_id",
        params![cid, me, last],
    )
    .ok();
    ok_json(serde_json::json!({ "ok": true }))
}

async fn api_typing(State(st): State<AppState>, headers: HeaderMap, Json(body): Json<serde_json::Value>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let cid = body.get("chat_id").and_then(|v| v.as_i64()).unwrap_or(0);
    conn.execute(
        "INSERT INTO typing_events(chat_id, user_id, ts) VALUES(?1,?2,?3)
         ON CONFLICT(chat_id, user_id) DO UPDATE SET ts = excluded.ts",
        params![cid, me, now_ms()],
    )
    .ok();
    ok_json(serde_json::json!({ "ok": true }))
}

async fn api_sync(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let after: i64 = q.get("after").and_then(|v| v.parse().ok()).unwrap_or(0);
    let chat_ids: Vec<i64> = if let Some(cid) = q.get("chat_id").and_then(|v| v.parse::<i64>().ok()) {
        vec![cid]
    } else {
        conn.prepare("SELECT chat_id FROM members WHERE user_id = ?1")
            .and_then(|mut st| {
                let rows = st
                    .query_map(params![me], |r| r.get::<_, i64>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(rows)
            })
            .unwrap_or_default()
    };
    let mut updates = vec![];
    for cid in chat_ids {
        let ids: Vec<i64> = conn
            .prepare("SELECT id FROM messages WHERE chat_id = ?1 AND id > ?2 ORDER BY id LIMIT 200")
            .and_then(|mut st| {
                let rows = st
                    .query_map(params![cid, after], |r| r.get::<_, i64>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(rows)
            })
            .unwrap_or_default();
        let msgs: Vec<MessageJson> = ids.iter().filter_map(|&id| message_json(&conn, id)).collect();
        if !msgs.is_empty() {
            updates.push(serde_json::json!({ "chat_id": cid, "messages": msgs }));
        }
    }
    let chats = chat_list_json(&conn, me);
    ok_json(serde_json::json!({ "chats": chats, "updates": updates, "ts": now_ms() }))
}

async fn api_upload(
    State(st): State<AppState>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Response {
    let mut file_bytes: Option<Bytes> = None;
    let mut ext = "bin".to_string();
    let mut cid: i64 = 0;
    let mut kind = "file".to_string();
    while let Ok(Some(field)) = multipart.next_field().await {
        match field.name() {
            Some("chat_id") => {
                if let Ok(v) = field.text().await {
                    cid = v.trim().parse().unwrap_or(0);
                }
            }
            Some("kind") => {
                if let Ok(v) = field.text().await {
                    kind = v.trim().to_string();
                }
            }
            Some("file") => {
                ext = field
                    .file_name()
                    .and_then(|f| std::path::Path::new(f).extension().and_then(|e| e.to_str()))
                    .unwrap_or("bin")
                    .to_lowercase();
                file_bytes = field.bytes().await.ok();
            }
            _ => {}
        }
    }
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    if cid == 0 || !is_member(&conn, cid, me) {
        return err_json(403, "Нет доступа");
    }
    let Some(data) = file_bytes else {
        return err_json(400, "Файл не передан");
    };
    std::fs::create_dir_all(&st.uploads).ok();
    let name = format!("{}.{}", rand_hex(16), ext);
    let path = st.uploads.join(&name);
    std::fs::write(&path, &data).ok();
    conn.execute(
        "INSERT INTO messages(chat_id, user_id, kind, text, media, created_at) VALUES(?1,?2,?3,'',?4,?5)",
        params![cid, me, kind, name, now_ms()],
    )
    .ok();
    let mid = conn.last_insert_rowid();
    let m = message_json(&conn, mid).unwrap();
    ok_json(serde_json::json!({ "message": m }))
}

async fn api_media(State(st): State<AppState>, Path(name): Path<String>) -> Response {
    let safe = name.replace("..", "");
    let path = st.uploads.join(&safe);
    if !path.exists() {
        return err_json(404, "Файл не найден");
    }
    let data = std::fs::read(&path).unwrap_or_default();
    let mime = match std::path::Path::new(&safe)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
    {
        "jpg" | "jpeg" => "image/jpeg",
        "png" => "image/png",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "ogg" | "oga" => "audio/ogg",
        "mp3" => "audio/mpeg",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    };
    (
        StatusCode::OK,
        [(header::CONTENT_TYPE, mime)],
        data,
    )
        .into_response()
}

async fn api_users(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let term = q.get("q").cloned().unwrap_or_default().to_lowercase();
    let users: Vec<UserJson> = if term.is_empty() {
        conn.prepare("SELECT id FROM users WHERE id <> ?1 ORDER BY display_name LIMIT 50")
            .and_then(|mut st| {
                let rows = st
                    .query_map(params![me], |r| r.get::<_, i64>(0))?
                    .collect::<Result<Vec<_>, _>>()?;
                Ok(rows.iter().filter_map(|&id| user_json(&conn, id)).collect())
            })
            .unwrap_or_default()
    } else {
        conn.prepare(
            "SELECT id FROM users WHERE id <> ?1 AND (lower(username) LIKE ?2 OR lower(display_name) LIKE ?2) LIMIT 50",
        )
        .and_then(|mut st| {
            let like = format!("%{}%", term);
            let rows = st
                .query_map(params![me, like], |r| r.get::<_, i64>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows.iter().filter_map(|&id| user_json(&conn, id)).collect())
        })
        .unwrap_or_default()
    };
    ok_json(serde_json::json!({ "users": users }))
}

async fn api_search(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let term = q.get("q").cloned().unwrap_or_default().to_lowercase();
    let chats: Vec<ChatJson> = chat_list_json(&conn, me)
        .into_iter()
        .filter(|c| c.title.to_lowercase().contains(&term))
        .take(10)
        .collect();
    let like = format!("%{}%", term);
    let ids: Vec<i64> = conn
        .prepare(
            "SELECT m.id FROM messages m JOIN members me ON me.chat_id = m.chat_id AND me.user_id = ?1
             WHERE lower(COALESCE(m.text,'')) LIKE ?2 ORDER BY m.id DESC LIMIT 30",
        )
        .and_then(|mut st| {
            let rows = st
                .query_map(params![me, like], |r| r.get::<_, i64>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .unwrap_or_default();
    let msgs: Vec<serde_json::Value> = ids
        .iter()
        .filter_map(|&id| {
            let m = message_json(&conn, id)?;
            let chat = chat_json(&conn, m.chat_id, me).map(|c| c.title).unwrap_or_default();
            Some(serde_json::json!({
                "id": m.id, "chat_id": m.chat_id, "chat_title": chat,
                "author": m.author, "color": m.color, "text": m.text.unwrap_or_default(),
                "ts": m.ts
            }))
        })
        .collect();
    ok_json(serde_json::json!({ "chats": chats, "messages": msgs }))
}

async fn api_channels(State(st): State<AppState>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    let conn = st.db.lock().unwrap();
    let Ok(me) = require_user(&conn, &headers) else {
        return err_json(401, "Нужно войти");
    };
    let term = q.get("q").cloned().unwrap_or_default().to_lowercase();
    let terms = format!("%{}%", term);
    let rows: Vec<(i64, String, Option<String>, i64, bool)> = conn
        .prepare(
            "SELECT c.id, c.title, c.about,
                    (SELECT COUNT(*) FROM members mm WHERE mm.chat_id = c.id),
                    EXISTS(SELECT 1 FROM members mm2 WHERE mm2.chat_id = c.id AND mm2.user_id = ?1)
             FROM chats c WHERE c.type = 'channel'
               AND (?2 = '%%' OR lower(COALESCE(c.title,'')) LIKE ?2 OR lower(COALESCE(c.about,'')) LIKE ?2)
             ORDER BY c.id DESC LIMIT 50",
        )
        .and_then(|mut st| {
            let rows = st
                .query_map(params![me, terms], |r| {
                    Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, i64>(3)?, r.get::<_, bool>(4)?))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .unwrap_or_default();
    let channels: Vec<serde_json::Value> = rows
        .into_iter()
        .map(|(id, title, about, members, joined)| {
            serde_json::json!({ "id": id, "title": title, "about": about.unwrap_or_default(), "members": members, "joined": joined })
        })
        .collect();
    ok_json(serde_json::json!({ "channels": channels }))
}

#[tokio::main]
async fn main() {
    let data_dir = std::env::var("VOLNA_DATA").unwrap_or_else(|_| "volna-data".into());
    std::fs::create_dir_all(&data_dir).ok();
    let db_path = format!("{}/data.db", data_dir);
    let uploads = PathBuf::from(format!("{}/uploads", data_dir));
    std::fs::create_dir_all(&uploads).ok();

    let conn = init_db(&db_path);
    let state = AppState {
        db: Arc::new(Mutex::new(conn)),
        uploads,
    };

    let cors = CorsLayer::permissive();
    let web = std::env::var("VOLNA_WEB").unwrap_or_else(|_| "../messenger/static".into());
    let app = Router::new()
        .nest_service("/", ServeDir::new(&web).append_index_html_on_directories(true))
        .route("/api/register", post(api_register))
        .route("/api/login", post(api_login))
        .route("/api/logout", post(api_logout))
        .route("/api/me", get(api_me))
        .route("/api/chats", get(api_chats))
        .route("/api/chats/dm", post(api_dm))
        .route("/api/chats/group", post(api_group))
        .route("/api/chats/join", post(api_join))
        .route("/api/messages", get(api_messages_get).post(api_messages_post))
        .route("/api/read", post(api_read))
        .route("/api/typing", post(api_typing))
        .route("/api/sync", get(api_sync))
        .route("/api/upload", post(api_upload))
        .route("/api/users", get(api_users))
        .route("/api/search", get(api_search))
        .route("/api/channels", get(api_channels))
        .route("/media/{name}", get(api_media))
        .layer(cors)
        .layer(DefaultBodyLimit::max(200 * 1024 * 1024))
        .with_state(state);

    let host = std::env::var("BIND_ADDR").unwrap_or_else(|_| "0.0.0.0:8765".into());
    let addr: SocketAddr = host.parse().expect("bind addr");
    println!("Волна (Rust-сервер) слушает {addr}, данные: {data_dir}");
    let listener = tokio::net::TcpListener::bind(addr).await.expect("bind");
    axum::serve(listener, app).await.expect("serve");
}