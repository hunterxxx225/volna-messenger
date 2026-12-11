import io, sys

p = r"C:\Users\sergey\Documents\MultiTool\HomeChats\Chat-13\cloud\cloud.js"
s = io.open(p, encoding="utf-8").read()

# 1) вход: проверка устройства и бана после авторизации
old = """    var res = await sb.auth.signInWithPassword({ email: username + '@volna.app', password: password });
    if (res.error) fail('Неверный логин или пароль');
"""
new = """    var res = await sb.auth.signInWithPassword({ email: username + '@volna.app', password: password });
    if (res.error) fail('Неверный логин или пароль');

    var dev = String(body.device || '');
    if (dev) {
      var chk = await callFn('device', { device: dev });
      if (!chk.ok) {
        await sb.auth.signOut();
        fail((chk.data && chk.data.error) || 'Этот аккаунт уже используется на другом устройстве');
      }
    }
"""
if old not in s:
    print("НЕ НАЙДЕН вход"); sys.exit(1)
s = s.replace(old, new, 1)

# 2) регистрация: сразу привязываем устройство
old2 = """    meCache = ins.data;
    peerCache = {};
    syncCalls = 0;
    startHeartbeat();
    setupRealtime();
    return { user: selfJson(await enrich(meCache)) };
"""
new2 = """    meCache = ins.data;
    peerCache = {};
    syncCalls = 0;
    startHeartbeat();
    setupRealtime();

    var devNew = String(body.device || '');
    if (devNew) {
      await callFn('device', { device: devNew });
    }

    return { user: selfJson(await enrich(meCache)) };
"""
if old2 not in s:
    print("НЕ НАЙДЕНА регистрация"); sys.exit(1)
s = s.replace(old2, new2, 1)

io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
