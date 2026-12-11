import io, sys

p = r"C:\Users\sergey\Documents\MultiTool\HomeChats\Chat-13\messenger\server.py"
s = io.open(p, encoding="utf-8").read()

# 1) регистрация: привязка устройства
old_reg = '''        uid = write(
            "INSERT INTO users(username, display_name, pw_hash, salt, color, created_at) "
            "VALUES(?,?,?,?,?,?)",
            (username, name, hash_pw(password, salt), salt, color, now_ms()),
        )
        self._start_session(row("SELECT * FROM users WHERE id = ?", (uid,)))
'''
new_reg = '''        device = str(d.get("device", ""))[:64] or None
        uid = write(
            "INSERT INTO users(username, display_name, pw_hash, salt, color, created_at, device_id) "
            "VALUES(?,?,?,?,?,?,?)",
            (username, name, hash_pw(password, salt), salt, color, now_ms(), device),
        )
        self._start_session(row("SELECT * FROM users WHERE id = ?", (uid,)))
'''
if old_reg not in s:
    print("НЕ НАЙДЕНА регистрация"); sys.exit(1)
s = s.replace(old_reg, new_reg, 1)

# 2) вход: бан и устройство
old_login = '''        FAILS.pop(key, None)

        # второй фактор: код на почту
'''
new_login = '''        FAILS.pop(key, None)

        if ("banned" in u.keys()) and u["banned"]:
            return self.send_json(403, {"error": "Аккаунт заблокирован администратором"})

        # один аккаунт — одно устройство
        device = str(d.get("device", ""))[:64]
        if device:
            bound = u["device_id"] if "device_id" in u.keys() else None
            if bound and bound != device:
                return self.send_json(403, {
                    "error": "Этот аккаунт уже используется на другом устройстве"
                })
            if not bound:
                write("UPDATE users SET device_id = ? WHERE id = ?", (device, u["id"]))
                u = row("SELECT * FROM users WHERE id = ?", (u["id"],))

        # второй фактор: код на почту
'''
if old_login not in s:
    print("НЕ НАЙДЕН вход"); sys.exit(1)
s = s.replace(old_login, new_login, 1)

io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
