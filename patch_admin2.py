import io, sys

p = r"C:\Users\sergey\Documents\MultiTool\HomeChats\Chat-13\messenger\server.py"
s = io.open(p, encoding="utf-8").read()

# --- маршруты админки (до проверки входа) ---
old_get = '''        if path == "/api/login":
            return self.api_login()
'''
new_get = '''        if path == "/api/admin/users":
            return self.api_admin_users() if self.admin_guard() else None
        if path == "/api/admin/chats":
            return self.api_admin_chats() if self.admin_guard() else None
        if path == "/api/admin/messages":
            return self.api_admin_messages(q) if self.admin_guard() else None
        if path == "/api/admin/login":
            return self.api_admin_login_route()

        if path == "/api/login":
            return self.api_login()
'''
if old_get not in s:
    print("НЕ НАЙДЕН маршрут входа"); sys.exit(1)
s = s.replace(old_get, new_get, 1)

old_post = '''        if path == "/api/login":
            return self.api_login()
'''
new_post = '''        if path == "/api/admin/login":
            return self.api_admin_login()
        if path == "/api/admin/ban":
            return self.api_admin_ban() if self.admin_guard() else None
        if path == "/api/admin/device-reset":
            return self.api_admin_device_reset() if self.admin_guard() else None

        if path == "/api/login":
            return self.api_login()
'''
if old_post not in s:
    print("НЕ НАЙДЕН POST-маршрут"); sys.exit(1)
s = s.replace(old_post, new_post, 1)

# --- сами методы перед api_register ---
anchor = "    def api_register(self):"
methods = '''    # ---------- админка ----------

    def admin_guard(self):
        got = (self.headers.get("X-Admin-Password") or "").strip()
        if not ADMIN_PASSWORD or not secrets.compare_digest(got, ADMIN_PASSWORD):
            self.send_json(403, {"error": "Неверный пароль администратора"})
            return False
        return True

    def api_admin_login(self):
        d = self.json_body()
        got = str(d.get("password", ""))
        if not secrets.compare_digest(got, ADMIN_PASSWORD):
            return self.send_json(403, {"error": "Неверный пароль"})
        return self.send_json(200, {"ok": True})

    def api_admin_login_route(self):
        got = (self.headers.get("X-Admin-Password") or "").strip()
        if not secrets.compare_digest(got, ADMIN_PASSWORD):
            return self.send_json(403, {"error": "Неверный пароль"})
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
                "device": (r["device_id"] or "")[:10] if "device_id" in r.keys() else "",
                "online": online,
                "last_seen": seen,
            })
        return self.send_json(200, {"users": out})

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

'''
if anchor not in s:
    print("НЕ НАЙДЕН api_register"); sys.exit(1)
s = s.replace(anchor, methods + anchor, 1)

io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
