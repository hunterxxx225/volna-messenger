use gloo_net::http::Request;
use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;
use wasm_bindgen::JsCast;
use wasm_bindgen_futures::spawn_local;
use web_sys::{window, HtmlElement, HtmlInputElement, HtmlTextAreaElement};

#[wasm_bindgen(start)]
pub fn start() {
    console_error_panic_hook::set_once();
    let doc = window().unwrap().document().unwrap();
    let cb = Closure::wrap(Box::new(move |ev: web_sys::Event| {
        let elem = ev.target().and_then(|t| t.dyn_ref::<web_sys::Element>().cloned());
        if let Some(el) = elem {
            if let Ok(Some(item)) = el.closest(".chat-item") {
                if let Some(id) = item.get_attribute("data-id") {
                    if let Ok(cid) = id.parse::<i64>() {
                        spawn_local(async move {
                            select_chat(cid).await;
                        });
                    }
                }
            }
        }
    }) as Box<dyn FnMut(_)>);
    doc.add_event_listener_with_callback("click", cb.as_ref().unchecked_ref())
        .unwrap();
    cb.forget();

    spawn_local(async move {
        let _ = run().await;
    });
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct User {
    id: i64,
    username: String,
    name: String,
    color: String,
    #[serde(default)]
    badges: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct Msg {
    id: i64,
    chat_id: i64,
    user_id: i64,
    author: String,
    color: String,
    kind: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    media: Option<String>,
    ts: i64,
}

#[derive(Serialize, Deserialize, Clone, Default)]
struct Chat {
    id: i64,
    #[serde(rename = "type")]
    typ: String,
    title: String,
    #[serde(default)]
    role: String,
    #[serde(default)]
    unread: i64,
    #[serde(default)]
    last: Option<Msg>,
}

#[derive(Deserialize)]
struct LoginResp {
    user: User,
    token: String,
}

#[derive(Deserialize)]
struct ChatsResp {
    chats: Vec<Chat>,
}

#[derive(Deserialize)]
struct MessagesResp {
    messages: Vec<Msg>,
    #[serde(default)]
    chat: Option<Chat>,
}

#[derive(Deserialize)]
struct SendResp {
    message: Msg,
}

fn el(id: &str) -> HtmlElement {
    window()
        .unwrap()
        .document()
        .unwrap()
        .get_element_by_id(id)
        .unwrap()
        .dyn_into::<HtmlElement>()
        .unwrap()
}

fn set_html(id: &str, html: &str) {
    let e = el(id);
    e.set_inner_html(html);
}

fn set_text(id: &str, txt: &str) {
    el(id).set_text_content(Some(txt));
}

fn toast(txt: &str) {
    if let Some(t) = window()
        .unwrap()
        .document()
        .unwrap()
        .get_element_by_id("toast")
    {
        t.set_text_content(Some(txt));
        let _ = t.set_attribute("style", "position:fixed;left:50%;bottom:70px;transform:translateX(-50%);background:rgba(40,60,80,.92);color:#fff;padding:8px 16px;border-radius:12px;font-size:13px;z-index:999;display:block");
    }
}

fn fmt_time(ts_ms: i64) -> String {
    let secs = (ts_ms / 1000) as i64;
    let h = (secs / 3600) % 24;
    let m = (secs / 60) % 60;
    format!("{:02}:{:02}", h, m)
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn badge_html(badges: &str) -> String {
    let mut out = String::new();
    for b in badges.split(',') {
        if b == "owner" {
            out.push_str("<span class='b-owner' title='Владелец'>👑</span>");
        } else if b == "verified" {
            out.push_str("<span class='b-verified' title='Подтверждён'>✓</span>");
        }
    }
    out
}

fn msg_html(m: &Msg, me_id: i64, prev_author: &str) -> String {
    let own = m.user_id == me_id;
    let first = m.author != prev_author;
    let mut cls = String::from("msg");
    if own {
        cls.push_str(" own");
    }
    if first {
        cls.push_str(" first");
    }
    let author = if first && !own {
        format!(
            "<div class='author' style='color:{}'>{}</div>",
            m.color,
            esc(&m.author)
        )
    } else {
        String::new()
    };
    let body = match m.kind.as_str() {
        "sticker" => format!(
            "<div class='sticker'>{}</div><div class='t'>{}</div>",
            esc(m.text.as_deref().unwrap_or("⭐")),
            fmt_time(m.ts)
        ),
        "photo" => {
            let src = esc(m.media.as_deref().unwrap_or(""));
            format!("<img class='photo' src='{}' alt=''><div class='t'>{}</div>", src, fmt_time(m.ts))
        }
        "video" => {
            let src = esc(m.media.as_deref().unwrap_or(""));
            format!(
                "<video class='video' src='{}' controls preload='metadata'></video><div class='t'>{}</div>",
                src,
                fmt_time(m.ts)
            )
        }
        "file" => format!(
            "<div class='file'>📎 <a href='{}' target='_blank'>{}</a></div><div class='t'>{}</div>",
            esc(m.media.as_deref().unwrap_or("#")),
            esc(m.text.as_deref().unwrap_or("Файл")),
            fmt_time(m.ts)
        ),
        _ => format!(
            "<div class='bubble-text'>{}</div><div class='t'>{}</div>",
            esc(m.text.as_deref().unwrap_or("")),
            fmt_time(m.ts)
        ),
    };
    format!("<div class='{}'><div class='col'>{}{}</div></div>", cls, author, body)
}

async fn api_login(username: &str, password: &str) -> Result<LoginResp, String> {
    let body = serde_json::json!({ "username": username, "password": password }).to_string();
    let req = Request::post("/api/login")
        .header("Content-Type", "application/json")
        .body(body)
        .map_err(|e| e.to_string())?;
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if resp.status() != 200 {
        return Err(format!("Ошибка входа: {}", resp.status()));
    }
    resp.json::<LoginResp>().await.map_err(|e| e.to_string())
}

async fn api_register(username: &str, name: &str, password: &str) -> Result<LoginResp, String> {
    let body = serde_json::json!({ "username": username, "name": name, "password": password }).to_string();
    let req = Request::post("/api/register")
        .header("Content-Type", "application/json")
        .body(body)
        .map_err(|e| e.to_string())?;
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if resp.status() != 200 {
        return Err(format!("Ошибка регистрации: {}", resp.status()));
    }
    resp.json::<LoginResp>().await.map_err(|e| e.to_string())
}

async fn fetch_chats() -> Result<Vec<Chat>, String> {
    let resp = Request::get("/api/chats").send().await.map_err(|e| e.to_string())?;
    if resp.status() != 200 {
        return Err(format!("Ошибка чатов: {}", resp.status()));
    }
    let r = resp.json::<ChatsResp>().await.map_err(|e| e.to_string())?;
    Ok(r.chats)
}

async fn fetch_messages(chat_id: i64) -> Result<Vec<Msg>, String> {
    let url = format!("/api/messages?chat_id={}", chat_id);
    let resp = Request::get(&url).send().await.map_err(|e| e.to_string())?;
    if resp.status() != 200 {
        return Err(format!("Ошибка сообщений: {}", resp.status()));
    }
    let r = resp.json::<MessagesResp>().await.map_err(|e| e.to_string())?;
    Ok(r.messages)
}

async fn send_message(chat_id: i64, text: &str) -> Result<Msg, String> {
    let body = serde_json::json!({ "chat_id": chat_id, "text": text }).to_string();
    let req = Request::post("/api/messages")
        .header("Content-Type", "application/json")
        .body(body)
        .map_err(|e| e.to_string())?;
    let resp = req.send().await.map_err(|e| e.to_string())?;
    if resp.status() != 200 {
        return Err(format!("Ошибка отправки: {}", resp.status()));
    }
    let r = resp.json::<SendResp>().await.map_err(|e| e.to_string())?;
    Ok(r.message)
}

struct App {
    me: User,
    chats: Vec<Chat>,
    current: Option<i64>,
    messages: Vec<Msg>,
    _token: String,
}

static mut APP: Option<App> = None;

fn app_borrow() -> &'static mut App {
    unsafe { APP.as_mut().unwrap() }
}

fn app_store(app: App) {
    unsafe { APP = Some(app); }
}

impl App {
    fn render_chat_list(&self) {
        let mut html = String::new();
        for c in &self.chats {
            let last = c
                .last
                .as_ref()
                .map(|m| {
                    let t = m.text.clone().unwrap_or_default();
                    let own = if m.user_id == self.me.id { "Вы: " } else { "" };
                    format!("{}{}", own, esc(&t))
                })
                .unwrap_or_default();
            let unread = if c.unread > 0 {
                format!("<span class='badge'>{}</span>", c.unread)
            } else {
                String::new()
            };
            let icon = if c.typ == "channel" { "#" } else { "" };
            let active = if self.current == Some(c.id) { " active" } else { "" };
            let time = c.last.as_ref().map(|m| fmt_time(m.ts)).unwrap_or_default();
            html.push_str(&format!(
                "<div class='chat-item{}' data-id='{}'><div class='avatar'>{}</div><div class='body'><div class='top'><span class='name'>{}</span><span class='time'>{}</span></div><div class='preview'>{}</div></div>{}</div>",
                active,
                c.id,
                icon,
                esc(&c.title),
                time,
                last,
                unread
            ));
        }
        if self.chats.is_empty() {
            html = "<div class='empty-list'>Пока нет чатов.</div>".to_string();
        }
        set_html("chat-list", &html);
    }

    fn render_messages(&self) {
        let mut html = String::new();
        let mut prev_author = String::new();
        for m in &self.messages {
            html.push_str(&msg_html(m, self.me.id, &prev_author));
            prev_author = m.author.clone();
        }
        if self.messages.is_empty() {
            html = "<div class='empty-list'>Сообщений пока нет</div>".to_string();
        }
        set_html("messages", &html);
        let scroller = el("messages");
        scroller.set_scroll_top(scroller.scroll_height());
    }

    fn render_header(&self) {
        let c = self.chats.iter().find(|c| Some(c.id) == self.current).cloned();
        if let Some(c) = c {
            let sub = match c.typ.as_str() {
                "channel" => "канал".to_string(),
                "group" => "группа".to_string(),
                _ => "личный чат".to_string(),
            };
            set_text("chat-title", &c.title);
            set_text("chat-sub", &sub);
        } else {
            set_text("chat-title", "Чат");
            set_text("chat-sub", "");
        }
        set_text("me-name", &self.me.name);
        set_html("me-badges", &badge_html(&self.me.badges));
    }
}

async fn select_chat(id: i64) {
    let msgs = match fetch_messages(id).await {
        Ok(m) => m,
        Err(e) => {
            toast(&e);
            return;
        }
    };
    {
        let app = app_borrow();
        app.current = Some(id);
        app.messages = msgs;
        app.render_header();
        app.render_messages();
    }
}

async fn enter_app(r: LoginResp) {
    let app = App {
        me: r.user,
        chats: Vec::new(),
        current: None,
        messages: Vec::new(),
        _token: r.token,
    };
    app_store(app);
    set_html("auth", "");
    set_html(
        "app",
        "<div class='app-inner'><div class='chat-list-panel'><div class='side-head'><span id='me-name'></span><span id='me-badges'></span></div><div id='chat-list'></div></div><div class='chat-panel'><div class='chat-head'><span id='chat-title'></span><span id='chat-sub'></span></div><div id='messages'></div><div class='composer'><textarea id='composer-input' rows='1'></textarea><button id='send-btn'>➤</button></div></div></div>",
    );
    bind_composer();
    app_borrow().render_header();
    refresh_chats().await;
    start_loop();
}

async fn on_login(username: &str, password: &str) {
    match api_login(username, password).await {
        Ok(r) => enter_app(r).await,
        Err(e) => set_text("login-error", &e),
    }
}

async fn on_register(username: &str, name: &str, password: &str) {
    match api_register(username, name, password).await {
        Ok(r) => enter_app(r).await,
        Err(e) => set_text("login-error", &e),
    }
}

async fn refresh_chats() {
    let cs = match fetch_chats().await {
        Ok(c) => c,
        Err(e) => {
            toast(&e);
            return;
        }
    };
    let app = app_borrow();
    app.chats = cs;
    app.render_header();
    app.render_chat_list();
}

fn bind_composer() {
    let doc = window().unwrap().document().unwrap();
    if let Some(send_btn) = doc.get_element_by_id("send-btn") {
        let cb = Closure::wrap(Box::new(move || {
            let input = el("composer-input").dyn_into::<HtmlTextAreaElement>().unwrap();
            let text = input.value().trim().to_string();
            if text.is_empty() {
                return;
            }
            let cur = app_borrow().current;
            if let Some(cid) = cur {
                spawn_local(async move {
                    let cid2 = cid;
                    match send_message(cid2, &text).await {
                        Ok(m) => {
                            let app = app_borrow();
                            app.messages.push(m);
                            app.render_messages();
                        }
                        Err(e) => toast(&e),
                    }
                });
            }
            input.set_value("");
        }) as Box<dyn FnMut()>);
        send_btn
            .add_event_listener_with_callback("click", cb.as_ref().unchecked_ref())
            .unwrap();
        cb.forget();
    }
}

fn start_loop() {
    let _ = gloo_timers::callback::Interval::new(3000, move || {
        spawn_local(async {
            refresh_chats().await;
        });
    });
}

async fn run() {
    set_html("app", "");
    let auth = r#"
    <div class='auth-card'>
      <div class='logo'>В</div>
      <h1>Волна</h1>
      <div id='login-error' class='err'></div>
      <input id='login-username' placeholder='Логин'>
      <input id='login-password' type='password' placeholder='Пароль'>
      <button id='login-btn'>Войти</button>
      <div class='sep'>или</div>
      <input id='reg-username' placeholder='Логин'>
      <input id='reg-name' placeholder='Имя'>
      <input id='reg-password' type='password' placeholder='Пароль'>
      <button id='reg-btn'>Создать аккаунт</button>
    </div>"#;
    set_html("auth", auth);

    let doc = window().unwrap().document().unwrap();
    if let Some(btn) = doc.get_element_by_id("login-btn") {
        let cb = Closure::wrap(Box::new(move || {
            let u = el("login-username").dyn_into::<HtmlInputElement>().unwrap().value();
            let p = el("login-password").dyn_into::<HtmlInputElement>().unwrap().value();
            spawn_local(async move {
                on_login(&u, &p).await;
            });
        }) as Box<dyn FnMut()>);
        btn.add_event_listener_with_callback("click", cb.as_ref().unchecked_ref())
            .unwrap();
        cb.forget();
    }
    if let Some(btn) = doc.get_element_by_id("reg-btn") {
        let cb = Closure::wrap(Box::new(move || {
            let u = el("reg-username").dyn_into::<HtmlInputElement>().unwrap().value();
            let n = el("reg-name").dyn_into::<HtmlInputElement>().unwrap().value();
            let p = el("reg-password").dyn_into::<HtmlInputElement>().unwrap().value();
            spawn_local(async move {
                on_register(&u, &n, &p).await;
            });
        }) as Box<dyn FnMut()>);
        btn.add_event_listener_with_callback("click", cb.as_ref().unchecked_ref())
            .unwrap();
        cb.forget();
    }
}