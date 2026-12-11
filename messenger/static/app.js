'use strict';
const $ = s => document.querySelector(s);

let me = null;
let chats = [];
let current = null;
let messages = {};      // chat_id -> [msg]
let after = 0;
const seen = new Set();
let isSecure = window.isSecureContext;
let typingSentAt = 0;
let rec = null;

// ---------------- утилиты ----------------

function sleep(ms){ return new Promise(r => setTimeout(r, ms)); }

async function api(path, opts = {}){
  opts.credentials = 'same-origin';
  if(opts.body && !(opts.body instanceof FormData) && typeof opts.body !== 'string'){
    opts.body = JSON.stringify(opts.body);
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
  }
  const res = await fetch(path, opts);
  let data = null;
  try{ data = await res.json(); }catch(e){}
  if(!res.ok) throw new Error((data && data.error) || ('Ошибка ' + res.status));
  return data || {};
}

function initials(name){
  return (name || '?').trim().split(/\s+/).slice(0, 2).map(w => (w[0] || '')).join('').toUpperCase();
}
function setAvatar(el, color, name, avatar, url){
  if(!el) return;
  el.classList.remove('has-emoji', 'has-media');
  el.style.background = color || '#5288c1';
  el.textContent = '';

  if(url){
    el.classList.add('has-media');
    if(/\.(mp4|webm|ogv)(\?|#|$)/i.test(url)){
      const v = document.createElement('video');
      v.src = url;
      v.muted = true;
      v.loop = true;
      v.autoplay = true;
      v.setAttribute('playsinline', '');
      el.append(v);
    } else {
      const img = document.createElement('img');
      img.src = url;
      img.alt = '';
      el.append(img);
    }
    return;
  }

  if(avatar){
    el.textContent = avatar;
    el.classList.add('has-emoji');
  } else {
    el.textContent = initials(name);
  }
}

// ---------------- тема ----------------

const THEME_KEY = 'volna.theme';
const AVATARS = ['🦊', '🐼', '🦉', '🐸', '🐳', '🌵', '🚀', '🎧',
                 '🍀', '🐙', '🦄', '🐺', '🍉', '⚡', '🌙', '🔥'];

function applyTheme(t){
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem(THEME_KEY, t); } catch(e){}
  const btn = $('#btn-theme');
  if(btn) btn.textContent = t === 'light' ? '☀' : '☾';
  document.querySelectorAll('#theme-switch button').forEach(b => {
    b.classList.toggle('active', b.dataset.themeSet === t);
  });
  const meta = document.querySelector('meta[name="theme-color"]');
  if(meta) meta.setAttribute('content', t === 'light' ? '#ffffff' : '#17212b');
}
let theme = 'dark';
try { theme = localStorage.getItem(THEME_KEY) || 'dark'; } catch(e){}
applyTheme(theme);

$('#btn-theme').addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light');
});
$('#theme-switch').addEventListener('click', e => {
  const b = e.target.closest('[data-theme-set]');
  if(b) applyTheme(b.dataset.themeSet);
});
function fmtClock(ts){
  const d = new Date(ts);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}
function fmtLastSeen(ts){
  if(!ts) return '';
  const d = new Date(ts);
  const now = new Date();
  const hh = fmtClock(ts);
  if(d.toDateString() === now.toDateString()) return 'был(а) в ' + hh;
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  if(d.toDateString() === yest.toDateString()) return 'был(а) вчера в ' + hh;
  return 'был(а) ' + String(d.getDate()).padStart(2, '0') + '.' + String(d.getMonth() + 1).padStart(2, '0') + ' ' + hh;
}
function fmtDur(s){
  s = Math.max(0, Math.round(s || 0));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function dayKey(ts){ return new Date(ts).toDateString(); }
function dayLabel(k){
  const today = new Date(); today.setHours(0,0,0,0);
  const d = new Date(k); d.setHours(0,0,0,0);
  const diff = Math.round((today - d) / 86400000);
  if(diff === 0) return 'Сегодня';
  if(diff === 1) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined });
}
function toast(text){
  const t = $('#toast');
  t.textContent = text;
  t.classList.remove('hidden');
  clearTimeout(t._tm);
  t._tm = setTimeout(() => t.classList.add('hidden'), 2600);
}
function previewText(m){
  if(!m) return '';
  const own = m.user_id === me.id;
  const pre = own ? 'Вы: ' : '';
  if(m.deleted) return pre + 'Сообщение удалено';
  if(m.kind === 'video_note') return pre + '🎬 Кружок';
  if(m.kind === 'photo') return pre + '📷 Фото';
  if(m.kind === 'file') return pre + '📎 Файл';
  if(!m.text) return pre + 'Вложение';
  return pre + m.text;
}

// ---------------- авторизация ----------------

const CREDS_KEY = 'volna.creds';
const USER_KEY = 'volna.user';

function encCreds(o){
  return btoa(unescape(encodeURIComponent(JSON.stringify(o))));
}
function decCreds(s){
  try { return JSON.parse(decodeURIComponent(escape(atob(s)))); } catch(e){ return null; }
}
function savedCreds(){
  try { return decCreds(localStorage.getItem(CREDS_KEY) || ''); } catch(e){ return null; }
}
function rememberCreds(username, password, on){
  try {
    localStorage.setItem(USER_KEY, username);
    if(on) localStorage.setItem(CREDS_KEY, encCreds({ u: username, p: password }));
    else localStorage.removeItem(CREDS_KEY);
  } catch(e){}
}
function forgetCreds(){
  try { localStorage.removeItem(CREDS_KEY); } catch(e){}
}

$('.tabs').addEventListener('click', e => {
  const b = e.target.closest('.tab');
  if(!b) return;
  b.parentNode.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === b));
  const group = b.hasAttribute('data-ntab') ? 'ntab' : 'form';
  if(group === 'ntab'){
    $('#ntab-dm').classList.toggle('hidden', b.dataset.ntab !== 'dm');
    $('#ntab-group').classList.toggle('hidden', b.dataset.ntab !== 'group');
  } else {
    $('#form-login').classList.toggle('hidden', b.dataset.tab !== 'login');
    $('#form-register').classList.toggle('hidden', b.dataset.tab !== 'register');
  }
  $('#auth-error').classList.add('hidden');
});

async function submitForm(form){
  const fd = new FormData(form);
  const data = Object.fromEntries(fd.entries());
  $('#auth-error').classList.add('hidden');
  try{
    const r = await api(form.id === 'form-register' ? '/api/register' : '/api/login', { method: 'POST', body: data });
    me = r.user;
    if(form.id === 'form-login'){
      rememberCreds(data.username, data.password, $('#remember').checked);
    } else {
      rememberCreds(data.username, data.password, true);
    }
    enterApp();
  }catch(e){
    const el = $('#auth-error');
    el.textContent = e.message;
    el.classList.remove('hidden');
  }
}
$('#form-login').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target); });
$('#form-register').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target); });

$('#btn-logout').addEventListener('click', async () => {
  forgetCreds();
  try{ await fetch('/api/logout', { method: 'POST' }); }catch(e){}
  location.reload();
});

function applyMe(){
  if(!me) return;
  setAvatar($('#me-avatar'), me.color, me.name, me.avatar, me.avatar_url);
  $('#me-name').textContent = me.name;
  $('#me-username').textContent = '@' + me.username;
}

function enterApp(){
  $('#auth').classList.add('hidden');
  $('#app').classList.remove('hidden');
  applyMe();
  hideSplash();
  syncLoop();
  setupCallTransport();
  startBackground();
  setInterval(refreshCurrentChat, 10000);
}

function hideSplash(){
  const s = document.getElementById('boot-splash');
  if(!s || s.classList.contains('hide')) return;
  s.classList.add('hide');
  setTimeout(() => { try{ s.remove(); }catch(e){} }, 400);
}

function startBackground(){
  try{
    const n = window.__volnaNotify;
    if(!n) return;
    if(n.keepAlive) n.keepAlive();
    if(n.requestNotifPerm) setTimeout(() => n.requestNotifPerm(), 1500);
    if(n.notifEnabled && !n.notifEnabled()){
      const btn = $('#profile-notif');
      if(btn){
        btn.classList.remove('hidden');
        btn.onclick = () => {
          if(n.openNotifSettings) n.openNotifSettings();
          if(n.requestNotifPerm) n.requestNotifPerm();
        };
      }
    }
  }catch(e){}
}

// ---------------- список чатов ----------------

let chatSig = '';

function chatsSignature(list){
  return JSON.stringify(list.map(c => [
    c.id, c.title, c.color, c.avatar, c.unread,
    c.last ? [c.last.id, c.last.kind, c.last.text, c.last.deleted] : 0,
    c.typing.join(','), c.peer_last_read, c.peer_online, c.peer_last_seen, c.peer_hide_online
  ]));
}

function renderChats(){
  const q = ($('#search').value || '').toLowerCase().trim();
  const list = $('#chat-list');
  const scroll = list.scrollTop;
  list.innerHTML = '';
  chatSig = chatsSignature(chats);
  const items = chats.filter(c => !q || c.title.toLowerCase().includes(q))
    .sort((a, b) => (b.last ? b.last.id : 0) - (a.last ? a.last.id : 0));
  if(!items.length){
    list.innerHTML = '<div class="muted" style="padding:20px;text-align:center">Пока нет чатов.<br>Нажмите ＋, чтобы написать другу.</div>';
    return;
  }
  for(const c of items){
    const it = document.createElement('div');
    it.className = 'chat-item' + (current && current.id === c.id ? ' active' : '');
    it.dataset.chat = c.id;
    const av = document.createElement('div');
    av.className = 'avatar';
    setAvatar(av, c.color, c.title, c.avatar, c.avatar_url);
    av.classList.toggle('online', c.type === 'dm' && !!c.peer_online);
    const body = document.createElement('div');
    body.className = 'chat-body';
    const top = document.createElement('div'); top.className = 'chat-top';
    const name = document.createElement('div'); name.className = 'chat-name'; name.textContent = c.title;
    const time = document.createElement('div'); time.className = 'chat-time';
    time.textContent = c.last ? fmtClock(c.last.ts) : '';
    top.append(name, time);
    const bot = document.createElement('div'); bot.className = 'chat-bottom';
    const prev = document.createElement('div'); prev.className = 'chat-preview';
    prev.innerHTML = c.typing.length
      ? '<span class="typing">' + c.typing.join(', ') + ' печатает…</span>'
      : (previewText(c.last) || '');
    prev.title = previewText(c.last) || '';
    bot.append(prev);
    if(c.unread > 0){ const b = document.createElement('div'); b.className = 'badge'; b.textContent = c.unread; bot.append(b); }
    body.append(top, bot);
    it.append(av, body);
    list.append(it);
  }
  list.scrollTop = scroll;
}

// один обработчик на весь список: перерисовка больше не «съедает» клики
$('#chat-list').addEventListener('click', e => {
  const it = e.target.closest('.chat-item');
  if(!it || !it.dataset.chat) return;
  const c = chats.find(x => String(x.id) === String(it.dataset.chat));
  if(c) openChat(c.id);
});

// ---------------- сообщения ----------------

function toggleChatUI(show){
  $('#empty').classList.toggle('hidden', show);
  $('#chat').classList.toggle('hidden', !show);
  $('#app').classList.toggle('mobile-chat', show && window.innerWidth <= 780);
}

function updateHeader(){
  if(!current) return;
  setAvatar($('#chat-avatar'), current.color, current.title, current.avatar, current.avatar_url);
  $('#chat-avatar').classList.toggle('online', current.type === 'dm' && !!current.peer_online);
  $('#chat-title').textContent = current.title;

  let sub = '';
  if(current.typing && current.typing.length){
    sub = current.typing.join(', ') + ' печатает…';
  } else if(current.type === 'dm'){
    if(current.peer_hide_online) sub = 'скрывает активность';
    else if(current.peer_online) sub = 'в сети';
    else sub = fmtLastSeen(current.peer_last_seen) || '';
  } else {
    sub = current.members + ' участников';
  }
  const el = $('#chat-sub');
  el.textContent = sub;
  el.classList.toggle('online', current.type === 'dm' && !!current.peer_online);
}

function buildMessage(m, prevMsg){
  const own = m.user_id === me.id;
  const row = document.createElement('div');
  row.className = 'msg-row' + (own ? ' own' : '');
  const col = document.createElement('div');
  col.className = 'msg-col';

  let isGroupHeader = false;
  if(!own && current.type === 'group'){
    isGroupHeader = true;
    if(prevMsg && prevMsg.user_id === m.user_id && m.ts - prevMsg.ts < 6 * 60000) isGroupHeader = false;
    if(prevMsg && prevMsg.user_id === m.user_id) isGroupHeader = false;
  }
  if(prevMsg){ row.classList.add('msg-row'); }
  const sameAuthorRun = prevMsg && prevMsg.user_id === m.user_id;
  if(!sameAuthorRun || m.ts - (prevMsg ? prevMsg.ts : 0) > 6 * 60000) row.classList.add('first-in-group');

  if(isGroupHeader){
    const a = document.createElement('div');
    a.className = 'author';
    a.style.color = m.color || '#9db2c5';
    a.textContent = m.author;
    col.append(a);
  }

  const bubble = document.createElement('div');
  bubble.dataset.mid = m.id;
  bubble.dataset.own = own ? '1' : '0';

  const fwd = m.forwarded ? (() => {
    const d = document.createElement('div');
    d.className = 'fwd-label';
    d.textContent = 'Переслано от ' + m.forwarded;
    return d;
  })() : null;

  if(m.deleted){
    bubble.className = 'bubble deleted';
    bubble.textContent = 'Сообщение удалено';
    bubble.append(stamp(m, own));
  } else if(m.kind === 'text'){
    bubble.className = 'bubble';
    if(fwd) bubble.append(fwd);
    const t = document.createElement('span');
    t.textContent = m.text;
    bubble.append(t);
    bubble.append(stamp(m, own));
  } else if(m.kind === 'video_note'){
    bubble.className = 'bubble media note-bubble';
    bubble.append(noteEl(m));
  } else if(m.kind === 'photo'){
    bubble.className = 'bubble media';
    if(fwd) bubble.append(fwd);
    const img = document.createElement('img');
    img.className = 'photo';
    img.src = m.media;
    img.addEventListener('click', () => openImage(m.media));
    img.addEventListener('error', () => {
      img.remove();
      const ph = document.createElement('div');
      ph.className = 'media-missing';
      ph.textContent = 'Фото недоступно';
      bubble.prepend(ph);
    });
    bubble.append(img);
    bubble.append(stamp(m, own));
  } else {
    bubble.className = 'bubble media';
    if(fwd) bubble.append(fwd);
    const name = (m.text && m.text.trim()) ? m.text : ('file' + ((m.media || '').split('.').pop() || ''));
    bubble.append(fileChip(m.media, name));
    bubble.append(stamp(m, own));
  }

  if(!m.deleted){
    bubble.addEventListener('click', e => {
      if(e.target.closest('a, img, video, .file-chip')) return;
      e.stopPropagation();
      openMsgMenu(m, bubble);
    });
  }

  col.append(bubble);

  if(!m.deleted && m.reactions && m.reactions.length){
    const rw = document.createElement('div');
    rw.className = 'reactions';
    m.reactions.forEach(r => {
      const b = document.createElement('button');
      b.className = 'react-chip' + (r.me ? ' mine' : '');
      b.textContent = r.emoji + (r.count > 1 ? ' ' + r.count : '');
      b.addEventListener('click', e => { e.stopPropagation(); toggleReaction(m, r.emoji); });
      rw.append(b);
    });
    col.append(rw);
  }

  row.append(col);
  return row;
}

function stamp(m, own){
  const s = document.createElement('span');
  s.className = 'stamp';
  s.textContent = fmtClock(m.ts);
  if(m.edited && !m.deleted){
    const e = document.createElement('span');
    e.className = 'edited-mark';
    e.textContent = 'изм.';
    s.append(e);
  }
  if(own && current.type === 'dm'){
    const tick = document.createElement('span');
    tick.className = 'readtick';
    tick.dataset.mid = m.id;
    tick.textContent = '\u2713\u2713';
    s.prepend(tick);
  }
  return s;
}

function openImage(url){
  const v = $('#note-viewer');
  v.innerHTML = '';
  const img = document.createElement('img');
  img.src = url;
  img.style.cssText = 'max-width:92vw;max-height:92vh;border-radius:12px;display:block';
  v.append(img);
  v.classList.remove('hidden');
  v.onclick = () => {
    v.classList.add('hidden');
    v.innerHTML = '<video id="note-big" playsinline></video>';
  };
}

function fileChip(url, name){
  const a = document.createElement('a');
  a.className = 'file-chip';
  const nativeApp = window.VolnaNative;
  a.href = nativeApp ? (nativeApp.base() + url) : url;
  if(nativeApp){
    a.target = '_blank';
  } else {
    a.download = name;
  }
  a.title = 'Скачать: ' + name;
  const ic = document.createElement('span');
  ic.className = 'fi';
  ic.textContent = '\ud83d\udcce';
  const wrap = document.createElement('span');
  wrap.innerHTML = '<b></b><small>Файл</small>';
  wrap.querySelector('b').textContent = name;
  a.append(ic, wrap);
  return a;
}

function noteEl(m){
  const wrap = document.createElement('div');
  wrap.className = 'note';
  const v = document.createElement('video');
  v.src = m.media;
  v.playsInline = true;
  v.preload = 'metadata';
  const play = document.createElement('div');
  play.className = 'play';
  play.textContent = '\u25b6';
  const ring = document.createElement('div');
  ring.className = 'ring';
  ring.innerHTML = '<svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="57"></circle></svg>';
  const c = ring.querySelector('circle');
  const C = 2 * Math.PI * 57;
  c.style.strokeDasharray = C;
  c.style.strokeDashoffset = C;
  const durEl = document.createElement('div');
  durEl.className = 'dur';
  durEl.textContent = fmtDur(m.duration);
  wrap.append(v, play, ring, durEl);
  wrap.addEventListener('click', async () => {
    document.querySelectorAll('.note video').forEach(o => { if(o !== v) o.pause(); });
    if(v.paused){ try{ await v.play(); }catch(e){ toast('Не удалось воспроизвести'); } }
    else v.pause();
  });
  v.addEventListener('play', () => wrap.classList.add('playing'));
  v.addEventListener('pause', () => wrap.classList.remove('playing'));
  const set = () => {
    const d = v.duration || m.duration || 1;
    const p = Math.min(1, v.currentTime / d);
    c.style.strokeDashoffset = C * (1 - p);
    durEl.textContent = fmtDur(v.currentTime || m.duration);
  };
  v.addEventListener('loadedmetadata', set);
  v.addEventListener('timeupdate', set);
  v.addEventListener('ended', () => { wrap.classList.remove('playing'); c.style.strokeDashoffset = C; durEl.textContent = fmtDur(m.duration); });
  v.addEventListener('click', e => e.stopPropagation());
  return wrap;
}

function scrollBottom(){
  const el = $('#messages');
  el.scrollTop = el.scrollHeight;
}
function nearBottom(){
  const el = $('#messages');
  return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

function renderMessages(){
  const el = $('#messages');
  el.innerHTML = '';
  const list = messages[current.id] || [];
  let prev = null;
  for(const m of list){
    if(prev && dayKey(prev.ts) !== dayKey(m.ts)) el.append(dateSeparator(m.ts));
    el.append(buildMessage(m, prev));
    prev = m;
  }
  updateTicks();
  scrollBottom();
}

function dateSeparator(ts){
  const w = document.createElement('div');
  w.className = 'row';
  w.style.cssText = 'display:flex;justify-content:center;margin:10px 0;';
  const s = document.createElement('span');
  s.textContent = dayLabel(dayKey(ts));
  s.style.cssText = 'background:var(--panel);color:var(--muted);font-size:12px;padding:4px 12px;border-radius:10px;';
  w.append(s);
  return w;
}

function appendMessages(list){
  const el = $('#messages');
  let prev = messages[current.id][messages[current.id].length - 2] || null;
  const wasBottom = el.clientHeight === 0 || nearBottom();
  for(const m of list){
    if(prev && dayKey(prev.ts) !== dayKey(m.ts)) el.append(dateSeparator(m.ts));
    el.append(buildMessage(m, prev));
    prev = m;
  }
  updateTicks();
  markRead();
  if(wasBottom) scrollBottom();
}

function updateTicks(){
  if(!current || current.type !== 'dm') return;
  const pr = current.peer_last_read || 0;
  document.querySelectorAll('#chat .bubble[data-own="1"]').forEach(b => {
    const s = b.querySelector('.readtick');
    if(s) s.style.color = (+b.dataset.mid <= pr) ? '#8fd6ff' : 'rgba(233,237,241,.4)';
  });
}

function receiveMessages(list){
  const fresh = list.filter(m => !seen.has(m.id));
  if(!fresh.length) return;
  let maxId = 0;
  for(const m of fresh){
    seen.add(m.id);
    maxId = Math.max(maxId, m.id);
    (messages[m.chat_id] = messages[m.chat_id] || []).push(m);
  }
  if(maxId > after) after = maxId;
  if(current){
    const mine = fresh.filter(m => m.chat_id === current.id);
    if(mine.length) appendMessages(mine);
  }
  notifyFresh(fresh);
}

function notifyFresh(list){
  const hidden = document.hidden || document.visibilityState === 'hidden';
  const external = list.filter(m =>
    m.user_id !== me.id && (hidden || !current || m.chat_id !== current.id));
  if(external.length) beep();
  if(external.length){
    try{
      const n = window.__volnaNotify;
      if(n && n.notify){
        const last = external[external.length - 1];
        const chatTitle = (chats.find(c => String(c.id) === String(last.chat_id)) || {}).title || 'Волна';
        let text = '';
        if(last.kind === 'text') text = last.text || '';
        else if(last.kind === 'photo') text = '📷 Фото';
        else if(last.kind === 'video_note') text = '🎬 Видеосообщение';
        else text = '📎 Вложение';
        n.notify(chatTitle, (last.author ? last.author + ': ' : '') + text);
      }
    }catch(e){}
  }
}

function updateDocTitle(){
  const n = chats.reduce((a, c) => a + (c.unread || 0), 0);
  document.title = n ? '(' + n + ') Волна' : 'Волна';
}

function beep(){
  try{
    if(!window.AudioContext && !window.webkitAudioContext) return;
    const ctx = window._actx || (window._actx = new (window.AudioContext || window.webkitAudioContext)());
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.12, ctx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.18);
    o.connect(g); g.connect(ctx.destination);
    o.start(); o.stop(ctx.currentTime + 0.2);
  }catch(e){}
}

async function openChat(id){
  closeMsgMenu();
  cancelEdit();
  try{
    const data = await api('/api/messages?chat_id=' + id);
    for(const m of data.messages) seen.add(m.id);
    (messages[id] = messages[id] || []).length = 0;
    messages[id] = data.messages;
  }catch(e){ toast(e.message); return; }
  current = chats.find(c => String(c.id) === String(id)) || { id, title: 'Чат', color: '#65aadd' };
  const inChat = chats.find(c => String(c.id) === String(id));
  if(inChat){ current = Object.assign({}, inChat); current.unread = 0; }
  toggleChatUI(true);
  updateHeader();
  renderMessages();
  updateDocTitle();
  markRead();
}

function highlightCurrent(){
  renderChats();
}

function markRead(){
  if(!current) return;
  const list = messages[current.id] || [];
  if(!list.length) return;
  const lastId = list[list.length - 1].id;
  const c = chats.find(x => String(x.id) === String(current.id));
  if(c) c.unread = 0;
  api('/api/read', { method: 'POST', body: { chat_id: current.id, last_id: lastId } }).catch(() => {});
}

// ---------------- синхронизация ----------------

async function syncLoop(){
  while(true){
    try{
      const r = await fetch('/api/sync?after=' + after, { credentials: 'same-origin' });
      if(r.status === 401){ location.reload(); return; }
      const data = await r.json();
      applySync(data);
      setNetBanner(true);
    }catch(e){
      setNetBanner(false);
      await sleep(1500);
    }
  }
}

function applySync(data){
  chats = data.chats || chats;
  if(current){
    const upd = chats.find(c => String(c.id) === String(current.id));
    if(upd){
      const typingChanged = JSON.stringify(current.typing || []) !== JSON.stringify(upd.typing || []);
      const prChanged = current.peer_last_read !== upd.peer_last_read;
      const presenceChanged = current.peer_online !== upd.peer_online
        || current.peer_hide_online !== upd.peer_hide_online
        || current.peer_last_seen !== upd.peer_last_seen;
      current = Object.assign({}, current, upd);
      current.unread = 0;
      if(typingChanged || presenceChanged) updateHeader();
      if(prChanged) updateTicks();
    }
  }
  if(data.messages && data.messages.length) receiveMessages(data.messages);
  updateDocTitle();
  // перерисовываем список только когда он реально изменился —
  // иначе строки «прыгают» и клики попадают в исчезающий элемент
  if(chatsSignature(chats) !== chatSig) renderChats();
  saveCache();
}

// ---------------- отправка ----------------

function autoGrow(){
  const t = $('#input');
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 150) + 'px';
}
$('#input').addEventListener('input', () => {
  autoGrow();
  if(current && Date.now() - typingSentAt > 1500){
    typingSentAt = Date.now();
    api('/api/typing', { method: 'POST', body: { chat_id: current.id } }).catch(() => {});
  }
});
$('#input').addEventListener('keydown', e => {
  if(e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); sendText(); }
});
$('#btn-send').addEventListener('click', sendText);

async function sendText(){
  const text = $('#input').value.trim();
  if(!text || !current) return;

  if(editingId){
    const id = editingId;
    try{
      const r = await api('/api/message/edit', { method: 'POST', body: { id, text } });
      cancelEdit();
      applyMessageUpdate(r.message);
    }catch(e){ toast(e.message); }
    return;
  }

  $('#input').value = ''; autoGrow();
  try{
    const r = await api('/api/messages', { method: 'POST', body: { chat_id: current.id, text } });
    receiveMessages([r.message]);
  }catch(e){ toast(e.message); }
}

// ---------------- вложения ----------------

$('#btn-attach').addEventListener('click', () => $('#file-input').click());
$('#file-input').addEventListener('change', async () => {
  const files = [...$('#file-input').files];
  $('#file-input').value = '';
  if(!files.length || !current) return;
  for(const f of files){
    const kind = f.type.indexOf('image/') === 0 ? 'photo' : 'file';
    try{
      toast('Отправка…');
      await uploadFile(f, kind);
    }catch(e){ toast(e.message); }
  }
});

async function uploadFile(file, kind, duration){
  const params = new URLSearchParams({ chat_id: current.id, kind });
  if(duration) params.set('duration', duration);
  const res = await fetch('/api/upload?' + params.toString(), {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': file.name || '' },
    body: file,
  });
  let data = null;
  try{ data = await res.json(); }catch(e){}
  if(!res.ok) throw new Error((data && data.error) || 'Ошибка загрузки');
  receiveMessages([data.message]);
}

// ---------------- новый чат ----------------

const dmResults = [], grpResults = [], grpSelected = new Set();

$('#btn-new').addEventListener('click', () => {
  $('#new-chat').classList.remove('hidden');
  $('#user-search').value = ''; $('#user-list').innerHTML = '';
  loadUsers('#user-search', dmResults, row => userRow(row, false, '#user-list'));
  $('#user-search').focus();
});
$('#close-new').addEventListener('click', () => $('#new-chat').classList.add('hidden'));

$('#user-search').addEventListener('input', debounce(() =>
  loadUsers('#user-search', dmResults, row => userRow(row, false, '#user-list')), 300));
$('#group-search').addEventListener('input', debounce(() =>
  loadUsers('#group-search', grpResults, row => userRow(row, true, '#group-users')), 300));
$('#group-users').addEventListener('click', e => {
  const r = e.target.closest('.user-item');
  if(!r) return;
  const id = +r.dataset.id;
  const ck = r.querySelector('.check');
  if(grpSelected.has(id)){ grpSelected.delete(id); r.classList.remove('selected'); if(ck) ck.textContent = ''; }
  else { grpSelected.add(id); r.classList.add('selected'); if(ck) ck.textContent = '\u2713'; }
});

$('#user-list').addEventListener('click', async e => {
  const r = e.target.closest('.user-item');
  if(!r) return;
  const uid = r.dataset.id;
  if(!uid){ toast('Не удалось определить пользователя'); return; }
  try{
    const res = await api('/api/chats/dm', { method: 'POST', body: { user_id: uid } });
    $('#new-chat').classList.add('hidden');
    const cs = await api('/api/chats');
    chats = cs.chats;
    renderChats();
    openChat(res.chat_id);
  }catch(err){ toast(err.message); }
});

$('#create-group').addEventListener('click', async () => {
  const title = $('#group-title').value.trim();
  const members = [...grpSelected].filter(id => id && id !== 'null' && id !== 'undefined');
  if(!members.length){ toast('Выберите участников'); return; }
  try{
    const res = await api('/api/chats/group', { method: 'POST', body: { title, members } });
    $('#new-chat').classList.add('hidden');
    const cs = await api('/api/chats');
    chats = cs.chats;
    renderChats();
    openChat(res.chat_id);
  }catch(err){ toast(err.message); }
});

function userRow(u, multi, containerSel){
  if(!u || !u.id) return;
  const el = document.createElement('div');
  el.className = 'user-item' + (multi && grpSelected.has(u.id) ? ' selected' : '');
  el.dataset.id = u.id;
  const av = document.createElement('div'); av.className = 'avatar'; setAvatar(av, u.color, u.name, u.avatar, u.avatar_url);
  const body = document.createElement('div'); body.className = 'chat-body';
  body.innerHTML = '<div class="un"></div><div class="uh"></div>';
  body.querySelector('.un').textContent = u.name;
  body.querySelector('.uh').textContent = '@' + u.username;
  el.append(av, body);
  if(multi){
    const ck = document.createElement('span');
    ck.className = 'check';
    ck.textContent = grpSelected.has(u.id) ? '\u2713' : '';
    el.append(ck);
  }
  $(containerSel).append(el);
}

async function loadUsers(inputSel, cacheArr, render){
  const q = ($(inputSel).value || '').trim();
  try{
    const data = await api('/api/users?q=' + encodeURIComponent(q));
    cacheArr.length = 0;
    cacheArr.push(...data.users);
    const list = $(inputSel === '#user-search' ? '#user-list' : '#group-users');
    if(q && data.users.length === 0){ list.innerHTML = '<div class="muted" style="padding:10px">Никого не найдено</div>'; return; }
    list.innerHTML = '';
    for(const u of data.users) render(u);
  }catch(e){}
}
function debounce(fn, ms){ let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ---------------- запись кружка ----------------

$('#btn-record').addEventListener('click', () => {
  if(rec){ rec.stop(); if(rec.cleanup) rec.cleanup(); return; }
  startRecording();
});

async function startRecording(){
  if(!current) return;
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    toast('Браузер не поддерживает камеру'); return;
  }
  if(!isSecure){
    toast('Запись камеры доступна только на localhost или по HTTPS');
    return;
  }
  if(typeof MediaRecorder === 'undefined'){
    toast('Этот браузер не умеет записывать видео');
    return;
  }
  let stream;
  try{
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: 480, height: 480, facingMode: 'user' },
      audio: true,
    });
  }catch(e){ toast('Не удалось открыть камеру/микрофон'); return; }

  const mimeCands = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];
  const mime = mimeCands.find(t => MediaRecorder.isTypeSupported(t)) || '';
  let mr;
  try{
    mr = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 800000 } : undefined);
  }catch(e){
    stream.getTracks().forEach(t => t.stop());
    toast('Запись недоступна в этом браузере');
    return;
  }

  $('#rec-video').srcObject = stream;
  $('#recorder').classList.remove('hidden');

  const chunks = [];
  const t0 = performance.now();
  let cancelled = false;
  mr.ondataavailable = e => { if(e.data && e.data.size) chunks.push(e.data); };
  mr.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    $('#recorder').classList.add('hidden');
    if(cancelled){ rec = null; return; }
    const dur = (performance.now() - t0) / 1000;
    const type = (mr.mimeType || 'video/webm').split(';')[0];
    const blob = new Blob(chunks, { type });
    if(blob.size < 3000 || dur < 0.6){ rec = null; toast('Слишком короткий кружок'); return; }
    const ext = type.includes('mp4') ? '.mp4' : '.webm';
    try{
      toast('Отправка кружка…');
      await uploadFile(new File([blob], 'circle' + ext, { type }), 'video_note', dur.toFixed(1));
    }catch(e){ toast(e.message); }
    rec = null;
  };
  mr.start(250);
  rec = { stop: () => { try{ mr.stop(); }catch(e){} }, cancel: () => { cancelled = true; try{ mr.stop(); }catch(e){} } };

  const progress = $('#rec-progress');
  const C = 2 * Math.PI * 57;
  progress.style.strokeDasharray = C;
  const tm = setInterval(() => {
    const d = (performance.now() - t0) / 1000;
    $('#rec-timer').textContent = fmtDur(d);
    progress.style.strokeDashoffset = C * (1 - Math.min(1, d / 60));
    if(d >= 60){
      clearInterval(tm);
      rec && rec.stop();
    }
  }, 100);
  rec.cleanup = () => clearInterval(tm);
}

$('#rec-cancel').addEventListener('click', () => { if(rec){ rec.cancel(); rec.cleanup(); } });
$('#rec-stop').addEventListener('click', () => { if(rec){ rec.stop(); rec.cleanup(); } });

// ---------------- профиль и настройки ----------------

let profileTarget = null;
let editAvatar = '';
let editingAvatarUrl = '';

function closeModal(id){
  const m = document.getElementById(id);
  if(m) m.classList.add('hidden');
}

function myProfile(){
  return me ? {
    id: me.id,
    username: me.username,
    name: me.name,
    color: me.color,
    avatar: me.avatar || '',
    avatar_url: me.avatar_url || '',
    bio: me.bio || ''
  } : null;
}

function openProfile(user){
  if(!user) return;
  profileTarget = user;
  const isMe = !!(me && user.id === me.id);
  const isGroup = !user.id;

  $('#profile-view').classList.remove('hidden');
  $('#profile-edit').classList.add('hidden');

  setAvatar($('#profile-avatar'), user.color, user.name, user.avatar, user.avatar_url);
  $('#profile-name').textContent = user.name;
  $('#profile-username').textContent = user.username ? '@' + user.username : (user.members || 0) + ' участников';
  $('#profile-bio').textContent = user.bio || (isMe ? 'Расскажите о себе — это увидят друзья.' : 'Без описания');
  $('#profile-meta').textContent = isGroup ? 'Групповой чат' : '';

  const write = $('#profile-write');
  write.classList.toggle('hidden', isMe || isGroup);
  write.textContent = 'Написать';
  write.onclick = async () => {
    closeModal('profile');
    try{
      const r = await api('/api/chats/dm', { method: 'POST', body: { user_id: user.id } });
      chats = (await api('/api/chats')).chats;
      renderChats();
      openChat(r.chat_id);
    }catch(e){ toast(e.message); }
  };

  const editBtn = $('#profile-edit-btn');
  editBtn.classList.toggle('hidden', !isMe);
  editBtn.onclick = () => startEditProfile();

  $('#profile').classList.remove('hidden');
}

function startEditProfile(){
  if(!me) return;
  editAvatar = me.avatar || '';
  editingAvatarUrl = me.avatar_url || '';
  $('#profile-view').classList.add('hidden');
  $('#profile-edit').classList.remove('hidden');
  $('#edit-name').value = me.name;
  $('#edit-bio').value = me.bio || '';
  const g = $('#edit-ghost');
  if(g) g.checked = !!(me.hide_online || me.ghost);
  renderAvatarGrid();
  updateEditAvatarPreview();
  $('#profile').classList.remove('hidden');
}

function updateEditAvatarPreview(){
  if(!me) return;
  setAvatar($('#edit-avatar'), me.color, $('#edit-name').value || me.name, editAvatar, editingAvatarUrl);
}

function renderAvatarGrid(){
  const grid = $('#avatar-grid');
  grid.innerHTML = '';
  const none = document.createElement('button');
  none.type = 'button';
  none.className = 'avatar-option none' + (editAvatar ? '' : ' selected');
  none.textContent = 'АБ';
  none.title = 'Буквы имени';
  none.onclick = () => { editAvatar = ''; editingAvatarUrl = ''; renderAvatarGrid(); updateEditAvatarPreview(); };
  grid.append(none);
  for(const a of AVATARS){
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'avatar-option' + (editAvatar === a ? ' selected' : '');
    b.textContent = a;
    b.onclick = () => { editAvatar = a; editingAvatarUrl = ''; renderAvatarGrid(); updateEditAvatarPreview(); };
    grid.append(b);
  }
}

async function saveProfile(){
  const name = $('#edit-name').value.trim();
  const bio = $('#edit-bio').value.trim();
  if(!name) return toast('Введите имя');
  try{
    const r = await api('/api/profile', {
      method: 'POST',
      body: { name, bio, avatar: editAvatar, remove_avatar: !editingAvatarUrl, hide_online: !!(document.querySelector('#edit-ghost') || {}).checked }
    });
    me = r.user;
    applyMe();
    closeModal('profile');
    toast('Профиль обновлён');
  }catch(e){ toast(e.message); }
}

$('#save-profile').addEventListener('click', saveProfile);

// ---- аватарка-медиа: фото или короткое видео ----

function pickAvatar(accept){
  const input = $('#avatar-file');
  input.accept = accept;
  input.value = '';
  input.click();
}

$('#avatar-photo').addEventListener('click', () => pickAvatar('image/*'));
$('#avatar-video').addEventListener('click', () => pickAvatar('video/*'));
$('#avatar-remove').addEventListener('click', () => {
  editingAvatarUrl = '';
  updateEditAvatarPreview();
});

$('#avatar-file').addEventListener('change', async () => {
  const file = $('#avatar-file').files[0];
  $('#avatar-file').value = '';
  if(!file) return;
  try{
    toast('Загружаю…');
    const res = await fetch('/api/avatar', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file
    });
    let data = null;
    try { data = await res.json(); } catch(e){}
    if(!res.ok) throw new Error((data && data.error) || 'Ошибка загрузки');
    me = data.user;
    editingAvatarUrl = me.avatar_url || '';
    editAvatar = me.avatar || '';
    renderAvatarGrid();
    updateEditAvatarPreview();
    applyMe();
    toast('Аватарка обновлена');
  }catch(e){ toast(e.message); }
});
$('#cancel-edit').addEventListener('click', () => {
  if(profileTarget && me && profileTarget.id === me.id) openProfile(myProfile());
  else closeModal('profile');
});
$('#edit-name').addEventListener('input', updateEditAvatarPreview);

document.querySelectorAll('[data-close]').forEach(b => {
  b.addEventListener('click', () => closeModal(b.dataset.close));
});
document.querySelectorAll('.modal').forEach(m => {
  m.addEventListener('click', e => { if(e.target === m) closeModal(m.id); });
});

$('#me-avatar').addEventListener('click', () => openProfile(myProfile()));
$('#me-info').addEventListener('click', () => openProfile(myProfile()));

document.querySelector('.chat-head').addEventListener('click', e => {
  if(e.target.closest('#btn-back') || !current) return;
  if(current.type === 'group'){
    openProfile({
      id: null,
      name: current.title,
      color: current.color,
      avatar: current.avatar || '',
      members: current.members
    });
  } else {
    openProfile({
      id: current.peer_id,
      username: current.peer_username,
      name: current.title,
      color: current.color,
      avatar: current.avatar || '',
      avatar_url: current.avatar_url || '',
      bio: current.bio || ''
    });
  }
});

$('#btn-settings').addEventListener('click', () => {
  document.querySelectorAll('#theme-switch button').forEach(b => {
    b.classList.toggle('active', b.dataset.themeSet === document.documentElement.dataset.theme);
  });
  $('#settings-server').classList.toggle('hidden', !window.VolnaNative);
  $('#settings').classList.remove('hidden');
});

$('#open-my-profile').addEventListener('click', () => {
  closeModal('settings');
  openProfile(myProfile());
});

$('#settings-logout').addEventListener('click', () => {
  closeModal('settings');
  $('#btn-logout').click();
});

$('#settings-server').addEventListener('click', () => {
  closeModal('settings');
  if(window.__volnaSetup) window.__volnaSetup('');
});

// ---------------- действия с сообщениями ----------------

const MENU_EMOJI = ['❤️', '😂', '👍', '🔥', '😮', '😢'];
let menuMsg = null;
let editingId = null;

function closeMsgMenu(){
  $('#msg-menu').classList.add('hidden');
  menuMsg = null;
}

function openMsgMenu(m, anchor){
  menuMsg = m;
  const menu = $('#msg-menu');
  const row = $('#menu-emojis');
  row.innerHTML = '';
  MENU_EMOJI.forEach(em => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'emoji-btn';
    b.textContent = em;
    b.onclick = e => { e.stopPropagation(); toggleReaction(m, em); closeMsgMenu(); };
    row.append(b);
  });

  const own = m.user_id === me.id;
  menu.querySelector('[data-act="edit"]').classList.toggle('hidden', !own || m.kind !== 'text' || !!m.deleted);
  menu.querySelector('[data-act="delete"]').classList.toggle('hidden', !own || !!m.deleted);
  menu.querySelector('[data-act="forward"]').classList.toggle('hidden', !!m.deleted);

  menu.classList.remove('hidden');
  if(window.innerWidth > 780){
    const r = anchor.getBoundingClientRect();
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    const left = Math.min(window.innerWidth - mw - 10, Math.max(10, r.left + r.width / 2 - mw / 2));
    let top = r.top - mh - 8;
    if(top < 10) top = r.bottom + 8;
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }
}

$('#msg-menu').addEventListener('click', e => {
  e.stopPropagation();
  const act = e.target.closest('[data-act]');
  if(!act || !menuMsg) return;
  const m = menuMsg;
  const a = act.dataset.act;
  closeMsgMenu();
  if(a === 'edit') startEdit(m);
  if(a === 'delete') deleteMessage(m);
  if(a === 'forward') openForward(m);
});

document.addEventListener('click', e => {
  const menu = $('#msg-menu');
  if(menu && !menu.classList.contains('hidden') && !e.target.closest('#msg-menu')) closeMsgMenu();
});

async function toggleReaction(m, emoji){
  try{
    const r = await api('/api/reaction', { method: 'POST', body: { message_id: m.id, emoji } });
    const list = messages[m.chat_id] || [];
    const item = list.find(x => x.id === m.id);
    if(item) item.reactions = r.reactions || [];
    renderPreserve();
  }catch(e){ toast(e.message); }
}

function renderPreserve(){
  if(!current) return;
  const el = $('#messages');
  const st = el.scrollTop;
  const near = nearBottom();
  renderMessages();
  if(!near) el.scrollTop = st;
}

async function refreshCurrentChat(){
  if(!current) return;
  try{
    const data = await api('/api/messages?chat_id=' + current.id);
    const fresh = data.messages || [];
    const sig = list => JSON.stringify(list.map(x => [x.id, x.text, x.edited, x.deleted, x.reactions]));
    if(sig(messages[current.id] || []) === sig(fresh)) return;
    messages[current.id] = fresh;
    fresh.forEach(m => seen.add(m.id));
    renderPreserve();
  }catch(e){}
}

function startEdit(m){
  editingId = m.id;
  const input = $('#input');
  input.value = m.text || '';
  autoGrow();
  $('#edit-bar').classList.remove('hidden');
  input.focus();
}

function cancelEdit(){
  editingId = null;
  $('#edit-bar').classList.add('hidden');
  $('#input').value = '';
  autoGrow();
}

$('#edit-cancel').addEventListener('click', cancelEdit);

async function deleteMessage(m){
  if(!window.confirm('Удалить сообщение?')) return;
  try{
    const r = await api('/api/message/delete', { method: 'POST', body: { id: m.id } });
    applyMessageUpdate(r.message);
  }catch(e){ toast(e.message); }
}

function applyMessageUpdate(updated){
  if(!updated) return;
  const list = messages[updated.chat_id];
  if(list){
    const i = list.findIndex(x => x.id === updated.id);
    if(i >= 0) list[i] = updated;
  }
  if(current && current.id === updated.chat_id){
    renderPreserve();
  } else if(current && !list){
    refreshCurrentChat();
  }
}

function openForward(m){
  const list = $('#forward-list');
  list.innerHTML = '';
  if(!chats.length){
    list.innerHTML = '<div class="muted" style="padding:12px">Нет чатов</div>';
  }
  chats.forEach(c => {
    const el = document.createElement('div');
    el.className = 'user-item';
    const av = document.createElement('div');
    av.className = 'avatar';
    setAvatar(av, c.color, c.title, c.avatar, c.avatar_url);
    const body = document.createElement('div');
    body.className = 'chat-body';
    body.innerHTML = '<div class="un"></div><div class="uh"></div>';
    body.querySelector('.un').textContent = c.title;
    body.querySelector('.uh').textContent = c.type === 'dm' ? 'личный чат' : c.members + ' участников';
    el.append(av, body);
    el.onclick = async () => {
      closeModal('forward');
      try{
        await api('/api/message/forward', { method: 'POST', body: { id: m.id, chat_id: c.id } });
        toast('Переслано в «' + c.title + '»');
      }catch(e){ toast(e.message); }
    };
    list.append(el);
  });
  $('#forward').classList.remove('hidden');
}

// ---------------- навигация ----------------

$('#btn-back').addEventListener('click', () => {
  $('#app').classList.remove('mobile-chat');
  toggleChatUI(false);
  current = null;
  updateHeader();
});
$('#search').addEventListener('input', renderChats);
window.addEventListener('resize', () => { if(current) toggleChatUI(true); });
document.title = 'Волна';

// ---------------- звонки ----------------

let call = null;              // активный звонок
let callPollTimer = null;
let callPollAfter = 0;
let callRingTimer = null;

function callChan(uid){ return 'call-' + String(uid); }

function isCloud(){
  return !!(window.VOLNA_CLOUD && window.VOLNA_CLOUD.url);
}

function callTransportSend(to, payload){
  if(isCloud()){
    const sb = window.__volnaCloud;
    if(!sb) return Promise.reject(new Error('Нет соединения'));
    return sb.channel(callChan(to)).send({
      type: 'broadcast',
      event: 'call',
      payload: Object.assign({}, payload, { from: me.id })
    });
  }
  return api('/api/call/send', { method: 'POST', body: { to, payload } });
}

function handleCallPayload(payload){
  if(!me || !payload || payload.from === me.id) return;
  if(payload.type === 'offer'){
    if(call && call.state === 'active'){
      callTransportSend(payload.from, { type: 'decline' }).catch(() => {});
      return;
    }
    call = {
      peer: payload.from, peerName: payload.name || 'Собеседник',
      peerAvatar: payload.avatar || '', peerColor: payload.color || '#5288c1',
      peerUrl: payload.avatar_url || '',
      direction: 'in', state: 'ringing', pc: null, stream: null,
      mute: false, speaker: false, startTs: 0,
      pendingOffer: payload.sdp || null
    };
    setAvatar($('#call-avatar'), call.peerColor, call.peerName, call.peerAvatar, call.peerUrl);
    $('#call-name').textContent = call.peerName;
    $('#call-state').textContent = 'Входящий звонок…';
    $('#call-timer').textContent = '';
    $('#call-mute').classList.remove('muted');
    $('#call-screen').classList.remove('hidden');
    $('#call-screen').classList.add('ringing');
    showIncomingActions(true);
    startRingTone(true);
    nativeNotifyCall(call.peerName, 'Входящий звонок');
    vibrate([0, 400, 300, 400]);
    return;
  }
  if(!call) return;
  if(payload.type === 'answer'){
    if(call.direction !== 'out' || call.state !== 'ringing') return;
    call.state = 'connecting';
    $('#call-state').textContent = 'Соединяемся…';
    stopRingTone();
    if(call.pc && payload.sdp){
      call.pc.setRemoteDescription(payload.sdp)
        .then(() => {
          flushIceBuffer(call);
          armConnectTimeout();
        })
        .catch(err => endCall('Ошибка соединения'));
    }
    return;
  }
  if(payload.type === 'ice'){
    if(call && payload.candidate){
      if(call.pc && call.pc.remoteDescription && call.pc.remoteDescription.type){
        call.pc.addIceCandidate(new RTCIceCandidate(payload.candidate)).catch(() => {});
      } else {
        call.iceBuffer = call.iceBuffer || [];
        call.iceBuffer.push(payload.candidate);
      }
    }
    return;
  }
  if(payload.type === 'decline'){
    if(call.direction === 'out' && call.state === 'ringing'){
      endCall('Отклонено');
    }
    return;
  }
  if(payload.type === 'cancel'){
    if(call.direction === 'in' && call.state === 'ringing'){
      endCall('Пропущенный звонок');
    }
    return;
  }
  if(payload.type === 'hangup'){
    endCall('Звонок завершён');
  }
}

function setupCallTransport(){
  if(isCloud()){
    const sb = window.__volnaCloud;
    if(!sb) return;
    sb.channel(callChan(me.id))
      .on('broadcast', { event: 'call' }, msg => { handleCallPayload(msg.payload || {}); })
      .subscribe();
    return;
  }
  callPollTimer = setInterval(async () => {
    if(!me) return;
    try{
      const d = await api('/api/call/poll?after=' + callPollAfter);
      callPollAfter = d.after || 0;
      if(d.events) d.events.forEach(e => handleCallPayload(e));
    }catch(e){}
  }, 700);
}

async function startCall(){
  if(!current || current.type !== 'dm'){ toast('Звонок доступен в личном чате'); return; }
  if(call){ toast('Уже есть звонок'); return; }
  if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
    toast('Звонки не поддерживаются этим устройством');
    return;
  }
  call = {
    peer: current.peer_id || current.id, peerName: current.title,
    peerAvatar: current.avatar || '', peerColor: current.color || '#5288c1',
    peerUrl: current.avatar_url || '',
    direction: 'out', state: 'ringing', pc: null, stream: null,
    mute: false, speaker: false, startTs: 0
  };
  setAvatar($('#call-avatar'), call.peerColor, call.peerName, call.peerAvatar, call.peerUrl);
  $('#call-name').textContent = call.peerName;
  $('#call-state').textContent = 'Вызываем…';
  $('#call-timer').textContent = '';
  $('#call-mute').classList.remove('muted');
  $('#call-screen').classList.remove('hidden');
  $('#call-screen').classList.add('ringing');
  startRingTone(false);

  try{
    await initMediaAndPeer();
    nativeCallAudio(true);
    const offer = await call.pc.createOffer();
    await call.pc.setLocalDescription(offer);
    // ждём сбор кандидатов и отправляем их прямо в SDP:
    // так соединение не зависит от доставки отдельных ICE-сообщений
    await waitIce(call.pc, 3500);
    const full = call.pc.localDescription || offer;
    await callTransportSend(call.peer, {
      type: 'offer',
      sdp: full,
      name: me.name, avatar: me.avatar || '', color: me.color, avatar_url: me.avatar_url || ''
    });
    call.connectTimer = setTimeout(() => {
      if(call && call.state === 'ringing') endCall('Нет ответа');
    }, 45000);
  }catch(err){
    console.warn('call start failed', err);
    endCall(call && call.direction === 'in' ? 'Не удалось принять звонок' : 'Не удалось начать: нужен микрофон');
  }
}

function connectFailText(){
  if(getTurnCfg()){
    return 'Не удалось соединиться — проверьте интернет и настройки TURN';
  }
  const c = call && call.cands;
  let extra = '';
  if(c){
    const parts = [];
    if(c.host4) parts.push('IPv4');
    if(c.host6) parts.push('IPv6');
    if(c.srflx4 || c.srflx6) parts.push('STUN');
    if(parts.length) extra = ' Найдено: ' + parts.join(', ') + '.';
  }
  return 'Не удалось соединиться.' + extra + ' Нужна общая сеть или IPv6 у обоих.';
}

async function checkNet(){
  const status = document.querySelector('#turn-status');
  if(!status) return;
  status.textContent = 'Проверяю сеть…';
  let pc = null;
  const res = { host4: 0, host6: 0, srflx4: 0, srflx6: 0, relay: 0 };
  try{
    pc = new RTCPeerConnection(iceConfig());
    pc.onicecandidate = e => {
      if(!e.candidate) return;
      const i = candInfo(e.candidate);
      if(!i) return;
      if(i.type === 'relay') res.relay++;
      else if(i.type === 'srflx') res[i.v6 ? 'srflx6' : 'srflx4']++;
      else res[i.v6 ? 'host6' : 'host4']++;
    };
    try{ pc.createDataChannel('n'); }catch(e){}
    const o = await pc.createOffer();
    await pc.setLocalDescription(o);
    await waitIce(pc, 5000);
    const v6 = res.host6 > 0 || res.srflx6 > 0;
    const parts = [];
    if(res.host4) parts.push('локальный IPv4');
    if(res.host6) parts.push('IPv6');
    if(res.srflx4) parts.push('внешний IP (STUN)');
    if(res.srflx6) parts.push('внешний IPv6 (STUN)');
    if(res.relay) parts.push('TURN');
    status.textContent = (parts.length ? 'Найдено: ' + parts.join(', ') + '. ' : 'Кандидатов нет. ')
      + (v6 ? 'IPv6 есть — звонки могут идти напрямую.' : 'IPv6 нет — напрямую только в одной Wi-Fi.');
  }catch(e){
    status.textContent = 'Не удалось проверить: ' + ((e && e.message) || 'ошибка');
  } finally {
    if(pc){ try{ pc.close(); }catch(e){} }
  }
}

function waitIce(pc, ms){
  return new Promise(resolve => {
    if(!pc || pc.iceGatheringState === 'complete') return resolve();
    let done = false;
    const finish = () => {
      if(done) return;
      done = true;
      try{ pc.removeEventListener('icegatheringstatechange', onChange); }catch(e){}
      clearTimeout(timer);
      resolve();
    };
    const onChange = () => {
      if(pc.iceGatheringState === 'complete') finish();
    };
    pc.addEventListener('icegatheringstatechange', onChange);
    const timer = setTimeout(finish, ms || 3500);
  });
}

function micErrorText(err){
  const n = (err && err.name) || '';
  if(n === 'NotAllowedError' || n === 'SecurityError'){
    return 'Микрофон запрещён — разрешите доступ в настройках сайта. Пока вы только слышите.';
  }
  if(n === 'NotFoundError' || n === 'OverconstrainedError'){
    return 'Микрофон не найден — вы будете только слышать собеседника.';
  }
  return 'Микрофон недоступен — вы будете только слышать собеседника.';
}

function flushIceBuffer(c){  if(!c || !c.pc || !c.iceBuffer) return;
  const buf = c.iceBuffer;
  c.iceBuffer = [];
  (buf || []).forEach(cand => {
    try{ c.pc.addIceCandidate(new RTCIceCandidate(cand)); }catch(e){}
  });
}

const TURN_KEY = 'volna.turn.v1';

function getTurnCfg(){
  try{
    const t = JSON.parse(localStorage.getItem(TURN_KEY) || 'null');
    if(t && t.urls) return t;
  }catch(e){}
  return null;
}

function setTurnCfg(cfg){
  try{
    if(cfg && cfg.urls) localStorage.setItem(TURN_KEY, JSON.stringify(cfg));
    else localStorage.removeItem(TURN_KEY);
  }catch(e){}
}

function iceConfig(){
  const list = [
    // STUN бесплатный и без регистрации. IPv6 отдаётся автоматически,
    // если он есть у сети — тогда соединение идёт напрямую.
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.nextcloud.com:443' }
  ];
  const t = getTurnCfg();
  if(t && t.urls){
    const urls = String(t.urls).split(/[\s,]+/).map(s => s.trim()).filter(Boolean);
    if(urls.length){
      list.push({ urls: urls, username: t.username || '', credential: t.credential || '' });
    }
  }
  return { iceServers: list };
}

function candInfo(c){
  if(!c) return null;
  const type = c.type || '';
  const addr = (c.address || c.ip || '');
  const v6 = addr.indexOf(':') >= 0;
  return { type: type, v6: v6, proto: c.protocol || '' };
}

async function testTurn(){
  const status = document.querySelector('#turn-status');
  if(!status) return;
  status.textContent = 'Проверяю соединение…';
  let pc = null;
  try{
    const cfg = iceConfig();
    const types = { host: 0, srflx: 0, prflx: 0, relay: 0 };
    pc = new RTCPeerConnection({ iceServers: cfg.iceServers });
    pc.onicecandidate = ev => {
      if(ev.candidate && ev.candidate.type){
        types[ev.candidate.type] = (types[ev.candidate.type] || 0) + 1;
      }
    };
    try{ pc.createDataChannel('t'); }catch(e){}
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitIce(pc, 6000);
    if(types.relay > 0){
      status.textContent = 'TURN работает — relay-кандидатов: ' + types.relay + '. Можно звонить.';
    } else if(!getTurnCfg()){
      status.textContent = 'TURN не указан — звонки только в одной сети.';
    } else {
      status.textContent = 'TURN не отвечает. Проверьте адрес, логин и пароль.';
    }
  }catch(e){
    status.textContent = 'Не удалось проверить: ' + ((e && e.message) || 'ошибка');
  } finally {
    if(pc){ try{ pc.close(); }catch(e){} }
  }
}

async function initMediaAndPeer(){
  const cfg = iceConfig();
  call.iceBuffer = [];

  let stream = null;
  try{
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false
    });
  }catch(err){
    // На приёме звонка микрофон не обязателен: можно просто слушать.
    if(!call || call.direction !== 'in') throw err;
    call.noMic = true;
    toast(micErrorText(err));
  }
  call.stream = stream;

  call.pc = new RTCPeerConnection(cfg);
  if(stream) stream.getTracks().forEach(t => call.pc.addTrack(t, stream));

  call.pc.ontrack = ev => {
    const el = document.createElement('audio');
    el.id = 'call-audio';
    el.srcObject = ev.streams[0];
    el.autoplay = true;
    el.muted = false;
    el.volume = 1;
    el.setAttribute('playsinline', '');
    el.style.display = 'none';
    document.body.appendChild(el);
    call.remoteAudio = el;
    const tryPlay = () => { try { el.play().catch(() => {}); } catch(e){} };
    tryPlay();
    setTimeout(tryPlay, 500);
    setTimeout(tryPlay, 1500);
  };

  call.pc.onicecandidate = ev => {
    if(ev.candidate){
      const info = candInfo(ev.candidate);
      if(info){
        call.cands = call.cands || { host4: 0, host6: 0, srflx4: 0, srflx6: 0, relay: 0 };
        if(info.type === 'relay') call.cands.relay++;
        else if(info.type === 'srflx') call.cands[info.v6 ? 'srflx6' : 'srflx4']++;
        else call.cands[info.v6 ? 'host6' : 'host4']++;
      }
    }
    if(ev.candidate && call && call.peer){
      callTransportSend(call.peer, { type: 'ice', candidate: ev.candidate.toJSON() }).catch(() => {});
    }
  };

  call.pc.oniceconnectionstatechange = () => {
    if(!call || !call.pc) return;
    const st = call.pc.iceConnectionState;
    if(st === 'connected' || st === 'completed'){
      markConnected();
    } else if(st === 'failed'){
      endCall(connectFailText());
    } else if(st === 'disconnected'){
      clearTimeout(call.dcTimer);
      call.dcTimer = setTimeout(() => {
        if(call && call.state === 'active' && call.pc && call.pc.iceConnectionState === 'disconnected'){
          endCall('Связь потеряна');
        }
      }, 7000);
    }
  };

  call.pc.onconnectionstatechange = () => {
    if(!call || !call.pc) return;
    const st = call.pc.connectionState;
    if(st === 'connected') markConnected();
    else if(st === 'failed') endCall(connectFailText());
  };
}

async function acceptCall(){
  if(!call || call.direction !== 'in' || call.state !== 'ringing') return;
  call.state = 'connecting';
  $('#call-screen').classList.remove('ringing');
  $('#call-state').textContent = 'Соединяемся…';
  stopRingTone();
  showIncomingActions(false);
  nativeCallAudio(true);
  try{
    await initMediaAndPeer();
    if(call.pc && call.pendingOffer){
      await call.pc.setRemoteDescription(call.pendingOffer);
      call.pendingOffer = null;
      flushIceBuffer(call);
    }
    const answer = await call.pc.createAnswer();
    await call.pc.setLocalDescription(answer);
    await waitIce(call.pc, 3500);
    const fullAnswer = call.pc.localDescription || answer;
    await callTransportSend(call.peer, { type: 'answer', sdp: fullAnswer });
    armConnectTimeout();
  }catch(err){
    console.warn('call accept failed', err);
    endCall('Не удалось принять звонок');
  }
}

function armConnectTimeout(){
  clearTimeout(call.connectTimer);
  call.connectTimer = setTimeout(() => {
    if(call && call.state === 'connecting'){
      endCall(connectFailText());
    }
  }, 32000);
}

function resumeRemoteAudio(){
  if(!call || !call.remoteAudio) return;
  const el = call.remoteAudio;
  try{ el.muted = false; }catch(e){}
  try{
    const pr = el.play();
    if(pr && pr.catch) pr.catch(() => {});
  }catch(e){}
}

function markConnected(){
  if(!call || call.state === 'active') return;
  clearTimeout(call.connectTimer);
  call.state = 'active';
  call.startTs = Date.now();
  const base = call.noMic ? 'Соединено · без микрофона' : 'Соединено';
  $('#call-state').textContent = base;
  describeTransport(call.pc).then(desc => {
    if(desc && call && call.state === 'active'){
      $('#call-state').textContent = base + ' · ' + desc;
    }
  });
  $('#call-screen').classList.remove('ringing');
  stopRingTone();
  nativeCallAudio(true);
  resumeRemoteAudio();
  setTimeout(resumeRemoteAudio, 700);
  callTick();
}

// как именно соединились: напрямую (IPv4/IPv6) или через TURN
async function describeTransport(pc){
  try{
    const stats = await pc.getStats();
    let pairId = null, pair = null;
    stats.forEach(r => {
      if(r.type === 'transport' && r.selectedCandidatePairId) pairId = r.selectedCandidatePairId;
    });
    if(pairId) pair = stats.get(pairId);
    if(!pair){
      stats.forEach(r => {
        if(r.type === 'candidate-pair' && (r.selected || r.nominated)){
          if(!pair || (r.state === 'succeeded' && pair.state !== 'succeeded')) pair = r;
        }
      });
    }
    if(!pair) return '';
    const local = stats.get(pair.localCandidateId) || {};
    const remote = stats.get(pair.remoteCandidateId) || {};
    const kind = (local.candidateType || remote.candidateType || '');
    const v6 = String(local.address || local.ip || '').indexOf(':') >= 0;
    let how = 'P2P';
    if(kind === 'relay' || (remote.candidateType === 'relay')) how = 'через TURN';
    return how + (v6 ? ' · IPv6' : ' · IPv4');
  }catch(e){ return ''; }
}

function toggleMute(){
  if(!call) return;
  call.mute = !call.mute;
  $('#call-mute').classList.toggle('muted', call.mute);
  if(call.stream) call.stream.getAudioTracks().forEach(t => { t.enabled = !call.mute; });
}

function toggleSpeaker(){
  if(!call) return;
  call.speaker = !call.speaker;
  $('#call-speaker').classList.toggle('muted', call.speaker);
  try{
    const n = window.__volnaNotify;
    if(n && n.setSpeaker) n.setSpeaker(call.speaker);
  }catch(e){}
  if(call.remoteAudio){
    call.remoteAudio.muted = false;
    try{ call.remoteAudio.setSinkId(call.speaker ? 'speaker' : 'default'); }catch(e){}
    try{ call.remoteAudio.play().catch(() => {}); }catch(e){}
  }
}

function callTick(){
  if(!call || call.state !== 'active') return;
  const s = Math.floor((Date.now() - call.startTs) / 1000);
  $('#call-timer').textContent = fmtDur(s);
  call.tickTimer = setTimeout(callTick, 1000);
}

function endCall(reason, notify = true){
  if(!call) return;
  stopRingTone();
  clearTimeout(call.tickTimer);
  clearTimeout(call.connectTimer);
  clearTimeout(call.dcTimer);
  if(call.pc){ try{ call.pc.close(); }catch(e){} }
  if(call.stream){ call.stream.getTracks().forEach(t => t.stop()); }
  if(call.remoteAudio){ try{ call.remoteAudio.remove(); }catch(e){} }
  nativeCallAudio(false);

  const wasActive = call.state === 'active';
  const peer = call.peer;
  if(notify){
    if(wasActive) callTransportSend(peer, { type: 'hangup' }).catch(() => {});
    else if(call.direction === 'in') callTransportSend(peer, { type: 'decline' }).catch(() => {});
    else callTransportSend(peer, { type: 'cancel' }).catch(() => {});
  }

  call = null;
  $('#call-screen').classList.add('hidden');
  $('#call-screen').classList.remove('ringing');
  showIncomingActions(false);
  if(reason) toast(reason);
  nativeNotifyClear();
}

function startRingTone(incoming){
  stopRingTone();
  try{
    const ctx = window._actx || (window._actx = new (window.AudioContext || window.webkitAudioContext)());
    if(ctx.state === 'suspended') ctx.resume();
    const freq = incoming ? 880 : 620;
    const play = () => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.03);
      g.gain.setValueAtTime(0.18, ctx.currentTime + 0.9);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.0);
      o.connect(g); g.connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 1.0);
    };
    const ring = () => { if(call) play(); };
    callRingTimer = setInterval(ring, 1500);
    ring();
  }catch(e){}
}
function stopRingTone(){
  if(callRingTimer){ clearInterval(callRingTimer); callRingTimer = null; }
}

function nativeNotifyCall(name, body){
  try{
    const n = window.__volnaNotify;
    if(n && n.notifyCall) n.notifyCall(name, body);
  }catch(e){}
}
function nativeCallAudio(on){
  try{
    const n = window.__volnaNotify;
    if(n && n.callAudio) n.callAudio(!!on);
  }catch(e){}
}
function nativeNotifyClear(){
  try{
    const n = window.__volnaNotify;
    if(n && n.clearCall) n.clearCall();
  }catch(e){}
}
function vibrate(pattern){
  try{
    if(navigator.vibrate) navigator.vibrate(pattern);
    else{
      const n = window.__volnaNotify;
      if(n && n.vibrate) n.vibrate(pattern.join(','));
    }
  }catch(e){}
}

$('#btn-voice').addEventListener('click', startCall);
$('#call-end').addEventListener('click', () => endCall(''));
function showIncomingActions(show){
  $('#call-incoming').classList.toggle('hidden', !show);
}
$('#call-answer').addEventListener('click', acceptCall);
$('#call-screen').addEventListener('click', () => { if(call) resumeRemoteAudio(); });

// ---- настройки TURN для звонков ----
function openTurnModal(){
  const t = getTurnCfg();
  $('#turn-urls').value = t ? t.urls : '';
  $('#turn-user').value = t ? (t.username || '') : '';
  $('#turn-pass').value = t ? (t.credential || '') : '';
  $('#turn-status').textContent = t
    ? 'Сейчас используется ваш TURN-сервер.'
    : 'Сейчас только STUN: звонки работают в одной сети.';
  try{ closeModal('profile'); }catch(e){}
  document.querySelector('#turn-modal').classList.remove('hidden');
}
document.querySelector('#profile-turn').addEventListener('click', openTurnModal);
document.querySelector('#turn-close').addEventListener('click', () => {
  document.querySelector('#turn-modal').classList.add('hidden');
});
document.querySelector('#turn-save').addEventListener('click', () => {
  const urls = document.querySelector('#turn-urls').value.trim();
  const status = document.querySelector('#turn-status');
  if(!urls){ status.textContent = 'Укажите адрес TURN-сервера, например turn:1.2.3.4:3478'; return; }
  setTurnCfg({
    urls: urls,
    username: document.querySelector('#turn-user').value.trim(),
    credential: document.querySelector('#turn-pass').value
  });
  status.textContent = 'Сохранено. Новые звонки пойдут через этот сервер.';
});
document.querySelector('#turn-clear').addEventListener('click', () => {
  setTurnCfg(null);
  document.querySelector('#turn-urls').value = '';
  document.querySelector('#turn-user').value = '';
  document.querySelector('#turn-pass').value = '';
  document.querySelector('#turn-status').textContent = 'TURN убран.';
});
document.querySelector('#turn-test').addEventListener('click', testTurn);
document.querySelector('#turn-net').addEventListener('click', checkNet);

// ---------------- установка как приложение ----------------

let installEvent = null;
const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();
  installEvent = e;
  if(!standalone) $('#btn-install').classList.remove('hidden');
});
window.addEventListener('appinstalled', () => {
  installEvent = null;
  $('#btn-install').classList.add('hidden');
});
$('#btn-install').addEventListener('click', async () => {
  if(!installEvent){
    toast('Меню браузера → «Установить приложение» или «Добавить на главный экран»');
    return;
  }
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  $('#btn-install').classList.add('hidden');
});

if('serviceWorker' in navigator && window.isSecureContext && !window.__volnaNoSW){
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

// ---------------- старт ----------------

const CACHE_KEY = 'volna.cache.v1';

function isNetworkError(e){
  const m = String((e && e.message) || e || '').toLowerCase();
  return /fetch|network|failed|timeout|abort|offline|соедин|сети|не удалось получить/i.test(m);
}

function saveCache(){
  try{
    if(!me) return;
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      me: me,
      chats: chats,
      ts: Date.now()
    }));
  }catch(e){}
}

function loadCache(){
  try{
    const raw = localStorage.getItem(CACHE_KEY);
    if(!raw) return null;
    const d = JSON.parse(raw);
    if(!d || !d.me) return null;
    return d;
  }catch(e){ return null; }
}

function enterOffline(cache){
  me = cache.me;
  chats = cache.chats || [];
  enterApp();
  renderChats();
  setNetBanner(false);
}

async function boot(){
  setTimeout(hideSplash, 2400);
  // 1) сразу показываем сохранённое — без ожидания сети
  const cache = loadCache();
  if(cache){
    me = cache.me;
    chats = cache.chats || [];
    $('#auth').classList.add('hidden');
    $('#app').classList.remove('hidden');
    applyMe();
    renderChats();
    if(!chats.length) showListSkeleton();
    setTimeout(hideSplash, 120);
  }

  try{
    const r = await api('/api/me');
    if(r.user){
      me = r.user;
      enterApp();
      setNetBanner(true);
      return;
    }
  }catch(e){
    if(isNetworkError(e) && me){
      // сети нет, но мы уже вошли ранее — остаёмся в приложении
      enterOffline({ me: me, chats: chats });
      return;
    }
    // сессия недействительна — показываем вход
    if(cache){
      try{ localStorage.removeItem(CACHE_KEY); }catch(err){}
    }
    me = null;
    chats = [];
    $('#app').classList.add('hidden');
    $('#auth').classList.remove('hidden');
  }

  hideSplash();

  let lastUser = null;
  try { lastUser = localStorage.getItem(USER_KEY); } catch(e){}
  if(lastUser) $('#form-login').username.value = lastUser;

  const c = savedCreds();
  if(!c) return;

  $('#form-login').username.value = c.u;
  $('#form-login').password.value = c.p;
  try{
    const r = await api('/api/login', { method: 'POST', body: { username: c.u, password: c.p } });
    me = r.user;
    enterApp();
  }catch(e){
    if(isNetworkError(e) && cache){
      enterOffline(cache);
      return;
    }
    const el = $('#auth-error');
    el.textContent = isNetworkError(e)
      ? 'Нет интернета — проверьте подключение'
      : 'Сохранённый пароль не подошёл — войдите заново';
    el.classList.remove('hidden');
  }
}

boot();

function showListSkeleton(){
  const list = $('#chat-list');
  if(!list || list.children.length) return;
  list.innerHTML = '<div class="skel"></div><div class="skel"></div><div class="skel"></div><div class="skel"></div>';
}

function setNetBanner(online){
  let el = document.getElementById('net-banner');
  if(online){
    if(el) el.remove();
    return;
  }
  if(!el){
    el = document.createElement('div');
    el.id = 'net-banner';
    el.className = 'net-banner';
    el.textContent = 'Нет интернета — показаны сохранённые сообщения';
    document.body.appendChild(el);
  }
}