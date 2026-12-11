import io, sys

p = r"C:\Users\sergey\Documents\MultiTool\HomeChats\Chat-13\messenger\static\app.js"
s = io.open(p, encoding="utf-8").read()

# 1) идентификатор устройства + отправка при входе/регистрации
anchor = "async function submitForm(form){"
device_fn = '''const DEVICE_KEY = 'volna.device';

function deviceId(){
  try{
    let d = localStorage.getItem(DEVICE_KEY);
    if(!d){
      d = 'd' + Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
      localStorage.setItem(DEVICE_KEY, d);
    }
    return d;
  }catch(e){ return ''; }
}

async function submitForm(form){'''
if anchor not in s:
    print("НЕ НАЙДЕН submitForm"); sys.exit(1)
s = s.replace(anchor, device_fn, 1)

old_body = """  const data = Object.fromEntries(fd.entries());
  $('#auth-error').classList.add('hidden');
"""
new_body = """  const data = Object.fromEntries(fd.entries());
  data.device = deviceId();
  $('#auth-error').classList.add('hidden');
"""
if old_body not in s:
    print("НЕ НАЙДЕНА отправка формы"); sys.exit(1)
s = s.replace(old_body, new_body, 1)

# 2) админка — перед блоком «старт»
marker = "// ---------------- старт ----------------"
admin_code = '''// ---------------- админка ----------------

const ADMIN_KEY = 'volna.admin.pass';

function adminPassword(){
  try{ return sessionStorage.getItem(ADMIN_KEY) || ''; }catch(e){ return ''; }
}
function setAdminPassword(p){
  try{
    if(p) sessionStorage.setItem(ADMIN_KEY, p);
    else sessionStorage.removeItem(ADMIN_KEY);
  }catch(e){}
}

async function adminApi(action, extra){
  const pass = adminPassword();
  if(isCloudMode()){
    const cfg = window.VOLNA_CLOUD;
    const res = await fetch(cfg.url + '/functions/v1/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.key,
        'x-admin-password': pass
      },
      body: JSON.stringify(Object.assign({ action: action }, extra || {}))
    });
    const data = await res.json().catch(() => ({}));
    if(!res.ok) throw new Error(data.error || 'Ошибка админки');
    return data;
  }

  const routes = {
    ping: ['/api/admin/check', 'GET'],
    users: ['/api/admin/users', 'GET'],
    chats: ['/api/admin/chats', 'GET'],
    messages: ['/api/admin/messages?chat_id=' + encodeURIComponent((extra || {}).chat_id || ''), 'GET'],
    ban: ['/api/admin/ban', 'POST'],
    'device-reset': ['/api/admin/device-reset', 'POST']
  };
  const route = routes[action] || routes.ping;
  const res = await fetch(route[0], {
    method: route[1],
    credentials: 'same-origin',
    headers: { 'X-Admin-Password': pass },
    body: route[1] === 'POST' ? JSON.stringify(extra || {}) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if(!res.ok) throw new Error(data.error || 'Ошибка админки');
  return data;
}

function adminShowLoggedIn(show){
  document.querySelector('#admin-login').classList.toggle('hidden', show);
  document.querySelector('#admin-body').classList.toggle('hidden', !show);
}

async function openAdmin(){
  document.querySelector('#admin').classList.remove('hidden');
  closeModal('profile');
  document.querySelector('#admin-err').textContent = '';
  if(adminPassword()){
    try{
      await adminApi('ping');
      adminShowLoggedIn(true);
      loadAdminUsers();
      return;
    }catch(e){
      setAdminPassword('');
    }
  }
  adminShowLoggedIn(false);
  setTimeout(() => { try{ document.querySelector('#admin-pass').focus(); }catch(e){} }, 80);
}

async function adminEnter(){
  const pass = (document.querySelector('#admin-pass').value || '').trim();
  const err = document.querySelector('#admin-err');
  if(!pass){ err.textContent = 'Введите пароль'; return; }
  setAdminPassword(pass);
  try{
    await adminApi('ping');
    err.textContent = '';
    adminShowLoggedIn(true);
    loadAdminUsers();
  }catch(e){
    setAdminPassword('');
    err.textContent = e.message;
  }
}

async function loadAdminUsers(){
  const box = document.querySelector('#admin-users');
  box.innerHTML = '<div class="muted" style="padding:12px">Загрузка…</div>';
  try{
    const d = await adminApi('users');
    box.innerHTML = '';
    if(!d.users || !d.users.length){
      box.innerHTML = '<div class="muted" style="padding:12px">Пользователей нет</div>';
      return;
    }
    d.users.forEach(u => {
      const row = document.createElement('div');
      row.className = 'user-item';

      const av = document.createElement('div');
      av.className = 'avatar';
      av.textContent = (u.name || '?').slice(0, 1).toUpperCase();

      const body = document.createElement('div');
      body.className = 'chat-body';
      body.innerHTML = '<div class="un"></div><div class="uh"></div>';
      body.querySelector('.un').textContent = (u.name || 'Без имени') + (u.banned ? ' · забанен' : '');
      const sub = '@' + (u.username || '') + (u.email ? ' · ' + u.email : '') +
        (u.device ? ' · устройство' : ' · без устройства');
      body.querySelector('.uh').textContent = sub;

      const acts = document.createElement('div');
      acts.className = 'admin-row-actions';

      const ban = document.createElement('button');
      ban.className = 'ghost-btn';
      ban.textContent = u.banned ? 'Разбанить' : 'Забанить';
      ban.onclick = async () => {
        try{
          await adminApi('ban', { user_id: u.id, banned: !u.banned });
          loadAdminUsers();
          toast(u.banned ? 'Пользователь разбанен' : 'Пользователь забанен');
        }catch(e){ toast(e.message); }
      };

      const reset = document.createElement('button');
      reset.className = 'ghost-btn';
      reset.textContent = 'Сбросить устройство';
      reset.onclick = async () => {
        try{
          await adminApi('device-reset', { user_id: u.id });
          loadAdminUsers();
          toast('Привязка к устройству снята');
        }catch(e){ toast(e.message); }
      };

      acts.append(ban, reset);
      row.append(av, body, acts);
      box.append(row);
    });
  }catch(e){
    box.innerHTML = '<div class="muted" style="padding:12px">' + e.message + '</div>';
  }
}

async function loadAdminChats(){
  const box = document.querySelector('#admin-chats');
  box.innerHTML = '<div class="muted" style="padding:12px">Загрузка…</div>';
  try{
    const d = await adminApi('chats');
    box.innerHTML = '';
    (d.chats || []).forEach(c => {
      const row = document.createElement('div');
      row.className = 'user-item';
      const av = document.createElement('div');
      av.className = 'avatar';
      av.textContent = (c.title || 'Ч').slice(0, 1).toUpperCase();
      const body = document.createElement('div');
      body.className = 'chat-body';
      body.innerHTML = '<div class="un"></div><div class="uh"></div>';
      body.querySelector('.un').textContent = c.title;
      body.querySelector('.uh').textContent = c.members + ' участников · ' + c.msgs + ' сообщений';
      row.append(av, body);
      row.onclick = () => openAdminChat(c.id, c.title);
      box.append(row);
    });
  }catch(e){
    box.innerHTML = '<div class="muted" style="padding:12px">' + e.message + '</div>';
  }
}

async function openAdminChat(id, title){
  document.querySelector('#admin-chats').classList.add('hidden');
  document.querySelector('#admin-users').classList.add('hidden');
  document.querySelector('#admin-chat-view').classList.remove('hidden');
  const box = document.querySelector('#admin-msgs');
  box.innerHTML = '<div class="muted" style="padding:12px">Загрузка…</div>';
  try{
    const d = await adminApi('messages', { chat_id: id });
    box.innerHTML = '';
    if(!d.messages || !d.messages.length){
      box.innerHTML = '<div class="muted" style="padding:12px">Сообщений нет</div>';
      return;
    }
    d.messages.forEach(m => {
      const el = document.createElement('div');
      el.className = 'admin-msg';
      let text = m.text || '';
      if(m.deleted) text = 'сообщение удалено';
      else if(m.kind === 'photo') text = '📷 Фото';
      else if(m.kind === 'video_note') text = '🎬 Кружок';
      else if(m.kind === 'voice') text = '🎤 Голосовое';
      else if(m.kind === 'file') text = '📎 Файл';
      const when = m.ts ? fmtClock(m.ts) : '';
      el.innerHTML = '<div class="who"></div><div class="txt"></div>';
      el.querySelector('.who').textContent = m.author;
      el.querySelector('.who').innerHTML += '<span class="when">' + when + '</span>';
      el.querySelector('.txt').textContent = text;
      box.append(el);
    });
    box.scrollTop = box.scrollHeight;
  }catch(e){
    box.innerHTML = '<div class="muted" style="padding:12px">' + e.message + '</div>';
  }
}

document.querySelector('#profile-admin').addEventListener('click', openAdmin);
document.querySelector('#admin-close').addEventListener('click', () => {
  document.querySelector('#admin').classList.add('hidden');
});
document.querySelector('#admin-enter').addEventListener('click', adminEnter);
document.querySelector('#admin-pass').addEventListener('keydown', e => {
  if(e.key === 'Enter'){ e.preventDefault(); adminEnter(); }
});
document.querySelector('#admin-back').addEventListener('click', () => {
  document.querySelector('#admin-chat-view').classList.add('hidden');
  document.querySelector('#admin-chats').classList.remove('hidden');
});
document.querySelector('#admin').addEventListener('click', e => {
  const tab = e.target.closest('[data-admin-tab]');
  if(!tab) return;
  document.querySelectorAll('[data-admin-tab]').forEach(t => t.classList.toggle('active', t === tab));
  const users = tab.dataset.adminTab === 'users';
  document.querySelector('#admin-users').classList.toggle('hidden', !users);
  document.querySelector('#admin-chats').classList.toggle('hidden', users);
  document.querySelector('#admin-chat-view').classList.add('hidden');
  if(users) loadAdminUsers();
  else loadAdminChats();
});

'''
if marker not in s:
    print("НЕ НАЙДЕН блок старта"); sys.exit(1)
s = s.replace(marker, admin_code + marker, 1)

io.open(p, "w", encoding="utf-8", newline="\n").write(s)
print("ok")
