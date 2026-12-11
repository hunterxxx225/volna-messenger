import io, sys

p = r"C:\Users\sergey\Documents\MultiTool\HomeChats\Chat-13\messenger\server.py"
s = io.open(p, encoding="utf-8").read()

# 1) убрать GET-маршруты из route_post и дубль login
bad = '''        if path == "/api/admin/users":
            return self.api_admin_users() if self.admin_guard() else None
        if path == "/api/admin/chats":
            return self.api_admin_chats() if self.admin_guard() else None
        if path == "/api/admin/messages":
            return self.api_admin_messages(q) if self.admin_guard() else None
        if path == "/api/admin/login":
            return self.api_admin_login_route()

        if path == "/api/admin/login":
            return self.api_admin_login()
'''
good = '''        if path == "/api/admin/login":
            return self.api_admin_login()
'''
if bad not in s:
    print("НЕ НАЙДЕН блок админ-маршрутов в POST"); sys.exit(1)
s = s.replace(bad, good, 1)

# 2) добавить GET-маршруты в route_get перед проверкой входа
anchor = '''        u = self.need()
        if not u:
            return

        if path == "/api/messages":
            return self.api_messages(u, q)
'''
insert = '''        if path == "/api/admin/users":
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
'''
if anchor not in s:
    print("НЕ НАЙДЕН route_get"); sys.exit(1)
s = s.replace(anchor, insert, 1)

io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
