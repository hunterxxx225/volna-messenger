'use strict';
const $ = s => document.querySelector(s);

let me = null;
let chats = [];
let current = null;
let botMode = false;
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
  if(!res.ok){
    const err = new Error((data && data.error) || ('Ошибка ' + res.status));
    err.status = res.status;
    err.code = data && data.code;
    if(err.code === 'BANNED') showGate('banned');
    else if(err.code === 'BETA_PENDING') showGate('beta');
    throw err;
  }
  return data || {};
}

function initials(name){
  return (name || '?').trim().split(/\s+/).slice(0, 2).map(w => (w[0] || '')).join('').toUpperCase();
}
function setAvatar(el, color, name, avatar, url, frame){
  if(!el) return;
  el.classList.remove('has-emoji', 'has-media');
  applyFrameClass(el, frame);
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
      img.loading = 'lazy';
      img.decoding = 'async';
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

const BADGE_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">' +
  '<circle cx="12" cy="12" r="11" fill="currentColor"/>' +
  '<path d="M6.8 12.4l3.3 3.3 7.1-7.3" stroke="#fff" stroke-width="2.4" fill="none" ' +
  'stroke-linecap="round" stroke-linejoin="round"/></svg>';

function officialHTML(size){
  return '<svg viewBox="0 0 24 24" width="' + (size || 14) + '" height="' + (size || 14) + '" aria-hidden="true">' +
    '<circle cx="12" cy="12" r="11" fill="#2293ec"/>' +
    '<path d="M6.8 12.4l3.3 3.3 7.1-7.3" stroke="#fff" stroke-width="2.4" fill="none" ' +
    'stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

function verifiedHTML(size){
  const s = size || 14;
  return '<svg class="verified-svg" viewBox="0 0 24 24" width="' + s + '" height="' + s + '" aria-hidden="true">' +
    '<path d="M12 1.8l2.5 1.8 3-.2 1.1 2.8 2.5 1.6-.7 2.9.7 2.9-2.5 1.6-1.1 2.8-3-.2L12 22.2l-2.5-1.8-3 .2-1.1-2.8-2.5-1.6.7-2.9-.7-2.9 2.5-1.6 1.1-2.8 3 .2L12 1.8z" fill="url(#volnaVerifyGrad)"/>' +
    '<path d="M7.8 12.4l2.8 2.8 5.6-5.7" stroke="#fff" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>';
}

const BADGE_INFO = {
  owner: {
    icon: '👑',
    label: 'Владелец',
    title: 'Владелец «Волны»',
    text: 'Создатель мессенджера. Может выдавать галочки в админке и следит за порядком.'
  },
  verified: {
    icon: 'check',
    label: 'Подтверждён',
    title: 'Подтверждённый аккаунт',
    text: 'Личность владельца аккаунта подтверждена администрацией «Волны». Галочка — знак доверия и защиты от подделок.'
  }
};

function badgeIconHTML(kind){
  return kind === 'owner' ? '👑' : BADGE_SVG;
}

function badgesHTML(badges){
  const list = String(badges || '').split(',').filter(Boolean);
  return list.map(b => {
    const info = BADGE_INFO[b];
    const label = info ? info.label : b;
    return '<span class="badge-ic ' + b + '" data-badge="' + b + '" role="button" tabindex="0"' +
      ' title="' + label + ' — нажмите, чтобы узнать, что значит">' + badgeIconHTML(b) + '</span>';
  }).join('');
}

function renderBadgeChips(el, badges){
  if(!el) return;
  const list = String(badges || '').split(',').filter(Boolean);
  el.innerHTML = '';
  el.classList.toggle('hidden', !list.length);
  list.forEach(b => {
    const info = BADGE_INFO[b];
    if(!info) return;
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'badge-chip ' + b;
    chip.dataset.badge = b;
    const ic = document.createElement('span');
    ic.className = 'badge-ic ' + b;
    ic.innerHTML = badgeIconHTML(b);
    const tx = document.createElement('span');
    tx.className = 'badge-chip-label';
    tx.textContent = info.label;
    chip.append(ic, tx);
    el.append(chip);
  });
}

function appendBetaChip(el, user){
  if(!el || !user || !user.beta) return;
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'badge-chip beta';
  chip.textContent = '🧪 Бета';
  chip.onclick = () => toast('Участник бета-теста «Волны»');
  el.append(chip);
  el.classList.remove('hidden');
}

function appendVipChip(el, user){
  if(!el || !user) return;
  const until = user.premium_until ? Date.parse(user.premium_until) : 0;
  const active = !!user.premium && (!until || until > Date.now());
  if(!active) return;
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'badge-chip vip';
  chip.title = until ? 'Волна Премиум до ' + new Date(until).toLocaleDateString('ru-RU') : 'Волна Премиум';
  const ic = document.createElement('span');
  ic.className = 'badge-ic vip';
  ic.textContent = '★';
  const tx = document.createElement('span');
  tx.className = 'badge-chip-label';
  tx.textContent = 'VIP';
  chip.append(ic, tx);
  chip.onclick = () => toast(chip.title);
  el.append(chip);
  el.classList.remove('hidden');
}

function showBadgeInfo(kind){  const info = BADGE_INFO[kind];
  if(!info) return;
  const ic = $('#bi-icon');
  ic.className = 'bi-icon ' + kind;
  ic.innerHTML = badgeIconHTML(kind);
  $('#bi-title').textContent = info.title;
  $('#bi-text').textContent = info.text;
  $('#badge-info').classList.remove('hidden');
}

document.addEventListener('click', e => {
  const b = e.target.closest('.badge-ic, .badge-chip');
  if(!b || !b.dataset.badge) return;
  e.preventDefault();
  e.stopPropagation();
  showBadgeInfo(b.dataset.badge);
}, true);
document.addEventListener('keydown', e => {
  if(e.key !== 'Enter' && e.key !== ' ') return;
  const b = document.activeElement;
  if(b && b.classList && b.classList.contains('badge-ic') && b.dataset.badge){
    e.preventDefault();
    showBadgeInfo(b.dataset.badge);
  }
});
$('#bi-close').addEventListener('click', () => $('#badge-info').classList.add('hidden'));

function applyBadges(el, badges){
  if(!el) return;
  el.innerHTML = badgesHTML(badges);
}

// ---------------- тема ----------------

const THEME_KEY = 'volna.theme';
const AVATARS = ['🦊', '🐼', '🦉', '🐸', '🐳', '🌵', '🚀', '🎧',
                 '🍀', '🐙', '🦄', '🐺', '🍉', '⚡', '🌙', '🔥'];

let themeWiping = false;

function themePref(){
  try { return localStorage.getItem(THEME_KEY) || 'dark'; } catch(e){ return 'dark'; }
}

function scheduleDarkNow(){
  try{
    const a = (localStorage.getItem('volna.sched.start') || '21:00').split(':');
    const b = (localStorage.getItem('volna.sched.end') || '07:00').split(':');
    const d = new Date();
    const cur = d.getHours() * 60 + d.getMinutes();
    const s = (+a[0] || 0) * 60 + (+a[1] || 0);
    const e = (+b[0] || 0) * 60 + (+b[1] || 0);
    if(s === e) return false;
    return s < e ? (cur >= s && cur < e) : (cur >= s || cur < e);
  }catch(err){ return false; }
}

function resolveTheme(t){
  if(t === 'auto'){
    try { return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; }
    catch(e){ return 'dark'; }
  }
  if(t === 'schedule') return scheduleDarkNow() ? 'dark' : 'light';
  return t === 'light' ? 'light' : 'dark';
}

function applyThemeNow(t){
  const pref = t === 'auto' ? 'auto' : resolveTheme(t);
  const real = resolveTheme(pref);
  document.documentElement.dataset.theme = real;
  try { localStorage.setItem(THEME_KEY, pref); } catch(e){}
  const btn = $('#btn-theme');
  if(btn){
    const ic = btn.querySelector('span');
    if(ic) ic.textContent = real === 'light' ? '☀' : '☾';
    else btn.textContent = real === 'light' ? '☀' : '☾';
  }
  document.querySelectorAll('#theme-switch button').forEach(b => {
    b.classList.toggle('active', b.dataset.themeSet === pref);
  });
  const meta = document.querySelector('meta[name="theme-color"]');
  if(meta) meta.setAttribute('content', real === 'light' ? '#ffffff' : '#17212b');
}

// смена темы: цвета плавно перетекают, поверх проходит полупрозрачная волна
function themeWaveSweep(){
  const root = document.documentElement;
  const accent = (getComputedStyle(root).getPropertyValue('--accent') || '').trim() || '#5288c1';
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('class', 'theme-wave');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML =
    '<defs><linearGradient id="volnaWaveGrad" x1="0" y1="0" x2="0" y2="1">' +
    '<stop offset="0" stop-color="' + accent + '" stop-opacity="0"/>' +
    '<stop offset="0.35" stop-color="' + accent + '" stop-opacity="0.22"/>' +
    '<stop offset="0.65" stop-color="' + accent + '" stop-opacity="0.22"/>' +
    '<stop offset="1" stop-color="' + accent + '" stop-opacity="0"/>' +
    '</linearGradient></defs>' +
    '<path d="M0 32 C12 26 24 38 36 32 C48 26 60 38 72 32 C84 26 92 36 100 31 ' +
    'L100 69 C88 75 76 63 64 69 C52 75 40 63 28 69 C16 75 8 65 0 70 Z" fill="url(#volnaWaveGrad)"/>';
  document.body.appendChild(svg);
  void svg.getBoundingClientRect();
  svg.classList.add('run');
  setTimeout(() => { try{ svg.remove(); }catch(e){} }, 800);
}

function applyTheme(t, animate){
  const root = document.documentElement;
  const cur = root.dataset.theme;
  if(animate && cur && cur !== t && !themeWiping){
    themeWiping = true;
    root.classList.add('theme-anim');
    applyThemeNow(t);
    themeWaveSweep();
    setTimeout(() => {
      root.classList.remove('theme-anim');
      themeWiping = false;
    }, 430);
    return;
  }
  applyThemeNow(t);
}

let theme = 'dark';
try { theme = localStorage.getItem(THEME_KEY) || 'dark'; } catch(e){}
applyTheme(theme);

$('#btn-theme').addEventListener('click', () => {
  applyTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light', true);
});
function updateThemeScheduleRow(){
  const row = document.getElementById('theme-schedule-row');
  if(row) row.classList.toggle('hidden', themePref() !== 'schedule');
}
document.getElementById('theme-dark-start').addEventListener('change', () => {
  try{ localStorage.setItem('volna.sched.start', document.getElementById('theme-dark-start').value); }catch(e){}
  applyThemeNow('schedule');
});
document.getElementById('theme-dark-end').addEventListener('change', () => {
  try{ localStorage.setItem('volna.sched.end', document.getElementById('theme-dark-end').value); }catch(e){}
  applyThemeNow('schedule');
});
setInterval(() => {
  if(themePref() === 'schedule') applyThemeNow('schedule');
}, 60000);

$('#theme-switch').addEventListener('click', e => {
  const b = e.target.closest('[data-theme-set]');
  if(b){
    applyTheme(b.dataset.themeSet, true);
    updateThemeScheduleRow();
  }
});

function renderTrafficSwitch(){
  const p = trafficPref();
  document.querySelectorAll('#traffic-switch button').forEach(x => {
    x.classList.toggle('active', x.dataset.traffic === p);
  });
}
$('#traffic-switch').addEventListener('click', e => {
  const b = e.target.closest('[data-traffic]');
  if(!b) return;
  try{ localStorage.setItem(TRAFFIC_KEY, b.dataset.traffic); }catch(err){}
  renderTrafficSwitch();
  renderChats();
});
renderTrafficSwitch();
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
  const own = me && m.user_id === me.id;
  const pre = own ? 'Вы: ' : '';
  if(m.deleted) return pre + 'Сообщение удалено';
  if(m.kind === 'video_note') return pre + '🎬 Кружок';
  if(isVoice(m)) return pre + '🎤 Голосовое сообщение';
  if(m.kind === 'photo') return pre + '📷 Фото';
  if(m.kind === 'video') return pre + '🎬 Видео';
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
  try {
    localStorage.removeItem(CREDS_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem('volna.cache.v1');
  } catch(e){}
}

function onTabsClick(e){
  const b = e.target.closest('.tab');
  if(!b) return;
  b.parentNode.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === b));
  const group = b.hasAttribute('data-ntab') ? 'ntab' : 'form';
  if(group === 'ntab'){
    $('#ntab-dm').classList.toggle('hidden', b.dataset.ntab !== 'dm');
    $('#ntab-group').classList.toggle('hidden', b.dataset.ntab !== 'group');
    const ch = $('#ntab-channel');
    if(ch) ch.classList.toggle('hidden', b.dataset.ntab !== 'channel');
    if(b.dataset.ntab === 'channel'){
      const ci = $('#channel-title'); if(ci) ci.focus();
    }
    if(b.dataset.ntab === 'group'){
      const gi = $('#group-title'); if(gi) gi.focus();
    }
    if(b.dataset.ntab === 'dm'){
      const ui = $('#user-search'); if(ui) ui.focus();
    }
  } else {
    $('#form-login').classList.toggle('hidden', b.dataset.tab !== 'login');
    $('#form-register').classList.toggle('hidden', b.dataset.tab !== 'register');
  }
  $('#auth-error').classList.add('hidden');
}
document.querySelectorAll('.tabs').forEach(t => t.addEventListener('click', onTabsClick));

const DEVICE_KEY = 'volna.device';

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

function showGate(kind, info){
  info = info || {};
  try{ localStorage.removeItem('volna.cache.v1'); }catch(e){}
  if(kind === 'banned'){
    forgetCreds();
  } else {
    try{ localStorage.removeItem(CREDS_KEY); }catch(e){}
  }
  me = null;
  chats = [];
  const g = $('#gate');
  if(!g) return;
  const appEl = $('#app'), authEl = $('#auth');
  if(appEl) appEl.classList.add('hidden');
  if(authEl) authEl.classList.add('hidden');
  g.dataset.kind = kind;
  const icon = $('#gate-icon'), title = $('#gate-title'), text = $('#gate-text'), status = $('#gate-status');
  if(kind === 'banned'){
    icon.textContent = '🚫';
    title.textContent = 'Аккаунт забанен';
    text.textContent = 'Доступ к аккаунту закрыт администрацией. Войти в мессенджер с этого аккаунта нельзя.';
    status.textContent = '';
  } else {
    const st = String(info.status || info.requestStatus || 'new');
    icon.textContent = '🧪';
    title.textContent = 'Приложение находится в бете';
    if(st === 'rejected'){
      text.textContent = 'Ваша заявка на бету была отклонена. Доступ к мессенджеру пока закрыт — свяжитесь с администрацией или попробуйте позже.';
      status.textContent = 'Заявка отклонена';
    } else {
      text.textContent = 'Ваша заявка на участие в бете принята и отправлена администрации. Вход в мессенджер откроется сразу после одобрения — просто войдите снова.';
      status.textContent = 'Заявка на рассмотрении';
    }
  }
  g.classList.remove('hidden');
  hideSplash();
}

async function gateLogout(){
  forgetCreds();
  try{ await fetch('/api/logout', { method: 'POST' }); }catch(e){}
  location.reload();
}

const gateLogoutBtn = $('#gate-logout');
if(gateLogoutBtn) gateLogoutBtn.addEventListener('click', gateLogout);

async function submitForm(form){
  const fd = new FormData(form);
  const data = Object.fromEntries(fd.entries());
  data.device = deviceId();
  const errEl = $('#auth-error');
  const btn = form.querySelector('button[type=submit]');
  errEl.classList.add('hidden');
  if(btn && btn.disabled) return;
  try{
    if(form.id === 'form-register'){
      const u = String(data.username || '').trim().toLowerCase();
      const nm = String(data.name || '').trim();
      const pw = String(data.password || '');
      if(!/^[a-z0-9_]{3,20}$/.test(u)){
        throw new Error('Логин: 3–20 символов, только латиница, цифры и _');
      }
      if(!nm || nm.length > 40) throw new Error('Имя: от 1 до 40 символов');
      if(pw.length < 6) throw new Error('Пароль — не короче 6 символов');
      data.username = u;
      data.name = nm;
      form.querySelector('[name=username]').value = u;
    }
    if(btn){ btn.disabled = true; btn.dataset.label = btn.textContent; btn.textContent = form.id === 'form-register' ? 'Создаём…' : 'Входим…'; }
    const r = await api(form.id === 'form-register' ? '/api/register' : '/api/login', { method: 'POST', body: data });

    if(r && r.pending){
      if(form.id === 'form-register'){
        forgetCreds();
        try{ localStorage.setItem(USER_KEY, data.username); }catch(e){}
      } else {
        try{ localStorage.removeItem(CREDS_KEY); }catch(e){}
      }
      showGate('beta', { status: r.requestStatus });
      return;
    }

    // второй фактор: код на почту
    if(r && r.twofa){
      openOtp(data.username, data.password, $('#remember').checked, r);
      return;
    }

    me = r.user;
    if(form.id === 'form-login'){
      rememberCreds(data.username, data.password, $('#remember').checked);
    } else {
      rememberCreds(data.username, data.password, true);
    }
    enterApp();
  }catch(e){
    if(e && e.code === 'BANNED'){ showGate('banned'); return; }
    if(e && e.code === 'BETA_PENDING'){ showGate('beta'); return; }
    errEl.textContent = e.message;
    errEl.classList.remove('hidden');
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = btn.dataset.label || btn.textContent; }
  }
}
$('#form-login').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target); });
$('#form-register').addEventListener('submit', e => { e.preventDefault(); submitForm(e.target); });

async function doLogout(){
  forgetCreds();
  try{ await fetch('/api/logout', { method: 'POST' }); }catch(e){}
  location.reload();
}
const logoutBtn = $('#btn-logout');
if(logoutBtn) logoutBtn.addEventListener('click', doLogout);

// ---------------- вход по коду с почты ----------------

let otpState = null;

function isCloudMode(){
  return !!(window.VOLNA_CLOUD && window.VOLNA_CLOUD.url);
}

async function cloudOtpCall(fn, body){
  const sb = window.__volnaCloud;
  const s = sb ? await sb.auth.getSession() : null;
  const tok = s && s.data && s.data.session ? s.data.session.access_token : '';
  const cfg = window.VOLNA_CLOUD;
  const res = await fetch(cfg.url + '/functions/v1/' + fn, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: cfg.key,
      Authorization: 'Bearer ' + tok
    },
    body: JSON.stringify(body || {})
  });
  const data = await res.json().catch(() => ({}));
  if(!res.ok) throw new Error(data.error || 'Не удалось проверить код');
  return data;
}

function openOtp(username, password, remember, resp){
  otpState = { username, password, remember, resp: resp || {} };
  document.querySelector('#otp-code').value = '';
  document.querySelector('#otp-error').textContent = '';
  let hint = resp && resp.email ? 'Код отправлен на ' + resp.email : 'Введите код из письма';
  if(resp && resp.sent === false) hint += '. Письмо не ушло — код смотрите в консоли сервера';
  document.querySelector('#otp-hint').textContent = hint;
  document.querySelector('#otp').classList.remove('hidden');
  setTimeout(() => { try{ document.querySelector('#otp-code').focus(); }catch(e){} }, 80);
}

function closeOtp(){
  otpState = null;
  document.querySelector('#otp').classList.add('hidden');
}

async function verifyOtp(){
  if(!otpState) return;
  const code = (document.querySelector('#otp-code').value || '').replace(/\D/g, '');
  const err = document.querySelector('#otp-error');
  if(code.length !== 6){ err.textContent = 'Код — 6 цифр'; return; }
  document.querySelector('#otp-verify').disabled = true;
  try{
    let user = null;
    if(isCloudMode()){
      await cloudOtpCall('check-otp', { code });
      const r = await api('/api/me');
      if(r && r.banned){ showGate('banned'); return; }
      if(r && r.pending){ showGate('beta', { status: r.requestStatus }); return; }
      user = r.user;
    } else {
      const r = await api('/api/login/code', {
        method: 'POST',
        body: { token: otpState.resp.token, code: code }
      });
      user = r.user;
    }
    if(!user) throw new Error('Не удалось войти — попробуйте заново');
    me = user;
    err.textContent = '';
    rememberCreds(otpState.username, otpState.password, otpState.remember);
    closeOtp();
    enterApp();
  }catch(e){
    if(e && e.code === 'BANNED'){ closeOtp(); showGate('banned'); return; }
    if(e && e.code === 'BETA_PENDING'){ closeOtp(); showGate('beta'); return; }
    err.textContent = e.message;
  }finally{
    document.querySelector('#otp-verify').disabled = false;
  }
}

async function resendOtp(){
  if(!otpState) return;
  const err = document.querySelector('#otp-error');
  try{
    if(isCloudMode()){
      await cloudOtpCall('send-otp', {});
    } else {
      await api('/api/login/resend', {
        method: 'POST',
        body: { token: otpState.resp.token }
      });
    }
    err.textContent = '';
    toast('Код отправлен ещё раз');
  }catch(e){
    err.textContent = e.message;
  }
}

document.querySelector('#otp-verify').addEventListener('click', verifyOtp);
document.querySelector('#otp-resend').addEventListener('click', resendOtp);
document.querySelector('#otp-cancel').addEventListener('click', closeOtp);
document.querySelector('#otp-code').addEventListener('keydown', e => {
  if(e.key === 'Enter'){ e.preventDefault(); verifyOtp(); }
});
document.querySelector('#otp-code').addEventListener('input', e => {
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
});

function applyMe(){
  if(!me) return;
  setAvatar($('#me-avatar'), me.color, me.name, me.avatar, me.avatar_url, me.frame || (me.premium ? 'frame_gold' : ''));
  $('#me-name').textContent = me.name;
  $('#me-username').textContent = '@' + me.username;
  const mc = $('#me-coins');
  if(mc) mc.textContent = (me.premium ? '★ VIP · ' : '') + (Number(me.coins) || 0) + ' монет';
}

function enterApp(){
  if(me && (me.banned || (me.beta_pending && !me.beta))){
    showGate(me.banned ? 'banned' : 'beta');
    return;
  }
  $('#gate').classList.add('hidden');
  $('#auth').classList.add('hidden');
  $('#app').classList.remove('hidden');
  applyMe();
  syncAdminVisibility();
  hideSplash();
  syncLoop();
  startBackground();
  loadStories();
  if(!window.__storiesTimer){
    window.__storiesTimer = setInterval(() => { if(!document.hidden) loadStories(); }, 60000);
  }
  document.addEventListener('visibilitychange', () => {
    if(document.visibilityState === 'visible') loadStories();
  });
  setInterval(refreshCurrentChat, 10000);
  setTimeout(() => { maybeHandleDaCallback(); }, 200);
}

function hideSplash(){
  const s = document.getElementById('boot-splash');
  if(!s || s.classList.contains('hide')) return;
  s.classList.add('hide');
  setTimeout(() => { try{ s.remove(); }catch(e){} }, 400);
}

function startBackground(){
  initDesktopNotify();
  try{
    const n = window.__volnaNotify;
    if(!n) return;
    if(n.keepAlive) n.keepAlive();
    if(n.requestNotifPerm) setTimeout(() => n.requestNotifPerm(), 1500);
    if(n.notifEnabled && !n.notifEnabled()){
      const btn = $('#profile-notif');
      if(btn){
        btn.classList.remove('hidden');
        btn.onclick = () => { enablePush(); };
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
    (c.typing || []).join(','), c.peer_last_read, c.peer_online, c.peer_last_seen, c.peer_hide_online
  ]));
}

function pinsKey(){
  return 'volna.pins.' + (me && me.id ? me.id : 'anon');
}
function getPins(){
  try{ return JSON.parse(localStorage.getItem(pinsKey()) || '[]'); }catch(e){ return []; }
}
function isPinned(id){
  return getPins().some(x => String(x) === String(id));
}
function togglePin(id){
  const list = getPins();
  const i = list.findIndex(x => String(x) === String(id));
  if(i >= 0) list.splice(i, 1); else list.push(String(id));
  try{ localStorage.setItem(pinsKey(), JSON.stringify(list)); }catch(e){}
  renderChats();
  updatePinButton();
  updateArchiveButton();
  updateMuteButton();
  toast(i >= 0 ? 'Чат откреплён' : 'Чат закреплён');
}
function updatePinButton(){
  const b = $('#btn-pin');
  if(b){
    const on = current && isPinned(current.id);
    b.classList.toggle('active', !!on);
    b.title = on ? 'Открепить чат' : 'Закрепить чат';
  }
  syncChatMenu();
}

let chatsQueued = false;
function renderFolders(){
  renderFolderBar();
}

function renderChats(){
  renderFolderBar();
  if(chatsQueued) return;
  chatsQueued = true;
  Promise.resolve().then(() => {
    chatsQueued = false;
    renderChatsNow();
  });
}
function listSection(title){
  const d = document.createElement('div');
  d.className = 'list-section';
  d.textContent = title;
  return d;
}

const FOLDER_KEY = 'volna.folders.v1';
let activeFolder = 'all';

const TRAFFIC_KEY = 'volna.traffic';
function trafficPref(){
  try{ return localStorage.getItem(TRAFFIC_KEY) || 'auto'; }catch(e){ return 'auto'; }
}
function isWifiConnection(){
  try{
    const n = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if(n && typeof n.type === 'string') return n.type === 'wifi';
    if(n && n.effectiveType) return n.effectiveType !== 'slow-2g' && n.effectiveType !== '2g';
  }catch(e){}
  return true;
}
function shouldLoadMedia(){
  const p = trafficPref();
  if(p === 'never') return false;
  if(p === 'wifi') return isWifiConnection();
  return true;
}

function loadFolders(){
  try{ return JSON.parse(localStorage.getItem(FOLDER_KEY) || '[]'); }catch(e){ return []; }
}
function saveFolders(f){
  try{ localStorage.setItem(FOLDER_KEY, JSON.stringify(f)); }catch(e){}
}
function folderOfChat(f, cid){
  return f.filter(x => (x.chats || []).indexOf(cid) >= 0).map(x => x.name);
}
function renderFolderBar(){
  const bar = $('#folder-bar');
  if(!bar || !me) return;
  const f = loadFolders();
  bar.classList.remove('hidden');
  bar.innerHTML = '';

  const mk = (name, label, active) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'folder-chip' + (active ? ' active' : '');
    b.textContent = label;
    b.addEventListener('click', () => {
      activeFolder = name;
      if(name !== '__arch') setArchiveView(false);
      renderFolderBar();
      renderChats();
    });
    return b;
  };

  bar.append(
    mk('all', 'Все', activeFolder === 'all' && !archiveViewOn()),
    mk('dm', 'Личные', activeFolder === 'dm'),
    mk('group', 'Группы', activeFolder === 'group'),
    mk('channel', 'Каналы', activeFolder === 'channel'),
    mk('__arch', 'Архив', archiveViewOn())
  );

  f.forEach(x => bar.append(mk(x.name, x.name, activeFolder === x.name)));

  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'folder-chip folder-add';
  add.textContent = '+';
  add.title = 'Своя папка';
  add.addEventListener('click', () => {
    const name = (window.prompt('Название папки') || '').trim();
    if(!name) return;
    if(['all', 'dm', 'group', 'channel', '__arch'].indexOf(name) >= 0){
      toast('Такая папка уже есть');
      return;
    }
    const list = loadFolders();
    if(!list.some(x => x.name === name)) list.push({ name, chats: [] });
    saveFolders(list);
    activeFolder = name;
    renderFolderBar();
    renderChats();
  });
  bar.append(add);
}

function renderChatsNow(){
  updateArchiveToggle();
  const archivedMode = archiveViewOn();
  const q = ($('#search').value || '').toLowerCase().trim();
  const list = $('#chat-list');
  const scroll = list.scrollTop;
  list.innerHTML = '';
  chatSig = chatsSignature(chats);
  const folderChats = new Set();
  const typeFolder = ['dm', 'group', 'channel'].indexOf(activeFolder) >= 0 ? activeFolder : null;
  const showAll = activeFolder === 'all' || activeFolder === '__arch';
  if(!showAll && !typeFolder){
    const f = loadFolders().find(x => x.name === activeFolder);
    (f ? f.chats || [] : []).forEach(id => folderChats.add(String(id)));
  }
  const items = chats.filter(c => {
      const arch = isArchived(c.id);
      if(archivedMode !== arch) return false;
      if(typeFolder && c.type !== typeFolder) return false;
      if(!showAll && !typeFolder && !folderChats.has(String(c.id))) return false;
      return !q || (c.title || '').toLowerCase().includes(q);
    })
    .sort((a, b) => {
      const pa = isPinned(a.id) ? 1 : 0;
      const pb = isPinned(b.id) ? 1 : 0;
      if(pa !== pb) return pb - pa;
      return (b.last ? b.last.id : 0) - (a.last ? a.last.id : 0);
    });
  if(!items.length){
    list.innerHTML = '<div class="muted" style="padding:20px;text-align:center">' +
      (archivedMode ? 'Архив пуст.' : 'Пока нет чатов.<br>Нажмите ＋, чтобы написать другу.</div>');
    if(botEntryVisible(q)) list.append(botListItem());
    return;
  }
  if(botEntryVisible(q)) list.prepend(botListItem());
  const hasPinned = !archivedMode && items.some(c => isPinned(c.id));
  let pinnedDone = false, restDone = false;
  for(const c of items){
    const pinned = isPinned(c.id);
    if(hasPinned && !archivedMode){
      if(pinned && !pinnedDone){ list.append(listSection('Закреплённые')); pinnedDone = true; }
      if(!pinned && !restDone){ list.append(listSection('Все чаты')); restDone = true; }
    }
    const it = document.createElement('div');
    it.className = 'chat-item' + (current && current.id === c.id ? ' active' : '');
    it.dataset.chat = c.id;
    const av = document.createElement('div');
    av.className = 'avatar';
    setAvatar(av, c.color, c.title, c.avatar, c.avatar_url);
    if(c.type === 'channel' && !c.avatar_url && !c.avatar){
      av.textContent = '#';
      av.classList.add('channel-av');
    }
    av.classList.toggle('online', c.type === 'dm' && !!c.peer_online);
    const body = document.createElement('div');
    body.className = 'chat-body';
    const top = document.createElement('div'); top.className = 'chat-top';
    const name = document.createElement('div'); name.className = 'chat-name';
    if(c.type === 'channel') name.innerHTML = '<span class="ch-ic">#</span>';
    if(c.type === 'channel') name.append(document.createTextNode(c.title || ''));
    else name.textContent = c.title || '';
    const nameWrap = document.createElement('div'); nameWrap.className = 'chat-name-wrap';
    nameWrap.append(name);
    if(c.type === 'channel' && c.is_official){
      const oc = document.createElement('span');
      oc.className = 'official-ic';
      oc.title = 'Официальный канал Волны';
      oc.innerHTML = officialHTML(13);
      nameWrap.append(oc);
    }
    if(c.type === 'channel' && c.verified){
      const vc = document.createElement('span');
      vc.className = 'channel-check';
      vc.title = 'Подтверждённый канал';
      vc.innerHTML = verifiedHTML(14);
      nameWrap.append(vc);
    }
    const nameBadges = document.createElement('span'); nameBadges.className = 'badges';
    applyBadges(nameBadges, c.peer_badges);
    nameWrap.append(nameBadges);
    if(isPinned(c.id)){
      const pin = document.createElement('span');
      pin.className = 'pin-mark';
      pin.title = 'Закреплён';
      pin.innerHTML = '<svg viewBox="0 0 24 24" width="12" height="12"><path d="M14 2l8 8-2 2-1.2-1.2-3.3 1.1-4.6 4.6.5 3.7-1.4 1.4-4.5-4.5L1 21l-1-1 4.9-4.9-4.4-4.4 1.4-1.4 3.7.5L10.2 5l1.1-3.3L14 2z" fill="currentColor"/></svg>';
      nameWrap.append(pin);
    }
    const time = document.createElement('div'); time.className = 'chat-time';
    time.textContent = c.last ? fmtClock(c.last.ts) : '';
    top.append(nameWrap, time);
    const bot = document.createElement('div'); bot.className = 'chat-bottom';
    const prev = document.createElement('div'); prev.className = 'chat-preview';
    prev.innerHTML = (c.typing && c.typing.length)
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

// ---------------- БОТ «ВОЛНА ПРЕМИУМ» ----------------

// адрес возврата OAuth: корень сайта, без index.html и query
function daRedirectUri(){
  let p = location.pathname.replace(/index\.html?$/i, '');
  if(!p.endsWith('/')) p += '/';
  return location.origin + p;
}

// ссылка авторизации DonationAlerts
function daAuthorizeUrl(clientId){
  return 'https://www.donationalerts.com/oauth/authorize?client_id=' + encodeURIComponent(clientId)
    + '&redirect_uri=' + encodeURIComponent(daRedirectUri())
    + '&response_type=code&scope=' + encodeURIComponent('oauth-user-show oauth-donation-index')
    + '&state=da';
}

// разбор вставленной ссылки возврата: достаём code и redirect_uri
function parseDaCode(raw){
  const s = String(raw || '').trim();
  if(!s) return null;
  if(s.indexOf('http') !== 0){
    return /^[A-Za-z0-9._~-]{8,}$/.test(s) ? { code: s, redirect: daRedirectUri() } : null;
  }
  try{
    const u = new URL(s);
    const code = u.searchParams.get('code');
    if(!code) return null;
    let p = u.pathname.replace(/index\.html?$/i, '');
    if(!p.endsWith('/')) p += '/';
    return { code: code, redirect: u.origin + p };
  }catch(e){ return null; }
}

// код возврата DonationAlerts запоминаем сразу: если пользователь ещё не вошёл,
// подключение завершится после входа, а не потеряется
(function rememberDaCode(){
  try{
    const q = new URLSearchParams(location.search);
    if(q.get('code') && q.get('state') === 'da'){
      sessionStorage.setItem('volna.da.code', q.get('code'));
    }
  }catch(e){}
})();

async function maybeHandleDaCallback(){
  const q = new URLSearchParams(location.search);
  const err = q.get('error');
  if(err){
    toast('DonationAlerts: доступ не выдан (' + err + ')');
    try{ history.replaceState(null, '', location.pathname); }catch(e){}
    return;
  }
  let code = q.get('code');
  if(!code){
    try{ code = sessionStorage.getItem('volna.da.code'); }catch(e){}
  }
  if(!code) return;
  if(q.get('state') && q.get('state') !== 'da') return;
  const redirect = daRedirectUri();
  try{
    await api('/api/bot/premium/da-connect', { method: 'POST', body: { code: code, redirect_uri: redirect } });
    toast('DonationAlerts подключён — оплата будет подтверждаться сама');
    try{ sessionStorage.removeItem('volna.da.code'); }catch(e){}
    try{ history.replaceState(null, '', location.pathname); }catch(e){}
  }catch(e){
    toast('DonationAlerts: ' + e.message);
  }
  openPremiumBot();
}

function botEntryVisible(q){
  if(archiveViewOn()) return false;
  if(!q) return true;
  return 'волна премиум бот подписка vip'.indexOf(q) >= 0;
}

function botListItem(){
  const it = document.createElement('div');
  it.className = 'chat-item bot-item' + (botMode ? ' active' : '');
  it.dataset.bot = 'premium';
  const av = document.createElement('div');
  av.className = 'avatar bot-avatar';
  av.textContent = '★';
  const body = document.createElement('div'); body.className = 'chat-body';
  const top = document.createElement('div'); top.className = 'chat-top';
  const nameWrap = document.createElement('div'); nameWrap.className = 'chat-name-wrap';
  const name = document.createElement('div'); name.className = 'chat-name'; name.textContent = 'Волна Премиум';
  nameWrap.append(name);
  const oc = document.createElement('span'); oc.className = 'official-ic';
  oc.title = 'Официальный бот';
  oc.innerHTML = officialHTML(13);
  nameWrap.append(oc);
  const time = document.createElement('div'); time.className = 'chat-time'; time.textContent = 'бот';
  top.append(nameWrap, time);
  const bot = document.createElement('div'); bot.className = 'chat-bottom';
  const prev = document.createElement('div'); prev.className = 'chat-preview';
  prev.textContent = 'Подписка и оплата премиума';
  bot.append(prev);
  body.append(top, bot);
  it.append(av, body);
  return it;
}

function botBubble(text, own){
  const row = document.createElement('div');
  row.className = 'msg-row bot-msg' + (own ? ' own' : '');
  const col = document.createElement('div');
  col.className = 'msg-col';
  const b = document.createElement('div');
  b.className = 'bubble';
  const t = document.createElement('span');
  t.className = 'bubble-text';
  t.textContent = text;
  b.append(t);
  col.append(b);
  row.append(col);
  return row;
}

function isAdminMe(){
  const b = String((me && me.badges) || '');
  return b.indexOf('owner') >= 0 || b.indexOf('verified') >= 0;
}

async function openPremiumBot(){
  botMode = true;
  current = { id: 'premium-bot', title: 'Волна Премиум', type: 'bot', color: '#2293ec', about: 'оплата премиума' };
  closeMsgMenu();
  toggleChatUI(true);
  updateHeader();
  const composer = document.querySelector('.composer');
  if(composer) composer.classList.add('hidden');
  const lock = $('#composer-lock');
  if(lock) lock.classList.add('hidden');
  renderPremiumBot(null, 'Загружаю тарифы…');
  try{
    const d = await api('/api/bot/premium');
    renderPremiumBot(d);
    startBotPolling();
  }catch(e){
    renderPremiumBot(null, 'Бот доступен в облачной версии. ' + e.message);
  }
  renderChats();
}

function renderPremiumBot(d, note){
  const box = $('#messages');
  if(!box) return;
  box.innerHTML = '';
  box.classList.add('bot-screen');

  box.append(botBubble('Привет! Это официальный бот «Волны». Здесь можно оформить премиум: большие файлы, без лимита на истории, значок VIP.'));
  if(d && d.premium){
    const until = d.premium_until ? new Date(d.premium_until).toLocaleDateString('ru-RU') : '';
    box.append(botBubble('Ваш премиум активен' + (until ? ' до ' + until : '') + '. Спасибо за поддержку!'));
  }
  if(note) box.append(botBubble(note));
  if(!d) return;

  const plans = document.createElement('div');
  plans.className = 'bot-plans';
  d.plans.forEach(p => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'bot-plan';
    b.innerHTML = '<b></b><span></span>';
    b.querySelector('b').textContent = p.title;
    b.querySelector('span').textContent = p.amount + ' ₽';
    b.onclick = () => createPremiumOrder(p);
    plans.append(b);
  });
  box.append(plans);

  if(d.orders && d.orders.length){
    const title = document.createElement('div');
    title.className = 'bot-section';
    title.textContent = 'Мои заказы';
    box.append(title);
    d.orders.forEach(o => {
      const st = o.status === 'paid'
        ? ('оплачен' + (o.paid_via ? ' · ' + (o.paid_via === 'donationalerts' ? 'DonationAlerts' : 'ЮMoney') : ''))
        : (o.status === 'review' ? 'проверяется' : 'ожидает оплаты');
      box.append(botBubble('Заказ #' + o.id + ' · ' + o.amount + ' ₽ · ' + st));
      if(o.status === 'pending'){
        const payWrap = document.createElement('div');
        payWrap.className = 'bot-pay';
        if(d.pay && d.pay.yoomoney){
          const b = document.createElement('a');
          b.className = 'primary bot-pay-btn';
          b.href = yoomoneyPayUrl(d.pay.yoomoney, o.amount, o.id);
          b.target = '_blank';
          b.rel = 'noopener';
          b.textContent = 'Оплатить ЮMoney · ' + o.amount + ' ₽';
          payWrap.append(b);
        }
        if(d.pay && d.pay.donationalerts){
          const b = document.createElement('a');
          b.className = 'ghost-btn bot-pay-btn';
          b.href = d.pay.donationalerts;
          b.target = '_blank';
          b.rel = 'noopener';
          b.textContent = 'DonationAlerts';
          b.onclick = () => toast('В сообщении доната укажите #' + o.id);
          payWrap.append(b);
        }
        if(payWrap.children.length){
          const hint = document.createElement('div');
          hint.className = 'bot-hint';
          hint.textContent = 'Сумма доната — ровно ' + o.amount + ' ₽, в сообщении укажите #' + o.id
            + '. Меньше суммы заказ не подтвердится.';
          payWrap.append(hint);
          box.append(payWrap);
        }
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'primary bot-paid';
        btn.textContent = 'Я оплатил заказ #' + o.id;
        btn.onclick = () => markPremiumPaid(o.id);
        box.append(btn);
      }
    });
  }

  if(isAdminMe()){
    const wrap = document.createElement('div');
    wrap.className = 'bot-admin';
    const h = document.createElement('div');
    h.className = 'bot-section';
    h.textContent = 'Реквизиты приёма оплаты';
    wrap.append(h);

    const help = document.createElement('div');
    help.className = 'bot-hint';
    help.textContent = 'Ключи DonationAlerts: откройте страницу приложений, создайте приложение. Redirect URI — '
      + daRedirectUri() + ', scopes — oauth-user-show и oauth-donation-index. Затем вставьте Client ID и Client Secret ниже.';
    const openApps = document.createElement('a');
    openApps.className = 'ghost-btn bot-pay-btn';
    openApps.href = 'https://www.donationalerts.com/application/clients';
    openApps.target = '_blank';
    openApps.rel = 'noopener';
    openApps.textContent = 'Открыть приложения DonationAlerts';
    wrap.append(help, openApps);

    const wIn = document.createElement('input');
    wIn.className = 'modal-input bot-pay-input';
    wIn.placeholder = 'Номер кошелька ЮMoney (41001…)';
    wIn.value = (d.pay && d.pay.yoomoney) || '';
    const dIn = document.createElement('input');
    dIn.className = 'modal-input bot-pay-input';
    dIn.placeholder = 'Ссылка DonationAlerts';
    dIn.value = (d.pay && d.pay.donationalerts) || '';

    const ymTok = document.createElement('input');
    ymTok.className = 'modal-input bot-pay-input';
    ymTok.type = 'password';
    ymTok.autocomplete = 'off';
    ymTok.placeholder = (d.tokens && d.tokens.yoomoney ? 'Токен ЮMoney задан — можно заменить' : 'Токен ЮMoney (OAuth) для авто-проверки');
    const daTok = document.createElement('input');
    daTok.className = 'modal-input bot-pay-input';
    daTok.type = 'password';
    daTok.autocomplete = 'off';
    daTok.placeholder = (d.tokens && d.tokens.donationalerts ? 'Токен DonationAlerts задан — можно заменить' : 'Токен DonationAlerts (OAuth)');

    const daId = document.createElement('input');
    daId.className = 'modal-input bot-pay-input';
    daId.placeholder = (d.da && d.da.client_id)
      ? 'DonationAlerts client_id — уже сохранён (' + d.da.client_id + ')'
      : 'DonationAlerts client_id';
    const daSecret = document.createElement('input');
    daSecret.className = 'modal-input bot-pay-input';
    daSecret.type = 'password';
    daSecret.autocomplete = 'off';
    daSecret.placeholder = (d.da && d.da.has_app)
      ? 'client_secret сохранён — можно заменить'
      : 'DonationAlerts client_secret';

    const daConnect = document.createElement('button');
    daConnect.type = 'button';
    daConnect.className = 'primary bot-confirm';
    daConnect.textContent = 'Подключить DonationAlerts';
    daConnect.onclick = async () => {
      let id = daId.value.trim();
      const sec = daSecret.value.trim();
      const hasApp = !!(d.da && d.da.has_app);
      try{
        if(id && sec){
          await api('/api/bot/premium/settings', { method: 'POST', body: { da_client_id: id, da_client_secret: sec } });
        } else if(!hasApp){
          toast('Укажите client_id и client_secret');
          return;
        } else {
          id = (d.da && d.da.client_id) || '';
        }
        if(!id){ toast('Не найден client_id приложения'); return; }
        location.href = daAuthorizeUrl(id);
      }catch(e){ toast(e.message); }
    };

    const daCopy = document.createElement('button');
    daCopy.type = 'button';
    daCopy.className = 'ghost-btn bot-pay-btn';
    daCopy.textContent = 'Скопировать ссылку авторизации';
    daCopy.onclick = async () => {
      let id = daId.value.trim();
      const sec = daSecret.value.trim();
      const hasApp = !!(d.da && d.da.has_app);
      try{
        if(id && sec){
          await api('/api/bot/premium/settings', { method: 'POST', body: { da_client_id: id, da_client_secret: sec } });
        } else if(hasApp){
          id = (d.da && d.da.client_id) || '';
        }
        if(!id){ toast('Укажите client_id и client_secret'); return; }
        const url = daAuthorizeUrl(id);
        const done = navigator.clipboard && navigator.clipboard.writeText
          ? await navigator.clipboard.writeText(url).then(() => true).catch(() => false)
          : false;
        toast(done ? 'Ссылка скопирована — откройте её в браузере' : 'Скопируйте вручную: ' + url);
      }catch(e){ toast(e.message); }
    };

    const daCodeIn = document.createElement('input');
    daCodeIn.className = 'modal-input bot-pay-input';
    daCodeIn.placeholder = 'Вставьте адрес из строки браузера после «Разрешить»';
    const daFinish = document.createElement('button');
    daFinish.type = 'button';
    daFinish.className = 'ghost-btn bot-pay-btn';
    daFinish.textContent = 'Завершить подключение по ссылке';
    daFinish.onclick = async () => {
      const parsed = parseDaCode(daCodeIn.value);
      if(!parsed){ toast('Не вижу код в ссылке — скопируйте адрес целиком'); return; }
      try{
        await api('/api/bot/premium/da-connect', { method: 'POST', body: { code: parsed.code, redirect_uri: parsed.redirect } });
        toast('DonationAlerts подключён — оплата будет подтверждаться сама');
        openPremiumBot();
      }catch(e){ toast('DonationAlerts: ' + e.message); }
    };


    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'primary bot-confirm';
    save.textContent = 'Сохранить реквизиты и токены';
    save.onclick = async () => {
      try{
        const body = { yoomoney: wIn.value.trim(), donationalerts: dIn.value.trim() };
        if(ymTok.value.trim()) body.ym_token = ymTok.value.trim();
        if(daTok.value.trim()) body.da_token = daTok.value.trim();
        if(daId.value.trim() && daSecret.value.trim()){
          body.da_client_id = daId.value.trim();
          body.da_client_secret = daSecret.value.trim();
        }
        await api('/api/bot/premium/settings', { method: 'POST', body: body });
        toast('Сохранено');
        openPremiumBot();
      }catch(e){ toast(e.message); }
    };
    const status = document.createElement('div');
    status.className = 'bot-hint';
    const daExp = d.da && d.da.expires_at ? new Date(d.da.expires_at).toLocaleString('ru-RU') : '';
    status.textContent = 'Авто-проверка: ЮMoney — ' + (d.tokens && d.tokens.yoomoney ? 'включена' : 'нет токена')
      + '; DonationAlerts — ' + (d.da && d.da.has_token ? ('подключён' + (daExp ? ', токен до ' + daExp : '')) : 'не подключён');
    wrap.append(wIn, ymTok, dIn, daTok, daId, daSecret, daConnect, daCopy, daCodeIn, daFinish, save, status);

    const h2 = document.createElement('div');
    h2.className = 'bot-section';
    h2.textContent = 'Заявки пользователей (админ)';
    wrap.append(h2);
    const list = document.createElement('div');
    wrap.append(list);
    box.append(wrap);
    api('/api/bot/premium/admin/orders').then(r => {
      list.innerHTML = '';
      if(!r.orders || !r.orders.length){ list.append(botBubble('Заявок пока нет.')); return; }
      r.orders.forEach(o => {
        const row = document.createElement('div');
        row.className = 'bot-order-row';
        const info = document.createElement('div');
        info.className = 'bot-order-info';
        info.textContent = '#' + o.id + ' · @' + (o.username || '') + ' · ' + o.amount + ' ₽ · ' + o.status;
        row.append(info);
        if(o.status !== 'paid'){
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'primary bot-confirm';
          b.textContent = 'Подтвердить';
          b.onclick = () => confirmPremiumOrder(o.id, o.amount);
          row.append(b);
        }
        list.append(row);
      });
    }).catch(() => {});
  }
}

function yoomoneyPayUrl(wallet, amount, orderId){
  const params = new URLSearchParams({
    receiver: String(wallet).trim(),
    'quickpay-form': 'button',
    targets: 'Волна Премиум — заказ #' + orderId,
    paymentType: 'AC',
    sum: Number(amount) + '.00',
    label: String(orderId),
    successURL: location.origin + location.pathname
  });
  return 'https://yoomoney.ru/quickpay/confirm.xml?' + params.toString();
}

let botTimer = null;
let botPaidSeen = -1;
function startBotPolling(){
  stopBotPolling();
  botTimer = setInterval(async () => {
    if(!botMode) { stopBotPolling(); return; }
    if(!current || current.id !== 'premium-bot') return;
    try{
      const d = await api('/api/bot/premium');
      const paidCount = (d.orders || []).filter(o => o.status === 'paid').length;
      if(botPaidSeen >= 0 && paidCount > botPaidSeen) toast('Оплата подтверждена — премиум активирован');
      botPaidSeen = paidCount;
      const hasOpen = (d.orders || []).some(o => o.status !== 'paid');
      renderPremiumBot(d);
      if(!hasOpen) stopBotPolling();
    }catch(e){}
  }, 5000);
}
function stopBotPolling(){
  if(botTimer){ clearInterval(botTimer); botTimer = null; }
}

async function createPremiumOrder(plan){
  try{
    const r = await api('/api/bot/premium/order', { method: 'POST', body: { plan: plan.code } });
    const o = r.order;
    renderPremiumBot(null, 'Заказ #' + o.id + ' на ' + o.amount + ' ₽ создан. Переведите сумму администратору и нажмите «Я оплатил».');
    openPremiumBot();
    toast('Заказ #' + o.id + ' создан');
  }catch(e){ toast(e.message); }
}

async function markPremiumPaid(orderId){
  try{
    await api('/api/bot/premium/paid', { method: 'POST', body: { order_id: orderId } });
    toast('Проверяем оплату автоматически — обычно до минуты');
    openPremiumBot();
  }catch(e){ toast(e.message); }
}

async function confirmPremiumOrder(orderId, expected){
  const raw = window.prompt('Сколько денег пришло по заказу #' + orderId + '? (тариф ' + (expected || 0) + ' ₽)', String(expected || ''));
  if(raw === null) return;
  const amount = parseInt(String(raw).replace(/[^0-9]/g, ''), 10);
  if(!amount){ toast('Введите сумму'); return; }
  if(expected && amount < expected){ toast('Сумма меньше тарифа — подтверждение отклонено'); return; }
  try{
    const r = await api('/api/bot/premium/admin/confirm', { method: 'POST', body: { order_id: orderId, amount: amount } });
    toast('Премиум выдан' + (r.until ? ' до ' + new Date(r.until).toLocaleDateString('ru-RU') : ''));
    openPremiumBot();
  }catch(e){ toast(e.message); }
}

// один обработчик на весь список: перерисовка больше не «съедает» клики
$('#chat-list').addEventListener('click', e => {
  const it = e.target.closest('.chat-item');
  if(!it) return;
  if(it.dataset.bot){ openPremiumBot(); return; }
  if(!it.dataset.chat) return;
  const c = chats.find(x => String(x.id) === String(it.dataset.chat));
  if(c) openChat(c.id);
});
// открываем чат только по клику: pointerdown ломал прокрутку списка пальцем

// ---------------- сообщения ----------------

function toggleChatUI(show){
  $('#empty').classList.toggle('hidden', show);
  $('#chat').classList.toggle('hidden', !show);
  $('#app').classList.toggle('mobile-chat', show && window.innerWidth <= 780);
  fixMobileLayout(show);
}

// подстраховка для старых WebView (Android): media-запросы могут не применяться,
// поэтому позиционирование мобильного экрана чата задаём и из JS
function fixMobileLayout(show){
  if(window.innerWidth > 780) return;
  const m = document.querySelector('.main');
  if(!m) return;
  const force = show ? 'absolute' : '';
  if(force === 'absolute'){
    m.style.position = 'absolute';
    m.style.left = '0';
    m.style.top = '0';
    m.style.width = '100%';
    m.style.height = '100%';
    m.style.transform = 'translateX(0)';
  } else {
    m.style.position = '';
    m.style.left = '';
    m.style.top = '';
    m.style.width = '';
    m.style.height = '';
    m.style.transform = '';
  }
}

function plural(n, forms){
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if(a > 10 && a < 20) return forms[2];
  if(b > 1 && b < 5) return forms[1];
  if(b === 1) return forms[0];
  return forms[2];
}

function updateHeader(){
  if(!current) return;
  const av = $('#chat-avatar');
  setAvatar(av, current.color, current.title, current.avatar, current.avatar_url);
  const chPlain = current.type === 'channel' && !current.avatar_url && !current.avatar;
  av.classList.toggle('channel-av', chPlain);
  if(chPlain) av.textContent = '#';
  av.classList.toggle('online', current.type === 'dm' && !!current.peer_online);
  $('#chat-title').textContent = current.title;
  applyBadges($('#chat-badge'), current.peer_badges);
  const ver = $('#chat-verified');
  if(ver){
    const isVerified = current.type === 'channel' && !!current.verified;
    ver.classList.toggle('hidden', !isVerified);
    if(isVerified){ ver.innerHTML = verifiedHTML(16); ver.title = 'Подтверждённый канал'; }
  }
  const off = $('#chat-official');
  if(off){
    const isOff = current.type === 'channel' && current.is_official;
    off.classList.toggle('hidden', !isOff);
    if(isOff) off.innerHTML = officialHTML(16);
  }

  let sub = '';
  if(current.typing && current.typing.length){
    sub = current.typing.join(', ') + ' печатает…';
  } else if(current.type === 'dm'){
    if(current.peer_status) sub = current.peer_status;
    else if(current.peer_hide_online) sub = 'скрывает активность';
    else if(current.peer_online) sub = 'в сети';
    else sub = fmtLastSeen(current.peer_last_seen) || '';
  } else if(current.type === 'channel'){
    sub = current.members + ' ' + plural(current.members, ['подписчик', 'подписчика', 'подписчиков']) + (current.about ? ' · ' + current.about : '');
  } else if(current.type === 'bot'){
    sub = 'официальный бот · оплата премиума';
  } else {
    sub = current.members + ' ' + plural(current.members, ['участник', 'участника', 'участников']);
  }
  if((current.type === 'group' || current.type === 'channel') && roleLabel(current.role)){
    sub += ' · ' + roleLabel(current.role);
  }
  if(current.ttl_hours > 0){
    sub += (sub ? ' · ' : '') + '⏱ сообщения исчезают через ' +
      (current.ttl_hours >= 168 ? Math.round(current.ttl_hours / 24) + ' дн.' : current.ttl_hours + ' ч');
  }
  const el = $('#chat-sub');
  el.textContent = sub;
  el.classList.toggle('online', current.type === 'dm' && !!current.peer_online);
  updateComposerState();
  updatePinnedBar();
}

function updatePinnedBar(){
  const bar = $('#pinned-bar');
  if(!bar) return;
  const p = current && current.pinned;
  if(!p || p.deleted){
    bar.classList.add('hidden');
    return;
  }
  bar.classList.remove('hidden');
  const txt = $('#pinned-text');
  if(txt) txt.textContent = previewText(p);
  bar.dataset.mid = p.id;
}

function roleLabel(role){
  if(role === 'owner') return 'вы владелец';
  if(role === 'admin') return 'вы админ';
  return '';
}

function canPostHere(){
  if(!current) return false;
  if(current.type !== 'channel') return true;
  return current.role === 'owner' || current.role === 'admin';
}

function updateComposerState(){
  const lock = document.querySelector('#composer-lock');
  const comp = document.querySelector('.composer');
  if(!lock || !comp || !current) return;
  const locked = !canPostHere();
  lock.classList.toggle('hidden', !locked);
  comp.classList.toggle('hidden', locked);
}

function buildMessage(m, prevMsg){
  const own = m.user_id === me.id;
  const row = document.createElement('div');
  row.className = 'msg-row' + (own ? ' own' : '');
  const col = document.createElement('div');
  col.className = 'msg-col';

  let isGroupHeader = false;
  if(!own && (current.type === 'group' || current.type === 'channel')){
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
    if(m.author_badges){
      const ab = document.createElement('span'); ab.className = 'badges';
      applyBadges(ab, m.author_badges); a.append(' ', ab);
    }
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
  } else if(m.kind === 'sticker'){
    bubble.className = 'bubble sticker-bubble';
    if(fwd) bubble.append(fwd);
    if(m.media){
      const img = document.createElement('img');
      img.className = 'sticker-img';
      img.src = m.media;
      img.alt = 'Стикер';
      img.loading = 'lazy';
      bubble.append(img);
    } else {
      const st = document.createElement('span');
      st.className = 'sticker';
      st.textContent = m.text || '⭐';
      st.title = 'Стикер';
      bubble.append(st);
    }
    bubble.append(stamp(m, own));
  } else if(m.kind === 'poll'){
    bubble.className = 'bubble poll-bubble';
    if(fwd) bubble.append(fwd);
    pollBubble(m, bubble);
    bubble.append(stamp(m, own));
  } else if(m.kind === 'text'){
    bubble.className = 'bubble';
    if(fwd) bubble.append(fwd);
    const t = document.createElement('span');
    if(m.text){
      const html = formatRich(m.text);
      if(/<[a-z]/.test(html)) t.innerHTML = html; else t.textContent = m.text;
    }
    bubble.append(t);
    bubble.append(stamp(m, own));
  } else if(m.kind === 'video_note'){
    bubble.className = 'bubble media note-bubble';
    bubble.append(noteEl(m));
  } else if(isVoice(m)){
    bubble.className = 'bubble media voice-bubble';
    if(fwd) bubble.append(fwd);
    bubble.append(voiceEl(m));
    bubble.append(stamp(m, own));
  } else if(m.kind === 'video'){
    bubble.className = 'bubble media video-bubble';
    if(fwd) bubble.append(fwd);
    const vid = document.createElement('video');
    vid.className = 'video';
    if(!shouldLoadMedia()){
      vid.style.background = 'var(--panel2)';
      vid.style.display = 'flex';
      vid.style.alignItems = 'center';
      vid.style.justifyContent = 'center';
      const dl = document.createElement('div');
      dl.className = 'media-lazy';
      dl.textContent = '▶ Загрузить видео';
      vid.append(dl);
      bubble.append(vid);
      vid.addEventListener('click', () => {
        vid.innerHTML = '';
        vid.src = m.media;
        vid.preload = 'metadata';
        vid.playsInline = true;
        vid.addEventListener('click', e => { e.stopPropagation(); openVideo(m.media); });
      });
    } else {
      vid.src = m.media;
      vid.preload = 'metadata';
      vid.playsInline = true;
      vid.addEventListener('click', e => { e.stopPropagation(); openVideo(m.media); });
    }
    bubble.append(vid);
    bubble.append(stamp(m, own));
  } else if(m.kind === 'photo'){
    bubble.className = 'bubble media';
    if(fwd) bubble.append(fwd);
    const img = document.createElement('img');
    img.className = 'photo';
    img.loading = 'lazy';
    img.decoding = 'async';
    if(!shouldLoadMedia()){
      img.style.background = 'var(--panel2)';
      img.style.minHeight = '120px';
      img.style.display = 'flex';
      img.style.alignItems = 'center';
      img.style.justifyContent = 'center';
      const dl = document.createElement('div');
      dl.className = 'media-lazy';
      dl.textContent = 'Загрузить фото';
      img.append(dl);
      img.addEventListener('click', () => {
        img.innerHTML = '';
        img.style.minHeight = '';
        img.src = m.media;
        img.addEventListener('click', () => openImage(m.media));
      });
    } else {
      img.src = m.media;
      img.addEventListener('click', () => openImage(m.media));
    }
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

  if(m.reply_to_id){
    const list = messages[m.chat_id] || [];
    const src = list.find(x => String(x.id) === String(m.reply_to_id));
    const q = document.createElement('div');
    q.className = 'reply-quote';
    const qa = document.createElement('div'); qa.className = 'rq-author';
    qa.textContent = src ? (src.user_id === me.id ? 'Вы' : (src.author || '')) : 'Сообщение';
    const qt = document.createElement('div'); qt.className = 'rq-text';
    qt.textContent = src ? (src.text || 'Вложение').slice(0, 120) : 'Нажмите, чтобы найти';
    q.append(qa, qt);
    q.addEventListener('click', e => {
      e.stopPropagation();
      const el = document.querySelector('#messages [data-mid="' + m.reply_to_id + '"]');
      if(el){ el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('msg-flash'); setTimeout(() => el.classList.remove('msg-flash'), 1400); }
    });
    bubble.prepend(q);
  }
  col.append(bubble);
  attachLove(bubble, m);
  attachSwipeReply(bubble, m);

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

  if(m.media && !m.deleted){
    const ext = (m.media.split(".").pop() || "bin").slice(0, 6);
    const nm = (m.kind === "photo" ? "photo" : m.kind === "video" ? "video" : "file") + "." + ext;
    addDownload(bubble, m.media, nm);
  }
  row.append(col);
  return row;
}

function pollBubble(m, bubble){
  const p = m.poll || { options: [], total: 0, voted: false };
  const q = document.createElement('div');
  q.className = 'poll-q';
  q.textContent = p.question || m.text || 'Опрос';
  bubble.append(q);

  const total = Math.max(1, p.total || 0);
  (p.options || []).forEach(o => {
    const el = document.createElement('div');
    el.className = 'poll-opt' + (o.mine ? ' mine' : '');
    const fill = document.createElement('div');
    fill.className = 'fill';
    fill.style.width = Math.round((o.votes || 0) / total * 100) + '%';
    const txt = document.createElement('span');
    txt.className = 'pt';
    txt.textContent = o.text;
    const val = document.createElement('span');
    val.className = 'pv';
    val.textContent = o.votes
      ? o.votes + ' · ' + Math.round(o.votes / total * 100) + '%'
      : '0';
    el.append(fill, txt, val);
    el.addEventListener('click', e => {
      e.stopPropagation();
      votePoll(m, o.id);
    });
    bubble.append(el);
  });

  const foot = document.createElement('div');
  foot.className = 'poll-total';
  const voted = p.voted ? '✓ голос учтён · ' : '';
  foot.textContent = voted + (p.total || 0) + ' ' + plural(p.total || 0, ['голос', 'голоса', 'голосов']) +
    (p.multiple ? ' · можно выбрать несколько' : '');
  bubble.append(foot);
}

async function votePoll(m, optionId){
  if(!m || !optionId) return;
  try{
    await api('/api/poll/vote', { method: 'POST', body: { message_id: m.id, option_id: optionId } });
    const st = await api('/api/poll/state?chat_id=' + encodeURIComponent(m.chat_id) + '&message_id=' + encodeURIComponent(m.id));
    m.poll = st.poll;
    renderPreserve();
  }catch(e){ toast(e.message); }
}

function stamp(m, own){  const s = document.createElement('span');
  s.className = 'stamp';
  s.textContent = fmtClock(m.ts);
  if(m.pending){
    // сообщение ещё летит на сервер
    const clock = document.createElement('span');
    clock.className = 'pending-mark';
    clock.textContent = '🕓';
    s.prepend(clock);
    return s;
  }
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

  let dragging = false, dragMoved = false, wasPlaying = false, sx = 0, sy = 0;

  const seekTo = clientX => {
    const r = wrap.getBoundingClientRect();
    const k = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    const d = v.duration || m.duration || 0;
    if(!d) return;
    try{ v.currentTime = k * d; }catch(e){}
    const p = k;
    c.style.strokeDashoffset = C * (1 - p);
    durEl.textContent = fmtDur(k * d);
  };

  wrap.addEventListener('pointerdown', e => {
    dragging = true;
    dragMoved = false;
    sx = e.clientX; sy = e.clientY;
    wasPlaying = !v.paused;
    try{ wrap.setPointerCapture(e.pointerId); }catch(err){}
  });

  wrap.addEventListener('pointermove', e => {
    if(!dragging) return;
    if(!dragMoved && (Math.abs(e.clientX - sx) > 6 || Math.abs(e.clientY - sy) > 6)) dragMoved = true;
    if(dragMoved){ e.preventDefault(); seekTo(e.clientX); }
  });

  wrap.addEventListener('pointerup', async e => {
    if(!dragging) return;
    dragging = false;
    try{ wrap.releasePointerCapture(e.pointerId); }catch(err){}
    if(dragMoved){
      if(wasPlaying){ try{ await v.play(); }catch(err){} }
      return;
    }
    // короткое нажатие — пауза или воспроизведение
    document.querySelectorAll('.note video').forEach(o => { if(o !== v) o.pause(); });
    if(v.paused){ try{ await v.play(); }catch(err){ toast('Не удалось воспроизвести'); } }
    else v.pause();
  });

  wrap.addEventListener('pointercancel', () => { dragging = false; });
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

function isVoice(m){
  return !!m && (m.kind === 'voice' || (m.kind === 'file' && m.text === 'voice'));
}

function voiceEl(m){
  const wrap = document.createElement('div');
  wrap.className = 'voice';

  const btn = document.createElement('button');
  btn.className = 'voice-play';
  btn.type = 'button';
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';

  const mid = document.createElement('div');
  mid.className = 'voice-mid';
  const bar = document.createElement('div');
  bar.className = 'voice-bar';
  const fill = document.createElement('div');
  fill.className = 'voice-fill';
  bar.append(fill);
  const dur = document.createElement('div');
  dur.className = 'voice-dur';
  dur.textContent = fmtDur(m.duration || 0);
  mid.append(bar, dur);

  const audio = document.createElement('audio');
  audio.preload = 'metadata';
  audio.src = m.media;

  wrap.append(btn, mid, audio);
  audio.style.display = 'none';

  const setPlay = on => {
    btn.innerHTML = on
      ? '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M8 5v14l11-7z" fill="currentColor"/></svg>';
    wrap.classList.toggle('playing', on);
  };

  btn.addEventListener('click', async e => {
    e.stopPropagation();
    document.querySelectorAll('.voice audio').forEach(o => { if(o !== audio) o.pause(); });
    if(audio.paused){
      try{ await audio.play(); }catch(err){ toast('Не удалось воспроизвести'); }
    } else {
      audio.pause();
    }
  });

  audio.addEventListener('play', () => setPlay(true));
  audio.addEventListener('pause', () => setPlay(false));
  const tick = () => {
    const d = audio.duration || m.duration || 1;
    const p = Math.min(1, (audio.currentTime || 0) / d);
    fill.style.width = (p * 100) + '%';
    dur.textContent = fmtDur(audio.currentTime ? Math.round(audio.currentTime) : (m.duration || 0));
  };
  audio.addEventListener('timeupdate', tick);
  audio.addEventListener('loadedmetadata', tick);
  audio.addEventListener('ended', () => { setPlay(false); fill.style.width = '0%'; dur.textContent = fmtDur(m.duration || 0); });

  bar.addEventListener('click', e => {
    e.stopPropagation();
    const d = audio.duration || m.duration || 0;
    if(!d) return;
    const r = bar.getBoundingClientRect();
    const pos = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    try{ audio.currentTime = pos * d; tick(); }catch(err){}
  });

  return wrap;
}

let downCount = 0;
const moreChats = {};
let loadingOlder = false;

async function loadOlder(){
  if(!current || loadingOlder || !moreChats[current.id]) return;
  const cid = current.id;
  const list = messages[cid] || [];
  if(!list.length || String(list[0].id).indexOf('tmp-') === 0) return;
  loadingOlder = true;
  const el = $('#messages');
  const prevH = el ? el.scrollHeight : 0;
  const prevTop = el ? el.scrollTop : 0;
  try{
    const d = await api('/api/messages?chat_id=' + encodeURIComponent(cid) + '&before_id=' + list[0].id);
    const page = d.messages || [];
    moreChats[cid] = page.length >= 60;
    if(page.length){
      messages[cid] = page.concat(list);
      if(current && String(current.id) === String(cid)){
        renderMessages(true);
        if(el) el.scrollTop = prevTop + (el.scrollHeight - prevH);
      }
    }
  }catch(e){
    moreChats[cid] = true;
  }finally{
    loadingOlder = false;
  }
}

function updateDownButton(){
  const el = $('#messages');
  const btn = $('#btn-down');
  if(!el || !btn) return;
  const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
  const show = dist > 240;
  btn.classList.toggle('hidden', !show);
  const cnt = $('#down-count');
  if(cnt) cnt.textContent = downCount > 0 ? String(downCount) : '';
  btn.classList.toggle('has-count', downCount > 0);
}

function scrollBottom(){  const el = $('#messages');
  el.scrollTop = el.scrollHeight;
}
function nearBottom(){
  const el = $('#messages');
  return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

function renderMessages(keepBottom){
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
  if(!keepBottom) scrollBottom();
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

function receiveMessages(list, silent){
  if(current && !nearBottom()){
    const here = list.filter(m => String(m.chat_id) === String(current.id) && m.user_id !== me.id);
    if(here.length){
      downCount += here.length;
      setTimeout(updateDownButton, 0);
    }
  }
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
  if(!silent) notifyFresh(fresh);
}

function desktopNotifyReady(){
  return typeof Notification !== 'undefined'
    && window.isSecureContext
    && !(window.__volnaNotify && window.__volnaNotify.notify);
}

function initDesktopNotify(){
  if(!desktopNotifyReady()) return;
  if(Notification.permission !== 'default') return;
  const ask = () => {
    try{ Notification.requestPermission(); }catch(e){}
    document.removeEventListener('click', ask);
  };
  document.addEventListener('click', ask, { once: true });
}

function notifyText(m){
  if(m.kind === 'text') return m.text || '';
  if(isVoice(m)) return '🎤 Голосовое сообщение';
  if(m.kind === 'photo') return '📷 Фото';
  if(m.kind === 'video_note') return '🎬 Видеосообщение';
  return '📎 Вложение';
}

function notifyFresh(list){
  const n = window.__volnaNotify;
  const nativeApp = !!(n && n.isForeground);
  const hidden = nativeApp
    ? !n.isForeground()
    : (document.hidden || document.visibilityState === 'hidden');
  if(nativeApp && !hidden) return;
  const external = list.filter(m =>
    m.user_id !== me.id && !isMuted(m.chat_id)
    && (nativeApp || hidden || !current || String(m.chat_id) !== String(current.id)));
  if(!external.length) return;

  const nativeNotify = !!(n && (n.notifyChat || n.notify) && !window.__volnaNativePoller);
  if(!nativeNotify) beep();

  const groups = new Map();
  for(const m of external){
    const key = String(m.chat_id);
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(m);
  }

  for(const entry of groups){
    const chatId = entry[0];
    const msgs = entry[1];
    const last = msgs[msgs.length - 1];
    const chatTitle = (chats.find(c => String(c.id) === chatId) || {}).title || 'Волна';
    const body = (last.author ? last.author + ': ' : '') + notifyText(last);

    try{
      if(!window.__volnaNativePoller){
        if(n && n.notifyChat){ n.notifyChat(chatTitle, body, chatId); continue; }
        if(n && n.notify){ n.notify(chatTitle, body); continue; }
      }
    }catch(e){}

    try{
      if(desktopNotifyReady() && Notification.permission === 'granted'){
        const ntf = new Notification(chatTitle, {
          body: body,
          icon: 'icon-192.png',
          tag: 'volna-' + chatId
        });
        ntf.onclick = () => {
          try{ window.focus(); }catch(e){}
          openChat(chatId);
          try{ ntf.close(); }catch(e){}
        };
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

let openSeq = 0;

function renderMessagesSkeleton(){
  const el = $('#messages');
  if(!el) return;
  el.innerHTML = '';
  for(let i = 0; i < 5; i++){
    const sk = document.createElement('div');
    sk.className = 'skel msg-skel' + (i % 2 ? ' own' : '');
    el.append(sk);
  }
}

function renderMessagesError(id){
  const el = $('#messages');
  if(!el) return;
  el.innerHTML = '';
  const box = document.createElement('div');
  box.className = 'chat-load-error';
  const text = document.createElement('div');
  text.textContent = 'Не удалось загрузить сообщения';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = 'Повторить';
  retry.addEventListener('click', () => openChat(id));
  box.append(text, retry);
  el.append(box);
}

function nativeSetActiveChat(id){
  try{
    const n = window.VolnaNative;
    if(n && n.setActiveChat) n.setActiveChat(id ? String(id) : '');
  }catch(e){}
}

async function openChat(id){
  const seq = ++openSeq;
  closeMsgMenu();
  try{ if(window.__volnaNotify && window.__volnaNotify.clearChat) window.__volnaNotify.clearChat(String(id)); }catch(e){}
  nativeSetActiveChat(id);
  cancelEdit();

  botMode = false;
  stopBotPolling();
  const composerEl = document.querySelector('.composer');
  if(composerEl) composerEl.classList.remove('hidden');
  const msgBoxEl = $('#messages');
  if(msgBoxEl) msgBoxEl.classList.remove('bot-screen');

  const inChat = chats.find(c => String(c.id) === String(id));
  current = inChat
    ? Object.assign({}, inChat, { unread: 0 })
    : { id, title: 'Чат', color: '#65aadd' };

  toggleChatUI(true);
  updateHeader();
  closeChatSearch();
  requestAnimationFrame(() => {
    const ct = $('#chat');
    if(ct){ ct.style.opacity = '1'; }
  });
  const draft = draftGet(id);
  const inp = $('#input');
  if(inp){ inp.value = draft; autoGrow(); }
  downCount = 0;

  const cached = (messages[id] || []).slice();
  if(cached.length) renderMessages();
  else renderMessagesSkeleton();

  const mbox = $('#messages');
  if(mbox){
    mbox.classList.remove('msg-enter');
    void mbox.offsetWidth;
    mbox.classList.add('msg-enter');
    setTimeout(() => mbox.classList.remove('msg-enter'), 340);
  }

  updateMuteButton();
  updateArchiveButton();
  syncChatMenu();
  updatePinButton();
  updateDocTitle();

  let data = null;
  try{
    data = await api('/api/messages?chat_id=' + id);
  }catch(e){
    if(seq !== openSeq) return;
    if(!cached.length) renderMessagesError(id);
    toast(e.message);
    return;
  }
  if(seq !== openSeq) return;

  const fetched = data.messages || [];
  moreChats[id] = fetched.length >= 60;
  for(const m of fetched) seen.add(m.id);
  const lastFetched = fetched.length ? fetched[fetched.length - 1].id : 0;
  const extra = (messages[id] || []).filter(m => m.id > lastFetched);
  messages[id] = fetched.concat(extra);

  if(data.chat) current = Object.assign({}, current, data.chat, { unread: 0 });
  updateHeader();
  renderMessages();
  updateMuteButton();
  updateArchiveButton();
  syncChatMenu();
  setTimeout(updateDownButton, 50);
  updatePinButton();
  updateDocTitle();
  markRead();
}

window.__volnaOpenChat = function(id){
  if(id === undefined || id === null || id === '') return;
  openChat(id);
};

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
  let first = true;
  while(true){
    try{
      const r = await fetch('/api/sync?after=' + after, { credentials: 'same-origin' });
      if(r.status === 401){ location.reload(); return; }
      if(r.status === 403){
        let d = null;
        try{ d = await r.json(); }catch(e){}
        if(d && d.code === 'BANNED'){ showGate('banned'); return; }
        if(d && d.code === 'BETA_PENDING'){ showGate('beta'); return; }
        location.reload();
        return;
      }
      const data = await r.json();
      applySync(data, first);
      first = false;
      setNetBanner(true);
      await sleep(200);
    }catch(e){
      setNetBanner(false);
      await sleep(1500);
    }
  }
}

function applySync(data, silent){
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
      updatePinnedBar();
      if(typingChanged || presenceChanged) updateHeader();
      if(prChanged) updateTicks();
    }
  }
  if(data.messages && data.messages.length) receiveMessages(data.messages, silent);
  updateDocTitle();
  // перерисовываем список только когда он реально изменился —
  // иначе строки «прыгают» и клики попадают в исчезающий элемент
  if(chatsSignature(chats) !== chatSig) renderChats();
  saveCache();
}

function draftKey(id){ return 'volna.draft.' + (me && me.id ? me.id : 'anon') + '.' + id; }
function draftGet(id){ try{ return localStorage.getItem(draftKey(id)) || ''; }catch(e){ return ''; } }
function draftSet(id, text){
  try{
    if(text) localStorage.setItem(draftKey(id), text);
    else localStorage.removeItem(draftKey(id));
  }catch(e){}
}


let replyTo = null;

function setReply(m){
  if(!m) return;
  replyTo = m;
  const bar = $('#reply-bar');
  if(!bar) return;
  $('#reply-author').textContent = m.user_id === me.id ? 'Вы' : (m.author || '');
  $('#reply-text').textContent = (m.text || (m.kind === 'photo' ? 'Фото' : m.kind === 'video' ? 'Видео' : 'Вложение')).slice(0, 120);
  bar.classList.remove('hidden');
  bar.dataset.mid = m.id;
  const inp = $('#input');
  if(inp) inp.focus();
}

function clearReply(){
  replyTo = null;
  const bar = $('#reply-bar');
  if(bar){ bar.classList.add('hidden'); bar.dataset.mid = ''; }
}

$('#reply-cancel').addEventListener('click', clearReply);


// ---------------- отправка ----------------

function autoGrow(){
  const t = $('#input');
  t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 150) + 'px';
}
$('#input').addEventListener('input', () => {
  autoGrow();
  if(current) draftSet(current.id, $('#input').value);
  if(current && Date.now() - typingSentAt > 1500){
    typingSentAt = Date.now();
    api('/api/typing', { method: 'POST', body: { chat_id: current.id } }).catch(() => {});
  }
});
$('#input').addEventListener('keydown', e => {
  if(e.key === 'Enter' && !e.shiftKey){
    if(slashOpen()){ e.preventDefault(); runSlashActive(); return; }
    e.preventDefault(); sendText();
  }
});
$('#btn-send').addEventListener('click', sendText);

if($('#messages')){
  const onScroll = () => {
    if(nearBottom()){ downCount = 0; }
    updateDownButton();
    if($('#messages').scrollTop < 40) loadOlder();
  };
  $('#messages').addEventListener('scroll', onScroll, { passive: true });
}
$('#btn-down').addEventListener('click', () => {
  downCount = 0;
  scrollBottom();
  updateDownButton();
});

async function sendText(){
  const text = $('#input').value.trim();
  if(!text || !current) return;
  if(!canPostHere()){ toast('В канале пишут только администраторы'); return; }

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
  draftSet(current.id, '');
  const sbtn = $('#btn-send');
  if(sbtn){ sbtn.classList.add('pulse'); setTimeout(() => sbtn.classList.remove('pulse'), 420); }

  const chatId = current.id;
  const list = (messages[chatId] = messages[chatId] || []);
  const tmp = {
    id: 'tmp-' + Date.now() + '-' + Math.random().toString(16).slice(2),
    chat_id: chatId,
    user_id: me.id,
    author: me.name,
    color: me.color,
    kind: 'text',
    text: text,
    ts: Date.now(),
    pending: true
  };
  tmp.reply_to_id = replyTo ? replyTo.id : null;
  list.push(tmp);
  if(current && String(current.id) === String(chatId)) renderPreserve();

  try{
    const r = await api('/api/messages', {
      method: 'POST',
      body: { chat_id: chatId, text, reply_to: replyTo ? replyTo.id : 0 }
    });
    clearReply();
    removePending(chatId, tmp.id);
    seen.add(r.message.id);
    (messages[chatId] = messages[chatId] || []).push(r.message);
    if(current && String(current.id) === String(chatId)) renderPreserve();
    updateDocTitle();
    wavePulse();
  }catch(e){
    if(isNetworkError(e)){
      tmp.failed = true;
      scheduleRetry(chatId, tmp, text, tmp.reply_to_id);
      renderPreserve();
      toast('Нет сети — отправлю, когда связь вернётся');
    } else {
      removePending(chatId, tmp.id);
      $('#input').value = text;
      autoGrow();
      toast(e.message);
    }
  }
}

function pollOptionRow(value){
  const row = document.createElement('div');
  row.className = 'poll-opt-row';
  const inp = document.createElement('input');
  inp.className = 'modal-input';
  inp.placeholder = 'Вариант ответа';
  inp.maxLength = 120;
  inp.value = value || '';
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'ghost-btn';
  del.textContent = '✕';
  del.title = 'Убрать вариант';
  del.onclick = () => {
    if(document.querySelectorAll('#poll-options .poll-opt-row').length > 2) row.remove();
  };
  row.append(inp, del);
  return row;
}

function openPollModal(){
  if(!current || !canPostHere()) return;
  const box = $('#poll-options');
  box.innerHTML = '';
  box.append(pollOptionRow(''), pollOptionRow(''));
  $('#poll-question').value = '';
  $('#poll-multiple').checked = false;
  $('#poll-anon').checked = false;
  $('#poll-modal').classList.remove('hidden');
  setTimeout(() => { try{ $('#poll-question').focus(); }catch(e){} }, 80);
}

async function createPoll(){
  if(!current) return;
  const q = ($('#poll-question').value || '').trim();
  const opts = [...document.querySelectorAll('#poll-options input')]
    .map(i => i.value.trim()).filter(Boolean);
  if(!q){ toast('Напишите вопрос'); return; }
  if(opts.length < 2){ toast('Добавьте хотя бы два варианта'); return; }
  if(new Set(opts).size !== opts.length){ toast('Варианты не должны повторяться'); return; }
  if(!canPostHere()){ toast('В канале пишут только администраторы'); return; }
  const btn = $('#poll-create');
  if(btn) btn.disabled = true;
  try{
    const r = await api('/api/poll', { method: 'POST', body: {
      chat_id: current.id,
      text: q,
      options: opts,
      multiple: $('#poll-multiple').checked,
      anonymous: $('#poll-anon').checked
    } });
    $('#poll-modal').classList.add('hidden');
    (messages[current.id] = messages[current.id] || []).push(r.message);
    renderPreserve();
    scrollBottom();
  }catch(e){
    toast(e.message);
  }finally{
    if(btn) btn.disabled = false;
  }
}

$('#btn-poll').addEventListener('click', openPollModal);
$('#poll-add').addEventListener('click', () => {
  const box = $('#poll-options');
  if(box.querySelectorAll('.poll-opt-row').length >= 10){ toast('Не больше 10 вариантов'); return; }
  const row = pollOptionRow('');
  box.append(row);
  try{ row.querySelector('input').focus(); }catch(e){}
});
$('#poll-create').addEventListener('click', createPoll);

async function sendSticker(sticker){
  if(!current){ return; }
  if(!canPostHere()){ toast('В канале пишут только администраторы'); return; }
  const chatId = current.id;
  const list = (messages[chatId] = messages[chatId] || []);
  const tmp = { id: 'tmp-' + Date.now() + '-' + Math.random().toString(16).slice(2), chat_id: chatId, user_id: me.id, author: me.name, color: me.color, kind: 'sticker', text: sticker, ts: Date.now(), pending: true };
  tmp.reply_to_id = replyTo ? replyTo.id : null;
  list.push(tmp);
  if(current && String(current.id) === String(chatId)) renderPreserve();
  try{
    const r = await api('/api/messages', { method: 'POST', body: { chat_id: chatId, text: sticker, kind: 'sticker', reply_to: replyTo ? replyTo.id : 0 } });
    clearReply();
    removePending(chatId, tmp.id);
    seen.add(r.message.id);
    (messages[chatId] = messages[chatId] || []).push(r.message);
    if(current && String(current.id) === String(chatId)) renderPreserve();
    wavePulse();
  }catch(e){
    removePending(chatId, tmp.id);
    toast(e.message);
  }
}

const sendQueue = [];
let queueTimer = null;

function scheduleRetry(chatId, tmp, text, replyId){
  if(sendQueue.some(x => x.tmp.id === tmp.id)) return;
  sendQueue.push({ chatId, tmp, text, replyId, attempts: 0 });
  if(!queueTimer){
    queueTimer = setTimeout(processQueue, 3000);
  }
}

async function processQueue(){
  queueTimer = null;
  if(!sendQueue.length) return;
  const item = sendQueue[0];
  try{
    const r = await api('/api/messages', {
      method: 'POST',
      body: { chat_id: item.chatId, text: item.text, reply_to: item.replyId || 0 }
    });
    removePending(item.chatId, item.tmp.id);
    seen.add(r.message.id);
    (messages[item.chatId] = messages[item.chatId] || []).push(r.message);
    if(current && String(current.id) === String(item.chatId)) renderPreserve();
    sendQueue.shift();
    toast('Сообщение отправлено');
  }catch(e){
    item.attempts++;
    if(!isNetworkError(e) || item.attempts > 20){
      sendQueue.shift();
      removePending(item.chatId, item.tmp.id);
      toast('Не удалось отправить сообщение');
    }
  }
  if(sendQueue.length) queueTimer = setTimeout(processQueue, 4000);
}

window.addEventListener('online', () => {
  if(sendQueue.length){
    if(queueTimer) clearTimeout(queueTimer);
    queueTimer = setTimeout(processQueue, 400);
  }
});

// ---------- волновой эффект отправки ----------
let waveRipple = 0;
function wavePulse(){
  if(!('requestAnimationFrame' in window)) return;
  const btn = $('#btn-send');
  if(!btn) return;
  waveRipple++;
  for(let i = 0; i < 2; i++){
    const ring = document.createElement('span');
    ring.className = 'wave-ring';
    ring.style.animationDelay = (i * 120) + 'ms';
    btn.append(ring);
    setTimeout(() => ring.remove(), 900);
  }
}

function removePending(chatId, tmpId){
  const arr = messages[chatId] || [];
  const i = arr.findIndex(x => x.id === tmpId);
  if(i >= 0) arr.splice(i, 1);
}

// ---------------- вложения ----------------

function hideAttachMenu(){ const m = $('#attach-menu'); if(m) m.classList.add('hidden'); }
$('#btn-attach').addEventListener('click', e => {
  e.stopPropagation();
  const m = $('#attach-menu');
  if(m) m.classList.toggle('hidden');
});
document.querySelectorAll('#attach-menu [data-attach]').forEach(b => {
  b.addEventListener('click', () => {
    const act = b.dataset.attach;
    hideAttachMenu();
    if(act === 'photo') $('#file-input').click();
    else if(act === 'file') $('#file-any').click();
    else if(act === 'poll') openPollModal();
    else if(act === 'sticker') openStickers();
    else if(act === 'circle') $('#btn-record').click();
    else if(act === 'voice') $('#btn-voice-msg').click();
  });
});
document.addEventListener('click', e => {
  if(!e.target.closest('#attach-menu') && !e.target.closest('#btn-attach')) hideAttachMenu();
});
$('#file-input').addEventListener('change', async () => {
  const files = [...$('#file-input').files];
  $('#file-input').value = '';
  if(!files.length || !current) return;
  for(const f of files){
    const kind = f.type.indexOf('image/') === 0 ? 'photo'
      : (f.type.indexOf('video/') === 0 ? 'video' : 'file');
    try{
      toast('Отправка…');
      await uploadFile(f, kind);
    }catch(e){ toast(e.message); }
  }
});


function loadImage(file){
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Не удалось прочитать фото')); };
    img.src = url;
  });
}

async function compressPhoto(file, maxSide, quality){
  maxSide = maxSide || 1600;
  quality = quality || 0.85;
  if(!file || file.type.indexOf('image/') !== 0) return file;
  if(file.type === 'image/gif') return file;
  if(file.size < 350 * 1024) {
    try {
      const im = await loadImage(file);
      if(im.width <= maxSide && im.height <= maxSide) return file;
    } catch(e){ return file; }
  }
  try{
    const img = await loadImage(file);
    const k = Math.min(1, maxSide / Math.max(img.width, img.height));
    if(k >= 0.999 && file.size < 900 * 1024) return file;
    const w = Math.max(1, Math.round(img.width * k));
    const h = Math.max(1, Math.round(img.height * k));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
    if(!blob || blob.size >= file.size) return file;
    return new File([blob], (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg',
      { type: 'image/jpeg' });
  }catch(e){ return file; }
}


function uploadProgressStart(name){
  let el = document.getElementById('upload-progress');
  if(!el){
    el = document.createElement('div');
    el.id = 'upload-progress';
    el.className = 'upload-progress';
    el.innerHTML = '<div class="up-text"></div><div class="up-track"><div class="up-fill"></div></div>';
    document.body.append(el);
  }
  el.querySelector('.up-text').textContent = 'Отправка: ' + (name || 'файл');
  el.querySelector('.up-fill').style.width = '0%';
  el.classList.remove('hidden');
  return el;
}
function uploadProgressSet(pct){
  const el = document.getElementById('upload-progress');
  if(!el) return;
  const fill = el.querySelector('.up-fill');
  const text = el.querySelector('.up-text');
  if(fill) fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
  if(text) text.textContent = text.textContent.replace(/\s·\s\d+%$/, '') + ' · ' + Math.round(pct) + '%';
}
function uploadProgressDone(){
  const el = document.getElementById('upload-progress');
  if(!el) return;
  el.classList.add('hidden');
  setTimeout(() => { try{ el.remove(); }catch(e){} }, 400);
}

function uploadRequest(url, file, onProgress){
  if(window.VolnaNative || isCloudMode() || typeof XMLHttpRequest === 'undefined'){
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': file.name || '' },
      body: file,
    }).then(async res => {
      let data = null;
      try{ data = await res.json(); }catch(e){}
      if(!res.ok) throw new Error((data && data.error) || 'Ошибка загрузки');
      return data;
    });
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.withCredentials = true;
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('X-File-Name', file.name || '');
    xhr.upload.onprogress = e => { if(e.lengthComputable && onProgress) onProgress(e.loaded / e.total * 100); };
    xhr.onload = () => {
      let data = null;
      try{ data = JSON.parse(xhr.responseText); }catch(e){}
      if(xhr.status >= 200 && xhr.status < 300) resolve(data || {});
      else reject(new Error((data && data.error) || ('Ошибка ' + xhr.status)));
    };
    xhr.onerror = () => reject(new Error('Сеть недоступна'));
    xhr.send(file);
  });
}

async function uploadFile(file, kind, duration){
  if(kind === 'photo') file = await compressPhoto(file);
  const params = new URLSearchParams({ chat_id: current.id, kind });
  if(duration) params.set('duration', duration);
  const heavy = (file.size || 0) > 400 * 1024;
  if(heavy) uploadProgressStart(file.name || 'файл');
  try{
    const data = await uploadRequest('/api/upload?' + params.toString(), file,
      pct => uploadProgressSet(pct));
    receiveMessages([data.message]);
  } finally {
    if(heavy) uploadProgressDone();
  }
}

function openVideo(url){
  if(!url) return;
  const v = $('#video-viewer');
  const vid = $('#vv-video');
  if(!v || !vid) return;
  vid.src = url;
  v.classList.remove('hidden');
  const p = vid.play();
  if(p && p.catch) p.catch(() => {});
}
function closeVideo(){
  const v = $('#video-viewer');
  const vid = $('#vv-video');
  if(!v) return;
  v.classList.add('hidden');
  if(vid){ try{ vid.pause(); }catch(e){} vid.removeAttribute('src'); vid.load(); }
}
$('#vv-close').addEventListener('click', closeVideo);
$('#video-viewer').addEventListener('click', e => { if(e.target.id === 'video-viewer') closeVideo(); });


function escapeText(t){
  return String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function linkify(html){
  return html.replace(/(https?:\/\/[^\s<]+)/g, url =>
    '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a>');
}

function formatRich(text){
  let html = escapeText(text);
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  html = html.replace(/(^|[^\w@])@([a-z0-9_]{3,20})/gi,
    '$1<span class="mention" data-username="$2">@$2</span>');
  html = linkify(html);
  return html.replace(/\n/g, '<br>');
}


// ---------------- новый чат ----------------

const dmResults = [], grpResults = [], grpSelected = new Set();

$('#btn-new').addEventListener('click', () => {
  $('#new-chat').classList.remove('hidden');
  $('#user-search').value = '';
  $('#user-list').innerHTML = '<div class="muted" style="padding:10px">Введите @логин или имя — люди не показываются в открытом списке</div>';
  const ri = $('#resolve-input'); if(ri) ri.value = '';
  const rr = $('#resolve-result'); if(rr) rr.innerHTML = '';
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
  const id = r.dataset.id;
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
  const username = ($('#group-username').value || '').trim();
  const members = [...grpSelected].filter(id => id && id !== 'null' && id !== 'undefined');
  if(!title){ toast('Введите название группы'); return; }
  if(!username){ toast('Укажите адрес группы: volna://имя'); return; }
  try{
    const res = await api('/api/chats/group', { method: 'POST', body: { title, username, members, private: true } });
    $('#new-chat').classList.add('hidden');
    $('#group-title').value = '';
    $('#group-username').value = '';
    $('#group-search').value = '';
    $('#group-users').innerHTML = '';
    grpSelected.clear();
    const cs = await api('/api/chats');
    chats = cs.chats;
    renderChats();
    toast('Группа создана: volna://' + username.replace(/^(@|volna:\/\/)/i, '').toLowerCase());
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
  const list = $(inputSel === '#user-search' ? '#user-list' : '#group-users');
  if(!q){
    cacheArr.length = 0;
    list.innerHTML = inputSel === '#user-search'
      ? '<div class="muted" style="padding:10px">Введите @логин или имя — люди не показываются в открытом списке</div>'
      : '<div class="muted" style="padding:10px">Введите @логин или имя</div>';
    return;
  }
  try{
    const data = await api('/api/users?q=' + encodeURIComponent(q));
    cacheArr.length = 0;
    cacheArr.push(...data.users);
    if(data.users.length === 0){ list.innerHTML = '<div class="muted" style="padding:10px">Никого не найдено</div>'; return; }
    list.innerHTML = '';
    for(const u of data.users) render(u);
  }catch(e){}
}
function debounce(fn, ms){ let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ---------------- запись кружка ----------------

let recFacing = 'user';

$('#rec-flip').addEventListener('click', flipCamera);

async function flipCamera(){
  if(!rec || !rec.stream){
    recFacing = recFacing === 'user' ? 'environment' : 'user';
    toast(recFacing === 'user' ? 'Фронтальная камера' : 'Задняя камера');
    return;
  }
  const btn = $('#rec-flip');
  if(btn) btn.disabled = true;

  const prevFacing = rec.facing;
  const next = prevFacing === 'user' ? 'environment' : 'user';
  const oldTrack = rec.stream.getVideoTracks()[0];

  // выбираем следующую камеру по deviceId — в Android WebView это надёжнее, чем facingMode
  let constraints = { video: { width: 480, height: 480, facingMode: { ideal: next } }, audio: false };
  try{
    const devs = (await navigator.mediaDevices.enumerateDevices())
      .filter(d => d.kind === 'videoinput' && d.deviceId);
    if(devs.length >= 2){
      const curId = oldTrack && oldTrack.getSettings ? oldTrack.getSettings().deviceId : '';
      let idx = devs.findIndex(d => d.deviceId === curId);
      if(idx < 0) idx = next === 'user' ? 0 : devs.length - 1;
      const dev = devs[(idx + 1) % devs.length];
      constraints = { video: { deviceId: { exact: dev.deviceId }, width: 480, height: 480 }, audio: false };
    }
  }catch(e){}

  // на Android вторая камера не откроется, пока занята первая: сначала освобождаем
  if(oldTrack){
    try{ rec.stream.removeTrack(oldTrack); }catch(e){}
    try{ oldTrack.stop(); }catch(e){}
  }
  await new Promise(r => setTimeout(r, 220));

  let fresh = null, lastErr = null;
  for(let attempt = 0; attempt < 3 && !fresh; attempt++){
    try{
      fresh = await navigator.mediaDevices.getUserMedia(constraints);
    }catch(e){
      lastErr = e;
      // если камеру не отдали — пробуем по facingMode
      if(attempt === 1){
        constraints = { video: { width: 480, height: 480, facingMode: next }, audio: false };
      }
      await new Promise(r => setTimeout(r, 300));
    }
  }

  if(!fresh){
    // не получилось — возвращаем прежнюю камеру, чтобы запись не оборвалась
    try{
      const back = await navigator.mediaDevices.getUserMedia({
        video: { width: 480, height: 480, facingMode: { ideal: prevFacing } }, audio: false
      });
      rec.stream.addTrack(back.getVideoTracks()[0]);
      const v0 = $('#rec-video');
      v0.srcObject = rec.stream;
      try{ await v0.play(); }catch(e){}
    }catch(e){}
    if(btn) btn.disabled = false;
    const name = (lastErr && lastErr.name) || '';
    toast(name === 'NotReadableError'
      ? 'Камера занята другим приложением'
      : 'Не удалось переключить камеру');
    return;
  }

  rec.stream.addTrack(fresh.getVideoTracks()[0]);
  rec.facing = next;
  recFacing = next;
  const v = $('#rec-video');
  v.srcObject = rec.stream;
  try{ await v.play(); }catch(e){}
  if(btn) btn.disabled = false;
  toast(next === 'user' ? 'Фронтальная камера' : 'Задняя камера');
}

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
      video: { width: 480, height: 480, facingMode: recFacing },
      audio: true,
    });
  }catch(e){ toast('Не удалось открыть камеру/микрофон'); return; }

  // кнопка смены камеры — только если камер больше одной
  try{
    const devs = await navigator.mediaDevices.enumerateDevices();
    const cams = devs.filter(d => d.kind === 'videoinput').length;
    $('#rec-flip').classList.toggle('hidden', cams < 2);
  }catch(e){ $('#rec-flip').classList.add('hidden'); }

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
  rec = {
    stop: () => { try{ mr.stop(); }catch(e){} },
    cancel: () => { cancelled = true; try{ mr.stop(); }catch(e){} },
    stream: stream,
    facing: recFacing
  };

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

// ---------------- запись голосового сообщения ----------------

let voiceRec = null;

$('#btn-voice-msg').addEventListener('click', () => {
  if(voiceRec) stopVoice();
  else startVoice();
});

async function startVoice(){
  if(!current){ toast('Откройте чат'); return; }
  if(!isSecure){ toast('Запись звука доступна по HTTPS'); return; }
  if(typeof MediaRecorder === 'undefined'){ toast('Браузер не умеет записывать звук'); return; }
  let stream;
  try{
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: false
    });
  }catch(e){ toast('Нет доступа к микрофону'); return; }

  const mimeCands = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  const mime = mimeCands.find(t => MediaRecorder.isTypeSupported(t)) || '';
  let mr;
  try{
    mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 48000 } : undefined);
  }catch(e){
    stream.getTracks().forEach(t => t.stop());
    toast('Запись недоступна в этом браузере');
    return;
  }

  const chunks = [];
  const t0 = performance.now();
  let cancelled = false;
  let tm = null;

  mr.ondataavailable = e => { if(e.data && e.data.size) chunks.push(e.data); };
  mr.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    if(tm){ clearInterval(tm); tm = null; }
    document.querySelector('#voice-rec').classList.add('hidden');
    if(cancelled){ voiceRec = null; return; }
    const dur = (performance.now() - t0) / 1000;
    if(dur < 0.7){ voiceRec = null; toast('Слишком короткая запись'); return; }
    const type = (mr.mimeType || 'audio/webm').split(';')[0];
    const blob = new Blob(chunks, { type });
    const ext = type.includes('ogg') ? '.ogg' : type.includes('mp4') ? '.m4a' : '.webm';
    try{
      await uploadFile(new File([blob], 'voice' + ext, { type }), 'voice', dur.toFixed(1));
    }catch(e){ toast(e.message); }
    voiceRec = null;
  };

  mr.start(250);
  document.querySelector('#voice-timer').textContent = '0:00';
  document.querySelector('#voice-rec').classList.remove('hidden');
  voiceRec = {
    stop: () => { try{ mr.stop(); }catch(e){} },
    cancel: () => { cancelled = true; try{ mr.stop(); }catch(e){} },
    cleanup: () => { if(tm){ clearInterval(tm); tm = null; } }
  };

  tm = setInterval(() => {
    const d = (performance.now() - t0) / 1000;
    document.querySelector('#voice-timer').textContent = fmtDur(d);
    if(d >= 300 && voiceRec) voiceRec.stop();
  }, 200);
}

function stopVoice(){
  if(!voiceRec) return;
  const r = voiceRec;
  r.stop();
  r.cleanup();
}

$('#voice-cancel').addEventListener('click', () => {
  if(!voiceRec) return;
  const r = voiceRec;
  voiceRec = null;
  r.cancel();
  r.cleanup();
});
$('#voice-send').addEventListener('click', stopVoice);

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
    badges: me.badges || '',
    music_url: me.music_url || '',
    music_title: me.music_title || '',
    status: me.status || '',
    bio: me.bio || '',
    cover: me.cover || 'brand',
    accent: me.accent || '#3f7bff'
  } : null;
}

function openProfile(user){
  if(!user) return;
  profileTarget = user;
  const isMe = !!(me && user.id === me.id);
  const isGroup = !user.id;

  $('#profile-view').classList.remove('hidden');
  $('#profile-edit').classList.add('hidden');

  setAvatar($('#profile-avatar'), user.color, user.name, user.avatar, user.avatar_url,
    user.frame || (user.premium ? 'frame_gold' : ''));
  const pcard = document.querySelector('#profile .profile-card');
  if (pcard) {
    pcard.dataset.cover = user.cover || 'brand';
    pcard.style.setProperty('--profile-accent', user.accent || '#3f7bff');
  }
  const pname = $('#profile-name');
  pname.textContent = user.name;
  pname.style.color = user.accent || '';
  pname.style.textShadow = user.accent ? ('0 0 22px ' + user.accent + '55') : '';

  const coinsEl = $('#profile-coins');
  if(coinsEl){
    if(isMe && me){
      coinsEl.textContent = '👛 ' + (Number(me.coins) || 0) + ' монет · Подарки и рынок';
      coinsEl.classList.remove('hidden');
      coinsEl.onclick = () => { closeModal('profile'); openShop(); };
    } else {
      coinsEl.classList.add('hidden');
    }
  }

  const giftBtn = $('#profile-gift');
  if(giftBtn){
    giftBtn.classList.toggle('hidden', isMe || isGroup);
    giftBtn.onclick = () => openGiftModal(user);
  }
  const repBtn = $('#profile-report');
  if(repBtn){
    repBtn.classList.toggle('hidden', isMe || isGroup);
    repBtn.onclick = () => reportUser(user);
  }

  const invBtn = $('#profile-inventory');
  if(invBtn){
    invBtn.classList.toggle('hidden', !isMe);
    invBtn.onclick = () => {
      closeModal('profile');
      shopTab = 'inventory';
      openShop();
    };
  }

  loadProfileGifts(user.id);
  renderBadgeChips($('#profile-badges'), user.badges);
  appendVipChip($('#profile-badges'), user);
  appendBetaChip($('#profile-badges'), user);
  $('#profile-username').textContent = user.username ? '@' + user.username : (user.members || 0) + ' участников';
  $('#profile-bio').textContent = user.bio || (isMe ? 'Расскажите о себе — это увидят друзья.' : 'Без описания');
  $('#profile-meta').textContent = isGroup ? 'Групповой чат' : '';

  const st = $('#profile-status');
  if(st){
    st.textContent = (!isGroup && user.status) ? user.status : '';
    st.classList.toggle('hidden', !(!isGroup && user.status));
  }
  loadProfileStats(user.id, isGroup);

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

  updateProfileMusic(user);
  loadProfileChannel(user, isMe);
  $('#profile').classList.remove('hidden');
  syncAdminVisibility();
}

function updateProfileMusic(user){
  const box = $('#profile-music');
  if(!box) return;
  const url = user && user.music_url ? user.music_url : '';
  box.classList.toggle('hidden', !url);
  const audio = $('#pm-audio');
  const btn = $('#pm-play');
  if(!url){
    if(audio){ audio.pause(); audio.removeAttribute('src'); }
    return;
  }
  const title = user.music_title || 'Трек';
  $('#pm-title').textContent = title;
  if(audio.getAttribute('src') !== url){
    audio.src = url;
    audio.load();
  }
  btn.textContent = '▶';
  btn.onclick = () => {
    if(audio.paused){
      audio.play().then(() => { btn.textContent = '❚❚'; }).catch(() => toast('Не удалось включить'));
    } else {
      audio.pause();
      btn.textContent = '▶';
    }
  };
  audio.onended = () => { btn.textContent = '▶'; };
}

async function loadProfileChannel(user, isMe){
  const btn = $('#profile-channel');
  if(!btn || !user || !user.id){ if(btn) btn.classList.add('hidden'); return; }
  btn.classList.add('hidden');
  try{
    const d = isMe
      ? await api('/api/channels/mine')
      : await api('/api/user/channel?user_id=' + encodeURIComponent(user.id));
    const ch = d.channel;
    btn.classList.remove('hidden');
    if(!ch){
      if(!isMe) return;
      btn.textContent = '＋ Создать личный канал';
      btn.onclick = async () => {
        try{
          const r = await api('/api/chats/group', {
            method: 'POST',
            body: { title: (me.name || 'Мой канал'), type: 'channel', members: [], about: me.bio || '' }
          });
          await reloadChats();
          closeModal('profile');
          openChat(r.chat_id);
          toast('Канал создан');
        }catch(e){ toast(e.message); }
      };
    } else {
      btn.textContent = (isMe ? 'Мой канал: ' : 'Канал: ') + ch.title +
        (ch.members ? ' · ' + ch.members : '');
      btn.onclick = async () => {
        closeModal('profile');
        if(!ch.joined){
          try{
            const res = await api('/api/chat/request', { method: 'POST', body: { chat_id: ch.id } });
            if(res.status !== 'joined'){
              toast('Заявка на вступление отправлена');
              return;
            }
          }catch(e){ toast(e.message); return; }
          await reloadChats();
        }
        openChat(ch.id);
      };
    }
  }catch(e){ btn.classList.add('hidden'); }
}

async function loadProfileStats(uid, isGroup){
  const box = $('#profile-stats');
  if(!box) return;
  box.innerHTML = '';
  box.classList.toggle('hidden', isGroup || !uid);
  if(isGroup || !uid) return;
  try{
    const d = await api('/api/user/stats?user_id=' + encodeURIComponent(uid));
    const st = d.stats || {};
    const chips = [
      [st.messages, 'сообщений'],
      [st.chats, 'чатов'],
      [st.days, 'дней в Волне']
    ];
    chips.forEach(([val, label]) => {
      if(val == null) return;
      const el = document.createElement('div');
      el.className = 'pstat';
      el.innerHTML = '<b>' + val + '</b><span>' + label + '</span>';
      box.append(el);
    });
  }catch(e){}
}


// ---------------- музыка профиля ----------------

async function uploadProfileMusic(file){
  if(!file) return;
  try{
    toast('Загружаю трек…');
    const res = await fetch('/api/profile/music', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'audio/mpeg', 'X-File-Name': encodeURIComponent(file.name || 'Трек') },
      body: file
    });
    let data = null;
    try { data = await res.json(); } catch(e){}
    if(!res.ok) throw new Error((data && data.error) || 'Ошибка загрузки');
    me = data.user;
    applyMe();
    updateProfileMusic(myProfile());
    toast('Трек добавлен в профиль');
  }catch(e){ toast(e.message); }
}

async function removeProfileMusic(){
  try{
    const r = await api('/api/profile/music/remove', { method: 'POST', body: {} });
    me = r.user;
    applyMe();
    updateProfileMusic(myProfile());
    toast('Трек убран');
  }catch(e){ toast(e.message); }
}

$('#music-pick').addEventListener('click', () => $('#music-file').click());
$('#music-file').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if(f) uploadProfileMusic(f);
});
$('#music-remove').addEventListener('click', removeProfileMusic);

function startEditProfile(){
  if(!me) return;
  editAvatar = me.avatar || '';
  editingAvatarUrl = me.avatar_url || '';
  $('#profile-view').classList.add('hidden');
  $('#profile-edit').classList.remove('hidden');
  $('#edit-name').value = me.name;
  $('#edit-bio').value = me.bio || '';
  const stInput = $('#edit-status');
  if(stInput) stInput.value = me.status || '';
  const em = ($('#edit-email')); if(em) em.value = me.email || '';
  const mt = $('#edit-music-title');
  if(mt) mt.textContent = me.music_url ? ('Сейчас: ' + (me.music_title || 'трек')) : 'Трек не выбран';
  const tf = ($('#edit-twofa')); if(tf) tf.checked = !!me.twofa;
  const g = $('#edit-ghost');
  if(g) g.checked = !!(me.hide_online || me.ghost);
  const acc = $('#edit-accent');
  if(acc) acc.value = /^#[0-9a-fA-F]{6}$/.test(me.accent || '') ? me.accent : '#3f7bff';
  const cov = $('#edit-cover');
  const vip = !!me.premium;
  if(cov){
    cov.value = me.cover || 'brand';
    [...cov.options].forEach(o => {
      if(o.value !== 'brand') o.disabled = !vip;
    });
  }
  const covNote = $('#edit-cover-note');
  if(covNote){
    covNote.textContent = vip
      ? 'VIP активен: доступны все фоны профиля.'
      : 'VIP-фоны открываются с подпиской «Волна Премиум». Сейчас доступен обычный фон.';
  }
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
  const status = ($('#edit-status') ? $('#edit-status').value : '').trim().slice(0, 60);
  const email = ($('#edit-email') ? $('#edit-email').value : '').trim();
  const twofa = !!($('#edit-twofa') && $('#edit-twofa').checked);
  const accent = ($('#edit-accent') ? $('#edit-accent').value : '#3f7bff');
  const cover = ($('#edit-cover') ? $('#edit-cover').value : 'brand');
  if(!name) return toast('Введите имя');
  if(twofa && !email) return toast('Для кода на почту укажите email');
  try{
    const r = await api('/api/profile', {
      method: 'POST',
      body: {
        name, bio, status, avatar: editAvatar,
        remove_avatar: !editingAvatarUrl,
        hide_online: !!(document.querySelector('#edit-ghost') || {}).checked,
        email: email,
        twofa: twofa,
        accent: accent,
        cover: cover
      }
    });
    me = r.user;
    applyMe();
    closeModal('profile');
    toast(twofa ? 'Профиль обновлён, вход по коду включён' : 'Профиль обновлён');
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

const emptyNew = $('#empty-new');
if(emptyNew) emptyNew.addEventListener('click', () => $('#btn-new').click());
const emptyCh = $('#empty-channel');
if(emptyCh) emptyCh.addEventListener('click', () => {
  $('#btn-new').click();
  const tab = document.querySelector('[data-ntab="channel"]');
  if(tab) tab.click();
});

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
      bio: current.bio || '',
      status: current.peer_status || '',
      badges: current.peer_badges || ''
    });
  }
});

$('#btn-settings').addEventListener('click', openAppMenu);

$('#open-my-profile').addEventListener('click', () => {
  closeModal('settings');
  openProfile(myProfile());
});

$('#settings-logout').addEventListener('click', () => {
  closeModal('settings');
  doLogout();
});

async function backupDump(){
  const dump = { me, chats, messages: {}, exported: new Date().toISOString() };
  for(const c of chats){
    const msgs = [];
    let b = 0;
    for(let i = 0; i < 30; i++){
      const d = await api('/api/messages?chat_id=' + encodeURIComponent(c.id) + (b ? '&before_id=' + b : ''));
      const page = d.messages || [];
      if(!page.length) break;
      msgs.unshift.apply(msgs, page.slice().reverse());
      b = page[0].id;
      if(page.length < 60) break;
    }
    dump.messages[c.id] = msgs;
  }
  return dump;
}

function backupBlob(dump){
  return new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json;charset=utf-8' });
}


function renderVipStatus(){
  const el = $('#vip-status');
  if(!el) return;
  const until = me && me.premium_until ? Date.parse(me.premium_until) : 0;
  const p = !!(me && me.premium) && (!until || until > Date.now());
  el.textContent = p
    ? (until ? 'VIP до ' + new Date(until).toLocaleDateString('ru-RU') : 'VIP активен')
    : 'Обычный тариф';
  el.classList.toggle('active', p);
}
$('#vip-activate').addEventListener('click', async () => {
  const code = ($('#vip-code') ? $('#vip-code').value : '').trim();
  if(!code){ toast('Введите промокод'); return; }
  try{
    const r = await api('/api/vip/activate', { method: 'POST', body: { code } });
    if(me){
      me.premium = true;
      me.premium_until = r.until || me.premium_until || null;
    }
    renderVipStatus();
    toast(r.until ? 'VIP активирован до ' + new Date(r.until).toLocaleDateString('ru-RU') : 'VIP активирован');
  }catch(e){ toast(e.message); }
});
// обновляем статус при открытии настроек
document.addEventListener('click', e => {
  if(e.target && (e.target.id === 'btn-settings' || e.target.closest('#btn-settings'))) {
    setTimeout(renderVipStatus, 0);
  }
});

$('#open-premium-bot').addEventListener('click', () => {
  closeModal('settings');
  openPremiumBot();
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
  const replyAct = menu.querySelector('[data-act="reply"]');
  if(replyAct) replyAct.classList.toggle('hidden', !!m.deleted);
  const pinAct = menu.querySelector('[data-act="pin"]');
  if(pinAct){
    pinAct.classList.toggle('hidden', !!m.deleted);
    pinAct.textContent = (current && current.pinned && String(current.pinned.id) === String(m.id))
      ? 'Открепить сообщение' : 'Закрепить сообщение';
  }

  let repAct = menu.querySelector('[data-act="report"]');
  if(!repAct){
    repAct = document.createElement('button');
    repAct.className = 'menu-item';
    repAct.dataset.act = 'report';
    repAct.textContent = 'Пожаловаться';
    menu.append(repAct);
  }
  repAct.classList.toggle('hidden', own || !!m.deleted);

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
  if(a === 'pin') togglePinnedMessage(m);
  if(a === 'reply') setReply(m);
  if(a === 'report') reportMessage(m);
});

async function reportMessage(m){
  if(!m || m.deleted) return;
  const reason = (window.prompt('На что жалуетесь?', 'Спам или реклама') || '').trim();
  if(!reason) return;
  try{
    await api('/api/report', { method: 'POST', body: { message_id: m.id, reason } });
    toast('Жалоба отправлена — спасибо');
  }catch(e){ toast(e.message); }
}

document.addEventListener('click', e => {
  const menu = $('#msg-menu');
  if(menu && !menu.classList.contains('hidden') && !e.target.closest('#msg-menu')) closeMsgMenu();
});

async function togglePinnedMessage(m){
  if(!current) return;
  const same = current.pinned && String(current.pinned.id) === String(m.id);
  try{
    const r = await api('/api/chat/pin', {
      method: 'POST',
      body: { chat_id: current.id, message_id: same ? 0 : m.id }
    });
    applyChatUpdate(r.chat);
    toast(same ? 'Закрепление снято' : 'Сообщение закреплено');
  }catch(e){ toast(e.message); }
}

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
  if(!current || botMode) return;
  try{
    const data = await api('/api/messages?chat_id=' + current.id);
    const fresh = data.messages || [];
    const sig = list => JSON.stringify(list.map(x => [x.id, x.text, x.edited, x.deleted, x.reactions,
      x.poll ? x.poll.total + ':' + x.poll.voted : '']));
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
  nativeSetActiveChat('');
  botMode = false;
  stopBotPolling();
  const cEl = document.querySelector('.composer');
  if(cEl) cEl.classList.remove('hidden');
  updateHeader();
});
$('#search').addEventListener('input', renderChats);
window.addEventListener('resize', () => { if(current) toggleChatUI(true); });
document.title = 'Волна';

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

// ---------------- админка ----------------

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
    const sb = window.__volnaCloud;
    const sess = sb ? await sb.auth.getSession() : null;
    const tok = sess && sess.data && sess.data.session ? sess.data.session.access_token : '';
    const res = await fetch(cfg.url + '/functions/v1/admin', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.key,
        Authorization: 'Bearer ' + tok
      },
      body: JSON.stringify(Object.assign({ action: action, admin_password: pass }, extra || {}))
    });
    const data = await res.json().catch(() => ({}));
    if(!res.ok) throw new Error(data.error || 'Ошибка админки');
    return data;
  }

  const routes = {
    ping: ['/api/admin/check', 'GET'],
    stats: ['/api/admin/stats', 'GET'],
    users: ['/api/admin/users', 'GET'],
    chats: ['/api/admin/chats', 'GET'],
    messages: ['/api/admin/messages?chat_id=' + encodeURIComponent((extra || {}).chat_id || ''), 'GET'],
    ban: ['/api/admin/ban', 'POST'],
    'device-reset': ['/api/admin/device-reset', 'POST'],
    badge: ['/api/admin/badge', 'POST'],
    premium: ['/api/admin/premium', 'POST'],
    vipcode: ['/api/admin/vipcode', 'POST']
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

const adminState = {
  tab: 'overview',
  q: '',
  users: [],
  chats: [],
  orders: [],
  reports: [],
  beta: [],
  stats: null,
  userFilter: 'all',
  orderFilter: 'open',
  reportFilter: 'new',
  chatId: null,
  chatTitle: ''
};

function admEl(sel){ return document.querySelector(sel); }

function admSetLoggedIn(show){
  admEl('#admin-login').classList.toggle('hidden', show);
  admEl('#admin-body').classList.toggle('hidden', !show);
}

function admErr(msg){
  const el = admEl('#admin-err');
  if(el) el.textContent = msg || '';
}

function admTitleFor(tab){
  if(tab === 'users') return ['Пользователи', 'Управление аккаунтами'];
  if(tab === 'chats') return ['Чаты', 'Переписки и сообщения'];
  if(tab === 'orders') return ['Заказы', 'Подписка «Волна Премиум»'];
  if(tab === 'reports') return ['Жалобы', 'Модерация сообщений'];
  if(tab === 'beta') return ['Бета-тест', 'Заявки на участие'];
  return ['Обзор', 'Сводка по мессенджеру'];
}

function admSwitchTab(tab){
  adminState.tab = tab;
  document.querySelectorAll('[data-admin-tab]').forEach(b => b.classList.toggle('active', b.dataset.adminTab === tab));
  ['overview', 'users', 'chats', 'orders', 'reports', 'beta'].forEach(name => {
    const pane = admEl('#admin-' + name);
    if(pane) pane.classList.toggle('hidden', name !== tab);
  });
  const [title, sub] = admTitleFor(tab);
  admEl('#adm-title').textContent = title;
  admEl('#adm-sub').textContent = sub;
  admEl('#admin-search').placeholder = tab === 'chats'
    ? 'Поиск чата по названию'
    : (tab === 'orders' ? 'Поиск: номер, @логин, тариф' : 'Поиск: имя, @логин, почта');
  if(tab === 'overview') renderAdminOverview();
  if(tab === 'users') renderAdminUsers();
  if(tab === 'chats') renderAdminChats();
  if(tab === 'orders') renderAdminOrders();
  if(tab === 'reports') renderAdminReports();
  if(tab === 'beta') renderAdminBeta();
}

async function openAdmin(){
  admEl('#admin').classList.remove('hidden');
  closeModal('profile');
  admErr('');
  if(adminPassword()){
    try{
      await adminApi('ping');
      admSetLoggedIn(true);
      loadAdminAll();
      return;
    }catch(e){
      setAdminPassword('');
    }
  }
  admSetLoggedIn(false);
  setTimeout(() => { try{ admEl('#admin-pass').focus(); }catch(e){} }, 80);
}

async function adminEnter(){
  const pass = (admEl('#admin-pass').value || '').trim();
  const btn = admEl('#admin-enter');
  if(!pass){ admErr('Введите пароль'); return; }
  setAdminPassword(pass);
  if(btn){ btn.disabled = true; btn.textContent = 'Проверяю…'; }
  try{
    await adminApi('ping');
    admErr('');
    admSetLoggedIn(true);
    admEl('#admin-pass').value = '';
    loadAdminAll();
  }catch(e){
    setAdminPassword('');
    admErr(e.message);
  }finally{
    if(btn){ btn.disabled = false; btn.textContent = 'Войти'; }
  }
}

function loadAdminAll(){
  admSwitchTab(adminState.tab);
  loadAdminStats();
  loadAdminUsers();
  loadAdminChats();
  loadAdminOrders();
  loadAdminReports();
  loadAdminBeta();
}

async function loadAdminStats(){
  try{
    const d = await adminApi('stats');
    adminState.stats = d;
    admEl('#st-users').textContent = d.users != null ? d.users : '—';
    admEl('#st-chats').textContent = d.chats != null ? d.chats : '—';
    admEl('#st-msgs').textContent = d.messages != null ? d.messages : '—';
    admEl('#st-vip').textContent = d.vip != null ? d.vip : '—';
    admEl('#st-orders').textContent = d.orders_open != null ? d.orders_open : '—';
    const da = admEl('#adm-da-state');
    if(da){
      da.classList.remove('muted', 'ok', 'bad');
      if(d.da_token){
        da.classList.add('ok');
        da.textContent = 'DonationAlerts: подключён' + (d.da_until ? ' · до ' + new Date(d.da_until).toLocaleDateString('ru-RU') : '');
      }else{
        da.classList.add('bad');
        da.textContent = 'DonationAlerts: не подключён';
      }
    }
    const pay = admEl('#adm-pay-state');
    if(pay){
      pay.innerHTML = '';
      const rows = [
        ['Ссылка на донаты', d.pay_link || '—'],
        ['Кошелёк ЮMoney', d.pay_wallet || '—'],
        ['Заказов оплачено', d.orders_paid != null ? String(d.orders_paid) : '—']
      ];
      rows.forEach(r => {
        const row = document.createElement('div');
        row.className = 'adm-row-sub';
        row.textContent = r[0] + ': ' + r[1];
        pay.append(row);
      });
    }
    const cnt = admEl('#adm-count-orders');
    if(cnt) cnt.textContent = d.orders_open ? String(d.orders_open) : '';
    loadAdminPayEvents();
    renderAdminOverview();
  }catch(e){
    admEl('#adm-da-state').textContent = 'DonationAlerts: нет данных';
  }
}

async function loadAdminPayEvents(){
  const box = admEl('#adm-events');
  if(!box) return;
  try{
    const d = await adminApi('events');
    const list = d.events || [];
    box.classList.remove('muted');
    box.innerHTML = '';
    if(!list.length){
      box.classList.add('muted');
      box.textContent = 'Пока событий нет';
      return;
    }
    list.forEach(ev => {
      const row = document.createElement('div');
      row.className = 'adm-row-sub';
      const when = ev.created_at ? new Date(ev.created_at).toLocaleString('ru-RU') : '';
      let detail = '';
      try{
        if(ev.detail && typeof ev.detail === 'object'){
          detail = Object.keys(ev.detail).map(k => k + ': ' + String(ev.detail[k])).join(', ');
        }
      }catch(e){}
      row.textContent = (when ? when + ' · ' : '') + ev.event + (detail ? ' — ' + detail : '');
      row.title = row.textContent;
      box.append(row);
    });
  }catch(e){
    box.classList.add('muted');
    box.textContent = 'События недоступны: ' + e.message;
  }
}

function renderAdminOverview(){  const box = admEl('#adm-recent');
  if(!box) return;
  box.innerHTML = '';
  const list = adminState.users.slice().sort((a, b) => (b.created_at || 0) - (a.created_at || 0)).slice(0, 6);
  if(!list.length){
    box.innerHTML = '<div class="adm-row-sub">Пока нет данных</div>';
    return;
  }
  list.forEach(u => {
    const row = document.createElement('div');
    row.className = 'adm-row';
    const av = document.createElement('div');
    av.className = 'avatar';
    av.textContent = (u.name || u.username || '?').slice(0, 1).toUpperCase();
    const body = document.createElement('div');
    body.className = 'adm-row-body';
    const title = document.createElement('div');
    title.className = 'adm-row-title';
    title.textContent = u.name || 'Без имени';
    const sub = document.createElement('div');
    sub.className = 'adm-row-sub';
    sub.textContent = '@' + (u.username || '') + (u.created_at ? ' · ' + new Date(u.created_at).toLocaleDateString('ru-RU') : '');
    body.append(title, sub);
    row.append(av, body);
    box.append(row);
  });
}

function loadAdminUsers(){
  const box = admEl('#admin-users-list');
  if(box && adminState.tab === 'users') box.innerHTML = '<div class="adm-row-sub">Загрузка…</div>';
  adminApi('users').then(d => {
    adminState.users = d.users || [];
    const cnt = admEl('#adm-count-users');
    if(cnt) cnt.textContent = String(adminState.users.length);
    renderAdminUsers();
    renderAdminOverview();
  }).catch(e => {
    if(box) box.innerHTML = '<div class="adm-row-sub">' + e.message + '</div>';
  });
}

function adminUserMatches(u, q){
  if(!q) return true;
  const s = [(u.name || ''), (u.username || ''), (u.email || '')].join(' ').toLowerCase();
  return s.indexOf(q) >= 0;
}

function renderAdminUsers(){
  const box = admEl('#admin-users-list');
  if(!box) return;
  const q = (adminState.q || '').toLowerCase();
  const f = adminState.userFilter;
  const list = adminState.users.filter(u => {
    if(!adminUserMatches(u, q)) return false;
    if(f === 'banned') return !!u.banned;
    if(f === 'vip') return !!u.premium;
    if(f === 'online') return !!u.online;
    return true;
  });
  box.innerHTML = '';
  if(!list.length){
    box.innerHTML = '<div class="adm-row-sub">Никого не найдено</div>';
    return;
  }
  list.forEach(u => {
    const row = document.createElement('div');
    row.className = 'adm-row';

    const av = document.createElement('div');
    av.className = 'avatar';
    av.textContent = (u.name || u.username || '?').slice(0, 1).toUpperCase();
    if(u.color) av.style.background = u.color;

    const body = document.createElement('div');
    body.className = 'adm-row-body';

    const title = document.createElement('div');
    title.className = 'adm-row-title';
    title.append(document.createTextNode(u.name || 'Без имени'));
    if(u.banned){ const t = document.createElement('span'); t.className = 'adm-tag bad'; t.textContent = 'забанен'; title.append(t); }
    if(u.premium){ const t = document.createElement('span'); t.className = 'adm-tag vip'; t.textContent = 'VIP'; title.append(t); }
    if(u.online && !u.banned){ const t = document.createElement('span'); t.className = 'adm-tag on'; t.textContent = 'онлайн'; title.append(t); }
    const badges = (u.badges || '').split(',').filter(Boolean);
    badges.forEach(b => {
      const t = document.createElement('span');
      t.className = 'adm-tag';
      t.textContent = b === 'owner' ? 'владелец' : (b === 'verified' ? 'галочка' : b);
      title.append(t);
    });

    const sub = document.createElement('div');
    sub.className = 'adm-row-sub';
    const parts = ['@' + (u.username || '')];
    if(u.email) parts.push(u.email);
    if(u.coins) parts.push(u.coins + ' монет');
    if(u.premium){
      parts.push(u.premium_until
        ? 'VIP до ' + new Date(u.premium_until).toLocaleDateString('ru-RU')
        : 'VIP бессрочно');
    }
    if(u.created_at) parts.push('с ' + new Date(u.created_at).toLocaleDateString('ru-RU'));
    if(u.device) parts.push('устройство');
    sub.textContent = parts.join(' · ');

    body.append(title, sub);

    const acts = document.createElement('div');
    acts.className = 'adm-row-actions';

    const mk = (label, cls, fn) => {
      const b = document.createElement('button');
      b.className = 'adm-btn ' + (cls || '');
      b.textContent = label;
      b.onclick = fn;
      return b;
    };

    const hasVerified = (u.badges || '').split(',').indexOf('verified') >= 0;
    const hasOwner = (u.badges || '').split(',').indexOf('owner') >= 0;

    acts.append(
      mk('Подарок', '', async () => {
        const code = (window.prompt('Подарок: rose, heart, star, crown, rocket, diamond', 'rose') || '').trim();
        if(!code) return;
        try{
          await adminApi('gift', { user_id: u.id, gift_code: code });
          toast('Подарок выдан');
        }catch(e){ toast(e.message); }
      }),
      mk('Монеты', '', async () => {
        const v = window.prompt('Сколько монет начислить (можно минус):', '100');
        if(v === null) return;
        const amount = parseInt(v, 10);
        if(!amount){ return; }
        try{
          await adminApi('coins', { user_id: u.id, amount });
          toast('Баланс обновлён');
          loadAdminUsers();
        }catch(e){ toast(e.message); }
      }),
      mk(u.premium ? 'VIP ✓' : 'VIP', u.premium ? 'ok' : '', () => openVipModal(u)),
      mk(hasVerified ? 'Без галочки' : 'Галочка', '', async () => {
        try{
          await adminApi('badge', { user_id: u.id, badge: 'verified', on: !hasVerified });
          toast(hasVerified ? 'Галочка снята' : 'Галочка выдана');
          loadAdminUsers();
        }catch(e){ toast(e.message); }
      }),
      mk(hasOwner ? 'Без владельца' : 'Владелец', '', async () => {
        try{
          await adminApi('badge', { user_id: u.id, badge: 'owner', on: !hasOwner });
          toast(hasOwner ? 'Метка владельца снята' : 'Метка владельца выдана');
          loadAdminUsers();
        }catch(e){ toast(e.message); }
      }),
      mk(u.banned ? 'Разбанить' : 'Забанить', u.banned ? 'ok' : 'danger', async () => {
        try{
          await adminApi('ban', { user_id: u.id, banned: !u.banned });
          toast(u.banned ? 'Пользователь разбанен' : 'Пользователь забанен');
          loadAdminUsers(); loadAdminStats();
        }catch(e){ toast(e.message); }
      }),
      mk('Сбросить устройство', '', async () => {
        try{
          await adminApi('device-reset', { user_id: u.id });
          toast('Привязка к устройству снята');
          loadAdminUsers();
        }catch(e){ toast(e.message); }
      })
    );

    row.append(av, body, acts);
    box.append(row);
  });
}

function loadAdminChats(){
  const box = admEl('#admin-chats-list');
  if(box && adminState.tab === 'chats') box.innerHTML = '<div class="adm-row-sub">Загрузка…</div>';
  adminApi('chats').then(d => {
    adminState.chats = d.chats || [];
    const cnt = admEl('#adm-count-chats');
    if(cnt) cnt.textContent = String(adminState.chats.length);
    renderAdminChats();
  }).catch(e => {
    if(box) box.innerHTML = '<div class="adm-row-sub">' + e.message + '</div>';
  });
}

function renderAdminChats(){
  const box = admEl('#admin-chats-list');
  if(!box) return;
  const view = admEl('#admin-chat-view');
  if(adminState.chatId){
    box.classList.add('hidden');
    if(view) view.classList.remove('hidden');
    return;
  }
  box.classList.remove('hidden');
  if(view) view.classList.add('hidden');
  const q = (adminState.q || '').toLowerCase();
  const list = adminState.chats.filter(c => !q || String(c.title || '').toLowerCase().indexOf(q) >= 0);
  box.innerHTML = '';
  if(!list.length){
    box.innerHTML = '<div class="adm-row-sub">Чатов не найдено</div>';
    return;
  }
  list.forEach(c => {
    const row = document.createElement('div');
    row.className = 'adm-row clickable';
    const av = document.createElement('div');
    av.className = 'avatar';
    av.textContent = c.type === 'channel' ? '#' : (c.title || 'Ч').slice(0, 1).toUpperCase();
    const body = document.createElement('div');
    body.className = 'adm-row-body';
    const title = document.createElement('div');
    title.className = 'adm-row-title';
    title.textContent = c.title;
    const sub = document.createElement('div');
    sub.className = 'adm-row-sub';
    sub.textContent = c.members + ' участников · ' + c.msgs + ' сообщений';
    body.append(title, sub);
    const acts = document.createElement('div');
    acts.className = 'adm-row-actions';
    acts.textContent = 'Открыть →';
    acts.style.color = 'var(--muted)';
    acts.style.fontSize = '12px';
    row.append(av, body, acts);
    row.onclick = () => openAdminChat(c.id, c.title);
    box.append(row);
  });
}

async function openAdminChat(id, title){
  adminState.chatId = id;
  adminState.chatTitle = title || '';
  admEl('#admin-chat-title').textContent = title || 'Чат';
  admEl('#admin-chat-meta').textContent = '';
  const box = admEl('#admin-msgs');
  box.innerHTML = '<div class="adm-row-sub">Загрузка…</div>';
  renderAdminChats();
  try{
    const d = await adminApi('messages', { chat_id: id });
    box.innerHTML = '';
    const msgs = d.messages || [];
    if(!msgs.length){
      box.innerHTML = '<div class="adm-row-sub">Сообщений нет</div>';
      return;
    }
    admEl('#admin-chat-meta').textContent = msgs.length + ' сообщений';
    msgs.forEach(m => {
      const el = document.createElement('div');
      el.className = 'admin-msg';

      const head = document.createElement('div');
      head.className = 'adm-msg-head';
      const who = document.createElement('div');
      who.className = 'who';
      who.textContent = m.author;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = m.ts ? fmtClock(m.ts) : '';
      who.append(when);
      const del = document.createElement('button');
      del.className = 'adm-msg-del';
      del.textContent = 'Удалить';
      del.onclick = async () => {
        if(!window.confirm('Удалить сообщение?')) return;
        try{
          await adminApi('msg-delete', { message_id: m.id });
          el.remove();
          toast('Сообщение удалено');
        }catch(e){ toast(e.message); }
      };
      head.append(who, del);
      el.append(head);

      const media = m.media || '';
      const isVoice = m.kind === 'voice' || (m.kind === 'file' && m.text === 'voice');

      if(m.deleted){
        const t = document.createElement('div');
        t.className = 'txt';
        t.textContent = 'сообщение удалено';
        el.append(t);
      } else if(media && m.kind === 'photo'){
        const img = document.createElement('img');
        img.src = media;
        img.className = 'admin-media-photo';
        img.loading = 'lazy';
        img.onclick = () => openImage(media);
        el.append(img);
      } else if(media && (m.kind === 'video_note' || m.kind === 'video')){
        const v = document.createElement('video');
        v.src = media;
        v.controls = true;
        v.playsInline = true;
        v.className = 'admin-media-video';
        el.append(v);
      } else if(media && isVoice){
        const au = document.createElement('audio');
        au.src = media;
        au.controls = true;
        au.className = 'admin-media-audio';
        el.append(au);
      } else {
        const t = document.createElement('div');
        t.className = 'txt';
        if(media && m.kind === 'file'){
          const link = document.createElement('a');
          link.href = media;
          link.target = '_blank';
          link.rel = 'noopener';
          link.textContent = '📎 Открыть файл';
          t.append(link);
        } else {
          t.textContent = m.text || '';
        }
        el.append(t);
      }
      box.append(el);
    });
  }catch(e){
    box.innerHTML = '<div class="adm-row-sub">' + e.message + '</div>';
  }
}

function loadAdminOrders(){
  const box = admEl('#admin-orders-list');
  if(box && adminState.tab === 'orders') box.innerHTML = '<div class="adm-row-sub">Загрузка…</div>';
  adminApi('orders').then(d => {
    adminState.orders = d.orders || [];
    renderAdminOrders();
  }).catch(e => {
    if(box) box.innerHTML = '<div class="adm-row-sub">' + e.message + '</div>';
  });
}

function adminOrderStatus(status){
  if(status === 'paid') return ['оплачен', 'paid'];
  if(status === 'review') return ['проверить', 'review'];
  if(status === 'cancelled') return ['отменён', 'bad'];
  return ['ожидает', ''];
}

function renderAdminOrders(){
  const box = admEl('#admin-orders-list');
  if(!box) return;
  const q = (adminState.q || '').toLowerCase();
  const f = adminState.orderFilter;
  const list = adminState.orders.filter(o => {
    if(f === 'open' && (o.status === 'paid' || o.status === 'cancelled')) return false;
    if(f === 'paid' && o.status !== 'paid') return false;
    if(!q) return true;
    return ('#' + o.id + ' ' + (o.username || '') + ' ' + (o.name || '') + ' ' + (o.plan || '')).toLowerCase().indexOf(q) >= 0;
  });
  box.innerHTML = '';
  if(!list.length){
    box.innerHTML = '<div class="adm-row-sub">Заказов нет</div>';
    return;
  }
  list.forEach(o => {
    const row = document.createElement('div');
    row.className = 'adm-row';
    const body = document.createElement('div');
    body.className = 'adm-row-body';
    const title = document.createElement('div');
    title.className = 'adm-row-title';
    const [label, cls] = adminOrderStatus(o.status);
    title.append(document.createTextNode('#' + o.id + ' · ' + (o.name || o.username || '—')));
    const tag = document.createElement('span');
    tag.className = 'adm-tag ' + cls;
    tag.textContent = label;
    title.append(tag);
    const sub = document.createElement('div');
    sub.className = 'adm-row-sub';
    const when = o.created_at ? new Date(o.created_at).toLocaleString('ru-RU') : '';
    sub.textContent = '@' + (o.username || '') + ' · ' + o.plan + ' · ' + o.days + ' дн. · ' + o.amount + ' ₽' +
      (o.paid_via ? ' · ' + o.paid_via : '') + (when ? ' · ' + when : '');
    body.append(title, sub);

    const acts = document.createElement('div');
    acts.className = 'adm-row-actions';
    if(o.status !== 'paid'){
      const ok = document.createElement('button');
      ok.className = 'adm-btn ok';
      ok.textContent = 'Подтвердить';
      ok.onclick = async () => {
        try{
          await adminApi('order-confirm', { order_id: o.id, paid_amount: o.amount });
          toast('Оплата подтверждена, премиум выдан');
          loadAdminOrders(); loadAdminStats(); loadAdminUsers();
        }catch(e){ toast(e.message); }
      };
      acts.append(ok);
    }
    if(o.status !== 'cancelled' && o.status !== 'paid'){
      const cancel = document.createElement('button');
      cancel.className = 'adm-btn danger';
      cancel.textContent = 'Отменить';
      cancel.onclick = async () => {
        if(!window.confirm('Отменить заказ #' + o.id + '?')) return;
        try{
          await adminApi('order-cancel', { order_id: o.id });
          toast('Заказ отменён');
          loadAdminOrders(); loadAdminStats();
        }catch(e){ toast(e.message); }
      };
      acts.append(cancel);
    }
    row.append(body, acts);
    box.append(row);
  });
}

function loadAdminReports(){
  const box = admEl('#admin-reports-list');
  if(box && adminState.tab === 'reports') box.innerHTML = '<div class="adm-row-sub">Загрузка…</div>';
  adminApi('reports').then(d => {
    adminState.reports = d.reports || [];
    const open = adminState.reports.filter(r => r.status === 'new').length;
    const cnt = admEl('#adm-count-reports');
    if(cnt) cnt.textContent = open ? String(open) : '';
    renderAdminReports();
  }).catch(e => {
    if(box) box.innerHTML = '<div class="adm-row-sub">' + e.message + '</div>';
  });
}

function renderAdminReports(){
  const box = admEl('#admin-reports-list');
  if(!box) return;
  const q = (adminState.q || '').toLowerCase();
  const f = adminState.reportFilter;
  const list = adminState.reports.filter(r => {
    if(f === 'new' && r.status !== 'new') return false;
    if(!q) return true;
    return (r.text + ' ' + r.author + ' ' + r.reporter + ' ' + r.reason).toLowerCase().indexOf(q) >= 0;
  });
  box.innerHTML = '';
  if(!list.length){
    box.innerHTML = '<div class="adm-row-sub">Жалоб нет</div>';
    return;
  }
  list.forEach(r => {
    const row = document.createElement('div');
    row.className = 'adm-row';
    const body = document.createElement('div');
    body.className = 'adm-row-body';
    const title = document.createElement('div');
    title.className = 'adm-row-title';
    const kindLabel = r.kind === 'user' ? 'пользователь' : (r.kind === 'bug' ? 'баг' : 'сообщение');
    title.append(document.createTextNode('#' + r.id + ' · ' + kindLabel + ' · ' + (r.author || r.reporter || '')));
    const tag = document.createElement('span');
    tag.className = 'adm-tag ' + (r.status === 'new' ? 'bad' : 'on');
    tag.textContent = r.status === 'new' ? 'новая' : (r.status === 'done' ? 'обработана' : 'отклонена');
    title.append(tag);
    if(r.deleted){ const d = document.createElement('span'); d.className = 'adm-tag'; d.textContent = 'сообщение удалено'; title.append(d); }
    const sub = document.createElement('div');
    sub.className = 'adm-row-sub';
    const when = r.created_at ? new Date(r.created_at).toLocaleString('ru-RU') : '';
    sub.textContent = (r.chat_title ? r.chat_title + ' · ' : '') + 'от ' + (r.reporter || '—') +
      ' · ' + r.reason + (when ? ' · ' + when : '');
    const text = document.createElement('div');
    text.className = 'adm-row-sub';
    text.style.color = 'var(--text)';
    text.textContent = r.deleted ? '(сообщение удалено)' : (r.text || '(без текста)').slice(0, 160);
    body.append(title, sub, text);

    const acts = document.createElement('div');
    acts.className = 'adm-row-actions';
    const mk = (label, cls, fn) => {
      const b = document.createElement('button');
      b.className = 'adm-btn ' + (cls || '');
      b.textContent = label;
      b.onclick = fn;
      return b;
    };
    if(!r.deleted && r.message_id){
      acts.append(mk('Удалить сообщение', 'danger', async () => {
        try{
          await adminApi('msg-delete', { message_id: r.message_id });
          await adminApi('report-resolve', { report_id: r.id, status: 'done' });
          toast('Сообщение удалено');
          loadAdminReports();
        }catch(e){ toast(e.message); }
      }));
    }
    if(r.author_id && r.status === 'new'){
      acts.append(mk('Забанить автора', 'danger', async () => {
        try{
          await adminApi('ban', { user_id: r.author_id, banned: true });
          await adminApi('report-resolve', { report_id: r.id, status: 'done' });
          toast('Автор забанен');
          loadAdminReports(); loadAdminUsers(); loadAdminStats();
        }catch(e){ toast(e.message); }
      }));
    }
    if(r.status === 'new'){
      acts.append(mk('Отклонить', '', async () => {
        try{
          await adminApi('report-resolve', { report_id: r.id, status: 'rejected' });
          toast('Жалоба отклонена');
          loadAdminReports();
        }catch(e){ toast(e.message); }
      }));
    }
    row.append(body, acts);
    box.append(row);
  });
}

let adminVipUser = null;

function vipIsActive(u){
  if(!u || !u.premium) return false;
  const until = u.premium_until ? Date.parse(u.premium_until) : 0;
  return !until || until > Date.now();
}

function vipStatusText(u){
  if(!vipIsActive(u)) return 'VIP не активен';
  const until = u.premium_until ? Date.parse(u.premium_until) : 0;
  return until ? 'VIP активен до ' + new Date(until).toLocaleDateString('ru-RU') : 'VIP активен бессрочно';
}

function renderVipModal(){
  if(!adminVipUser) return;
  admEl('#vip-user').textContent = (adminVipUser.name || 'Без имени') + ' · @' + (adminVipUser.username || '');
  const cur = admEl('#vip-current');
  cur.textContent = vipStatusText(adminVipUser);
  cur.classList.toggle('on', vipIsActive(adminVipUser));
}

function openVipModal(user){
  adminVipUser = user;
  const input = admEl('#vip-days-input');
  if(input) input.value = '';
  document.querySelectorAll('[data-vip-days]').forEach(b => b.classList.remove('active'));
  renderVipModal();
  admEl('#vip-modal').classList.remove('hidden');
}

async function vipGrant(days){
  if(!adminVipUser) return;
  const d = Number(days) || 0;
  if(d < 1){ toast('Укажите срок в днях'); return; }
  const btn = admEl('#vip-grant');
  if(btn) btn.disabled = true;
  try{
    const r = await adminApi('premium', { user_id: adminVipUser.id, days: d });
    adminVipUser.premium = true;
    adminVipUser.premium_until = r.until || null;
    renderVipModal();
    toast(r.until ? 'VIP до ' + new Date(r.until).toLocaleDateString('ru-RU') : 'VIP выдан');
    loadAdminUsers(); loadAdminStats();
  }catch(e){
    toast(e.message);
  }finally{
    if(btn) btn.disabled = false;
  }
}

async function vipRevoke(){
  if(!adminVipUser) return;
  if(!window.confirm('Снять VIP с @' + (adminVipUser.username || '') + '?')) return;
  try{
    await adminApi('premium', { user_id: adminVipUser.id, revoke: true });
    adminVipUser.premium = false;
    adminVipUser.premium_until = null;
    renderVipModal();
    toast('VIP снят');
    loadAdminUsers(); loadAdminStats();
  }catch(e){ toast(e.message); }
}

admEl('#vip-grant').addEventListener('click', () => vipGrant(admEl('#vip-days-input').value));
admEl('#vip-revoke').addEventListener('click', vipRevoke);
document.querySelectorAll('[data-vip-days]').forEach(b => {
  b.addEventListener('click', () => {
    document.querySelectorAll('[data-vip-days]').forEach(x => x.classList.toggle('active', x === b));
    admEl('#vip-days-input').value = b.dataset.vipDays;
  });
});


function loadAdminBeta(){
  const box = admEl('#admin-beta-list');
  if(box && adminState.tab === 'beta') box.innerHTML = '<div class="adm-row-sub">Загрузка…</div>';
  adminApi('beta').then(d => {
    adminState.beta = d.requests || [];
    const n = adminState.beta.filter(r => r.status === 'new').length;
    const cnt = admEl('#adm-count-beta');
    if(cnt) cnt.textContent = n ? String(n) : '';
    renderAdminBeta();
  }).catch(e => {
    if(box) box.innerHTML = '<div class="adm-row-sub">' + e.message + '</div>';
  });
}

function renderAdminBeta(){
  const box = admEl('#admin-beta-list');
  if(!box) return;
  const list = adminState.beta || [];
  box.innerHTML = '';
  if(!list.length){
    box.innerHTML = '<div class="adm-row-sub">Заявок нет</div>';
    return;
  }
  list.forEach(r => {
    const row = document.createElement('div');
    row.className = 'adm-row';
    const body = document.createElement('div');
    body.className = 'adm-row-body';
    const title = document.createElement('div');
    title.className = 'adm-row-title';
    title.append(document.createTextNode((r.name || r.username || 'Пользователь')));
    const tag = document.createElement('span');
    tag.className = 'adm-tag ' + (r.status === 'new' ? '' : (r.status === 'approved' ? 'on' : 'bad'));
    tag.textContent = r.status === 'new' ? 'новая' : (r.status === 'approved' ? 'одобрена' : 'отклонена');
    title.append(tag);
    if(r.beta){ const b = document.createElement('span'); b.className = 'adm-tag on'; b.textContent = 'бета'; title.append(b); }
    const sub = document.createElement('div');
    sub.className = 'adm-row-sub';
    const when = r.created_at ? new Date(r.created_at).toLocaleString('ru-RU') : '';
    sub.textContent = '@' + (r.username || '') + (r.contact ? ' · ' + r.contact : '') + (when ? ' · ' + when : '');
    const about = document.createElement('div');
    about.className = 'adm-row-sub';
    about.style.color = 'var(--text)';
    about.textContent = r.about || '(без комментария)';
    body.append(title, sub, about);

    const acts = document.createElement('div');
    acts.className = 'adm-row-actions';
    if(r.status === 'new'){
      const ok = document.createElement('button');
      ok.className = 'adm-btn ok';
      ok.textContent = 'Одобрить';
      ok.onclick = async () => {
        try{ await adminApi('beta-decide', { request_id: r.id, approve: true }); toast('Доступ к бете выдан'); loadAdminBeta(); }
        catch(e){ toast(e.message); }
      };
      const no = document.createElement('button');
      no.className = 'adm-btn danger';
      no.textContent = 'Отклонить';
      no.onclick = async () => {
        try{ await adminApi('beta-decide', { request_id: r.id, approve: false }); toast('Заявка отклонена'); loadAdminBeta(); }
        catch(e){ toast(e.message); }
      };
      acts.append(ok, no);
    }
    row.append(body, acts);
    box.append(row);
  });
}

const ADMIN_LOGIN = 'hunterxxx';

function syncAdminVisibility(){
  const btn = document.querySelector('#profile-admin');
  if(!btn) return;
  const isOwner = !!(me && String(me.username || '').toLowerCase() === ADMIN_LOGIN);
  btn.classList.toggle('hidden', !isOwner);
}

document.querySelector('#profile-admin').addEventListener('click', () => {
  closeModal('profile');
  location.href = 'admin.html';
});
document.querySelector('#admin-close').addEventListener('click', () => {
  document.querySelector('#admin').classList.add('hidden');
});
document.querySelector('#admin-enter').addEventListener('click', adminEnter);
document.querySelector('#admin-pass').addEventListener('keydown', e => {
  if(e.key === 'Enter'){ e.preventDefault(); adminEnter(); }
});
document.querySelector('#admin-back').addEventListener('click', () => {
  adminState.chatId = null;
  adminState.chatTitle = '';
  admEl('#admin-msgs').innerHTML = '';
  renderAdminChats();
});
document.querySelector('#admin-reload').addEventListener('click', () => {
  loadAdminAll();
  toast('Обновлено');
});
document.querySelector('#admin-search').addEventListener('input', e => {
  adminState.q = (e.target.value || '').trim().toLowerCase();
  if(adminState.tab === 'users') renderAdminUsers();
  if(adminState.tab === 'chats') renderAdminChats();
  if(adminState.tab === 'orders') renderAdminOrders();
  if(adminState.tab === 'reports') renderAdminReports();
  if(adminState.tab === 'beta') renderAdminBeta();
});

document.querySelector('#admin').addEventListener('click', e => {
  const tab = e.target.closest('[data-admin-tab]');
  if(tab){ admSwitchTab(tab.dataset.adminTab); return; }

  const uf = e.target.closest('[data-user-filter]');
  if(uf){
    adminState.userFilter = uf.dataset.userFilter;
    document.querySelectorAll('[data-user-filter]').forEach(b => b.classList.toggle('active', b === uf));
    renderAdminUsers();
    return;
  }

  const of = e.target.closest('[data-order-filter]');
  if(of){
    adminState.orderFilter = of.dataset.orderFilter;
    document.querySelectorAll('[data-order-filter]').forEach(b => b.classList.toggle('active', b === of));
    renderAdminOrders();
    return;
  }

  const rf = e.target.closest('[data-report-filter]');
  if(rf){
    adminState.reportFilter = rf.dataset.reportFilter;
    document.querySelectorAll('[data-report-filter]').forEach(b => b.classList.toggle('active', b === rf));
    renderAdminReports();
  }
});

document.addEventListener('click', e => {
  if(e.target && e.target.id === 'vip-make'){
    const days = parseInt((document.querySelector('#vip-days') || {}).value || '', 10);
    if(!days || days <= 0){ toast('Укажите срок дней'); return; }
    adminApi('vipcode', { days }).then(d => {
      const el = document.querySelector('#vip-new-code');
      if(el) el.textContent = 'Код: ' + (d.code || '');
      if(navigator.clipboard && navigator.clipboard.writeText){
        try{ navigator.clipboard.writeText(d.code || ''); }catch(e){}
      }
      toast('Код создан и скопирован');
    }).catch(e => toast(e.message));
  }
});


// ---------------- МЕНЮ, МОНЕТЫ, ПОДАРКИ, РЫНОК, СТИКЕРЫ, БЕТА, PUSH ----------------

const GIFT_META = {
  rose: { e: '🌹', n: 'Роза', tier: 1 },
  heart: { e: '❤️', n: 'Сердце', tier: 2 },
  star: { e: '⭐', n: 'Звезда', tier: 2 },
  newyear: { e: '🎄', n: 'Новогодний подарок', tier: 3 },
  snowman: { e: '☃️', n: 'Снеговик', tier: 2 },
  ginger: { e: '🍪', n: 'Пряник', tier: 2 },
  crown: { e: '👑', n: 'Корона', tier: 3 },
  bell: { e: '🔔', n: 'Колокольчик', tier: 3 },
  snowglobe: { e: '🔮', n: 'Снежный шар', tier: 3 },
  rocket: { e: '🚀', n: 'Ракета', tier: 4 },
  sleigh: { e: '🛷', n: 'Сани', tier: 4 },
  firework: { e: '🎆', n: 'Фейерверк', tier: 4 },
  diamond: { e: '💎', n: 'Алмаз', tier: 4 },
  starnight: { e: '🌟', n: 'Звёздная ночь', tier: 4 },
  phoenix: { e: '🔥', n: 'Феникс', tier: 5 },
  holidaybox: { e: '🎁', n: 'Праздничная шкатулка', tier: 5 },
  galaxy: { e: '🌌', n: 'Галактика', tier: 5 },
  gift: { e: '🎁', n: 'Подарок', tier: 0 }
};

const FRAME_META = {
  frame_rose: { n: 'Розовая', e: '🌸' },
  frame_ocean: { n: 'Океан', e: '🌊' },
  frame_mint: { n: 'Мята', e: '🌿' },
  frame_neon: { n: 'Неон', e: '🟦' },
  frame_violet: { n: 'Фиолет', e: '💜' },
  frame_gold: { n: 'Золотая', e: '🟡' },
  frame_sun: { n: 'Солнце', e: '☀️' },
  frame_aurora: { n: 'Аврора', e: '🌌' },
  frame_fire: { n: 'Огонь', e: '🔥' },
  frame_emerald: { n: 'Изумруд', e: '💚' },
  frame_galaxy: { n: 'Галактика', e: '🌠' },
  frame_ruby: { n: 'Рубин', e: '♦️' },
  frame_ice: { n: 'Ледяная', e: '❄️' },
  frame_royal: { n: 'Королевская', e: '👑' },
  frame_rainbow: { n: 'Радужная', e: '🌈' },
  frame_phoenix: { n: 'Феникс', e: '🦅' },
  frame_silver: { n: 'Серебро', e: '🔘' },
  frame_coral: { n: 'Коралл', e: '🪸' },
  frame_wine: { n: 'Вино', e: '🍷' },
  frame_candy: { n: 'Карамель', e: '🍬' },
  frame_sapphire: { n: 'Сапфир', e: '💙' },
  frame_lemon: { n: 'Лимон', e: '🍋' },
  frame_angel: { n: 'Ангел', e: '👼' },
  frame_moon: { n: 'Луна', e: '🌙' },
  frame_mars: { n: 'Марс', e: '🔴' },
  frame_nebula: { n: 'Туманность', e: '🌫️' },
  frame_titanium: { n: 'Титан', e: '⚙️' },
  frame_jade: { n: 'Нефрит', e: '🟢' },
  frame_sungod: { n: 'Солнечный бог', e: '☀️' },
  frame_void: { n: 'Бездна', e: '🕳️' },
  frame_nova: { n: 'Нова', e: '💥' },
  frame_eternal: { n: 'Вечность', e: '♾️' }
};

const TIER_NAMES = { 1: 'Обычная', 2: 'Необычная', 3: 'Редкая', 4: 'Эпическая', 5: 'Легендарная' };
function tierName(t) { return TIER_NAMES[Number(t) || 0] || 'Подарок'; }
function itemMeta(code, kind) {
  if (kind === 'frame') return FRAME_META[code] || { n: code, e: '🖼' };
  return giftMeta(code);
}

const STYLE_META = {
  classic: { code: 'classic', name: 'Классический', rarity: 1, rarity_name: 'Обычная', multiplier: 1, animation: 'classic' },
  neon: { code: 'neon', name: 'Неон', rarity: 2, rarity_name: 'Необычная', multiplier: 1.5, animation: 'neon' },
  candy: { code: 'candy', name: 'Карамель', rarity: 2, rarity_name: 'Необычная', multiplier: 1.5, animation: 'candy' },
  snow: { code: 'snow', name: 'Снежная', rarity: 2, rarity_name: 'Необычная', multiplier: 1.55, animation: 'snow' },
  emerald: { code: 'emerald', name: 'Изумруд', rarity: 2, rarity_name: 'Необычная', multiplier: 1.6, animation: 'emerald' },
  ocean: { code: 'ocean', name: 'Океан', rarity: 2, rarity_name: 'Необычная', multiplier: 1.65, animation: 'ocean' },
  bubble: { code: 'bubble', name: 'Пузырьки', rarity: 2, rarity_name: 'Необычная', multiplier: 1.7, animation: 'bubble' },
  gold: { code: 'gold', name: 'Золото', rarity: 3, rarity_name: 'Редкая', multiplier: 2.5, animation: 'gold' },
  sunset: { code: 'sunset', name: 'Закат', rarity: 3, rarity_name: 'Редкая', multiplier: 2.6, animation: 'sunset' },
  aurora: { code: 'aurora', name: 'Аврора', rarity: 3, rarity_name: 'Редкая', multiplier: 2.7, animation: 'aurora' },
  royal: { code: 'royal', name: 'Королевская', rarity: 3, rarity_name: 'Редкая', multiplier: 2.8, animation: 'royal' },
  sakura: { code: 'sakura', name: 'Сакура', rarity: 3, rarity_name: 'Редкая', multiplier: 2.9, animation: 'sakura' },
  crimson: { code: 'crimson', name: 'Багровая', rarity: 3, rarity_name: 'Редкая', multiplier: 3, animation: 'crimson' },
  ice: { code: 'ice', name: 'Лёд', rarity: 4, rarity_name: 'Эпическая', multiplier: 4, animation: 'ice' },
  frost: { code: 'frost', name: 'Мороз', rarity: 4, rarity_name: 'Эпическая', multiplier: 4.2, animation: 'frost' },
  galaxy: { code: 'galaxy', name: 'Галактика', rarity: 4, rarity_name: 'Эпическая', multiplier: 4.4, animation: 'galaxy' },
  crystal: { code: 'crystal', name: 'Кристалл', rarity: 4, rarity_name: 'Эпическая', multiplier: 4.6, animation: 'crystal' },
  storm: { code: 'storm', name: 'Гроза', rarity: 4, rarity_name: 'Эпическая', multiplier: 4.8, animation: 'storm' },
  mystic: { code: 'mystic', name: 'Мистика', rarity: 4, rarity_name: 'Эпическая', multiplier: 5, animation: 'mystic' },
  legend: { code: 'legend', name: 'Легенда', rarity: 5, rarity_name: 'Легендарная', multiplier: 7, animation: 'legend' },
  divine: { code: 'divine', name: 'Божественная', rarity: 5, rarity_name: 'Легендарная', multiplier: 5.5, animation: 'divine' },
  cosmos: { code: 'cosmos', name: 'Космос', rarity: 5, rarity_name: 'Легендарная', multiplier: 6, animation: 'cosmos' },
  prism: { code: 'prism', name: 'Призма', rarity: 5, rarity_name: 'Легендарная', multiplier: 6.5, animation: 'prism' },
  infinity: { code: 'infinity', name: 'Бесконечность', rarity: 5, rarity_name: 'Легендарная', multiplier: 8, animation: 'infinity' },
  holiday: { code: 'holiday', name: 'Праздничная', rarity: 5, rarity_name: 'Легендарная', multiplier: 9, animation: 'holiday' },
  garland: { code: 'garland', name: 'Гирлянда', rarity: 2, rarity_name: 'Необычная', multiplier: 2, animation: 'garland' },
  flakes: { code: 'flakes', name: 'Снежинки', rarity: 2, rarity_name: 'Необычная', multiplier: 2, animation: 'flakes' },
  bells: { code: 'bells', name: 'Колокольчики', rarity: 2, rarity_name: 'Необычная', multiplier: 2, animation: 'bells' },
  lights: { code: 'lights', name: 'Огоньки', rarity: 2, rarity_name: 'Необычная', multiplier: 2, animation: 'lights' },
  baubles: { code: 'baubles', name: 'Шары', rarity: 3, rarity_name: 'Редкая', multiplier: 2.5, animation: 'baubles' },
  ribbon: { code: 'ribbon', name: 'Ленты', rarity: 3, rarity_name: 'Редкая', multiplier: 2.5, animation: 'ribbon' },
  gingerbread: { code: 'gingerbread', name: 'Прянички', rarity: 3, rarity_name: 'Редкая', multiplier: 2.5, animation: 'gingerbread' },
  tangerine: { code: 'tangerine', name: 'Мандарины', rarity: 3, rarity_name: 'Редкая', multiplier: 2.5, animation: 'tangerine' },
  giftboxes: { code: 'giftboxes', name: 'Подарочки', rarity: 4, rarity_name: 'Эпическая', multiplier: 3.5, animation: 'giftboxes' },
  cracker: { code: 'cracker', name: 'Хлопушка', rarity: 4, rarity_name: 'Эпическая', multiplier: 3.5, animation: 'cracker' },
  wreath: { code: 'wreath', name: 'Венок', rarity: 4, rarity_name: 'Эпическая', multiplier: 3.5, animation: 'wreath' },
  candles: { code: 'candles', name: 'Свечи', rarity: 4, rarity_name: 'Эпическая', multiplier: 3.5, animation: 'candles' },
  star: { code: 'star', name: 'Звёздочка', rarity: 5, rarity_name: 'Легендарная', multiplier: 5, animation: 'star' },
  confetti: { code: 'confetti', name: 'Конфетти', rarity: 5, rarity_name: 'Легендарная', multiplier: 5, animation: 'confetti' },
  salute: { code: 'salute', name: 'Салют', rarity: 5, rarity_name: 'Легендарная', multiplier: 5, animation: 'salute' }
};
const STYLE_ORDER = ['classic', 'neon', 'candy', 'snow', 'emerald', 'ocean', 'bubble', 'gold', 'sunset', 'aurora', 'royal', 'sakura', 'crimson', 'ice', 'frost', 'galaxy', 'crystal', 'storm', 'mystic', 'legend', 'divine', 'cosmos', 'prism', 'infinity', 'holiday', 'garland', 'flakes', 'bells', 'lights', 'baubles', 'ribbon', 'gingerbread', 'tangerine', 'giftboxes', 'cracker', 'wreath', 'candles', 'star', 'confetti', 'salute'];
const STYLE_ICON = {
  classic: '✦', neon: '⚡', candy: '🍭', snow: '❄️', emerald: '💚', ocean: '🌊', bubble: '🫧',
  gold: '✨', sunset: '🌅', aurora: '🌌', royal: '👑', sakura: '🌸', crimson: '🔥',
  ice: '🧊', frost: '🌨️', galaxy: '🌠', crystal: '💎', storm: '⛈️', mystic: '🔮',
  legend: '🏆', divine: '👼', cosmos: '🪐', prism: '🌈', infinity: '♾️', holiday: '🎁',
  garland: '🎊', flakes: '❄', bells: '🔔', lights: '💡', baubles: '🔮', ribbon: '🎀',
  gingerbread: '🍪', tangerine: '🍊', giftboxes: '🎁', cracker: '💥', wreath: '🎄', candles: '🕯️',
  star: '⭐', confetti: '🎉', salute: '🎆'
};
function styleIcon(code) { return STYLE_ICON[code] || '✦'; }
let SERVER_STYLES = null;

function styleOrder() {
  return (SERVER_STYLES && SERVER_STYLES.length)
    ? SERVER_STYLES.slice().sort((a, b) => Number(a.sort || a.rarity || 0) - Number(b.sort || b.rarity || 0))
    : STYLE_ORDER.map(c => STYLE_META[c]);
}
function styleMeta(code) {
  const arr = styleOrder();
  return arr.find(s => s.code === code) || STYLE_META[code] || STYLE_META.classic;
}
function styleMult(code) {
  const s = styleMeta(code);
  return Number(s && s.multiplier ? s.multiplier : 1);
}
function giftStylePrice(basePrice, style) {
  return Math.ceil((Number(basePrice) || 0) * styleMult(style));
}
function styleClass(style) {
  return 'style-' + (STYLE_META[style] ? style : 'classic');
}
function styleLabel(style) {
  const s = styleMeta(style);
  return styleIcon(s.code) + ' ' + s.name;
}
function maxStyleRarity() {
  return styleOrder().reduce((m, s) => Math.max(m, Number(s.rarity || 1)), 1);
}

let marketCache = null;
let shopCache = null;
let shopTab = 'market';
let marketFilter = { q: '', kind: 'all', rarity: 'all', sort: 'new' };
let upgradeCtx = null;
let catalogStyle = {};
let giftStyleDraft = {};
let giftPickStyle = 'classic';
let wheelState = null;
let wheelSpinTimer = null;
let giftTarget = null;
let giftPick = null;
let stickerPacks = [];
let packDraft = 0;
let betaCache = null;

function giftMeta(code) {
  return GIFT_META[code] || { e: '🎁', n: code, tier: 0 };
}

const STYLE_DECO = {
  classic: [],
  neon: ['spark'],
  candy: ['confetti', 'ribbon'],
  snow: ['flakes', 'star'],
  emerald: ['baubles', 'spark'],
  ocean: ['spark', 'flakes'],
  bubble: ['baubles', 'spark'],
  gold: ['star', 'spark'],
  sunset: ['spark', 'ribbon'],
  aurora: ['flakes', 'spark'],
  royal: ['crown', 'ribbon'],
  sakura: ['flakes', 'spark'],
  crimson: ['spark', 'salute'],
  ice: ['flakes', 'spark'],
  frost: ['flakes', 'star'],
  galaxy: ['star', 'spark'],
  crystal: ['baubles', 'spark'],
  storm: ['spark', 'light'],
  mystic: ['star', 'spark'],
  legend: ['crown', 'star', 'spark'],
  divine: ['star', 'spark'],
  cosmos: ['star', 'flakes'],
  prism: ['confetti', 'spark'],
  infinity: ['star', 'spark'],
  holiday: ['flakes', 'star', 'giftbox', 'garland'],
  garland: ['garland', 'light'],
  flakes: ['flakes', 'star'],
  bells: ['bell', 'ribbon'],
  lights: ['light', 'spark'],
  baubles: ['baubles', 'star'],
  ribbon: ['ribbon', 'spark'],
  gingerbread: ['ginger', 'ribbon'],
  tangerine: ['tangerine', 'spark'],
  giftboxes: ['giftbox', 'ribbon'],
  cracker: ['confetti', 'spark'],
  wreath: ['wreath', 'ribbon'],
  candles: ['candle', 'star'],
  star: ['star', 'spark', 'crown'],
  confetti: ['confetti', 'spark'],
  salute: ['salute', 'spark']
};
function styleDecoTokens(style) {
  return STYLE_DECO[style] || STYLE_DECO[styleMeta(style).code] || [];
}
function newyearTreeSVG(style) {
  const st = STYLE_META[style] ? style : 'classic';
  const tokens = styleDecoTokens(st);
  const has = t => tokens.indexOf(t) >= 0;
  const name = (STYLE_META[st] || {}).name || 'Классический';
  let deco = '';
  if (has('wreath')) deco += '<circle cx="50" cy="52" r="42" fill="none" stroke="#2fa55f" stroke-width="4" stroke-dasharray="7 5" opacity=".85"/>';
  if (has('star') || has('crown')) {
    deco += '<polygon points="50,3 55.5,14 67.5,15.5 58.5,24 61,36 50,29.5 39,36 41.5,24 32.5,15.5 44.5,14" fill="#ffd84d" stroke="#f0a500" stroke-width="1.5" stroke-linejoin="round"/>';
  }
  if (has('crown')) {
    deco += '<path d="M34 22 L38 12 L44 19 L50 8 L56 19 L62 12 L66 22 Z" fill="#ffe58a" stroke="#f0a500" stroke-width="1.5" stroke-linejoin="round"/>';
  }
  if (has('ribbon')) {
    deco += '<path d="M50 34 C44 27 36 29 38 36 C41 40 46 38 50 34 Z" fill="#ff6b9d"/><path d="M50 34 C56 27 64 29 62 36 C59 40 54 38 50 34 Z" fill="#ff6b9d"/><circle cx="50" cy="34" r="3" fill="#ffd84d"/>';
  }
  if (has('garland') || has('light')) {
    deco += '<polyline points="30,48 40,54 52,46 62,54 72,47" fill="none" stroke="#ffe58a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>';
    deco += '<polyline points="26,64 37,70 49,62 61,70 75,63" fill="none" stroke="#ffd84d" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" opacity=".85"/>';
    if (has('light')) {
      deco += '<circle cx="30" cy="48" r="2" fill="#ff5d7a"/><circle cx="52" cy="46" r="2" fill="#6ec6ff"/><circle cx="72" cy="47" r="2" fill="#ffe58a"/><circle cx="26" cy="64" r="2" fill="#6ec6ff"/><circle cx="49" cy="62" r="2" fill="#ff5d7a"/><circle cx="75" cy="63" r="2" fill="#c79bff"/>';
    }
  }
  if (has('baubles') || has('spark')) {
    deco += '<circle cx="36" cy="56" r="3.2" fill="#ff5d7a"/><circle cx="60" cy="50" r="3" fill="#ffd84d"/><circle cx="50" cy="66" r="3.4" fill="#6ec6ff"/><circle cx="28" cy="73" r="3" fill="#c79bff"/><circle cx="68" cy="71" r="3.2" fill="#ff8f4d"/><circle cx="44" cy="79" r="2.8" fill="#fff"/><circle cx="59" cy="81" r="2.8" fill="#ff5d7a"/>';
  }
  if (has('ginger')) {
    deco += '<circle cx="33" cy="68" r="4.5" fill="#c47a3a" stroke="#8a552b" stroke-width="1"/><circle cx="64" cy="76" r="4" fill="#c47a3a" stroke="#8a552b" stroke-width="1"/><circle cx="47" cy="57" r="3.6" fill="#d18a47" stroke="#8a552b" stroke-width="1"/>';
  }
  if (has('tangerine')) {
    deco += '<circle cx="30" cy="56" r="4.5" fill="#ff9a2e" stroke="#d66a00" stroke-width="1"/><circle cx="65" cy="64" r="5" fill="#ff9a2e" stroke="#d66a00" stroke-width="1"/><circle cx="52" cy="78" r="4.2" fill="#ffb347" stroke="#d66a00" stroke-width="1"/>';
  }
  if (has('bell')) {
    deco += '<path d="M66 60 C66 54 78 54 78 60 L81 70 L63 70 Z" fill="#ffd84d" stroke="#c9931a" stroke-width="1.2"/><circle cx="72" cy="73" r="2.2" fill="#ffd84d"/>';
  }
  if (has('flakes')) {
    deco += '<circle cx="22" cy="27" r="1.8" fill="#fff" opacity=".95"/><circle cx="79" cy="33" r="1.5" fill="#dff4ff" opacity=".9"/><circle cx="70" cy="15" r="1.3" fill="#fff"/><circle cx="18" cy="58" r="1.2" fill="#dff4ff"/><circle cx="84" cy="52" r="1.2" fill="#fff"/>';
  }
  if (has('giftbox') || has('holiday')) {
    deco += '<rect x="15" y="86" width="12" height="9" rx="2" fill="#ff5d7a"/><rect x="16.5" y="86" width="3" height="9" fill="#ffe58a"/><rect x="73" y="86" width="12" height="9" rx="2" fill="#5aa9ff"/><rect x="74.5" y="86" width="3" height="9" fill="#ffe58a"/>';
  }
  if (has('candle')) {
    deco += '<rect x="18" y="76" width="6" height="13" rx="1.5" fill="#fff3c4"/><path d="M21 70 C18 74 24 74 21 70 Z" fill="#ffb347"/><rect x="77" y="78" width="6" height="11" rx="1.5" fill="#ffe08a"/><path d="M80 73 C77 77 83 77 80 73 Z" fill="#ff8f4d"/>';
  }
  if (has('salute') || has('confetti') || has('cracker')) {
    deco += '<path d="M15 18 L22 23 M15 10 L22 13 M9 18 L13 25" stroke="#ff7ad9" stroke-width="1.8" stroke-linecap="round"/><path d="M85 18 L78 23 M85 10 L78 13 M91 18 L87 25" stroke="#67e8f9" stroke-width="1.8" stroke-linecap="round"/>';
  }
  const spark = has('spark')
    ? '<circle cx="20" cy="34" r="1.3" fill="#fff"/><circle cx="80" cy="44" r="1.2" fill="#ffe58a"/><circle cx="63" cy="18" r="1" fill="#fff"/>'
    : '';
  return '<svg class="ny-tree ny-tree-style" viewBox="0 0 100 100" role="img" aria-label="Ёлочка · стиль ' + escHtml(name) + '">' +
    '<rect x="44" y="81" width="12" height="11" rx="2" fill="#8a552b"/>' +
    '<polygon points="50,24 34,48 66,48" fill="#2fa55f"/>' +
    '<polygon points="50,40 27,66 73,66" fill="#278f53"/>' +
    '<polygon points="50,56 18,86 82,86" fill="#1f7a46"/>' +
    '<path d="M50 24 L66 48 M50 40 L73 66 M50 56 L82 86" stroke="#1b6b3d" stroke-width="1.3" opacity=".5" fill="none"/>' +
    deco + spark +
    '</svg>';
}
function styleDecoHTML(style) {
  const tokens = styleDecoTokens(style);
  if (!tokens.length) return '';
  const has = t => tokens.indexOf(t) >= 0;
  let h = '';
  if (has('crown')) h += '<span class="gdeco gdeco-crown" aria-hidden="true">♛</span>';
  if (has('star')) h += '<span class="gdeco gdeco-star" aria-hidden="true">★</span>';
  if (has('garland')) h += '<span class="gdeco gdeco-garland" aria-hidden="true"></span>';
  if (has('light')) h += '<span class="gdeco gdeco-lights" aria-hidden="true"><i></i><i></i><i></i></span>';
  if (has('baubles')) h += '<span class="gdeco gdeco-baubles" aria-hidden="true"><i></i><i></i></span>';
  if (has('flakes')) h += '<span class="gdeco gdeco-flakes" aria-hidden="true">❄</span>';
  if (has('ribbon')) h += '<span class="gdeco gdeco-ribbon" aria-hidden="true">🎀</span>';
  if (has('bell')) h += '<span class="gdeco gdeco-bell" aria-hidden="true">🔔</span>';
  if (has('ginger')) h += '<span class="gdeco gdeco-ginger" aria-hidden="true">🍪</span>';
  if (has('tangerine')) h += '<span class="gdeco gdeco-tangerine" aria-hidden="true">🍊</span>';
  if (has('giftbox')) h += '<span class="gdeco gdeco-giftbox" aria-hidden="true">🎁</span>';
  if (has('candle')) h += '<span class="gdeco gdeco-candle" aria-hidden="true">🕯️</span>';
  if (has('wreath')) h += '<span class="gdeco gdeco-wreath" aria-hidden="true"></span>';
  if (has('confetti')) h += '<span class="gdeco gdeco-confetti" aria-hidden="true">✦</span>';
  if (has('salute')) h += '<span class="gdeco gdeco-salute" aria-hidden="true">🎆</span>';
  if (has('cracker')) h += '<span class="gdeco gdeco-cracker" aria-hidden="true">🎉</span>';
  if (has('spark')) h += '<span class="gdeco gdeco-spark s1" aria-hidden="true">✦</span><span class="gdeco gdeco-spark s2" aria-hidden="true">✧</span>';
  return h;
}
const DECOR_STYLE_ORDER = ['garland', 'flakes', 'bells', 'lights', 'baubles', 'wreath', 'gingerbread', 'tangerine', 'giftboxes', 'star', 'confetti', 'salute', 'ribbon', 'cracker', 'candles'];
const DECOR_INDEX = {};
DECOR_STYLE_ORDER.forEach((c, i) => { DECOR_INDEX[c] = i; });
const ROSE_COLORS = ['#e63950', '#ff7aa8', '#fff1f5', '#ffd24a', '#ff8a3d', '#b48cff', '#5aa9ff', '#2fd3c0', '#e552d1', '#ffb38a', '#9be36b', '#b3123f', '#e9c86b', '#8a93b5', '#ff4f9a'];
const GALAXY_COLORS = [
  ['#6d28d9', '#22d3ee', '#f472b6'], ['#1d4ed8', '#93c5fd', '#e0f2fe'], ['#92400e', '#fbbf24', '#fde68a'],
  ['#312e81', '#a78bfa', '#f472b6'], ['#831843', '#fb7185', '#fda4af'], ['#701a75', '#e879f9', '#67e8f9'],
  ['#78350f', '#f59e0b', '#fcd34d'], ['#9a3412', '#fb923c', '#fde047'], ['#1e3a8a', '#38bdf8', '#a78bfa'],
  ['#4c1d95', '#c084fc', '#fbbf24'], ['#064e3b', '#34d399', '#a7f3d0'], ['#7c2d12', '#f97316', '#fde68a'],
  ['#1e1b4b', '#fde68a', '#ffffff'], ['#581c87', '#f472b6', '#22d3ee'], ['#0c4a6e', '#38bdf8', '#f472b6']
];
const STAR_COLORS = [
  ['#ffd84d', '#fff3c0'], ['#e0f2fe', '#ffffff'], ['#ff8ad4', '#ffe0f0'], ['#67e8f9', '#dff4ff'],
  ['#c084fc', '#f0d5ff'], ['#fb923c', '#ffd7a8'], ['#fde047', '#fff7cc'], ['#a7f3d0', '#ecfdf5'],
  ['#f472b6', '#fbcfe8'], ['#93c5fd', '#dbeafe'], ['#fbbf24', '#fef3c7'], ['#e879f9', '#fae8ff'],
  ['#fca5a5', '#fee2e2'], ['#facc15', '#fef9c3'], ['#f0abfc', '#fdf4ff']
];
const FIREWORK_COLORS = [
  ['#ffd84d', '#ff7ad9'], ['#67e8f9', '#a78bfa'], ['#ff7ad9', '#ffe58a'], ['#4ade80', '#fde047'],
  ['#fb923c', '#f472b6'], ['#38bdf8', '#e0f2fe'], ['#f472b6', '#fbbf24'], ['#c084fc', '#22d3ee'],
  ['#fde047', '#ff8a3d'], ['#34d399', '#f0abfc'], ['#f87171', '#fde68a'], ['#60a5fa', '#f472b6'],
  ['#fbbf24', '#34d399'], ['#e879f9', '#93c5fd'], ['#fff7cc', '#ff7ad9']
];
const GINGER_COLORS = [
  ['#c47a3a', '#fff3dc'], ['#b96d33', '#fff8ec'], ['#d18a47', '#ffe9c4'], ['#a85e2a', '#fff1d6'],
  ['#cf8a4a', '#fde2c4'], ['#d69a5a', '#ffffff'], ['#b06a32', '#fff0d0'], ['#e0ad6a', '#fff8ec'],
  ['#c98a5a', '#ffe6c8'], ['#be7435', '#fff4e0'], ['#e3b377', '#fffaf2'], ['#c47a3a', '#ffe0ec'],
  ['#b87942', '#e0f7ec'], ['#d99d62', '#fff7e0'], ['#a85e2a', '#ece2ff']
];
function gvStarPoints(cx, cy, R, points, inner, rot) {
  const n = Math.max(3, points);
  const rIn = R * (inner || 0.45);
  const out = [];
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI * (rot || -90) / 180) + i * Math.PI / n;
    const rr = i % 2 ? rIn : R;
    out.push((cx + Math.cos(a) * rr).toFixed(1) + ',' + (cy + Math.sin(a) * rr).toFixed(1));
  }
  return out.join(' ');
}
function gvRoseHead(x, y, r, color, delay) {
  let petals = '';
  for (let i = 0; i < 5; i++) {
    petals += '<ellipse cx="0" cy="' + (-r * 0.36).toFixed(1) + '" rx="' + (r * 0.42).toFixed(1) + '" ry="' + (r * 0.62).toFixed(1) + '" fill="rgba(0,0,0,.14)" transform="rotate(' + (i * 72) + ')"/>';
  }
  return '<g transform="translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ')"><g class="gv-rose-bloom" style="animation-delay:' + (delay || 0).toFixed(2) + 's">' +
    '<circle r="' + r.toFixed(1) + '" fill="' + color + '" stroke="rgba(0,0,0,.2)" stroke-width="1"/>' +
    petals +
    '<circle r="' + (r * 0.62).toFixed(1) + '" fill="' + color + '" stroke="rgba(255,255,255,.45)" stroke-width="1"/>' +
    '<path d="M ' + (-r * 0.34).toFixed(1) + ' 0 A ' + (r * 0.34).toFixed(1) + ' ' + (r * 0.34).toFixed(1) + ' 0 1 1 ' + (r * 0.34).toFixed(1) + ' 0" fill="none" stroke="rgba(255,255,255,.65)" stroke-width="1.2"/>' +
    '<circle r="' + (r * 0.18).toFixed(1) + '" fill="rgba(0,0,0,.17)"/>' +
    '</g></g>';
}
function roseVisualSVG(idx) {
  const color = ROSE_COLORS[idx] || ROSE_COLORS[0];
  const counts = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27, 29];
  const n = counts[idx] || 1;
  const open = '<svg class="gv-svg gv-svg-rose" viewBox="0 0 100 100" role="img" aria-label="Роза: букет из ' + n + ' цветков" aria-hidden="true">';
  if (n === 1) {
    return open +
      '<path d="M50 60 C50 72 50 86 50 98" stroke="#2f8a55" stroke-width="5" stroke-linecap="round" fill="none"/>' +
      '<ellipse cx="63" cy="76" rx="12" ry="5.5" transform="rotate(-32 63 76)" fill="#3aa865"/>' +
      '<ellipse cx="37" cy="84" rx="11" ry="5" transform="rotate(32 37 84)" fill="#2f8a55"/>' +
      '<ellipse cx="61" cy="90" rx="9" ry="4.2" transform="rotate(-22 61 90)" fill="#2f8a55"/>' +
      gvRoseHead(50, 40, 23, color, 0) +
      '<circle cx="24" cy="28" r="2.2" fill="#fff3c4" opacity=".9"/><circle cx="78" cy="22" r="1.6" fill="#fff" opacity=".8"/>' +
      '</svg>';
  }
  const heads = [];
  if (n === 3) {
    heads.push([28, 40, 12], [50, 25, 14], [72, 40, 12]);
  } else if (n === 5) {
    heads.push([22, 42, 10], [38, 26, 11], [52, 20, 12], [66, 26, 11], [80, 42, 10]);
  } else if (n === 7) {
    heads.push([20, 44, 9], [35, 30, 10], [50, 22, 11], [65, 30, 10], [80, 44, 9], [38, 47, 9], [62, 47, 9]);
  } else {
    let rem = n;
    const baseR = Math.max(3.6, Math.min(11, 32 / Math.sqrt(n)));
    heads.push([50, 31, baseR * 1.25]); rem--;
    let ringIndex = 1;
    while (rem > 0 && ringIndex <= 3) {
      const slots = ringIndex === 1 ? 6 : (ringIndex === 2 ? 12 : 18);
      const take = Math.min(slots, rem);
      const rad = baseR * (1.55 * ringIndex + 0.55);
      const rHead = baseR * (ringIndex === 1 ? 0.92 : (ringIndex === 2 ? 0.75 : 0.64));
      for (let k = 0; k < take; k++) {
        const a = (-90 - 180 / take + k * (360 / take) + ringIndex * 11) * Math.PI / 180;
        heads.push([50 + Math.cos(a) * rad, 33 + Math.sin(a) * rad * 0.86, rHead]);
      }
      rem -= take;
      ringIndex++;
    }
  }
  let stems = '';
  heads.forEach((h, i) => {
    if (i > 11) return;
    stems += '<line x1="' + h[0].toFixed(1) + '" y1="' + (h[1] + h[2] * 0.35).toFixed(1) + '" x2="50" y2="72" stroke="#2f8a55" stroke-width="' + (n > 13 ? 1.2 : 1.8) + '" opacity=".72"/>';
  });
  const leafPos = [[21, 69, -32], [79, 69, 32], [29, 57, -52], [71, 57, 52]];
  let leaves = '';
  leafPos.forEach((lp, i) => {
    leaves += '<ellipse cx="' + lp[0] + '" cy="' + lp[1] + '" rx="11" ry="5" transform="rotate(' + lp[2] + ' ' + lp[0] + ' ' + lp[1] + ')" fill="' + (i % 2 ? '#3aa865' : '#2f8a55') + '"/>';
  });
  let blooms = '';
  heads.forEach((h, i) => { blooms += gvRoseHead(h[0], h[1], h[2], color, (i % 7) * 0.15); });
  const wrap = '<path d="M30 64 L70 64 L61 97 L39 97 Z" fill="#f7ecdf" stroke="rgba(0,0,0,.14)" stroke-width="1.5"/>' +
    '<path d="M37 64 L50 94 L63 64" fill="none" stroke="rgba(120,90,60,.2)" stroke-width="1.2"/>' +
    '<path d="M50 67 C44 59 34 61 36 68 C39 72 46 70 50 67 Z" fill="' + color + '" opacity=".92"/>' +
    '<path d="M50 67 C56 59 66 61 64 68 C61 72 54 70 50 67 Z" fill="' + color + '" opacity=".92"/>' +
    '<circle cx="50" cy="67" r="2.6" fill="#ffd84d"/>';
  return open + stems + leaves + wrap + blooms + '</svg>';
}
function galaxyVisualSVG(idx) {
  const c = GALAXY_COLORS[idx] || GALAXY_COLORS[0];
  const rot = idx * 24;
  let stars = '';
  for (let k = 0; k < 9; k++) {
    const a = (idx * 37 + k * 113) * Math.PI / 180;
    const rad = 12 + ((idx + k * 3) % 30);
    const x = 50 + Math.cos(a) * rad, y = 50 + Math.sin(a) * rad;
    stars += '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (k % 3 ? 1 : 1.6) + '" fill="' + (k % 2 ? '#fff' : c[2]) + '" opacity=".85"/>';
  }
  const cpts = [];
  for (let k = 0; k < 5; k++) {
    const a = (idx * 31 + k * 66) * Math.PI / 180;
    const rad = 17 + ((idx + k) % 3) * 8;
    cpts.push([50 + Math.cos(a) * rad, 50 + Math.sin(a) * rad]);
  }
  let cons = '';
  for (let k = 0; k < cpts.length - 1; k++) {
    cons += '<line x1="' + cpts[k][0].toFixed(1) + '" y1="' + cpts[k][1].toFixed(1) + '" x2="' + cpts[k + 1][0].toFixed(1) + '" y2="' + cpts[k + 1][1].toFixed(1) + '" stroke="#fff" stroke-width="1" opacity=".8"/>';
  }
  if (idx % 2 === 0) {
    cons += '<line x1="' + cpts[4][0].toFixed(1) + '" y1="' + cpts[4][1].toFixed(1) + '" x2="' + cpts[0][0].toFixed(1) + '" y2="' + cpts[0][1].toFixed(1) + '" stroke="#fff" stroke-width="1" opacity=".6"/>';
  }
  cpts.forEach(p => { cons += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="2" fill="#fff"/><circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="4" fill="#fff" opacity=".18"/>'; });
  return '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Галактика со своим цветом и созвездием">' +
    '<circle cx="50" cy="50" r="44" fill="' + c[0] + '" opacity=".36"/>' +
    '<circle cx="50" cy="50" r="34" fill="' + c[1] + '" opacity=".22"/>' +
    '<g transform="rotate(' + rot + ' 50 50)">' +
    '<path d="M50 50 C62 32 84 36 86 56 C88 76 64 90 44 82" fill="none" stroke="' + c[1] + '" stroke-width="4" stroke-linecap="round" opacity=".9"/>' +
    '<path d="M50 50 C38 68 16 64 14 44 C12 24 36 10 56 18" fill="none" stroke="' + c[2] + '" stroke-width="3" stroke-linecap="round" opacity=".75"/>' +
    '</g>' +
    '<ellipse cx="50" cy="50" rx="15" ry="10" fill="' + c[2] + '" opacity=".85"/>' +
    '<circle cx="50" cy="50" r="6" fill="#fff" opacity=".9"/>' +
    stars + cons + '</svg>';
}
function starVisualSVG(idx) {
  const c = STAR_COLORS[idx] || STAR_COLORS[0];
  const ptsN = [5, 5, 6, 4, 8, 5, 6, 5, 4, 8, 5, 6, 5, 8, 5][idx] || 5;
  const count = [1, 2, 3, 4, 1, 2, 3, 4, 5, 1, 3, 2, 4, 5, 6][idx] || 1;
  const big = count === 1;
  let h = '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Звёздочки" aria-hidden="true">';
  for (let i = 0; i < count; i++) {
    const a = (i * (360 / count) + idx * 17) * Math.PI / 180;
    const rad = big ? 0 : (count === 2 ? 19 : 25);
    const cx = big ? 50 : 50 + Math.cos(a) * rad;
    const cy = big ? 50 : 50 + Math.sin(a) * rad;
    const R = big ? 34 : (i === 0 ? 23 : 12);
    h += '<polygon' + (i > 0 ? ' class="gv-svg-petal" style="animation-delay:' + (i * 0.25).toFixed(2) + 's"' : '') + ' points="' + gvStarPoints(cx, cy, R, ptsN, 0.44, -90 + idx * 8) + '" fill="' + (i === 0 ? c[0] : c[1]) + '" stroke="rgba(0,0,0,.16)" stroke-width="1"/>';
    if (i === 0) h += '<circle cx="' + cx.toFixed(1) + '" cy="' + cy.toFixed(1) + '" r="' + (R * 0.2).toFixed(1) + '" fill="#fff" opacity=".5"/>';
  }
  return h + '</svg>';
}
function heartVisualSVG(idx) {
  const color = ROSE_COLORS[idx] || ROSE_COLORS[0];
  const count = [1, 1, 2, 3, 1, 2, 3, 4, 5, 2, 3, 1, 4, 5, 6][idx] || 1;
  const cols = count <= 2 ? count : (count <= 4 ? 2 : 3);
  const rows = Math.ceil(count / cols);
  const gapX = cols > 1 ? 26 : 0;
  const gapY = rows > 1 ? 24 : 0;
  const size = count === 1 ? 1.9 : (count <= 4 ? 1.0 : 0.72);
  let h = '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Сердечки" aria-hidden="true">';
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / cols);
    const rowStart = row * cols;
    const rowCount = Math.min(cols, count - rowStart);
    const x = 50 + (i - rowStart - (rowCount - 1) / 2) * gapX;
    const y = 46 + (row - (rows - 1) / 2) * gapY + 8;
    h += '<g class="gv-svg-petal" style="animation-delay:' + ((i * 0.22) % 1.6).toFixed(2) + 's" transform="translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') scale(' + size + ')">' +
      '<path d="M0 12 C-20 -8 -10 -26 0 -15 C10 -26 20 -8 0 12 Z" fill="' + color + '" stroke="rgba(0,0,0,.14)" stroke-width="1.2"/>' +
      '<circle cx="-5" cy="-9" r="3.2" fill="#fff" opacity=".38"/>' +
      '</g>';
  }
  return h + '</svg>';
}
function fireworkVisualSVG(idx) {
  const c = FIREWORK_COLORS[idx] || FIREWORK_COLORS[0];
  const rays = 10 + (idx % 5) * 2;
  let h = '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Фейерверк" aria-hidden="true"><circle cx="50" cy="50" r="42" fill="' + c[0] + '" opacity=".16"/>';
  for (let i = 0; i < rays; i++) {
    const a = (i * 360 / rays + idx * 11) * Math.PI / 180;
    const len = i % 2 ? 34 : 43;
    const x2 = 50 + Math.cos(a) * len, y2 = 50 + Math.sin(a) * len;
    const delay = ((i % 7) * 0.17).toFixed(2);
    h += '<g class="gv-svg-petal" style="animation-delay:' + delay + 's"><line x1="50" y1="50" x2="' + x2.toFixed(1) + '" y2="' + y2.toFixed(1) + '" stroke="' + (i % 2 ? c[1] : c[0]) + '" stroke-width="2.2" stroke-linecap="round"/>' +
      '<circle cx="' + x2.toFixed(1) + '" cy="' + y2.toFixed(1) + '" r="2.2" fill="' + c[1] + '"/></g>';
  }
  h += '<polygon points="' + gvStarPoints(50, 50, 12, 8, 0.4, idx * 15) + '" fill="' + c[1] + '"/>';
  h += '<circle cx="50" cy="50" r="4" fill="#fff" opacity=".9"/></svg>';
  return h;
}
function nightSkyVisualSVG(idx) {
  const cols = ['#fff7cc', '#9bd8ff', '#ff9ad5', '#ffe58a', '#a7f3d0'];
  const count = 5 + (idx % 8);
  const moonX = 70 + (idx % 3) * 4;
  const moonFill = ['#fff3c4', '#e0f2fe', '#fde68a', '#f0abfc'][idx % 4];
  const moonType = idx % 3;
  const moon = moonType === 0
    ? '<path d="M' + moonX + ' 18 A14 14 0 1 0 86 38 A11 11 0 1 1 ' + moonX + ' 18 Z" fill="' + moonFill + '" opacity=".92"/>'
    : (moonType === 1
      ? '<circle cx="78" cy="28" r="14" fill="' + moonFill + '" opacity=".95"/><circle cx="73" cy="24" r="3.4" fill="rgba(0,0,0,.12)"/><circle cx="83" cy="33" r="2.6" fill="rgba(0,0,0,.1)"/>'
      : '<path d="M' + moonX + ' 18 A14 14 0 1 0 86 38 A11 11 0 1 1 ' + moonX + ' 18 Z" fill="' + moonFill + '" opacity=".92"/><polygon points="' + gvStarPoints(moonX - 9, 27, 7, 4, 0.3, -90) + '" fill="#fff" opacity=".9"/>');
  let h = '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Звёздная ночь" aria-hidden="true">' + moon;
  for (let i = 0; i < count; i++) {
    const a = (idx * 41 + i * 137) * Math.PI / 180;
    const rad = 12 + ((idx * 5 + i * 17) % 34);
    const x = 50 + Math.cos(a) * rad, y = 50 + Math.sin(a) * rad;
    const R = i % 3 === 0 ? 7 : 4;
    h += '<polygon class="gv-svg-petal" style="animation-delay:' + ((i * 0.31) % 2.5).toFixed(2) + 's" points="' + gvStarPoints(x, y, R, i % 2 ? 4 : 5, 0.42, -90 + i * 13) + '" fill="' + cols[(idx + i) % cols.length] + '" opacity=".92"/>';
  }
  return h + '</svg>';
}
function gingerVisualSVG(idx) {
  const c = GINGER_COLORS[idx] || GINGER_COLORS[0];
  const n = [1, 2, 3, 4, 5, 6, 2, 4, 3, 5, 6, 4, 5, 3, 6][idx] || 1;
  const shapes = [0, 1, 2];
  const sprinkles = ['#e63950', '#4ade80', '#60a5fa', '#fbbf24', '#a78bfa', '#f472b6'];
  const cols = n <= 1 ? 1 : (n <= 4 ? 2 : 3);
  const rows = Math.ceil(n / cols);
  const big = n === 1;
  const R = big ? 31 : (n <= 4 ? 20 : 14);
  const dark = '#7a4a22';
  let h = '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Пряники" aria-hidden="true">';
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / cols);
    const rowStart = row * cols;
    const rowCount = Math.min(cols, n - rowStart);
    const x = 50 + (i - rowStart - (rowCount - 1) / 2) * (cols > 1 ? 54 / cols : 0);
    const y = big ? 50 : (rows === 1 ? 50 : 28 + row * (44 / Math.max(1, rows - 1)));
    const rr = big ? R : (n <= 4 ? R : (n <= 6 ? R * 0.94 : R * 0.82));
    const shape = shapes[(idx + i) % shapes.length];
    const cookie = c[0], icing = c[1];
    const accent = sprinkles[(idx + i) % sprinkles.length];
    const delay = ((i % 5) * 0.18).toFixed(2);
    let body;
    if (shape === 0) {
      body = '<circle cx="' + x + '" cy="' + y + '" r="' + rr + '" fill="' + cookie + '" stroke="' + dark + '" stroke-width="' + Math.max(1, rr * 0.1) + '"/>' +
        '<circle cx="' + x + '" cy="' + y + '" r="' + (rr * 0.76) + '" fill="none" stroke="' + icing + '" stroke-width="' + Math.max(1, rr * 0.12) + '" stroke-dasharray="' + (rr * 0.2) + ' ' + (rr * 0.24) + '"/>' +
        '<circle cx="' + (x - rr * 0.3) + '" cy="' + (y - rr * 0.3) + '" r="' + (rr * 0.12) + '" fill="' + accent + '"/>' +
        '<circle cx="' + (x + rr * 0.28) + '" cy="' + (y - rr * 0.15) + '" r="' + (rr * 0.1) + '" fill="' + accent + '"/>' +
        '<circle cx="' + (x - rr * 0.05) + '" cy="' + (y + rr * 0.35) + '" r="' + (rr * 0.1) + '" fill="' + accent + '"/>';
    } else if (shape === 1) {
      const s = rr / 20;
      body = '<g transform="translate(' + x + ' ' + y + ') scale(' + s + ')">' +
        '<path d="M0 14 C-22 -8 -11 -28 0 -16 C11 -28 22 -8 0 14 Z" fill="' + cookie + '" stroke="' + dark + '" stroke-width="2"/>' +
        '<path d="M0 6 C-11 -6 -6 -17 0 -10 C6 -17 11 -6 0 6 Z" fill="none" stroke="' + icing + '" stroke-width="2.2" stroke-dasharray="2.6 3.2"/>' +
        '<circle cx="0" cy="-2" r="2.4" fill="' + accent + '"/>' +
        '</g>';
    } else {
      body = '<polygon points="' + gvStarPoints(x, y, rr, 5, 0.5, -90) + '" fill="' + cookie + '" stroke="' + dark + '" stroke-width="' + Math.max(1, rr * 0.1) + '" stroke-linejoin="round"/>' +
        '<polygon points="' + gvStarPoints(x, y, rr * 0.62, 5, 0.5, -90) + '" fill="none" stroke="' + icing + '" stroke-width="' + Math.max(1, rr * 0.1) + '" stroke-dasharray="' + (rr * 0.16) + ' ' + (rr * 0.2) + '"/>' +
        '<circle cx="' + x + '" cy="' + y + '" r="' + Math.max(1.2, rr * 0.14) + '" fill="' + accent + '"/>';
    }
    h += '<g class="gv-svg-petal" style="animation-delay:' + delay + 's">' + body + '</g>';
  }
  return h + '</svg>';
}
function gvHsl(h, s, l) { return 'hsl(' + (((h % 360) + 360) % 360) + ',' + s + '%,' + l + '%)'; }
function gvSparkles(idx, color) {
  let s = '';
  for (let i = 0; i < 4; i++) {
    const x = 14 + ((idx * 13 + i * 27) % 72);
    const y = 12 + ((idx * 7 + i * 17) % 32);
    s += '<circle class="gv-svg-petal" style="animation-delay:' + ((i * 0.3) % 1.2).toFixed(2) + 's" cx="' + x + '" cy="' + y + '" r="' + (i % 2 ? 1.3 : 1.9) + '" fill="' + color + '" opacity=".85"/>';
  }
  return s;
}
function crownVisualSVG(idx) {
  const peaks = [3, 5, 3, 5, 3, 5, 3, 5, 3, 5, 3, 5, 3, 5, 3][idx] || 3;
  const metalH = [43, 46, 48, 44, 42, 47, 45, 50, 41, 44, 46, 43, 45, 48, 42][idx] || 43;
  const metal = gvHsl(metalH, 88, 62), dark = gvHsl(metalH, 65, 36), light = gvHsl(metalH, 95, 82);
  const gemHue = (idx * 24 + 340) % 360;
  const gem = gvHsl(gemHue, 85, 58), gem2 = gvHsl((gemHue + 48) % 360, 85, 62);
  const pts = [];
  const steps = peaks * 2;
  for (let i = 0; i <= steps; i++) {
    const x = 18 + 64 * i / steps;
    const y = (i === 0 || i === steps) ? 67 : (i % 2 ? 25 : 47);
    pts.push(x.toFixed(1) + ',' + y.toFixed(1));
  }
  const nGems = 3 + (idx % 3);
  let gems = '';
  for (let i = 0; i < nGems; i++) {
    const x = 24 + i * (52 / (nGems - 1));
    const gc = i % 2 ? gem : gem2;
    gems += '<circle cx="' + x.toFixed(1) + '" cy="72" r="4" fill="' + gc + '" stroke="rgba(0,0,0,.25)" stroke-width="1"/><circle cx="' + (x - 1.2).toFixed(1) + '" cy="70.8" r="1.2" fill="#fff" opacity=".7"/>';
  }
  return '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Корона" aria-hidden="true">' +
    '<polygon points="' + pts.join(' ') + '" fill="' + metal + '" stroke="' + dark + '" stroke-width="2" stroke-linejoin="round"/>' +
    '<rect x="16" y="63" width="68" height="18" rx="5" fill="' + metal + '" stroke="' + dark + '" stroke-width="2"/>' +
    '<rect x="20" y="66" width="60" height="4" rx="2" fill="rgba(255,255,255,.38)"/>' +
    gems +
    '<circle cx="50" cy="23" r="5.2" fill="' + gem + '" stroke="rgba(0,0,0,.25)" stroke-width="1"/><circle cx="48.4" cy="21.4" r="1.7" fill="#fff" opacity=".75"/>' +
    gvSparkles(idx, light) + '</svg>';
}
function bellShape(x, y, s, color, dark, light, delay) {
  return '<g transform="translate(' + x + ' ' + y + ') scale(' + s + ')"><g class="gv-svg-petal" style="animation-delay:' + delay + 's">' +
    '<circle cx="0" cy="-22" r="4" fill="' + color + '" stroke="' + dark + '" stroke-width="2"/>' +
    '<path d="M-15 8 C-15 -10 -9 -20 0 -20 C9 -20 15 -10 15 8 L20 15 L-20 15 Z" fill="' + color + '" stroke="' + dark + '" stroke-width="2.2" stroke-linejoin="round"/>' +
    '<rect x="-16" y="7" width="32" height="5" rx="2.5" fill="' + light + '" opacity=".8"/>' +
    '<circle cx="0" cy="19" r="4.2" fill="' + dark + '"/>' +
    '<path d="M-8 -4 C-8 -11 -3 -15 2 -17" stroke="rgba(255,255,255,.6)" stroke-width="2" fill="none" stroke-linecap="round"/>' +
    '</g></g>';
}
function bellVisualSVG(idx) {
  const n = [1, 2, 3, 4, 5, 1, 2, 3, 4, 5, 1, 3, 2, 4, 5][idx] || 1;
  const hue = (idx * 24 + 40) % 360;
  const color = gvHsl(hue, 78, 60), dark = gvHsl(hue, 60, 34), light = gvHsl(hue, 90, 82);
  const pos = n === 1 ? [[50, 50, 2.35]]
    : n === 2 ? [[34, 52, 1.7], [66, 52, 1.7]]
    : n === 3 ? [[28, 52, 1.45], [50, 40, 1.75], [72, 52, 1.45]]
    : n === 4 ? [[30, 40, 1.32], [70, 40, 1.32], [32, 66, 1.32], [68, 66, 1.32]]
    : [[26, 42, 1.2], [50, 34, 1.42], [74, 42, 1.2], [36, 66, 1.2], [64, 66, 1.2]];
  let h = '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Колокольчики" aria-hidden="true">';
  pos.forEach((p, i) => { h += bellShape(p[0], p[1], p[2], color, dark, light, (i * 0.2).toFixed(2)); });
  return h + gvSparkles(idx, light) + '</svg>';
}
function snowmanUnit(cx, baseY, s, idx, hue, armUp) {
  const scarf = gvHsl(hue, 78, 55), hat = gvHsl((hue + 200) % 360, 55, 30), accent = gvHsl((hue + 40) % 360, 80, 62);
  const body = ['#ffffff', '#f4fbff', '#eef8ff', '#fff7fb', '#f2fff8'][idx % 5];
  const stroke = '#9fc4e3';
  const armL = armUp ? 'M-15 -48 L-29 -60' : 'M-15 -48 L-30 -34';
  const armR = armUp ? 'M15 -48 L29 -60' : 'M15 -48 L30 -34';
  const hatTop = idx % 2 === 0
    ? '<rect x="-10" y="-85" width="20" height="13" fill="' + hat + '" stroke="rgba(0,0,0,.2)" stroke-width="1.4"/><rect x="-14" y="-74" width="28" height="4" rx="2" fill="' + hat + '"/>'
    : '<path d="M-10 -72 Q0 -94 10 -72 Z" fill="' + scarf + '" stroke="rgba(0,0,0,.18)" stroke-width="1.4"/><circle cx="0" cy="-92" r="3" fill="' + accent + '"/>';
  return '<g transform="translate(' + cx + ' ' + baseY + ') scale(' + s + ')">' +
    '<line x1="-15" y1="-48" x2="' + (armUp ? '-29' : '-30') + '" y2="' + (armUp ? '-60' : '-34') + '" stroke="#7a4a22" stroke-width="3" stroke-linecap="round"/>' +
    '<line x1="15" y1="-48" x2="' + (armUp ? '29' : '30') + '" y2="' + (armUp ? '-60' : '-34') + '" stroke="#7a4a22" stroke-width="3" stroke-linecap="round"/>' +
    '<circle cx="0" cy="-20" r="20" fill="' + body + '" stroke="' + stroke + '" stroke-width="2"/>' +
    '<circle cx="0" cy="-48" r="15" fill="' + body + '" stroke="' + stroke + '" stroke-width="2"/>' +
    '<circle cx="0" cy="-68" r="11" fill="' + body + '" stroke="' + stroke + '" stroke-width="2"/>' +
    '<path d="M-12 -56 Q0 -49 12 -56 L10 -50 Q0 -43 -10 -50 Z" fill="' + scarf + '" stroke="rgba(0,0,0,.16)" stroke-width="1"/>' +
    '<rect x="7" y="-52" width="5" height="16" rx="2" transform="rotate(-14 9 -46)" fill="' + scarf + '"/>' +
    '<circle cx="-4" cy="-71" r="1.6" fill="#263238"/><circle cx="4" cy="-71" r="1.6" fill="#263238"/>' +
    '<polygon points="0,-68 11,-65 0,-62" fill="#ff8a3d"/>' +
    '<circle cx="0" cy="-40" r="2" fill="' + hat + '"/><circle cx="0" cy="-31" r="2" fill="' + hat + '"/><circle cx="0" cy="-22" r="2" fill="' + hat + '"/>' +
    hatTop +
    '</g>';
}
function snowmanVisualSVG(idx) {
  const hue = (idx * 24 + 160) % 360;
  const n = [1, 1, 2, 1, 1, 2, 1, 2, 1, 1, 2, 1, 2, 1, 2][idx] || 1;
  const armUp = idx % 3 === 0;
  let h = '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Снеговик" aria-hidden="true">';
  if (n === 1) {
    h += snowmanUnit(50, 92, 0.93, idx, hue, armUp);
  } else {
    h += snowmanUnit(37, 92, 0.78, idx, hue, armUp) + snowmanUnit(74, 92, 0.5, idx, (hue + 60) % 360, !armUp);
  }
  h += gvSparkles(idx, '#dff4ff');
  return h + '</svg>';
}
function snowglobeVisualSVG(idx) {
  const hue = (idx * 24) % 360;
  const base = gvHsl(hue, 55, 40), baseDark = gvHsl(hue, 55, 26), accent = gvHsl((hue + 150) % 360, 80, 58);
  const scene = idx % 5;
  let inner = '';
  if (scene === 0) {
    inner = '<polygon points="50,38 39,58 61,58" fill="#2fa55f"/><polygon points="50,48 35,66 65,66" fill="#278f53"/><rect x="47" y="66" width="6" height="8" fill="#8a552b"/><polygon points="50,31 53,36 47,36" fill="#ffd84d"/>';
  } else if (scene === 1) {
    inner = '<circle cx="50" cy="66" r="13" fill="#fff" stroke="#a9cde8" stroke-width="1.3"/><circle cx="50" cy="51" r="9" fill="#fff" stroke="#a9cde8" stroke-width="1.3"/><circle cx="46" cy="49" r="1.3" fill="#263238"/><circle cx="54" cy="49" r="1.3" fill="#263238"/><polygon points="50,52 58,54 50,56" fill="#ff8a3d"/>';
  } else if (scene === 2) {
    inner = '<rect x="38" y="50" width="24" height="19" rx="2" fill="' + accent + '"/><polygon points="35,52 50,36 65,52" fill="' + gvHsl((hue + 20) % 360, 70, 42) + '"/><rect x="47" y="58" width="6" height="11" fill="#5a3a1a"/><rect x="41" y="55" width="5" height="5" fill="#ffe58a"/><rect x="54" y="55" width="5" height="5" fill="#ffe58a"/>';
  } else if (scene === 3) {
    inner = '<rect x="36" y="56" width="16" height="16" rx="2" fill="' + accent + '"/><rect x="40" y="56" width="4" height="16" fill="#fff3c4"/><rect x="52" y="60" width="14" height="12" rx="2" fill="' + gvHsl((hue + 80) % 360, 80, 60) + '"/><rect x="56" y="60" width="3" height="12" fill="#fff3c4"/>';
  } else {
    inner = '<path d="M57 40 A10 10 0 1 0 64 54 A8 8 0 1 1 57 40 Z" fill="#fff3c4"/>' +
      '<polygon points="42,44 44,49 49,49 45,52 47,57 42,54 37,57 39,52 35,49 40,49" fill="' + accent + '"/>';
  }
  let flakes = '';
  for (let i = 0; i < 6 + (idx % 4); i++) {
    const x = 28 + ((idx * 11 + i * 17) % 44), y = 24 + ((idx * 7 + i * 13) % 42);
    flakes += '<circle class="gv-svg-petal" style="animation-delay:' + ((i * 0.23) % 1.5).toFixed(2) + 's" cx="' + x + '" cy="' + y + '" r="' + (i % 2 ? 1 : 1.5) + '" fill="#fff" opacity=".92"/>';
  }
  return '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Снежный шар" aria-hidden="true">' +
    '<circle cx="50" cy="46" r="32" fill="' + gvHsl(200, 70, 88) + '" stroke="#bfe6ff" stroke-width="2.6"/>' +
    inner + flakes +
    '<path d="M28 44 C30 26 44 16 58 16" fill="none" stroke="rgba(255,255,255,.75)" stroke-width="3" stroke-linecap="round"/>' +
    '<path d="M27 71 L73 71 L78 94 L22 94 Z" fill="' + base + '" stroke="' + baseDark + '" stroke-width="2"/>' +
    '<rect x="29" y="69" width="42" height="6" rx="3" fill="' + baseDark + '" opacity=".7"/>' +
    '<circle cx="50" cy="84" r="5" fill="' + accent + '" opacity=".8"/>' +
    gvSparkles(idx, '#fff') + '</svg>';
}
function rocketVisualSVG(idx) {
  const hue = (idx * 24 + 210) % 360;
  const accent = gvHsl(hue, 82, 55), accent2 = gvHsl((hue + 45) % 360, 82, 60);
  const windowC = gvHsl((hue + 180) % 360, 85, 62);
  const tilt = -8 + (idx % 5) * 4;
  const trail = 6 + (idx % 4) * 3;
  return '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Ракета" aria-hidden="true">' +
    '<g transform="rotate(' + tilt + ' 50 55)">' +
    '<path d="M40 68 C38 78 45 86 50 ' + (90 + trail) + ' C55 86 62 78 60 68 Z" fill="' + accent2 + '"/>' +
    '<path d="M45 68 C44 75 48 80 50 ' + (82 + trail) + ' C52 80 56 75 55 68 Z" fill="#ffe58a"/>' +
    '<path d="M36 48 L21 71 L35 65 Z" fill="' + accent + '" stroke="rgba(0,0,0,.18)" stroke-width="1.2"/>' +
    '<path d="M64 48 L79 71 L65 65 Z" fill="' + accent + '" stroke="rgba(0,0,0,.18)" stroke-width="1.2"/>' +
    '<rect x="34" y="22" width="32" height="49" rx="14" fill="#e8eef7" stroke="#9fb3cc" stroke-width="2"/>' +
    '<path d="M50 4 L33 27 Q50 20 67 27 Z" fill="' + accent + '" stroke="rgba(0,0,0,.18)" stroke-width="1.4"/>' +
    '<rect x="35" y="57" width="30" height="7" fill="' + accent + '" opacity=".88"/>' +
    '<circle cx="50" cy="42" r="8" fill="' + windowC + '" stroke="#fff" stroke-width="2.5"/>' +
    '<path d="M46 39 C47 36 50 35 53 35" fill="none" stroke="rgba(255,255,255,.7)" stroke-width="1.8" stroke-linecap="round"/>' +
    '<circle cx="41" cy="30" r="1.6" fill="' + accent2 + '"/><circle cx="59" cy="30" r="1.6" fill="' + accent2 + '"/>' +
    '<rect x="39" y="64" width="22" height="3" rx="1.5" fill="rgba(255,255,255,.4)"/>' +
    '</g>' +
    gvSparkles(idx, '#fff3c4') + '</svg>';
}
function sleighVisualSVG(idx) {
  const hue = (idx * 24 + 20) % 360;
  const body = gvHsl(hue, 68, 46), dark = gvHsl(hue, 60, 28), trim = gvHsl(45, 90, 60);
  const nGifts = [1, 2, 3, 1, 2, 3, 2, 3, 1, 2, 3, 1, 2, 3, 2][idx] || 1;
  const gcols = [gvHsl(hue + 150, 78, 56), gvHsl(hue + 80, 78, 60), gvHsl(hue + 260, 78, 62)];
  let gifts = '';
  for (let i = 0; i < nGifts; i++) {
    const gx = 33 + i * 11, gy = 58 - (i % 2) * 7;
    const c = gcols[i % 3];
    gifts += '<g class="gv-svg-petal" style="animation-delay:' + (i * 0.22).toFixed(2) + 's"><rect x="' + gx + '" y="' + gy + '" width="10" height="9" rx="1.6" fill="' + c + '" stroke="rgba(0,0,0,.15)" stroke-width="1"/><rect x="' + (gx + 4) + '" y="' + gy + '" width="2.4" height="9" fill="#fff3c4"/><rect x="' + gx + '" y="' + (gy + 3.5) + '" width="10" height="2" fill="#fff3c4"/></g>';
  }
  return '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Сани" aria-hidden="true">' +
    gifts +
    '<path d="M20 66 C13 54 18 43 29 42 L37 42 L35 66 Z" fill="' + body + '" stroke="' + dark + '" stroke-width="2"/>' +
    '<path d="M27 65 L66 65 L60 81 L29 81 Z" fill="' + body + '" stroke="' + dark + '" stroke-width="2"/>' +
    '<path d="M60 65 L72 59 L76 74 L65 79 Z" fill="' + body + '" stroke="' + dark + '" stroke-width="2"/>' +
    '<rect x="26" y="61" width="43" height="5" rx="2.5" fill="' + trim + '"/>' +
    '<path d="M15 88 C20 96 40 95 62 93 C76 92 84 86 82 78 L78 72" fill="none" stroke="' + trim + '" stroke-width="4" stroke-linecap="round"/>' +
    '<path d="M22 82 L25 90 M58 80 L60 90" stroke="' + dark + '" stroke-width="3" stroke-linecap="round"/>' +
    '<circle cx="50" cy="50" r="2.2" fill="#fff" opacity=".7"/>' +
    gvSparkles(idx, '#fff3c4') + '</svg>';
}
function diamondShape(cx, cy, s, main, light, dark, cut) {
  if (cut === 0) {
    return '<g transform="translate(' + cx + ' ' + cy + ') scale(' + s + ')">' +
      '<polygon points="-18,-14 18,-14 28,-2 0,24 -28,-2" fill="' + main + '" stroke="' + dark + '" stroke-width="2" stroke-linejoin="round"/>' +
      '<polygon points="-18,-14 0,-2 -28,-2" fill="' + light + '" opacity=".55"/>' +
      '<polygon points="18,-14 28,-2 0,-2" fill="' + light + '" opacity=".4"/>' +
      '<polygon points="-9,-14 9,-14 4,-4 -4,-4" fill="' + light + '" opacity=".7"/>' +
      '<path d="M0 -2 L0 24 M-28 -2 L28 -2" stroke="rgba(255,255,255,.5)" stroke-width="1.2" fill="none"/>' +
      '</g>';
  }
  return '<g transform="translate(' + cx + ' ' + cy + ') scale(' + s + ')">' +
    '<polygon points="-16,-15 16,-15 24,-1 24 12 0 24 -24 12 -24,-1" fill="' + main + '" stroke="' + dark + '" stroke-width="2" stroke-linejoin="round"/>' +
    '<polygon points="-16,-15 16,-15 20,-6 -20,-6" fill="' + light + '" opacity=".6"/>' +
    '<polygon points="-20,4 20,4 24,12 0,24 -24,12" fill="' + light + '" opacity=".35"/>' +
    '<path d="M-20 -6 L20 -6 M-20 4 L20 4" stroke="rgba(255,255,255,.55)" stroke-width="1.2" fill="none"/>' +
    '</g>';
}
function diamondVisualSVG(idx) {
  const hue = (idx * 24 + 180) % 360;
  const cut = idx % 2;
  const main = gvHsl(hue, 75, 65), light = gvHsl(hue, 88, 86), dark = gvHsl(hue, 65, 40);
  const n = [1, 1, 2, 3, 1, 2, 3, 4, 1, 2, 3, 4, 5, 6, 1][idx] || 1;
  let shapes = '';
  if (n === 1) {
    shapes = diamondShape(50, 52, 1.65, main, light, dark, cut);
  } else {
    const cols = n <= 2 ? 2 : (n <= 4 ? 2 : 3);
    const rows = Math.ceil(n / cols);
    const s = Math.min(1.05, 84 / (58 * Math.max(cols, rows)));
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / cols), rowStart = row * cols, rowCount = Math.min(cols, n - rowStart);
      const x = 50 + (i - rowStart - (rowCount - 1) / 2) * (cols > 1 ? 32 / cols : 0);
      const y = 50 + (row - (rows - 1) / 2) * 40;
      shapes += '<g class="gv-svg-petal" style="animation-delay:' + (i * 0.18).toFixed(2) + 's">' + diamondShape(x, y, s, main, light, dark, (cut + i) % 2) + '</g>';
    }
  }
  return '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Алмаз" aria-hidden="true">' +
    '<circle cx="50" cy="50" r="40" fill="' + main + '" opacity=".12"/>' +
    shapes + gvSparkles(idx, light) + '</svg>';
}
function holidayboxUnit(x, y, s, box, dark, ribbon, accent, delay) {
  return '<g transform="translate(' + x + ' ' + y + ') scale(' + s + ')"><g class="gv-svg-petal" style="animation-delay:' + delay + 's">' +
    '<rect x="-16" y="-8" width="32" height="28" rx="4" fill="' + box + '" stroke="' + dark + '" stroke-width="2"/>' +
    '<rect x="-19" y="-18" width="38" height="10" rx="3" fill="' + box + '" stroke="' + dark + '" stroke-width="2"/>' +
    '<rect x="-4" y="-18" width="8" height="38" fill="' + ribbon + '"/>' +
    '<rect x="-16" y="-1" width="32" height="6" fill="' + ribbon + '"/>' +
    '<path d="M0 -18 C-10 -31 -22 -21 -11 -16 C-6 -14 -1 -16 0 -18 Z" fill="' + ribbon + '"/>' +
    '<path d="M0 -18 C10 -31 22 -21 11 -16 C6 -14 1 -16 0 -18 Z" fill="' + ribbon + '"/>' +
    '<circle cx="0" cy="-18" r="3.2" fill="' + accent + '"/>' +
    '<rect x="-12" y="-6" width="4" height="22" rx="1" fill="rgba(255,255,255,.15)"/>' +
    '</g></g>';
}
function holidayboxVisualSVG(idx) {
  const hue = (idx * 24 + 320) % 360;
  const box = gvHsl(hue, 68, 52), dark = gvHsl(hue, 62, 32), ribbon = gvHsl((hue + 150) % 360, 78, 58), accent = gvHsl(45, 92, 62);
  const n = [1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6, 2, 4, 6][idx] || 1;
  let shapes = '';
  if (n === 1) {
    shapes = holidayboxUnit(50, 54, 1.6, box, dark, ribbon, accent, 0);
  } else {
    const cols = n <= 2 ? 2 : (n <= 4 ? 2 : 3);
    const rows = Math.ceil(n / cols);
    const s = Math.min(1.05, 82 / (52 * Math.max(cols, rows)));
    for (let i = 0; i < n; i++) {
      const row = Math.floor(i / cols), rowStart = row * cols, rowCount = Math.min(cols, n - rowStart);
      const x = 50 + (i - rowStart - (rowCount - 1) / 2) * (cols > 1 ? 34 / cols : 0);
      const y = 48 + (row - (rows - 1) / 2) * 37;
      shapes += holidayboxUnit(x, y, s, box, dark, ribbon, accent, (i * 0.17).toFixed(2));
    }
  }
  return '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Праздничная шкатулка" aria-hidden="true">' +
    '<circle cx="50" cy="50" r="40" fill="' + ribbon + '" opacity=".12"/>' + shapes + gvSparkles(idx, '#fff3c4') + '</svg>';
}
function phoenixVisualSVG(idx) {
  const hue = (idx * 24 + 15) % 360;
  const main = gvHsl(hue, 86, 54), second = gvHsl((hue + 35) % 360, 86, 60), third = gvHsl((hue + 75) % 360, 82, 66), dark = gvHsl(hue, 60, 30);
  const tailN = 3 + (idx % 4);
  let tail = '';
  for (let i = 0; i < tailN; i++) {
    const t = tailN === 1 ? 0 : (i / (tailN - 1) - 0.5);
    const ex = 50 + t * 40, ey = 95 - Math.abs(t) * 10;
    const col = i % 3 === 0 ? third : (i % 3 === 1 ? second : main);
    tail += '<path class="gv-svg-petal" style="animation-delay:' + (i * 0.17).toFixed(2) + 's" d="M50 62 C' + (50 + t * 14).toFixed(1) + ' 76 ' + (50 + t * 30).toFixed(1) + ' 88 ' + ex.toFixed(1) + ' ' + ey.toFixed(1) + '" fill="none" stroke="' + col + '" stroke-width="5.2" stroke-linecap="round"/>' +
      '<circle class="gv-svg-petal" style="animation-delay:' + (i * 0.17).toFixed(2) + 's" cx="' + ex.toFixed(1) + '" cy="' + ey.toFixed(1) + '" r="3.2" fill="' + col + '"/>';
  }
  const wing = 0.82 + (idx % 3) * 0.14;
  return '<svg class="gv-svg" viewBox="0 0 100 100" role="img" aria-label="Феникс" aria-hidden="true">' +
    tail +
    '<path d="M42 48 C26 30 8 34 9 50 C19 48 31 52 40 60 Z" fill="' + second + '" stroke="' + dark + '" stroke-width="1.5" opacity=".92"/>' +
    '<path d="M58 48 C74 30 92 34 91 50 C81 48 69 52 60 60 Z" fill="' + second + '" stroke="' + dark + '" stroke-width="1.5" opacity=".92"/>' +
    '<path d="M50 34 C37 40 33 58 44 69 C50 75 61 71 63 58 C65 47 60 40 50 34 Z" fill="' + main + '" stroke="' + dark + '" stroke-width="1.6"/>' +
    '<circle cx="50" cy="27" r="9" fill="' + main + '" stroke="' + dark + '" stroke-width="1.6"/>' +
    '<polygon points="57,25 71,29 57,33" fill="#ffd84d"/>' +
    '<circle cx="52" cy="25" r="1.7" fill="#2a1608"/>' +
    '<path d="M48 19 C44 9 52 7 54 1 C57 9 61 13 55 21 Z" fill="' + third + '" stroke="' + dark + '" stroke-width="1"/>' +
    '<path d="M45 45 C42 54 45 61 50 65" fill="none" stroke="rgba(255,255,255,.4)" stroke-width="2" stroke-linecap="round"/>' +
    gvSparkles(idx, '#fff3c4') + '</svg>';
}
function emojiVariantHTML(code, idx) {
  const meta = giftMeta(code);
  const counts = {
    snowman: [1, 1, 2, 1, 2, 3, 2, 2, 1, 3, 2, 2, 3, 3, 4],
    ginger: [1, 2, 3, 4, 5, 6, 3, 4, 5, 6, 4, 5, 6, 5, 6],
    crown: [1, 1, 2, 1, 2, 1, 2, 2, 1, 2, 1, 2, 2, 1, 3],
    bell: [1, 2, 3, 1, 2, 3, 2, 3, 4, 2, 3, 4, 3, 4, 5],
    snowglobe: [1, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 2, 3],
    rocket: [1, 1, 2, 2, 1, 2, 2, 2, 1, 2, 2, 2, 2, 2, 3],
    sleigh: [1, 1, 2, 1, 2, 1, 1, 2, 2, 1, 2, 1, 2, 2, 3],
    diamond: [1, 2, 3, 4, 5, 6, 2, 3, 4, 5, 6, 3, 4, 5, 6],
    holidaybox: [1, 2, 3, 4, 5, 6, 2, 3, 4, 5, 6, 3, 4, 5, 6],
    phoenix: [1, 1, 2, 2, 1, 2, 1, 2, 2, 1, 2, 2, 2, 3, 3]
  };
  const arr = counts[code] || [1];
  const n = arr[idx] || 1;
  const hues = [0, -14, 16, 36, 52, 68, 90, 110, 128, 146, 164, 182, 200, 218, 236];
  const hue = hues[idx] || 0;
  const sat = 1 + (idx % 3) * 0.14;
  const bri = 1 + ((idx + 1) % 3) * 0.06;
  const cols = n <= 1 ? 1 : (n <= 2 ? 2 : (n <= 4 ? 2 : (n <= 9 ? 3 : 3)));
  const scale = n === 1 ? 1.05 : Math.max(0.34, 1.28 / Math.sqrt(n));
  const filter = 'hue-rotate(' + hue + 'deg) saturate(' + sat.toFixed(2) + ') brightness(' + bri.toFixed(2) + ')';
  let items = '';
  for (let i = 0; i < n; i++) {
    const rot = ((i * 37 + idx * 13) % 17) - 8;
    const dy = ((i * 29 + idx * 7) % 9) - 4;
    const delay = ((i % 7) * 0.22 + idx * 0.08).toFixed(2);
    items += '<span class="gv-emoji-wrap" style="font-size:' + scale.toFixed(2) + 'em;transform:translateY(' + dy + 'px) rotate(' + rot + 'deg);filter:' + filter + '"><span class="gv-emoji" style="animation-delay:' + delay + 's">' + meta.e + '</span></span>';
  }
  return '<span class="gv-bouquet" style="--gv-cols:' + cols + '">' + items + '</span>';
}
function giftVisualHTML(code, style) {
  const st = STYLE_META[style] ? style : 'classic';
  const idx = DECOR_INDEX[st];
  if (code === 'newyear') {
    const tokens = styleDecoTokens(st);
    return '<span class="gift-visual gift-tree ' + styleClass(st) + (tokens.length ? ' has-deco' : '') + '">' + newyearTreeSVG(st) + '</span>';
  }
  if (idx >= 0) {
    const cls = 'gift-visual ' + styleClass(st) + ' has-deco';
    if (code === 'rose') return '<span class="' + cls + ' gv-swing">' + roseVisualSVG(idx) + '</span>';
    if (code === 'galaxy') return '<span class="' + cls + ' gv-spin">' + galaxyVisualSVG(idx) + '</span>';
    if (code === 'star') return '<span class="' + cls + ' gv-twinkle">' + starVisualSVG(idx) + '</span>';
    if (code === 'heart') return '<span class="' + cls + ' gv-pulse">' + heartVisualSVG(idx) + '</span>';
    if (code === 'firework') return '<span class="' + cls + ' gv-pulse">' + fireworkVisualSVG(idx) + '</span>';
    if (code === 'starnight') return '<span class="' + cls + ' gv-twinkle">' + nightSkyVisualSVG(idx) + '</span>';
    if (code === 'ginger') return '<span class="' + cls + ' gv-pulse">' + gingerVisualSVG(idx) + '</span>';
    if (code === 'crown') return '<span class="' + cls + ' gv-pulse">' + crownVisualSVG(idx) + '</span>';
    if (code === 'bell') return '<span class="' + cls + ' gv-swing">' + bellVisualSVG(idx) + '</span>';
    if (code === 'snowman') return '<span class="' + cls + ' gv-twinkle">' + snowmanVisualSVG(idx) + '</span>';
    if (code === 'snowglobe') return '<span class="' + cls + ' gv-pulse">' + snowglobeVisualSVG(idx) + '</span>';
    if (code === 'rocket') return '<span class="' + cls + ' gv-drop">' + rocketVisualSVG(idx) + '</span>';
    if (code === 'sleigh') return '<span class="' + cls + ' gv-swing">' + sleighVisualSVG(idx) + '</span>';
    if (code === 'diamond') return '<span class="' + cls + ' gv-twinkle">' + diamondVisualSVG(idx) + '</span>';
    if (code === 'holidaybox') return '<span class="' + cls + ' gv-pulse">' + holidayboxVisualSVG(idx) + '</span>';
    if (code === 'phoenix') return '<span class="' + cls + ' gv-swing">' + phoenixVisualSVG(idx) + '</span>';
    return '<span class="' + cls + '">' + emojiVariantHTML(code, idx) + '</span>';
  }
  const meta = giftMeta(code);
  return '<span class="gift-visual ' + styleClass(st) + '"><span class="gift-emoji-main">' + meta.e + '</span></span>';
}
function stockTag(item) {
  if (!item || !item.stock_total) return '';
  const left = Math.max(0, Number(item.stock_left != null ? item.stock_left : (item.stock_total - (item.stock_used || 0))));
  if (left <= 0) return '<span class="rarity-tag stock-tag soldout">Тираж распродан</span>';
  return '<span class="rarity-tag stock-tag' + (left <= 10 ? ' low' : '') + '">Осталось ' + left + ' из ' + item.stock_total + '</span>';
}

function frameClass(frame) {
  return frame ? 'frame_' + String(frame).replace(/^frame_/, '') : '';
}

function applyFrameClass(el, frame) {
  if (!el) return;
  Array.from(el.classList).forEach(c => { if (c.indexOf('frame_') === 0) el.classList.remove(c); });
  const cls = frameClass(frame);
  if (cls) el.classList.add(cls);
}

function openAppMenu() {
  const adm = $('#am-admin');
  if (adm) adm.classList.toggle('hidden', !(me && ['admin', 'hunterxxx'].indexOf(String(me.username || '').toLowerCase()) >= 0));
  $('#app-menu').classList.remove('hidden');
}

$('#am-profile').addEventListener('click', () => { closeModal('app-menu'); openProfile(myProfile()); });
$('#am-settings').addEventListener('click', () => {
  closeModal('app-menu');
  document.querySelectorAll('#theme-switch button').forEach(b => {
    b.classList.toggle('active', b.dataset.themeSet === document.documentElement.dataset.theme);
  });
  $('#settings').classList.remove('hidden');
});
$('#am-shop').addEventListener('click', () => { closeModal('app-menu'); openShop(); });
$('#am-stickers').addEventListener('click', () => { closeModal('app-menu'); openStickerManager(); });
$('#am-beta').addEventListener('click', () => { closeModal('app-menu'); openBetaModal(); });
$('#am-bug').addEventListener('click', () => { closeModal('app-menu'); openBugModal(); });
$('#am-admin').addEventListener('click', () => { closeModal('app-menu'); location.href = 'admin.html'; });
$('#am-logout').addEventListener('click', () => { closeModal('app-menu'); doLogout(); });

// ---------- рынок ----------
async function loadMarket(force) {
  if (marketCache && !force) return marketCache;
  marketCache = await api('/api/market');
  if (marketCache && marketCache.styles && marketCache.styles.length) SERVER_STYLES = marketCache.styles;
  return marketCache;
}

async function loadShop(force) {
  if (shopCache && !force) return shopCache;
  shopCache = await api('/api/shop');
  if (shopCache && shopCache.styles && shopCache.styles.length) SERVER_STYLES = shopCache.styles;
  return shopCache;
}

function marketCard(item) {
  const meta = itemMeta(item.code, item.kind);
  const st = item.style || 'classic';
  const stMeta = styleMeta(st);
  const el = document.createElement('div');
  el.className = 'market-item gift-' + item.code + (item.vip_only ? ' vip' : '') + (item.kind === 'frame' ? '' : ' ' + styleClass(st));
  el.dataset.style = st;
  let tags = '';
  if (item.kind === 'frame') tags += '<span class="rarity-tag frame">рамка</span>';
  else {
    tags += '<span class="rarity-tag style-badge style-badge-' + st + '">' + escHtml(styleIcon(st) + ' ' + stMeta.name) + '</span>';
    tags += '<span class="rarity-tag tier-' + Number(stMeta.rarity || 1) + '">' + escHtml(stMeta.rarity_name || tierName(stMeta.rarity)) + '</span>';
    tags += stockTag(item);
  }
  if (item.serial) tags += '<span class="rarity-tag serial">№' + item.serial + '</span>';
  el.innerHTML = '<div class="market-emoji">' + (item.kind === 'frame' ? meta.e : giftVisualHTML(item.code, item.style || 'classic')) + '</div>' +
    '<div class="market-name">' + escHtml(meta.n) + '</div>' +
    (tags ? '<div class="market-badges">' + tags + '</div>' : '') +
    (item.seller ? '<div class="market-seller">' + escHtml(item.seller) + '</div>' : '') +
    '<div class="market-price">' + (item.price ? item.price + ' монет' : '') + '</div>';
  return el;
}

function shopTabShow() {
  [['market', 'shop-listings'], ['inventory', 'shop-inventory'], ['gifts', 'shop-gifts'], ['frames', 'shop-market']]
    .forEach(([key, id]) => {
      const el = $('#' + id);
      if (el) el.classList.toggle('hidden', key !== shopTab);
    });
  const filters = $('#market-filters');
  if (filters) filters.classList.toggle('hidden', shopTab !== 'market');
  document.querySelectorAll('[data-shop-tab]').forEach(b => b.classList.toggle('active', b.dataset.shopTab === shopTab));
}

function renderMarket() {
  if (marketCache) {
    const coins = $('#shop-coins');
    if (coins) coins.textContent = marketCache.coins;
    const mc = $('#me-coins');
    if (mc && me) mc.textContent = (me.premium ? '★ VIP · ' : '') + (Number(marketCache.coins) || 0) + ' монет';
    const bonus = $('#shop-bonus');
    if (bonus) {
      const st = Number(marketCache.daily_streak || 1);
      const amt = Number(marketCache.daily_amount || 50);
      const isVip = marketCache.daily_vip === true || !!(me && me.premium);
      const avail = isVip && marketCache.daily_available !== false;
      if (!isVip) {
        bonus.textContent = 'Бонус дня · только VIP';
        bonus.title = 'Ежедневный бонус монетами доступен только с VIP-подпиской';
        bonus.classList.remove('v3-bonus-ready');
        bonus.disabled = true;
      } else {
        bonus.textContent = avail ? ('Бонус дня +' + amt + ' · день ' + st + '/7') : ('Серия ' + st + '/7 · уже получен');
        bonus.title = avail ? 'Забрать ежедневный бонус монетами (VIP)' : 'Бонус дня уже получен — заходите завтра';
        bonus.classList.toggle('v3-bonus-ready', avail);
        bonus.disabled = !avail;
      }
    }
  }
  renderListings();
  renderInventory();
  renderCatalog();
  renderFrames();
  shopTabShow();
}

function filteredListings() {
  const list = (marketCache && marketCache.listings) || [];
  const q = (marketFilter.q || '').trim().toLowerCase();
  let out = list.filter(l => {
    if (marketFilter.kind !== 'all' && l.kind !== marketFilter.kind) return false;
    if (marketFilter.rarity !== 'all') {
      if (marketFilter.rarity === 'vip') {
        if (!l.vip_only) return false;
      } else {
        if (l.kind === 'frame') return false;
        const stR = Number(styleMeta(l.style || 'classic').rarity || 1);
        if (marketFilter.rarity === 'common' && !(stR >= 1 && stR <= 2)) return false;
        if (marketFilter.rarity === 'rare' && stR !== 3) return false;
        if (marketFilter.rarity === 'epic' && stR !== 4) return false;
        if (marketFilter.rarity === 'legendary' && stR !== 5) return false;
      }
    }
    if (q) {
      const meta = itemMeta(l.code, l.kind);
      const sm = l.kind === 'frame' ? '' : styleMeta(l.style || 'classic');
      const hay = [meta.n, l.code, l.seller, l.serial ? '№' + l.serial : '', String(l.serial || ''), String(l.price),
        sm ? sm.name : '', sm ? styleIcon(sm.code) : ''].join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });
  if (marketFilter.sort === 'cheap') out.sort((a, b) => a.price - b.price);
  else if (marketFilter.sort === 'exp') out.sort((a, b) => b.price - a.price);
  else out.sort((a, b) => (b.ts || 0) - (a.ts || 0));
  return out;
}

function renderListings() {
  const box = $('#shop-listings');
  if (!box) return;
  box.innerHTML = '';
  const all = (marketCache && marketCache.listings) || [];
  if (!all.length) {
    box.innerHTML = '<div class="market-empty">Пока никто не продаёт подарки и рамки.<br>Выставьте свой во вкладке «Мои подарки» или «Рамки».</div>';
    return;
  }
  const list = filteredListings();
  if (!list.length) {
    box.innerHTML = '<div class="market-empty">Ничего не найдено по фильтрам.<br>Попробуйте изменить запрос или сбросить фильтры.</div>';
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'market-grid';
  list.forEach(l => {
    const card = marketCard({ code: l.code, kind: l.kind, serial: l.serial, style: l.style, vip_only: l.vip_only, price: l.price, seller: l.seller });
    if (l.mine) {
      const tag = document.createElement('div');
      tag.className = 'market-tag mine';
      tag.textContent = 'мой лот';
      card.prepend(tag);
    }
    const acts = document.createElement('div');
    acts.className = 'market-actions';
    if (l.mine) {
      const edit = document.createElement('button');
      edit.textContent = 'Цена';
      edit.onclick = () => changeListingPrice(l.id, l.price);
      const cancel = document.createElement('button');
      cancel.textContent = 'Снять';
      cancel.onclick = () => cancelListing(l.id);
      acts.append(edit, cancel);
    } else {
      const buy = document.createElement('button');
      buy.className = 'buy';
      buy.textContent = 'Купить';
      buy.onclick = () => buyListing(l.id);
      acts.append(buy);
    }
    card.append(acts);
    grid.append(card);
  });
  box.append(grid);
}

function renderInventory() {
  const box = $('#shop-inventory');
  if (!box) return;
  box.innerHTML = '';
  const list = (marketCache && marketCache.inventory) || [];
  if (!list.length) {
    box.innerHTML = '<div class="market-empty">У вас пока нет подарков.<br>Их можно купить в «Магазине».</div>';
    return;
  }
  const catalog = (marketCache && marketCache.catalog) || [];
  const grid = document.createElement('div');
  grid.className = 'market-grid';
  list.forEach(g => {
    const meta = giftMeta(g.code);
    const st = g.style || 'classic';
    const canUpStyle = styleOrder().some(s => s.code !== st);
    const card = marketCard({ code: g.code, kind: 'gift', serial: g.serial, style: st, price: g.listed ? g.listing_price : 0, seller: g.from ? 'от ' + g.from : '' });
    const priceEl = card.querySelector('.market-price');
    priceEl.textContent = g.listed ? (g.listing_price + ' монет · продаётся') : ('обмен: +' + (g.exchange_price || 0) + ' монет');
    if (g.listed) {
      const tag = document.createElement('div');
      tag.className = 'market-tag';
      tag.textContent = 'на продаже';
      card.prepend(tag);
    }
    const acts = document.createElement('div');
    acts.className = 'market-actions';
    acts.style.flexWrap = 'wrap';

    const exch = document.createElement('button');
    exch.textContent = 'В монеты';
    exch.title = 'Обменять обратно в монеты по цене каталога';
    exch.onclick = () => exchangeGift(g.id);
    acts.append(exch);

    const wheelBtn = document.createElement('button');
    wheelBtn.className = 'buy';
    wheelBtn.textContent = '🎡 Колесо';
    wheelBtn.title = 'Колесо стилей: выбить любой другой уникальный стиль с шансом и риском';
    wheelBtn.disabled = !canUpStyle || !!g.listed;
    wheelBtn.onclick = () => openWheel(g.id);
    acts.append(wheelBtn);

    const sell = document.createElement('button');
    sell.textContent = g.listed ? 'Снять' : 'Продать';
    sell.onclick = () => g.listed ? cancelListing(g.listing_id) : sellGift(g.id, g.base_price);
    acts.append(sell);

    if (g.listed) {
      const chg = document.createElement('button');
      chg.textContent = 'Цена';
      chg.onclick = () => changeListingPrice(g.listing_id, g.listing_price);
      acts.append(chg);
    }

    const tr = document.createElement('button');
    tr.textContent = 'Передать';
    tr.disabled = !!g.listed;
    tr.onclick = () => transferGift(g.id);
    acts.append(tr);

    card.append(acts);
    grid.append(card);
  });
  box.append(grid);
}

function renderCatalog() {
  const box = $('#shop-gifts');
  if (!box) return;
  box.innerHTML = '';
  const note = document.createElement('div');
  note.className = 'market-note';
  note.textContent = 'В магазине продаётся только классический стиль. Уникальные стили выбиваются на колесе стилей или покупаются на рынке.';
  box.append(note);
  const list = (marketCache && marketCache.catalog) || [];
  const grid = document.createElement('div');
  grid.className = 'market-grid catalog-grid';
  list.forEach(g => {
    const soldOut = !!g.sold_out;
    const card = marketCard({ code: g.code, kind: 'gift', vip_only: g.vip_only, price: g.price, style: 'classic', stock_total: g.stock_total, stock_used: g.stock_used, stock_left: g.stock_left, sold_out: soldOut });
    if (g.description) {
      const desc = document.createElement('div');
      desc.className = 'market-desc';
      desc.textContent = g.description;
      card.insertBefore(desc, card.querySelector('.market-price'));
    }
    if (g.stock_total) {
      const st = document.createElement('div');
      st.className = 'market-stock' + (soldOut ? ' soldout' : '');
      const left = Math.max(0, Number(g.stock_left != null ? g.stock_left : (g.stock_total - (g.stock_used || 0))));
      st.textContent = soldOut ? 'Тираж распродан' : ('В наличии: ' + left + ' из ' + g.stock_total);
      card.insertBefore(st, card.querySelector('.market-price'));
    }
    const acts = document.createElement('div');
    acts.className = 'market-actions';
    const buy = document.createElement('button');
    buy.className = 'buy';
    buy.textContent = soldOut ? 'Распродано' : 'Купить';
    buy.title = soldOut ? 'Лимитированный тираж закончился' : 'Купить себе в классическом стиле';
    buy.disabled = soldOut;
    buy.onclick = () => buyGift(g.id, 'classic');
    const send = document.createElement('button');
    send.textContent = soldOut ? 'Распродано' : 'Подарить';
    send.disabled = soldOut;
    send.onclick = () => chooseGiftPerson(g.id, 'classic');
    acts.append(buy, send);
    card.append(acts);
    grid.append(card);
  });
  box.append(grid);
}

function renderFrames() {
  const box = $('#shop-market');
  if (!box || !shopCache) return;
  box.innerHTML = '';
  const note = document.createElement('div');
  note.className = 'market-note';
  note.textContent = 'Рамки продаются напрямую: покупайте за монеты, надевайте, улучшайте до более дорогих или продавайте на рынке.';
  box.append(note);
  const frames = (marketCache && marketCache.frames && marketCache.frames.length)
    ? marketCache.frames
    : (shopCache.market || []).map(it => ({ code: it.code, price: it.price, vip_only: it.vip_only, owned: it.owned, equipped: me && me.frame === it.code }));
  const grid = document.createElement('div');
  grid.className = 'market-grid frames-grid';
  frames.forEach(it => {
    const meta = FRAME_META[it.code] || { n: it.code, e: '✨' };
    const short = String(it.code).replace(/^frame_/, '');
    const el = document.createElement('div');
    el.className = 'market-item frame-card' + (it.vip_only ? ' vip' : '') + (it.owned ? ' owned' : '');
    el.innerHTML = '<div class="avatar frame-preview frame_' + short + '">' + meta.e + '</div>' +
      '<div class="market-name">' + escHtml(meta.n) + '</div>' +
      '<div class="market-badges"><span class="rarity-tag frame">рамка</span>' + (it.equipped ? '<span class="rarity-tag serial">надето</span>' : '') + (it.owned ? '<span class="rarity-tag">куплено</span>' : '') + '</div>' +
      '<div class="market-price">' + (it.owned ? (it.listed ? it.listing_price + ' монет · на рынке' : 'в инвентаре') : (it.price + ' монет')) + '</div>';
    const acts = document.createElement('div');
    acts.className = 'market-actions';
    acts.style.flexWrap = 'wrap';
    if (it.owned) {
      const eq = document.createElement('button');
      eq.className = 'buy';
      eq.textContent = it.equipped ? 'Надето' : 'Надеть';
      eq.disabled = !!it.equipped;
      eq.onclick = () => equipFrame(it.code);
      acts.append(eq);
      const hasUp = frames.some(f => f.price > it.price && !f.owned);
      const up = document.createElement('button');
      up.textContent = 'Улучшить';
      up.disabled = !hasUp;
      up.onclick = () => startUpgrade('frame', it);
      acts.append(up);
      if (it.listed) {
        const cancel = document.createElement('button');
        cancel.textContent = 'Снять';
        cancel.onclick = () => cancelListing(it.listing_id);
        acts.append(cancel);
        const chg = document.createElement('button');
        chg.textContent = 'Цена';
        chg.onclick = () => changeListingPrice(it.listing_id, it.listing_price);
        acts.append(chg);
      } else {
        const sell = document.createElement('button');
        sell.textContent = 'Продать';
        sell.onclick = () => sellFrame(it.code, it.price);
        acts.append(sell);
      }
    } else {
      const buy = document.createElement('button');
      buy.className = 'buy';
      buy.textContent = 'Купить';
      buy.title = 'Купить рамку за ' + it.price + ' монет — сразу наденется';
      buy.onclick = () => buyFrame(it);
      acts.append(buy);
    }
    el.append(acts);
    grid.append(el);
  });
  box.append(grid);
}

async function openShop() {
  $('#shop-modal').classList.remove('hidden');
  try {
    await Promise.all([loadMarket(true), loadShop(true)]);
    renderMarket();
  } catch (e) { toast(e.message); }
}

function pickPerson(title) {
  const people = [];
  (chats || []).forEach(c => {
    if (c.type === 'dm' && c.peer_id) people.push({ id: c.peer_id, name: c.title });
  });
  if (!people.length) { toast('Сначала напишите кому-нибудь'); return null; }
  const names = people.map((p, i) => (i + 1) + ') ' + p.name).join('\n');
  const pick = window.prompt(title + '\n' + names, '1');
  const idx = parseInt(pick, 10) - 1;
  return people[idx] || null;
}

async function buyListing(id) {
  try {
    const l = ((marketCache && marketCache.listings) || []).find(x => x.id === id);
    const r = await api('/api/market/buy', { method: 'POST', body: { listing_id: id } });
    if (me && r.coins != null) me.coins = r.coins;
    if (l && l.kind === 'frame') {
      if (me && r.frame) { me.frame = r.frame; applyFrameClass($('#me-avatar'), me.frame); }
      toast('Рамка куплена и надета: ' + itemMeta(r.code, 'frame').n);
    } else {
      toast('Куплено: ' + giftMeta(r.code).n);
    }
    await Promise.all([loadMarket(true), loadShop(true)]);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function cancelListing(id) {
  try {
    await api('/api/market/cancel', { method: 'POST', body: { listing_id: id } });
    toast('Лот снят');
    await Promise.all([loadMarket(true), loadShop(true)]);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function changeListingPrice(id, current) {
  const v = window.prompt('Новая цена лота в монетах (вы ставите свою цену):', String(current || 100));
  if (v === null) return;
  const price = parseInt(v, 10);
  if (!price || price < 1) { toast('Укажите цену'); return; }
  try {
    await api('/api/market/price', { method: 'POST', body: { listing_id: id, price } });
    toast('Цена лота обновлена: ' + price + ' монет');
    await loadMarket(true);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function sellGift(giftSendId, suggest) {
  const v = window.prompt('Ваша цена на рынке в монетах:', String(suggest || 100));
  if (v === null) return;
  const price = parseInt(v, 10);
  if (!price || price < 1) { toast('Укажите цену'); return; }
  try {
    await api('/api/market/list', { method: 'POST', body: { gift_send_id: giftSendId, price } });
    toast('Подарок выставлен на продажу за ' + price + ' монет');
    await loadMarket(true);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function sellFrame(frameCode, suggest) {
  const v = window.prompt('Ваша цена рамки на рынке в монетах:', String(suggest || 100));
  if (v === null) return;
  const price = parseInt(v, 10);
  if (!price || price < 1) { toast('Укажите цену'); return; }
  try {
    await api('/api/market/frame', { method: 'POST', body: { frame_code: frameCode, price } });
    toast('Рамка выставлена на рынок за ' + price + ' монет');
    await loadMarket(true);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function exchangeGift(giftSendId) {
  const g = ((marketCache && marketCache.inventory) || []).find(x => x.id === giftSendId);
  const price = g ? Number(g.exchange_price || 0) : 0;
  const sm = styleMeta(g && g.style);
  if (!window.confirm('Обменять «' + giftMeta(g ? g.code : '').n + '» (стиль ' + sm.name + ') обратно в монеты за ' + price + '?')) return;
  try {
    const r = await api('/api/gift/exchange', { method: 'POST', body: { gift_send_id: giftSendId } });
    if (me) me.coins = r.coins;
    toast('Подарок обменян: +' + price + ' монет');
    await loadMarket(true);
    renderMarket();
  } catch (e) { toast(e.message); }
}

function upgradeCard(opts) {
  const m = itemMeta(opts.code, opts.kind);
  const el = document.createElement('div');
  el.className = 'shop-item gift-' + opts.code + (opts.vipOnly ? ' vip' : '') +
    (opts.kind === 'frame' ? '' : ' ' + styleClass(opts.style || 'classic'));
  el.innerHTML = '<div class="shop-emoji">' + m.e + '</div>' +
    '<div class="shop-name">' + escHtml(m.n) + '</div>' +
    (opts.sub ? '<div class="style-line">' + escHtml(opts.sub) + '</div>' : '') +
    '<div class="shop-price">+' + opts.diff + ' монет</div>' +
    (opts.vipOnly ? '<div class="muted" style="font-size:11px">только VIP</div>' : '');
  const b = document.createElement('button');
  b.className = 'primary small';
  b.textContent = opts.btn || 'Улучшить';
  b.onclick = opts.onClick;
  el.append(b);
  return el;
}

function startUpgrade(kind, item) {
  if (kind !== 'frame') return;
  upgradeCtx = { kind, item };
  const meta = itemMeta(item.code, 'frame');
  $('#upgrade-title').textContent = 'Улучшить: ' + meta.n;
  $('#upgrade-info').textContent = 'Доплатите разницу и получите рамку выше уровнем.';
  const box = $('#upgrade-list');
  box.innerHTML = '';
  const base = Number(item.price || 0);
  const options = ((marketCache && marketCache.frames) || [])
    .filter(f => f.price > base && !f.owned)
    .sort((a, b) => a.price - b.price);
  if (!options.length) box.innerHTML = '<div class="muted">Дальше улучшать некуда</div>';
  options.forEach(f => {
    box.append(upgradeCard({
      kind: 'frame', code: f.code, diff: f.price - base, vipOnly: f.vip_only,
      onClick: () => doUpgrade({ mode: 'frame', code: f.code })
    }));
  });
  $('#upgrade-modal').classList.remove('hidden');
}

async function doUpgrade(opt) {
  if (!upgradeCtx || upgradeCtx.kind !== 'frame') return;
  try {
    const r = await api('/api/frame/upgrade', { method: 'POST', body: { from_code: upgradeCtx.item.code, to_code: opt.code } });
    if (me && r.coins != null) me.coins = r.coins;
    if (me && r.frame) { me.frame = r.frame; applyFrameClass($('#me-avatar'), me.frame); }
    toast('Рамка улучшена: ' + itemMeta(r.frame || opt.code, 'frame').n);
    $('#upgrade-modal').classList.add('hidden');
    await Promise.all([loadMarket(true), loadShop(true)]);
    renderMarket();
  } catch (e) { toast(e.message); }
}

// ---------- колесо стилей ----------
function wheelPlan(info) {
  const outcomes = (info && info.outcomes ? info.outcomes : []).map(o => {
    const sm = styleMeta(o.code);
    return {
      code: o.code, name: o.name || sm.name, weight: Number(o.weight || 0),
      rarity: Number(o.rarity || sm.rarity || 1),
      rarity_name: o.rarity_name || sm.rarity_name || tierName(o.rarity || sm.rarity)
    };
  });
  const lossW = Number(info && info.loss_weight || 0);
  const sum = outcomes.reduce((s, o) => s + o.weight, 0);
  const total = Number(info && info.total_weight || 0) || (sum + lossW) || 1;
  const segs = outcomes.map(o => Object.assign({}, o, { loss: false, chance: o.weight / total * 100 }));
  if (lossW > 0) {
    segs.push({ code: '__loss', name: 'Потерять подарок', weight: lossW, loss: true, chance: lossW / total * 100 });
  }
  return { segs, total, lossW };
}

const WHEEL_COLORS = {
  classic: ['#2a4058', '#7ea8d8'],
  neon: ['#0d5c70', '#22d3ee'],
  candy: ['#8a2a5e', '#ff9bcf'],
  snow: ['#284a6a', '#dff4ff'],
  emerald: ['#0b4a36', '#34d399'],
  ocean: ['#0b2a5a', '#38bdf8'],
  bubble: ['#2a2f7a', '#a5b4fc'],
  gold: ['#6b4b12', '#e9c86b'],
  sunset: ['#7a2a2a', '#ffb36b'],
  aurora: ['#123a3a', '#7ef7c4'],
  royal: ['#3a1d6e', '#f5d06f'],
  sakura: ['#7a2a4a', '#ffb7dd'],
  crimson: ['#5a0a1a', '#ff6b81'],
  ice: ['#24506f', '#a9e3ff'],
  frost: ['#1e3a5a', '#dbeafe'],
  galaxy: ['#2a1a5e', '#c084fc'],
  crystal: ['#104a5a', '#a5f3fc'],
  storm: ['#1a1a5a', '#a5b4fc'],
  mystic: ['#3a105a', '#e879f9'],
  legend: ['#482273', '#ff7ad9'],
  divine: ['#5a4a10', '#fff7cc'],
  cosmos: ['#12082e', '#f472b6'],
  prism: ['#5a1a5a', '#67e8f9'],
  infinity: ['#5a2a0a', '#fb923c'],
  holiday: ['#5a103a', '#ff9ad5'],
  garland: ['#123a1a', '#ffd84d'],
  flakes: ['#1e3a5a', '#dff4ff'],
  bells: ['#4a2a0a', '#ffd84d'],
  lights: ['#2a2a4a', '#ffe58a'],
  baubles: ['#4a1a3a', '#ff8ad4'],
  ribbon: ['#5a1a3a', '#ff7fb5'],
  gingerbread: ['#4a2a14', '#e0a15a'],
  tangerine: ['#5a2a0a', '#ffa63d'],
  giftboxes: ['#3a1a4a', '#ff6b9d'],
  cracker: ['#4a1a2a', '#ffd84d'],
  wreath: ['#0b3a2a', '#4ade80'],
  candles: ['#3a2a1a', '#ffd98a'],
  star: ['#4a4a10', '#fff3a0'],
  confetti: ['#3a1a4a', '#ff7ad9'],
  salute: ['#2a1a4a', '#67e8f9']
};
function wheelColor(seg) {
  if (seg.loss) return ['#4a1e2e', '#241019'];
  return WHEEL_COLORS[seg.code] || ['#2b4a68', '#5b95cf'];
}

function drawWheel(segs) {
  const cv = $('#wheel-canvas');
  if (!cv || !cv.getContext) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, R = W / 2 - 10;
  ctx.clearRect(0, 0, W, H);
  const n = Math.max(1, segs.length);
  const seg = Math.PI * 2 / n;
  const dense = n > 10;
  segs.forEach((s, i) => {
    const a0 = -Math.PI / 2 + i * seg;
    const a1 = a0 + seg;
    const col = wheelColor(s);
    const g = ctx.createRadialGradient(cx, cy, 24, cx, cy, R);
    g.addColorStop(0, col[1]);
    g.addColorStop(1, col[0]);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, a0, a1);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.28)';
    ctx.lineWidth = dense ? 1.2 : 2;
    ctx.stroke();

    if (!dense) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a0 + seg / 2);
      ctx.textAlign = 'right';
      ctx.shadowColor = 'rgba(0,0,0,.65)';
      ctx.shadowBlur = 5;
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 16px -apple-system,Segoe UI,Roboto,Arial,sans-serif';
      const label = s.loss ? '💀 Потеря' : (styleIcon(s.code) + ' ' + (s.name || styleMeta(s.code).name || s.code));
      ctx.fillText(label, R - 20, 2);
      ctx.font = '13px -apple-system,Segoe UI,Roboto,Arial,sans-serif';
      ctx.globalAlpha = 0.9;
      ctx.fillText(s.chance.toFixed(1) + '%', R - 20, 20);
      ctx.restore();
    } else {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(a0 + seg / 2);
      ctx.fillStyle = 'rgba(255,255,255,.75)';
      ctx.beginPath();
      ctx.arc(R - 18, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,.6)';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.33, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(7,13,22,.88)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.25)';
  ctx.lineWidth = 2;
  ctx.stroke();
}

function wheelCurrentNode(info) {
  const meta = giftMeta(info.code);
  const st = styleMeta(info.style || 'classic');
  const stRar = Number(st.rarity || 1);
  const el = document.createElement('div');
  el.className = 'wheel-current-card ' + styleClass(info.style || 'classic') + ' gift-' + info.code;
  el.innerHTML = '<div class="wheel-current-emoji">' + giftVisualHTML(info.code, info.style || 'classic') + '</div>' +
    '<div><div class="wheel-current-name">' + escHtml(meta.n) +
    ' <span class="rarity-tag serial">№' + (info.serial || '—') + '</span></div>' +
    '<div class="style-line"><span class="rarity-tag tier-' + stRar + '">' + escHtml(st.rarity_name || tierName(stRar)) + '</span> · Стиль: ' +
      escHtml(styleIcon(st.code) + ' ' + st.name) + '</div></div>';
  return el;
}

function renderWheelChances(segs) {
  const box = $('#wheel-chances');
  if (!box) return;
  box.innerHTML = '';
  segs.forEach(s => {
    const el = document.createElement('div');
    el.className = 'wheel-chance ' + (s.loss ? 'loss' : ('style-chip-' + s.code));
    const sm = s.loss ? null : styleMeta(s.code);
    const rar = s.loss ? 0 : Number(s.rarity || (sm && sm.rarity) || 1);
    const rname = s.loss ? '' : (s.rarity_name || (sm && sm.rarity_name) || tierName(rar));
    el.innerHTML = '<b>' + (s.loss ? '💀 Потерять подарок' : (escHtml(styleIcon(s.code)) + ' ' + escHtml(sm.name))) + '</b>' +
      '<span class="wheel-chance-meta">' +
        (s.loss ? '' : '<span class="rarity-tag tier-' + rar + '">' + escHtml(rname) + '</span>') +
        '<span class="wheel-chance-pct">' + s.chance.toFixed(1) + '%</span>' +
      '</span>';
    box.append(el);
  });
}

function renderWheel(info) {
  wheelState = wheelState || {};
  wheelState.info = info;
  const plan = wheelPlan(info);
  wheelState.segs = plan.segs;
  const cur = $('#wheel-current');
  cur.innerHTML = '';
  cur.append(wheelCurrentNode(info));
  drawWheel(plan.segs);
  const disc = $('#wheel-disc');
  disc.style.transition = 'none';
  disc.style.transform = 'rotate(0deg)';
  wheelState.angle = 0;
  renderWheelChances(plan.segs);
  const btn = $('#wheel-spin');
  const hasTargets = plan.segs.some(s => !s.loss);
  if (info.can_spin === false || !hasTargets) {
    btn.disabled = true;
    btn.textContent = 'Нет других стилей';
    $('#wheel-cost-note').textContent = 'Для этого подарка сейчас нет других доступных стилей.';
  } else {
    btn.disabled = false;
    btn.textContent = 'Крутить колесо · ' + info.spin_cost + ' монет';
    $('#wheel-cost-note').textContent = 'Можно выбить любой другой уникальный стиль — у каждого стиля своя редкость и свой шанс: чем реже стиль, тем меньше шанс. Шанс потерять подарок — около 30%. Цена вращения фиксированная: ' + info.spin_cost + ' монет.';
  }
}

async function openWheel(giftSendId) {
  if (!giftSendId) return;
  $('#wheel-modal').classList.remove('hidden');
  $('#wheel-result').innerHTML = '';
  $('#wheel-chances').innerHTML = '<div class="muted">Загрузка…</div>';
  const btn = $('#wheel-spin');
  btn.disabled = true;
  btn.textContent = 'Загрузка…';
  $('#wheel-cost-note').textContent = '';
  try {
    const d = await api('/api/gift/wheel?gift_send_id=' + encodeURIComponent(giftSendId));
    const info = d.wheel;
    if (!info) { toast('Подарок не найден'); $('#wheel-modal').classList.add('hidden'); return; }
    wheelState = { info, spinning: false, segs: [] };
    renderWheel(info);
  } catch (e) {
    toast(e.message);
    $('#wheel-modal').classList.add('hidden');
  }
}

function wheelResultNode(r) {
  const el = document.createElement('div');
  if (r.outcome === 'win') {
    const sm = styleMeta(r.style);
    const meta = giftMeta(r.code);
    const rar = Number(sm.rarity || 1);
    const rname = r.rarity_name || sm.rarity_name || tierName(rar);
    el.className = 'wheel-result-card win ' + styleClass(r.style) + ' gift-' + r.code;
    el.innerHTML = '<div class="wheel-result-emoji">' + giftVisualHTML(r.code, r.style) + '</div>' +
      '<div><b>Выбит стиль: ' + escHtml(meta.n) + ' · ' + escHtml(styleIcon(r.style) + ' ' + sm.name) + '</b>' +
      '<div class="style-line"><span class="rarity-tag tier-' + rar + '">' + escHtml(rname) + '</span> · стиль ' + escHtml(sm.name) + '</div>' +
      '<div class="wheel-new-serial">Новый номер: №' + (r.serial || '—') + '</div></div>';
  } else {
    const meta = giftMeta(r.code);
    const sm = styleMeta(r.style);
    el.className = 'wheel-result-card lose';
    el.innerHTML = '<div class="wheel-result-emoji">💀</div>' +
      '<div><b>' + escHtml(meta.n) + ' потерян…</b>' +
      '<div class="style-line">Стиль ' + escHtml(styleIcon(sm.code) + ' ' + sm.name) + ' · №' + (r.serial || '—') + ' — подарок исчез. В следующий раз повезёт!</div></div>';
  }
  return el;
}

async function spinWheel() {
  if (!wheelState || wheelState.spinning || !wheelState.info) return;
  const info = wheelState.info;
  if (info.can_spin === false) return;
  const btn = $('#wheel-spin');
  const disc = $('#wheel-disc');
  const resultBox = $('#wheel-result');
  wheelState.spinning = true;
  btn.disabled = true;
  btn.textContent = 'Крутим…';
  resultBox.innerHTML = '';
  try {
    const r = await api('/api/gift/wheel-spin', { method: 'POST', body: { gift_send_id: info.gift_send_id } });
    if (me && r.coins != null) me.coins = r.coins;
    const segs = wheelState.segs || [];
    let idx = r.outcome === 'win'
      ? segs.findIndex(s => !s.loss && s.code === r.style)
      : segs.findIndex(s => s.loss);
    if (idx < 0) idx = 0;
    const n = Math.max(1, segs.length);
    const segDeg = 360 / n;
    const base = Number(wheelState.angle || 0);
    const curMod = ((base % 360) + 360) % 360;
    const desiredMod = ((360 - (idx + 0.5) * segDeg) % 360 + 360) % 360;
    let delta = desiredMod - curMod;
    if (delta < 0) delta += 360;
    const target = base + 360 * 6 + delta;
    wheelState.angle = target;
    void disc.offsetWidth;
    disc.style.transition = 'transform 3.8s cubic-bezier(.12,.72,.16,1)';
    disc.style.transform = 'rotate(' + target + 'deg)';
    await new Promise(res => setTimeout(res, 3900));
    const node = wheelResultNode(r);
    resultBox.innerHTML = '';
    resultBox.append(node);
    await Promise.all([loadMarket(true), loadShop(true)]);
    renderMarket();
    if (r.outcome === 'win') {
      let nextInfo = null;
      try {
        const d = await api('/api/gift/wheel?gift_send_id=' + encodeURIComponent(info.gift_send_id));
        nextInfo = d.wheel || null;
      } catch (e) {}
      wheelState.spinning = false;
      if (nextInfo) {
        renderWheel(nextInfo);
      } else {
        btn.disabled = true;
        btn.textContent = 'Готово';
      }
    } else {
      wheelState.spinning = false;
      $('#wheel-chances').innerHTML = '';
      btn.disabled = true;
      btn.textContent = 'Подарок потерян';
      $('#wheel-cost-note').textContent = 'Подарок исчез из инвентаря.';
    }
  } catch (e) {
    wheelState.spinning = false;
    btn.disabled = false;
    btn.textContent = 'Крутить колесо · ' + info.spin_cost + ' монет';
    toast(e.message);
  }
}

const wheelSpinBtn = $('#wheel-spin');
if (wheelSpinBtn) wheelSpinBtn.addEventListener('click', spinWheel);

async function equipFrame(code) {
  try {
    const r = await api('/api/frame', { method: 'POST', body: { frame: code } });
    if (me) me.frame = r.frame || '';
    applyFrameClass($('#me-avatar'), me && me.frame);
    toast('Рамка надета: ' + ((FRAME_META[code] || {}).n || code));
    await Promise.all([loadMarket(true), loadShop(true)]);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function transferGift(giftSendId) {
  const person = pickPerson('Кому передать подарок? Номер:');
  if (!person) return;
  try {
    await api('/api/gift/transfer', { method: 'POST', body: { gift_send_id: giftSendId, to_user_id: person.id } });
    toast('Подарок передан');
    await loadMarket(true);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function buyGift(giftId, style) {
  const st = style || 'classic';
  try {
    const r = await api('/api/gift/buy', { method: 'POST', body: { gift_id: giftId, style: st } });
    if (me && r.coins != null) me.coins = r.coins;
    const sm = styleMeta(st);
    toast('Куплен подарок · ' + sm.name);
    await loadMarket(true);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function chooseGiftPerson(giftId, style) {
  const person = pickPerson('Кому подарить? Номер:');
  if (!person) return;
  openGiftModal(person, giftId, style);
}

async function buyFrame(it) {
  const meta = FRAME_META[it.code] || { n: it.code };
  if (!window.confirm('Купить рамку «' + meta.n + '» за ' + it.price + ' монет?')) return;
  try {
    const r = await api('/api/frame/buy', { method: 'POST', body: { code: it.code } });
    if (me && r.coins != null) me.coins = r.coins;
    if (me && r.frame) me.frame = r.frame;
    applyFrameClass($('#me-avatar'), me && me.frame);
    toast('Куплена рамка: ' + meta.n + ' — надета');
    await Promise.all([loadMarket(true), loadShop(true)]);
    renderMarket();
  } catch (e) { toast(e.message); }
}

async function buyMarketItem(it) {
  try {
    const r = await api('/api/shop/buy', { method: 'POST', body: { item_id: it.id } });
    toast('Куплено: ' + ((FRAME_META[r.code] || {}).n || r.code));
    if (me && r.frame) me.frame = r.frame;
    applyFrameClass($('#me-avatar'), me && me.frame);
    await loadShop(true);
    renderMarket();
  } catch (e) { toast(e.message); }
}

$('#shop-bonus').addEventListener('click', async () => {
  if (marketCache && marketCache.daily_vip === false) { toast('Ежедневный бонус монетами доступен только VIP'); return; }
  try {
    const r = await api('/api/bonus', { method: 'POST', body: {} });
    if (me) me.coins = r.coins;
    toast('+' + r.amount + ' монет' + (r.streak ? ' · серия ' + r.streak + '/7' : ''));
    await loadMarket(true);
    await loadShop(true);
    renderMarket();
  } catch (e) { toast(e.message); }
});

document.querySelectorAll('[data-shop-tab]').forEach(t => {
  t.addEventListener('click', () => {
    shopTab = t.dataset.shopTab;
    shopTabShow();
  });
});

['market-search', 'market-kind', 'market-rarity', 'market-sort'].forEach(id => {
  const el = $('#' + id);
  if (!el) return;
  const handler = () => {
    marketFilter.q = ($('#market-search') || {}).value || '';
    marketFilter.kind = ($('#market-kind') || {}).value || 'all';
    marketFilter.rarity = ($('#market-rarity') || {}).value || 'all';
    marketFilter.sort = ($('#market-sort') || {}).value || 'new';
    renderListings();
  };
  if (id === 'market-search') el.addEventListener('input', debounce(handler, 180));
  else el.addEventListener('change', handler);
});

// ---------- подарки ----------
function renderGiftGrid(d) {
  const grid = $('#gift-grid');
  if (!grid) return;
  grid.innerHTML = '';
  (d.gifts || []).forEach(g => {
    const meta = giftMeta(g.code);
    const soldOut = !!g.sold_out;
    const el = document.createElement('div');
    el.className = 'shop-item gift-' + g.code + ' style-classic' + (giftPick === g.id ? ' selected' : '') + (g.vip_only ? ' vip' : '') + (soldOut ? ' soldout' : '');
    let line = 'Классический стиль · ' + (styleMeta('classic').rarity_name || tierName(styleMeta('classic').rarity));
    if (g.stock_total) {
      const left = Math.max(0, Number(g.stock_left != null ? g.stock_left : (g.stock_total - (g.stock_used || 0))));
      line = soldOut ? 'Тираж распродан' : ('Лимит · осталось ' + left + ' из ' + g.stock_total);
    }
    el.innerHTML = '<div class="shop-emoji">' + giftVisualHTML(g.code, 'classic') + '</div>' +
      '<div class="shop-name">' + escHtml(meta.n) + '</div>' +
      '<div class="style-line">' + escHtml(line) + '</div>' +
      '<div class="shop-price">' + g.price + ' монет</div>';
    el.onclick = () => {
      if (soldOut) { toast('Лимитированный тираж этого подарка закончился'); return; }
      giftPick = g.id;
      giftPickStyle = 'classic';
      [...grid.children].forEach(x => x.classList.remove('selected'));
      el.classList.add('selected');
    };
    grid.append(el);
  });
}

async function openGiftModal(user, giftId, stylePreset) {
  giftTarget = user;
  giftPick = giftId || null;
  giftStyleDraft = {};
  giftPickStyle = 'classic';
  $('#gift-to').textContent = 'Кому: ' + (user.name || '') + (user.username ? ' · @' + user.username : '');
  $('#gift-note').value = '';
  $('#gift-grid').innerHTML = '<div class="muted">Загрузка…</div>';
  $('#gift-modal').classList.remove('hidden');
  try {
    const d = await loadShop(true);
    renderGiftGrid(d);
  } catch (e) { toast(e.message); }
}

$('#gift-send').addEventListener('click', async () => {
  if (!giftTarget) return;
  if (!giftPick) { toast('Выберите подарок'); return; }
  try {
    const r = await api('/api/gift', { method: 'POST', body: {
      gift_id: giftPick,
      to_user_id: giftTarget.id,
      note: $('#gift-note').value,
      style: 'classic'
    } });
    if (me) me.coins = r.coins;
    closeModal('gift-modal');
    toast('Подарок отправлен · Классический стиль');
    if (profileTarget && profileTarget.id === giftTarget.id) loadProfileGifts(giftTarget.id);
  } catch (e) { toast(e.message); }
});

async function loadProfileGifts(userId) {
  const box = $('#profile-gifts');
  if (!box) return;
  box.classList.add('hidden');
  box.innerHTML = '';
  try {
    const d = await api('/api/user/gifts?user_id=' + encodeURIComponent(userId));
    const list = d.gifts || [];
    if (!list.length) return;

    const wrap = document.createElement('div');
    wrap.className = 'pg-wrap';

    const head = document.createElement('div');
    head.className = 'pg-head';
    head.innerHTML = '<span class="pg-title">Подарки</span><span class="pg-count">' + list.length + '</span>';
    wrap.append(head);

    const grid = document.createElement('div');
    grid.className = 'pg-grid';
    grid.id = 'profile-gifts-grid';

    list.forEach(g => {
      const meta = giftMeta(g.code);
      const st = g.style || 'classic';
      const stm = styleMeta(st);
      const stRar = Number(stm.rarity || 1);
      const rname = stm.rarity_name || tierName(stRar);
      const card = document.createElement('div');
      card.className = 'pg-card ' + styleClass(st) + (g.code === 'newyear' ? ' gift-newyear' : '');
      const decor = DECOR_STYLE_ORDER.indexOf(st);
      const decorNote = decor >= 0 ? ' · наряд: ' + styleIcon(st) + ' ' + stm.name : '';
      card.title = meta.n + (g.serial ? ' №' + g.serial : '') + ' · ' + styleIcon(st) + ' ' + stm.name + ' · ' + rname + decorNote + (g.from ? ' · от ' + g.from : '') + (g.note ? ' · ' + g.note : '');
      card.innerHTML =
        '<div class="pg-glow"></div>' +
        '<div class="pg-emoji">' + giftVisualHTML(g.code, st) + '</div>' +
        '<div class="pg-info">' +
          '<div class="pg-name">' + escHtml(meta.n) + '</div>' +
          '<div class="pg-meta">' +
            (g.serial ? '<span class="pg-tag serial">№' + escHtml(String(g.serial)) + '</span>' : '') +
            '<span class="pg-tag style-' + escHtml(st) + '">' + escHtml(styleIcon(st) + ' ' + stm.name) + '</span>' +
            '<span class="pg-tag rarity tier-' + stRar + '">' + escHtml(rname) + '</span>' +
          '</div>' +
          (g.from ? '<div class="pg-from">от ' + escHtml(g.from) + '</div>' : '') +
          (g.note ? '<div class="pg-note">«' + escHtml(g.note) + '»</div>' : '') +
        '</div>';
      grid.append(card);
    });

    wrap.append(grid);
    box.append(wrap);
    box.classList.remove('hidden');
  } catch (e) {}
}

// ---------- стикеры ----------
async function loadStickerPacks(force) {
  if (stickerPacks.length && !force) return stickerPacks;
  const d = await api('/api/stickers');
  stickerPacks = d.packs || [];
  return stickerPacks;
}

function renderStickerPacks(box) {
  box.innerHTML = '';
  if (!stickerPacks.length) {
    box.innerHTML = '<div class="muted" style="padding:8px">Пока нет паков</div>';
    return;
  }
  stickerPacks.forEach(p => {
    const sec = document.createElement('div');
    sec.className = 'pack-row';
    const head = document.createElement('div');
    head.className = 'pack-head';
    head.textContent = p.title + (p.is_public ? ' · публичный' : '') + (p.mine ? ' · мой' : '');
    const grid = document.createElement('div');
    grid.className = 'pack-stickers';
    (p.stickers || []).forEach(st => {
      const img = document.createElement('img');
      img.src = st.url;
      img.alt = st.emoji || 'стикер';
      img.loading = 'lazy';
      img.onclick = () => sendStickerImage(st.url);
      grid.append(img);
    });
    if (!(p.stickers || []).length) {
      const d = document.createElement('div');
      d.className = 'muted';
      d.textContent = 'Пусто';
      grid.append(d);
    }
    sec.append(head, grid);
    box.append(sec);
  });
}

async function openStickerManager() {
  $('#sticker-modal').classList.remove('hidden');
  $('#pack-file').value = '';
  packDraft = 0;
  $('#pack-add').disabled = true;
  packDraft = 0;
  try {
    await loadStickerPacks(true);
    renderStickerPacks($('#pack-list'));
  } catch (e) { toast(e.message); }
}

$('#pack-create').addEventListener('click', async () => {
  const title = ($('#pack-title').value || '').trim();
  if (!title) { toast('Введите название пака'); return; }
  try {
    const r = await api('/api/stickers/pack', { method: 'POST', body: { title, public: $('#pack-public').checked } });
    packDraft = r.pack_id;
    $('#pack-add').disabled = false;
    toast('Пак создан — добавьте стикеры');
    await loadStickerPacks(true);
    renderStickerPacks($('#pack-list'));
  } catch (e) { toast(e.message); }
});

$('#pack-add').addEventListener('click', () => $('#pack-file').click());
$('#pack-file').addEventListener('change', async () => {
  const files = [...$('#pack-file').files];
  $('#pack-file').value = '';
  if (!files.length || !packDraft) return;
  for (const f of files) {
    try {
      const res = await fetch('/api/stickers/upload?pack_id=' + encodeURIComponent(packDraft), {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': f.type || 'application/octet-stream' },
        body: f
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d.error || 'Не удалось загрузить');
      }
    } catch (e) { toast(e.message); }
  }
  await loadStickerPacks(true);
  renderStickerPacks($('#pack-list'));
  toast('Стикеры добавлены');
});

async function sendStickerImage(url) {
  if (!current || !url) return;
  try {
    const r = await api('/api/sticker/send', { method: 'POST', body: { chat_id: current.id, url } });
    (messages[current.id] = messages[current.id] || []).push(r.message);
    renderPreserve();
    scrollBottom();
  } catch (e) { toast(e.message); }
}

// ---------- бета ----------
async function openBetaModal() {
  $('#beta-modal').classList.remove('hidden');
  $('#beta-status').textContent = 'Загружаю…';
  try {
    const d = await api('/api/beta');
    betaCache = d;
    if (d.beta) {
      $('#beta-status').textContent = 'Вы участвуете в бета-тесте — спасибо!';
    } else if (d.request && d.request.status === 'new') {
      $('#beta-status').textContent = 'Заявка отправлена и ждёт одобрения.';
    } else if (d.request && d.request.status === 'rejected') {
      $('#beta-status').textContent = 'Заявку отклонили. Можно попробовать позже.';
    } else {
      $('#beta-status').textContent = 'Оставьте заявку — откроем доступ к бета-функциям.';
    }
  } catch (e) { $('#beta-status').textContent = e.message; }
}

$('#beta-send').addEventListener('click', async () => {
  try {
    await api('/api/beta/apply', { method: 'POST', body: {
      contact: $('#beta-contact').value,
      about: $('#beta-about').value
    } });
    toast('Заявка отправлена');
    openBetaModal();
  } catch (e) { toast(e.message); }
});

$('#open-beta').addEventListener('click', () => { closeModal('settings'); openBetaModal(); });

// ---------- баг-репорт ----------
function openBugModal() {
  $('#bug-text').value = '';
  $('#bug-contact').value = '';
  $('#bug-modal').classList.remove('hidden');
}
$('#open-bug').addEventListener('click', () => { closeModal('settings'); openBugModal(); });

$('#bug-send').addEventListener('click', async () => {
  const text = ($('#bug-text').value || '').trim();
  if (!text) { toast('Опишите проблему'); return; }
  try {
    await api('/api/report', { method: 'POST', body: {
      kind: 'bug',
      reason: text,
      contact: $('#bug-contact').value,
      meta: { ua: navigator.userAgent, page: location.href, ts: Date.now() }
    } });
    closeModal('bug-modal');
    toast('Спасибо! Отчёт ушёл администрации');
  } catch (e) { toast(e.message); }
});

async function reportUser(user) {
  if (!user || !user.id) return;
  const reason = (window.prompt('Причина жалобы на ' + (user.name || '') + ':', 'Спам или мошенничество') || '').trim();
  if (!reason) return;
  try {
    await api('/api/report', { method: 'POST', body: { kind: 'user', target_user: user.id, reason } });
    toast('Жалоба отправлена');
  } catch (e) { toast(e.message); }
}

// ---------- push ----------
function b64ToU8(s) {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

function pushEnabled() {
  return localStorage.getItem('volna.push') === '1' && typeof Notification !== 'undefined' && Notification.permission === 'granted';
}

function renderPushState() {
  const b = $('#push-toggle');
  if (!b) return;
  b.textContent = pushEnabled() ? 'Выключить' : 'Включить';
  b.classList.toggle('active-badge', pushEnabled());
}

async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    toast('Браузер не поддерживает push-уведомления');
    return;
  }
  if (!window.isSecureContext) {
    toast('Уведомления работают только по HTTPS');
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') { toast('Разрешите уведомления в настройках браузера'); return; }
  try {
    const reg = await navigator.serviceWorker.ready;
    const key = await api('/api/push', { method: 'POST', body: { action: 'key' } });
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToU8(key.key)
      });
    }
    await api('/api/push', { method: 'POST', body: { action: 'subscribe', subscription: sub.toJSON(), ua: navigator.userAgent } });
    localStorage.setItem('volna.push', '1');
    renderPushState();
    toast('Уведомления включены');
  } catch (e) {
    toast('Не удалось включить: ' + e.message);
  }
}

async function disablePush() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      await api('/api/push', { method: 'POST', body: { action: 'unsubscribe', endpoint: sub.endpoint } });
      await sub.unsubscribe();
    }
  } catch (e) {}
  localStorage.removeItem('volna.push');
  renderPushState();
  toast('Уведомления выключены');
}

$('#push-toggle').addEventListener('click', () => {
  pushEnabled() ? disablePush() : enablePush();
});
setTimeout(renderPushState, 800);


// ---------------- старт ----------------

const CACHE_KEY = 'volna.cache.v1';

function isNetworkError(e){
  const m = String((e && e.message) || e || '').toLowerCase();
  return /fetch|network|failed|timeout|abort|offline|соедин|сети|не удалось получить/i.test(m);
}

let cacheTimer = null;

function saveCacheNow(){
  try{
    if(!me) return;
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      me: me,
      chats: chats,
      ts: Date.now()
    }));
  }catch(e){}
}

function saveCache(force){
  if(force){ saveCacheNow(); return; }
  if(cacheTimer) return;
  cacheTimer = setTimeout(() => { cacheTimer = null; saveCacheNow(); }, 2500);
}

window.addEventListener('beforeunload', () => saveCache(true));
document.addEventListener('visibilitychange', () => {
  if(document.visibilityState === 'hidden') saveCache(true);
});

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
  const cacheBlocked = !!(cache && cache.me && (cache.me.banned || (cache.me.beta_pending && !cache.me.beta)));
  if(cache && !cacheBlocked){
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
    if(r && r.banned){ showGate('banned'); return; }
    if(r && r.pending){ showGate('beta', { status: r.requestStatus }); return; }
    if(r.user){
      if(r.user.banned){ showGate('banned'); return; }
      if(r.user.beta_pending && !r.user.beta){ showGate('beta'); return; }
      me = r.user;
      enterApp();
      setNetBanner(true);
      return;
    }
    // сессии нет — значит вышли из аккаунта: чистим кэш и показываем вход
    me = null;
    chats = [];
    try{ localStorage.removeItem('volna.cache.v1'); }catch(err){}
    $('#app').classList.add('hidden');
    $('#auth').classList.remove('hidden');
  }catch(e){
    if(e && e.code === 'BANNED'){ showGate('banned'); return; }
    if(e && e.code === 'BETA_PENDING'){ showGate('beta'); return; }
    if(isNetworkError(e) && me && !cacheBlocked){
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
    if(r && r.pending){ showGate('beta', { status: r.requestStatus }); return; }
    me = r.user;
    enterApp();
  }catch(e){
    if(e && e.code === 'BANNED'){ showGate('banned'); return; }
    if(e && e.code === 'BETA_PENDING'){ showGate('beta'); return; }
    if(isNetworkError(e) && cache && !cacheBlocked){
      enterOffline(cache);
      return;
    }
    const el = $('#auth-error');
    el.textContent = isNetworkError(e)
      ? 'Нет интернета — проверьте подключение'
      : (e && e.message ? e.message : 'Сохранённый пароль не подошёл — войдите заново');
    el.classList.remove('hidden');
  }
}


// ---------------- КАНАЛЫ И ГРУППЫ ----------------

async function reloadChats(){
  try{
    const cs = await api('/api/chats');
    chats = cs.chats;
    renderChats();
    if(current){
      const fresh = chats.find(c => String(c.id) === String(current.id));
      if(fresh) current = Object.assign({}, current, fresh, { unread: 0 });
    }
  }catch(e){}
}

async function loadChannels(){
  const box = $('#channel-list');
  if(!box) return;
  const q = ($('#channel-search').value || '').trim();
  try{
    const d = await api('/api/channels?q=' + encodeURIComponent(q));
    box.innerHTML = '';
    if(!d.channels.length){
      box.innerHTML = '<div class="muted" style="padding:10px">Пока ни одного канала. Создайте первый!</div>';
      return;
    }
    for(const c of d.channels){
      const el = document.createElement('div');
      el.className = 'user-item chan-item';
      const av = document.createElement('div');
      av.className = 'avatar channel-av';
      av.textContent = c.private ? '\u{1F512}' : '#';
      const body = document.createElement('div');
      body.className = 'chat-body';
      const un = document.createElement('div'); un.className = 'un';
      if(c.private) un.innerHTML = '<span class="lock-ic">\u{1F512}</span> ';
      un.append(document.createTextNode(c.title));
      if(c.official){
        const oc = document.createElement('span');
        oc.className = 'official-ic';
        oc.title = 'Официальный канал Волны';
        oc.innerHTML = officialHTML(13);
        un.append(' ', oc);
      }
      const uh = document.createElement('div'); uh.className = 'uh';
      uh.textContent = c.members + ' ' + plural(c.members, ['подписчик', 'подписчика', 'подписчиков']) + (c.about ? ' · ' + c.about : '');
      body.append(un, uh);
      const pill = document.createElement('span');
      if(c.joined){
        pill.className = 'join-pill joined';
        pill.textContent = 'Открыть';
        el.addEventListener('click', () => openChannelFromList(c.id));
      } else if(c.private){
        pill.className = 'join-pill';
        pill.textContent = 'Предпросмотр';
        el.addEventListener('click', () => showChannelPreview(c.id));
      } else {
        pill.className = 'join-pill';
        pill.textContent = 'Подписаться';
        el.addEventListener('click', () => joinChannel(c.id));
      }
      el.append(av, body, pill);
      box.append(el);
    }
  }catch(e){}
}

function openChannelFromList(id){
  $('#new-chat').classList.add('hidden');
  openChat(id);
}

async function showChannelPreview(id){
  try{
    const d = await api('/api/channel/preview?chat_id=' + encodeURIComponent(id));
    const p = d.preview || {};
    const body = $('#cp-body');
    body.innerHTML = '';
    const av = document.createElement('div');
    av.className = 'avatar big channel-av';
    av.textContent = p.private ? '\u{1F512}' : '#';
    const title = document.createElement('div');
    title.className = 'cp-title';
    if(p.official){
      const oc = document.createElement('span');
      oc.className = 'official-ic';
      oc.title = 'Официальный канал Волны';
      oc.innerHTML = officialHTML(16);
      title.append(p.title || 'Канал', ' ', oc);
    } else {
      title.textContent = p.title || 'Канал';
    }
    const meta = document.createElement('div');
    meta.className = 'muted cp-meta';
    const privTxt = p.private ? 'Приватный канал · ' : 'Публичный канал · ';
    const offTxt = p.official ? 'Официальный канал · ' : '';
    meta.textContent = offTxt + privTxt + p.members + ' ' + plural(p.members, ['подписчик', 'подписчика', 'подписчиков']) + (p.owner_name ? ' · владелец ' + p.owner_name : '');
    const about = document.createElement('div');
    about.className = 'cp-about';
    about.textContent = p.about || 'Без описания';
    about.classList.toggle('muted', !p.about);
    body.append(av, title, meta, about);
    if(p.joined){
      const open = document.createElement('button');
      open.className = 'primary';
      open.style.width = '100%';
      open.textContent = 'Открыть';
      open.onclick = () => { $('#channel-preview').classList.add('hidden'); openChannelFromList(p.id); };
      body.append(open);
    } else if(p.private){
      const hint = document.createElement('div');
      hint.className = 'muted';
      hint.style.cssText = 'padding:8px 0;font-size:13px;text-align:center';
      hint.textContent = 'Это приватный канал. Вступить можно только по приглашению владельца или админа.';
      body.append(hint);
    } else {
      const join = document.createElement('button');
      join.className = 'primary';
      join.style.width = '100%';
      join.textContent = 'Подписаться';
      join.onclick = async () => {
        try{
          await api('/api/chats/join', { method: 'POST', body: { chat_id: p.id } });
          $('#channel-preview').classList.add('hidden');
          $('#new-chat').classList.add('hidden');
          await reloadChats();
          openChat(p.id);
          toast('Вы подписались на канал');
        }catch(e){ toast(e.message); }
      };
      body.append(join);
    }
    $('#channel-preview').classList.remove('hidden');
  }catch(e){ toast(e.message); }
}
$('#cp-close').addEventListener('click', () => $('#channel-preview').classList.add('hidden'));

async function joinChannel(id){
  try{
    const res = await api('/api/chat/request', { method: 'POST', body: { chat_id: id } });
    if(res.status === 'joined'){
      $('#new-chat').classList.add('hidden');
      await reloadChats();
      openChat(id);
      toast('Вы вступили в канал');
    } else {
      toast('Заявка на вступление отправлена');
    }
  }catch(e){ toast(e.message); }
}

$('#create-channel').addEventListener('click', async () => {
  const title = ($('#channel-title').value || '').trim();
  if(!title){ toast('Введите название канала'); return; }
  const username = ($('#channel-username').value || '').trim();
  if(!username){ toast('Укажите адрес канала: volna://имя'); return; }
  const about = ($('#channel-about').value || '').trim();
  try{
    const res = await api('/api/chats/group', {
      method: 'POST',
      body: { title, about, type: 'channel', username, members: [], private: true }
    });
    $('#new-chat').classList.add('hidden');
    $('#channel-title').value = '';
    $('#channel-username').value = '';
    $('#channel-about').value = '';
    await reloadChats();
    toast('Канал создан: volna://' + username.replace(/^(@|volna:\/\/)/i, '').toLowerCase());
    openChat(res.chat_id);
  }catch(e){ toast(e.message); }
});

// ---------------- ОТКРЫТИЕ ПО @ЮЗЕРНЕЙМУ / VOLNA:// ----------------

async function resolveEntity(value){
  const v = String(value || '').trim();
  if(!v) return null;
  const d = await api('/api/resolve?q=' + encodeURIComponent(v));
  return d.result || null;
}

function openResolved(r, fromNewChat){
  if(!r) return;
  if(r.kind === 'user'){
    if(fromNewChat) $('#new-chat').classList.add('hidden');
    openProfile({
      id: r.user_id, username: r.username, name: r.name, color: r.color,
      avatar: r.avatar || '', avatar_url: r.avatar_url || '',
      bio: r.bio || '', badges: r.badges || '', status: r.status || ''
    });
    return;
  }
  showResolvedChat(r, fromNewChat);
}

function showResolvedChat(r, fromNewChat){
  const body = $('#cp-body');
  if(!body) return;
  body.innerHTML = '';
  const av = document.createElement('div');
  av.className = 'avatar big channel-av';
  av.textContent = r.kind === 'channel' ? '#' : '👥';
  const title = document.createElement('div');
  title.className = 'cp-title';
  title.textContent = r.title || 'Чат';
  const link = document.createElement('div');
  link.className = 'muted cp-link';
  link.textContent = 'volna://' + (r.username || '');
  const meta = document.createElement('div');
  meta.className = 'muted cp-meta';
  meta.textContent = (r.kind === 'channel' ? 'Приватный канал' : 'Приватная группа') + ' · ' + (r.members || 0) + ' участников · вход по заявке';
  const about = document.createElement('div');
  about.className = 'cp-about';
  about.textContent = r.about || 'Без описания';
  about.classList.toggle('muted', !r.about);
  body.append(av, title, link, meta, about);

  if(r.joined){
    const open = document.createElement('button');
    open.className = 'primary';
    open.style.width = '100%';
    open.textContent = 'Открыть';
    open.onclick = async () => {
      $('#channel-preview').classList.add('hidden');
      if(fromNewChat) $('#new-chat').classList.add('hidden');
      await reloadChats();
      openChat(r.chat_id);
    };
    body.append(open);
  } else if(r.requested){
    const hint = document.createElement('div');
    hint.className = 'muted cp-requested';
    hint.textContent = 'Заявка на вступление отправлена. Ожидайте решения владельца или админа.';
    body.append(hint);
  } else {
    const req = document.createElement('button');
    req.className = 'primary';
    req.style.width = '100%';
    req.textContent = 'Подать заявку на вступление';
    req.onclick = async () => {
      try{
        const res = await api('/api/chat/request', { method: 'POST', body: { chat_id: r.chat_id } });
        if(res.status === 'joined'){
          $('#channel-preview').classList.add('hidden');
          if(fromNewChat) $('#new-chat').classList.add('hidden');
          await reloadChats();
          openChat(r.chat_id);
        } else {
          r.requested = true;
          $('#channel-preview').classList.add('hidden');
          showResolvedChat(r, fromNewChat);
        }
      }catch(e){ toast(e.message); }
    };
    body.append(req);
  }
  $('#channel-preview').classList.remove('hidden');
}

async function doResolveFromInput(){
  const input = $('#resolve-input');
  const box = $('#resolve-result');
  const v = (input && input.value || '').trim();
  if(!v){ toast('Введите @юзернейм или volna://имя'); return; }
  if(box) box.textContent = 'Ищем…';
  try{
    const r = await resolveEntity(v);
    if(!r){
      if(box) box.textContent = 'Никого и ничего не найдено. Проверьте @логин или адрес volna://имя.';
      return;
    }
    if(box) box.textContent = r.kind === 'user' ? ('Найден пользователь: ' + r.name + ' · @' + r.username) : ('Найден чат: ' + r.title + ' · volna://' + r.username);
    openResolved(r, true);
  }catch(e){
    if(box) box.textContent = e.message;
  }
}
const resolveBtn = $('#resolve-btn');
if(resolveBtn) resolveBtn.addEventListener('click', doResolveFromInput);
const resolveInput = $('#resolve-input');
if(resolveInput) resolveInput.addEventListener('keydown', e => {
  if(e.key === 'Enter'){ e.preventDefault(); doResolveFromInput(); }
});

// ---------------- О ЧАТЕ: УЧАСТНИКИ И РОЛИ ----------------

let ciChat = null;

async function openChatInfo(){
  if(!current) return;
  ciChat = current;
  $('#ci-title').textContent = current.title;
  const about = $('#ci-about');
  about.textContent = current.about || '';
  about.classList.toggle('hidden', !current.about);
  const linkView = $('#ci-link-view');
  if(linkView){
    if(current.type !== 'dm' && current.username){
      linkView.textContent = 'volna://' + current.username + ' · приватный ' + (current.type === 'channel' ? 'канал' : 'группа') + ' · вход по заявке';
      linkView.classList.remove('hidden');
    } else {
      linkView.classList.add('hidden');
    }
  }
  const canManage = current.role === 'owner' || current.role === 'admin';
  const canEdit = canManage && current.type !== 'dm';
  const edit = $('#ci-edit');
  if(edit){
    edit.classList.toggle('hidden', !canEdit);
    if(canEdit){
      $('#ci-name').value = current.title || '';
      $('#ci-desc').value = current.about || '';
      const un = $('#ci-username');
      if(un) un.value = current.username || '';
      const ttlSel = $('#ci-ttl');
      if(ttlSel) ttlSel.value = String(current.ttl_hours || 0);
      setAvatar($('#ci-avatar'), current.color, current.title, current.avatar, current.avatar_url);
    }
  }
  $('#ci-add-search').classList.toggle('hidden', !canManage || current.type === 'dm');
  $('#ci-add-search').value = '';
  $('#ci-add-list').innerHTML = '';
  $('#ci-leave').classList.toggle('hidden',
    !(current.type === 'channel' && current.role && current.role !== 'owner'));
  $('#chat-info').classList.remove('hidden');
  loadChatStats(ciChat);
  await renderMembers();
  await renderChatRequests();
}

async function renderChatRequests(){
  const wrap = $('#ci-requests-wrap');
  const box = $('#ci-requests');
  if(!wrap || !box || !ciChat || ciChat.type === 'dm'){ if(wrap) wrap.classList.add('hidden'); return; }
  const canManage = ciChat.role === 'owner' || ciChat.role === 'admin';
  if(!canManage){ wrap.classList.add('hidden'); return; }
  try{
    const d = await api('/api/chat/requests?chat_id=' + encodeURIComponent(ciChat.id));
    const list = d.requests || [];
    wrap.classList.toggle('hidden', !list.length);
    box.innerHTML = '';
    list.forEach(r => {
      const el = document.createElement('div');
      el.className = 'user-item';
      const av = document.createElement('div'); av.className = 'avatar';
      setAvatar(av, r.color, r.name, r.avatar, '');
      const body = document.createElement('div'); body.className = 'chat-body';
      const un = document.createElement('div'); un.className = 'un'; un.textContent = r.name;
      const uh = document.createElement('div'); uh.className = 'uh'; uh.textContent = '@' + r.username;
      body.append(un, uh);
      const ok = document.createElement('button');
      ok.className = 'primary small-btn'; ok.textContent = 'Принять';
      ok.onclick = async () => {
        try{ await api('/api/chat/request-decide', { method: 'POST', body: { request_id: r.id, approve: true } }); toast('Участник добавлен'); await renderChatRequests(); await renderMembers(); reloadChats(); }
        catch(e){ toast(e.message); }
      };
      const no = document.createElement('button');
      no.className = 'ghost-btn small-btn'; no.textContent = 'Отклонить';
      no.onclick = async () => {
        try{ await api('/api/chat/request-decide', { method: 'POST', body: { request_id: r.id, approve: false } }); toast('Заявка отклонена'); await renderChatRequests(); }
        catch(e){ toast(e.message); }
      };
      el.append(av, body, ok, no);
      box.append(el);
    });
  }catch(e){ wrap.classList.add('hidden'); }
}

async function renderMembers(){
  const box = $('#ci-members');
  if(!box || !ciChat) return;
  try{
    const d = await api('/api/chat/members?chat_id=' + ciChat.id);
    box.innerHTML = '';
    d.members.forEach(m => {
      const el = document.createElement('div');
      el.className = 'user-item member-item';
      const av = document.createElement('div'); av.className = 'avatar';
      setAvatar(av, m.color, m.name, m.avatar, m.avatar_url);
      const body = document.createElement('div'); body.className = 'chat-body';
      const un = document.createElement('div'); un.className = 'un';
      un.textContent = m.name;
      if(m.badges){ const bd = document.createElement('span'); bd.className = 'badges'; applyBadges(bd, m.badges); un.append(' ', bd); }
      const uh = document.createElement('div'); uh.className = 'uh';
      uh.textContent = '@' + m.username +
        (m.role === 'owner' ? ' · владелец' : m.role === 'admin' ? ' · админ' : '');
      body.append(un, uh);
      el.append(av, body);
      el.classList.add('clickable');
      el.addEventListener('click', e => {
        if(e.target.closest('button')) return;
        openProfile({
          id: m.id,
          username: m.username,
          name: m.name,
          color: m.color,
          avatar: m.avatar || '',
          avatar_url: m.avatar_url || '',
          bio: m.bio || '',
          badges: m.badges || ''
        });
      });
      if(d.my_role === 'owner' && ciChat.type !== 'dm' && m.role !== 'owner'){
        const btn = document.createElement('button');
        btn.className = 'ghost-btn small-btn';
        btn.textContent = m.role === 'admin' ? 'Снять админа' : 'Админ';
        btn.addEventListener('click', async e => {
          e.stopPropagation();
          try{
            await api('/api/chat/role', {
              method: 'POST',
              body: { chat_id: ciChat.id, user_id: m.id, role: m.role === 'admin' ? 'member' : 'admin' }
            });
            toast(m.role === 'admin' ? 'Больше не админ' : 'Теперь админ');
            await renderMembers();
          }catch(err){ toast(err.message); }
        });
        el.append(btn);
      }
      box.append(el);
    });
    ciChat.role = d.my_role;
    $('#ci-add-search').classList.toggle('hidden',
      !(d.my_role === 'owner' || d.my_role === 'admin') || ciChat.type === 'dm');
  }catch(e){}
}

$('#ci-add-search').addEventListener('input', debounce(async () => {
  const q = ($('#ci-add-search').value || '').trim();
  const box = $('#ci-add-list');
  if(!q){ box.innerHTML = ''; return; }
  try{
    const d = await api('/api/users?q=' + encodeURIComponent(q));
    box.innerHTML = '';
    d.users.forEach(u => {
      const el = document.createElement('div');
      el.className = 'user-item';
      const av = document.createElement('div'); av.className = 'avatar';
      setAvatar(av, u.color, u.name, u.avatar, u.avatar_url);
      const body = document.createElement('div'); body.className = 'chat-body';
      const un = document.createElement('div'); un.className = 'un'; un.textContent = u.name;
      const uh = document.createElement('div'); uh.className = 'uh'; uh.textContent = '@' + u.username;
      body.append(un, uh);
      const add = document.createElement('button');
      add.className = 'ghost-btn small-btn';
      add.textContent = 'Добавить';
      add.addEventListener('click', async e => {
        e.stopPropagation();
        try{
          await api('/api/chat/member', { method: 'POST', body: { chat_id: ciChat.id, user_id: u.id } });
          toast(u.name + ' в чате');
          $('#ci-add-search').value = '';
          $('#ci-add-list').innerHTML = '';
          await renderMembers();
          reloadChats();
        }catch(err){ toast(err.message); }
      });
      el.append(av, body, add);
      box.append(el);
    });
  }catch(e){}
}, 300));

$('#btn-chat-info').addEventListener('click', openChatInfo);

// ---------------- МЕНЮ ЧАТА ----------------

function syncChatMenu(){
  if(!current) return;
  const mute = isMuted(current.id);
  const pin = isPinned(current.id);
  const arch = isArchived(current.id);
  const ml = $('#cm-mute-label');
  const pl = $('#cm-pin-label');
  const al = $('#cm-archive-label');
  if(ml) ml.textContent = mute ? 'Включить звук' : 'Без звука';
  if(pl) pl.textContent = pin ? 'Открепить чат' : 'Закрепить чат';
  if(al) al.textContent = arch ? 'Вернуть из архива' : 'В архив';
  const mark = (act, on) => {
    const b = document.querySelector('#chat-menu [data-cm="' + act + '"]');
    if(b) b.classList.toggle('active', !!on);
  };
  mark('mute', mute);
  mark('pin', pin);
  mark('archive', arch);
}

function chatMenuOpen(){
  const m = $('#chat-menu');
  return m && !m.classList.contains('hidden') && !m.classList.contains('closing');
}

function openChatMenu(){
  const m = $('#chat-menu');
  const b = $('#btn-chat-menu');
  if(!m || !current) return;
  syncChatMenu();
  m.classList.remove('hidden', 'closing');
  b.classList.add('open');
  requestAnimationFrame(() => m.classList.add('open'));
}

function closeChatMenu(){
  const m = $('#chat-menu');
  const b = $('#btn-chat-menu');
  if(!m || m.classList.contains('hidden') || m.classList.contains('closing')) return;
  m.classList.remove('open');
  m.classList.add('closing');
  if(b) b.classList.remove('open');
  setTimeout(() => {
    m.classList.add('hidden');
    m.classList.remove('closing');
  }, 150);
}

$('#btn-chat-menu').addEventListener('click', e => {
  e.stopPropagation();
  if(chatMenuOpen()) closeChatMenu(); else openChatMenu();
});

$('#chat-menu').addEventListener('click', e => {
  const b = e.target.closest('[data-cm]');
  if(!b) return;
  e.stopPropagation();
  const act = b.dataset.cm;
  closeChatMenu();
  if(act === 'media') openMediaGallery();
  else if(act === 'search') openChatSearch();
  else if(act === 'mute') openMuteMenu();
  else if(act === 'pin' && current) togglePin(current.id);
  else if(act === 'archive') toggleArchiveCurrent();
  else if(act === 'folder' && current){
    const folders = loadFolders();
    if(!folders.length){
      const name = (window.prompt('Название папки') || '').trim();
      if(!name) return;
      folders.push({ name, chats: [String(current.id)] });
      saveFolders(folders);
      activeFolder = name;
      renderFolderBar();
      renderChats();
      return;
    }
    const names = folders.map(x => x.name).join('\n');
    const pick = (window.prompt('Название папки (новая — введите новое имя):\n' + names) || '').trim();
    if(!pick) return;
    let f = folders.find(x => x.name === pick);
    if(!f){ f = { name: pick, chats: [] }; folders.push(f); }
    if(f.chats.indexOf(String(current.id)) < 0) f.chats.push(String(current.id));
    saveFolders(folders);
    toast('Чат в папке «' + pick + '»');
    renderFolderBar();
  }
});

document.addEventListener('click', e => {
  if(!e.target.closest('#chat-menu') && !e.target.closest('#btn-chat-menu')) closeChatMenu();
});
document.addEventListener('keydown', e => {
  if(e.key === 'Escape' && chatMenuOpen()) closeChatMenu();
});

$('#btn-archive').addEventListener('click', e => { e.stopPropagation(); toggleArchiveCurrent(); });
$('#btn-mute').addEventListener('click', e => { e.stopPropagation(); openMuteMenu(); });
$('#archive-toggle').addEventListener('click', () => setArchiveView(!archiveViewOn()));
$('#pinned-bar').addEventListener('click', e => {
  if(e.target.closest('#pinned-unpin')) return;
  const mid = e.currentTarget.dataset.mid;
  const el = mid ? document.querySelector('#messages [data-mid="' + mid + '"]') : null;
  if(el){
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('msg-flash');
    setTimeout(() => el.classList.remove('msg-flash'), 1600);
  } else {
    toast('Закреплённое сообщение выше в переписке');
  }
});
$('#pinned-unpin').addEventListener('click', async e => {
  e.stopPropagation();
  if(!current) return;
  try{
    const r = await api('/api/chat/pin', { method: 'POST', body: { chat_id: current.id, message_id: 0 } });
    applyChatUpdate(r.chat);
    toast('Закрепление снято');
  }catch(err){ toast(err.message); }
});
$('#btn-pin').addEventListener('click', e => {
  e.stopPropagation();
  if(current) togglePin(current.id);
});
$('#close-ci').addEventListener('click', () => $('#chat-info').classList.add('hidden'));

$('#ci-leave').addEventListener('click', async () => {
  if(!ciChat) return;
  try{
    await api('/api/chat/leave', { method: 'POST', body: { chat_id: ciChat.id } });
    $('#chat-info').classList.add('hidden');
    current = null;
    nativeSetActiveChat('');
    toggleChatUI(false);
    await reloadChats();
    toast('Вы покинули канал');
  }catch(e){ toast(e.message); }
});

// ---------------- СВАЙПЫ ----------------

function isMobile(){ return window.innerWidth <= 780; }

function backToList(){
  $('#app').classList.remove('mobile-chat');
}

(function initSwipe(){
  const chatEl = $('#chat');
  const side = $('.sidebar');
  const main = $('.main');
  let sx = 0, sy = 0, tracking = false, horizontal = false;

  chatEl.addEventListener('touchstart', e => {
    if(!isMobile() || e.touches.length !== 1) return;
    sx = e.touches[0].clientX;
    sy = e.touches[0].clientY;
    tracking = true;
    horizontal = false;
    main.classList.add('swiping');
  }, { passive: true });

  chatEl.addEventListener('touchmove', e => {
    if(!tracking) return;
    const dx = e.touches[0].clientX - sx;
    const dy = e.touches[0].clientY - sy;
    if(!horizontal && Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    horizontal = Math.abs(dx) > Math.abs(dy) * 1.4;
    if(!horizontal || dx <= 0) return;
    if(e.target.closest('.note, .voice-bubble, video, input, textarea')) return;
    main.style.transform = 'translateX(' + Math.min(dx * 0.9, window.innerWidth) + 'px)';
  }, { passive: true });

  const finish = e => {
    if(!tracking) return;
    tracking = false;
    main.classList.remove('swiping');
    const t = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : null;
    const dx = t ? t.clientX - sx : 0;
    main.style.transform = '';
    if(horizontal && dx > 90) backToList();
  };
  chatEl.addEventListener('touchend', finish);
  chatEl.addEventListener('touchcancel', finish);

  let lsx = 0, lsy = 0, ltrack = false, lhor = false;
  side.addEventListener('touchstart', e => {
    if(!isMobile() || e.touches.length !== 1) return;
    lsx = e.touches[0].clientX;
    lsy = e.touches[0].clientY;
    ltrack = true;
    lhor = false;
  }, { passive: true });
  side.addEventListener('touchmove', e => {
    if(!ltrack) return;
    const dx = e.touches[0].clientX - lsx;
    const dy = e.touches[0].clientY - lsy;
    if(!lhor && Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
    lhor = Math.abs(dx) > Math.abs(dy) * 1.5;
    if(!lhor || dx >= 0) return;
    const target = e.target.closest('.chat-item');
    if(target) target.style.transform = 'translateX(' + Math.max(dx * 0.35, -60) + 'px)';
  }, { passive: true });
  const lend = e => {
    if(!ltrack) return;
    ltrack = false;
    const t = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : null;
    const dx = t ? t.clientX - lsx : 0;
    document.querySelectorAll('.chat-item').forEach(el => { el.style.transform = ''; });
    if(lhor && dx < -70 && chats.length){
      const top = chats.slice().sort((a, b) => (b.last ? b.last.id : 0) - (a.last ? a.last.id : 0))[0];
      if(top) openChat(top.id);
    }
  };
  side.addEventListener('touchend', lend);
  side.addEventListener('touchcancel', lend);
})();

// ---------------- РЕДАКТИРОВАНИЕ ГРУППЫ И КАНАЛА ----------------

function applyChatUpdate(chat){
  if(!chat) return;
  const idx = chats.findIndex(c => String(c.id) === String(chat.id));
  if(idx >= 0) chats[idx] = Object.assign({}, chats[idx], chat);
  if(current && String(current.id) === String(chat.id)){
    current = Object.assign({}, current, chat);
  }
  if(ciChat && String(ciChat.id) === String(chat.id)){
    ciChat = Object.assign({}, ciChat, chat);
    const about = $('#ci-about');
    about.textContent = chat.about || '';
    about.classList.toggle('hidden', !chat.about);
    const linkView = $('#ci-link-view');
    if(linkView && chat.username && chat.type !== 'dm'){
      linkView.textContent = 'volna://' + chat.username + ' · приватный чат · вход по заявке';
      linkView.classList.remove('hidden');
    }
    const un = $('#ci-username');
    if(un) un.value = chat.username || '';
    setAvatar($('#ci-avatar'), chat.color, chat.title, chat.avatar, chat.avatar_url);
    $('#ci-title').textContent = chat.title;
  }
  renderChats();
  updateHeader();
}

async function saveChatInfo(){
  if(!ciChat) return;
  const title = ($('#ci-name').value || '').trim();
  const about = ($('#ci-desc').value || '').trim();
  const ttlSel = $('#ci-ttl');
  const ttl = ttlSel ? Number(ttlSel.value) || 0 : 0;
  const username = ($('#ci-username') ? $('#ci-username').value : '').trim();
  if(!title){ toast('Название не может быть пустым'); return; }
  try{
    const r = await api('/api/chat/update', {
      method: 'POST',
      body: { chat_id: ciChat.id, title, about, ttl_hours: ttl, username }
    });
    applyChatUpdate(r.chat);
    toast('Сохранено' + (r.chat && r.chat.username ? ' · volna://' + r.chat.username : '') + (ttl > 0 ? ' · сообщения удаляются автоматически' : ''));
  }catch(e){ toast(e.message); }
}

async function uploadChatAvatar(file){
  if(!file || !ciChat) return;
  try{
    toast('Загружаю…');
    const res = await fetch('/api/chat/avatar?chat_id=' + encodeURIComponent(ciChat.id), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file
    });
    let data = null;
    try { data = await res.json(); } catch(e){}
    if(!res.ok) throw new Error((data && data.error) || 'Ошибка загрузки');
    applyChatUpdate(data.chat);
    toast('Аватар обновлён');
  }catch(e){ toast(e.message); }
}

async function removeChatAvatar(){
  if(!ciChat) return;
  try{
    const r = await api('/api/chat/update', {
      method: 'POST',
      body: { chat_id: ciChat.id, remove_avatar: true }
    });
    applyChatUpdate(r.chat);
    toast('Аватар убран');
  }catch(e){ toast(e.message); }
}

$('#ci-save').addEventListener('click', saveChatInfo);
$('#ci-avatar-pick').addEventListener('click', () => $('#ci-avatar-file').click());
$('#ci-avatar-file').addEventListener('change', e => {
  const f = e.target.files && e.target.files[0];
  e.target.value = '';
  if(f) uploadChatAvatar(f);
});
$('#ci-avatar-remove').addEventListener('click', removeChatAvatar);


// ---------------- МОБИЛЬНАЯ КЛАВИАТУРА ----------------

(function fixViewport(){
  const app = document.getElementById('app');
  if(!app) return;
  const apply = () => {
    if(window.innerWidth > 780){ app.style.height = ''; return; }
    const h = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    app.style.height = h + 'px';
  };
  apply();
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 250));
  if(window.visualViewport){
    window.visualViewport.addEventListener('resize', apply);
    window.visualViewport.addEventListener('scroll', apply);
  }
  document.addEventListener('focusin', e => {
    if(e.target && e.target.id === 'input'){
      setTimeout(() => { apply(); if(typeof scrollBottom === 'function') scrollBottom(); }, 260);
    }
  });
})();

// ---------------- МЕЛОЧИ С АНИМАЦИЯМИ ----------------

function burst(el, emoji){
  if(!el) return;
  const r = el.getBoundingClientRect();
  for(let i = 0; i < 6; i++){
    const s = document.createElement('span');
    s.className = 'burst-heart';
    s.textContent = emoji || '❤️';
    s.style.left = (r.left + r.width / 2) + 'px';
    s.style.top = (r.top + r.height / 2) + 'px';
    s.style.setProperty('--dx', ((Math.random() - 0.5) * 120).toFixed(0) + 'px');
    s.style.setProperty('--dy', (-40 - Math.random() * 90).toFixed(0) + 'px');
    document.body.append(s);
    setTimeout(() => s.remove(), 900);
  }
}

function attachLove(bubble, m){
  let lastTap = 0;
  const fire = () => {
    const now = Date.now();
    if(now - lastTap < 320){
      burst(bubble, '❤️');
      toggleReaction(m, '❤️');
      lastTap = 0;
      return;
    }
    lastTap = now;
  };
  bubble.addEventListener('dblclick', e => {
    e.stopPropagation();
    burst(bubble, '❤️');
    toggleReaction(m, '❤️');
  });
  bubble.addEventListener('touchend', fire, { passive: true });
}



// ---------------- ГЛОБАЛЬНЫЙ ПОИСК ----------------

function openSearch(){
  gsMode = 'all';
  document.querySelectorAll('.gs-tab').forEach(x => x.classList.toggle('active', x.dataset.gs === 'all'));
  const m = $('#search-modal');
  if(!m) return;
  m.classList.remove('hidden');
  const inp = $('#global-search');
  inp.value = '';
  $('#gs-results').innerHTML = '<div class="gs-hint">Начните вводить название чата или текст сообщения</div>';
  setTimeout(() => { try{ inp.focus(); }catch(e){} }, 60);
}

function closeSearch(){
  const m = $('#search-modal');
  if(m) m.classList.add('hidden');
}

function escHtml(t){
  return String(t == null ? '' : t)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function markMatch(text, q){
  const t = String(text || '');
  if(!q) return escHtml(t);
  const i = t.toLowerCase().indexOf(q.toLowerCase());
  if(i < 0) return escHtml(t);
  return escHtml(t.slice(0, i)) + '<mark>' + escHtml(t.slice(i, i + q.length)) + '</mark>' +
    escHtml(t.slice(i + q.length));
}

function gsSection(title){
  const h = document.createElement('div');
  h.className = 'gs-section';
  h.textContent = title;
  return h;
}

function gsChatRow(c, q){
  const el = document.createElement('div');
  el.className = 'user-item gs-item';
  const av = document.createElement('div');
  av.className = 'avatar';
  setAvatar(av, c.color, c.title, c.avatar, c.avatar_url);
  if(c.type === 'channel' && !c.avatar_url && !c.avatar){ av.textContent = '#'; av.classList.add('channel-av'); }
  const body = document.createElement('div');
  body.className = 'chat-body';
  const un = document.createElement('div'); un.className = 'un';
  un.innerHTML = (c.type === 'channel' ? '<span class="ch-ic">#</span>' : '') + markMatch(c.title, q);
  const uh = document.createElement('div'); uh.className = 'uh';
  uh.textContent = c.type === 'channel' ? 'канал' : (c.type === 'group' ? 'группа' : 'личный чат');
  body.append(un, uh);
  el.append(av, body);
  el.addEventListener('click', () => { closeSearch(); openChat(c.id); });
  return el;
}

let gsMode = 'all';

async function runSearch(){
  const q = ($('#global-search').value || '').trim();
  const box = $('#gs-results');
  if(q.length < 2 && gsMode !== 'media'){
    box.innerHTML = '<div class="gs-hint">Введите хотя бы 2 символа</div>';
    return;
  }
  try{
    if(/^@/.test(q) || /^volna:\/\//i.test(q)){
      const r = await resolveEntity(q);
      box.innerHTML = '';
      if(!r){
        box.innerHTML = '<div class="gs-hint">Не найдено. Проверьте @логин или адрес volna://имя.</div>';
        return;
      }
      box.append(gsSection('По ссылке'));
      const el = document.createElement('div');
      el.className = 'user-item gs-item';
      const av = document.createElement('div');
      av.className = 'avatar';
      if(r.kind === 'user'){
        setAvatar(av, r.color, r.name, r.avatar, r.avatar_url);
      } else {
        av.textContent = r.kind === 'channel' ? '#' : '👥';
        av.classList.add('channel-av');
      }
      const body = document.createElement('div');
      body.className = 'chat-body';
      const un = document.createElement('div'); un.className = 'un';
      un.textContent = r.kind === 'user' ? r.name : r.title;
      const uh = document.createElement('div'); uh.className = 'uh';
      uh.textContent = r.kind === 'user'
        ? '@' + r.username + ' · пользователь'
        : 'volna://' + r.username + ' · ' + (r.joined ? 'открыть' : (r.requested ? 'заявка отправлена' : 'подать заявку'));
      body.append(un, uh);
      el.append(av, body);
      el.addEventListener('click', () => { closeSearch(); openResolved(r, false); });
      box.append(el);
      return;
    }
    if(gsMode === 'media'){
      const d = await api('/api/media/search?q=' + encodeURIComponent(q));
      box.innerHTML = '';
      const media = d.media || [];
      if(!media.length){
        box.innerHTML = '<div class="gs-hint">Ничего не нашлось</div>';
        return;
      }
      box.append(gsSection('Медиа'));
      const grid = document.createElement('div');
      grid.className = 'gs-grid';
      media.forEach(m => {
        const tile = document.createElement('div');
        tile.className = 'gs-tile';
        tile.dataset.chat = m.chat_id;
        tile.dataset.mid = m.id;
        if(m.kind === 'photo'){
          const img = document.createElement('img');
          img.src = m.media;
          img.loading = 'lazy';
          img.alt = '';
          tile.append(img);
        } else if(m.kind === 'video' || m.kind === 'video_note'){
          const v = document.createElement('video');
          v.src = m.media;
          v.muted = true;
          v.playsInline = true;
          v.preload = 'metadata';
          tile.append(v);
          const play = document.createElement('span'); play.className = 'gs-play'; play.textContent = '▶';
          tile.append(play);
        } else {
          const ic = document.createElement('div');
          ic.className = 'gs-file';
          ic.textContent = m.kind === 'file' ? '📄' : (m.kind === 'voice' ? '🎤' : '📎');
          ic.title = m.text || m.kind;
          tile.append(ic);
        }
        const meta = document.createElement('div');
        meta.className = 'gs-tile-meta';
        meta.textContent = m.chat_title + ' · ' + m.author;
        tile.append(meta);
        tile.addEventListener('click', () => jumpToMessage(m.chat_id, m.id));
        grid.append(tile);
      });
      box.append(grid);
      return;
    }
    const d = await api('/api/search?q=' + encodeURIComponent(q));
    box.innerHTML = '';
    const chats = d.chats || [];
    const msgs = gsMode === 'chats' ? [] : (d.messages || []);
    if(!chats.length && !msgs.length){
      box.innerHTML = '<div class="gs-hint">Ничего не нашлось</div>';
      return;
    }
    if(chats.length){
      box.append(gsSection('Чаты'));
      chats.forEach(c => box.append(gsChatRow(c, q)));
    }
    if(msgs.length){
      box.append(gsSection('Сообщения'));
      msgs.forEach(m => {
        const el = document.createElement('div');
        el.className = 'user-item gs-item';
        const av = document.createElement('div');
        av.className = 'avatar';
        setAvatar(av, m.color || '#5288c1', m.author || '?', '', '');
        const body = document.createElement('div');
        body.className = 'chat-body';
        const un = document.createElement('div'); un.className = 'un';
        un.innerHTML = escHtml(m.chat_title || 'Чат') + ' · ' + escHtml(m.author || '');
        const uh = document.createElement('div'); uh.className = 'uh';
        uh.innerHTML = markMatch((m.text || '').slice(0, 120), q);
        body.append(un, uh);
        el.append(av, body);
        el.addEventListener('click', () => { jumpToMessage(m.chat_id, m.id); });
        box.append(el);
      });
    }
  }catch(e){
    box.innerHTML = '<div class="gs-hint">Поиск не удался: ' + escHtml(e.message) + '</div>';
  }
}

async function jumpToMessage(chatId, mid){
  closeSearch();
  await openChat(chatId);
  setTimeout(() => {
    const el = document.querySelector('#messages [data-mid="' + mid + '"]');
    if(!el){
      toast('Сообщение в этой переписке выше — прокрутите вверх');
      return;
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('msg-flash');
    setTimeout(() => el.classList.remove('msg-flash'), 1600);
  }, 500);
}

$('#btn-search').addEventListener('click', openSearch);
$('#gs-close').addEventListener('click', closeSearch);
$('#global-search').addEventListener('input', debounce(() => runSearch(), 250));
document.querySelectorAll('.gs-tab').forEach(tab => {
  tab.addEventListener('click', () => {
    gsMode = tab.dataset.gs || 'all';
    document.querySelectorAll('.gs-tab').forEach(x => x.classList.toggle('active', x === tab));
    runSearch();
  });
});
$('#search-modal').addEventListener('click', e => { if(e.target.id === 'search-modal') closeSearch(); });

document.addEventListener('keydown', e => {
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k'){
    e.preventDefault();
    openSearch();
  }
  if(e.key === 'Escape'){
    closeSearch();
  }
});

function closeChatSearch(){
  const bar = $('#chat-search');
  const res = $('#chat-search-results');
  if(bar) bar.classList.add('hidden');
  if(res){ res.classList.add('hidden'); res.innerHTML = ''; }
}

function openChatSearch(){
  const bar = $('#chat-search');
  const inp = $('#chat-search-input');
  if(!bar) return;
  bar.classList.remove('hidden');
  if(inp){ inp.value = ''; setTimeout(() => inp.focus(), 50); }
  const res = $('#chat-search-results');
  if(res){ res.classList.add('hidden'); res.innerHTML = ''; }
}

async function runChatSearch(){
  if(!current) return;
  const q = ($('#chat-search-input').value || '').trim();
  const box = $('#chat-search-results');
  if(!box) return;
  if(q.length < 2){
    box.classList.add('hidden');
    box.innerHTML = '';
    return;
  }
  try{
    const d = await api('/api/search?chat_id=' + encodeURIComponent(current.id) + '&q=' + encodeURIComponent(q));
    const msgs = d.messages || [];
    box.innerHTML = '';
    box.classList.remove('hidden');
    if(!msgs.length){
      box.innerHTML = '<div class="gs-hint">Ничего не найдено</div>';
      return;
    }
    msgs.forEach(m => {
      const el = document.createElement('div');
      el.className = 'gs-item chat-search-item';
      const body = document.createElement('div');
      body.className = 'chat-body';
      const un = document.createElement('div'); un.className = 'un';
      un.innerHTML = escHtml(m.author || '') + ' · ' + fmtClock(m.ts);
      const uh = document.createElement('div'); uh.className = 'uh';
      uh.innerHTML = markMatch((m.text || '').slice(0, 120), q);
      body.append(un, uh);
      el.append(body);
      el.addEventListener('click', () => jumpInChat(m.id));
      box.append(el);
    });
  }catch(e){ box.classList.add('hidden'); }
}

function jumpInChat(mid){
  closeChatSearch();
  const el = document.querySelector('#messages [data-mid="' + mid + '"]');
  if(!el){ toast('Сообщение выше в переписке'); return; }
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('msg-flash');
  setTimeout(() => el.classList.remove('msg-flash'), 1600);
}

$('#btn-chat-search').addEventListener('click', openChatSearch);
$('#chat-search-close').addEventListener('click', closeChatSearch);
$('#chat-search-input').addEventListener('input', debounce(() => runChatSearch(), 250));
$('#chat-search-input').addEventListener('keydown', e => { if(e.key === 'Escape') closeChatSearch(); });


// ---------------- ЭМОДЗИ ----------------

const EMOJIS = ('😀 😄 😁 😂 🤣 😊 😇 🙂 😉 😍 🥰 😘 😜 🤪 🤔 🤨 😐 😑 😴 😷 🤒 ' +
  '🥳 😎 🤓 🧐 😕 🙁 😢 😭 😤 😠 🤬 😱 😨 😰 🥶 🤯 😳 🥺 😢 ❤️ 🧡 💛 💚 💙 💜 🖤 ' +
  '🤍 💔 💕 💞 💓 💗 👍 👎 👏 🙌 🤝 ✌️ 🤞 👌 🤟 🫶 🙏 💪 🔥 ✨ 🌟 ⭐ 🌈 ☀️ 🌙 ' +
  '🎉 🎊 🎁 🎂 🍰 🍕 🍔 ☕ 🍺 🥂 🚀 ⚽ 🎮 🎧 🎵 📷 📎 ✅ ❌ ⚡ 💯').split(' ');

const STICKERS = [
  ['🔥','⚡','💯','❤️','😂','😎','🥳','😢','😱','🤝','👍','👎','🙏','💪','👀','🎉','🚀','⭐','🌈','🎯','🧠','🍕','☕','🎵'],
].reduce((a,b)=>a.concat(b), []);

function buildEmojiPanel(){
  const box = $('#emoji-panel');
  if(!box || box.dataset.ready) return;
  box.innerHTML = '';
  const tabs = document.createElement('div');
  tabs.className = 'ep-tabs';
  const mkTab = (name, mode, first) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ep-tab' + (first ? ' active' : '');
    b.textContent = name;
    b.addEventListener('click', () => {
      document.querySelectorAll('.ep-tab').forEach(x => x.classList.remove('active'));
      b.classList.add('active');
      document.querySelectorAll('.ep-grid').forEach(x => x.classList.toggle('hidden', x.dataset.mode !== mode));
      if(mode === 'packs'){
        loadStickerPacks(true).then(() => renderStickerPacks(document.querySelector('.packs-grid'))).catch(() => {});
      }
    });
    return b;
  };
  tabs.append(mkTab('Эмодзи', 'emoji', true), mkTab('Стикеры', 'sticker', false), mkTab('Мои', 'packs', false));
  box.append(tabs);
  const eg = document.createElement('div');
  eg.className = 'ep-grid';
  eg.dataset.mode = 'emoji';
  EMOJIS.forEach(e => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'emoji-cell';
    b.textContent = e;
    b.addEventListener('click', () => insertEmoji(e));
    eg.append(b);
  });
  box.append(eg);
  const sg = document.createElement('div');
  sg.className = 'ep-grid sticker-grid hidden';
  sg.dataset.mode = 'sticker';
  STICKERS.forEach(s => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sticker-cell';
    b.textContent = s;
    b.title = 'Отправить стикер';
    b.addEventListener('click', () => sendSticker(s));
    sg.append(b);
  });
  box.append(sg);
  const pg = document.createElement('div');
  pg.className = 'ep-grid packs-grid hidden';
  pg.dataset.mode = 'packs';
  box.append(pg);
  box.dataset.ready = '1';
}

function insertEmoji(e){
  const input = $('#input');
  if(!input) return;
  const start = input.selectionStart || 0;
  const end = input.selectionEnd || 0;
  const v = input.value || '';
  input.value = v.slice(0, start) + e + v.slice(end);
  const pos = start + e.length;
  try{ input.setSelectionRange(pos, pos); }catch(err){}
  input.dispatchEvent(new Event('input'));
  input.focus();
}

function toggleEmojiPanel(){
  buildEmojiPanel();
  const box = $('#emoji-panel');
  if(!box) return;
  box.classList.toggle('hidden');
  if(!box.classList.contains('hidden')){
    setTimeout(() => {
      const close = ev => {
        if(ev.target.closest('#emoji-panel') || ev.target.closest('#btn-emoji')) return;
        box.classList.add('hidden');
        document.removeEventListener('click', close, true);
      };
      document.addEventListener('click', close, true);
    }, 0);
  }
}

$('#btn-emoji').addEventListener('click', e => { e.stopPropagation(); toggleEmojiPanel(); });

// ---------------- РАЗМЕР ТЕКСТА ----------------

const FONT_KEY = 'volna.font';
function applyFont(v){
  const size = v === 's' ? '13.5px' : (v === 'l' ? '17px' : '15px');
  document.documentElement.style.setProperty('--msg-font', size);
  try{ localStorage.setItem(FONT_KEY, v); }catch(e){}
  document.querySelectorAll('#font-switch button').forEach(b => {
    b.classList.toggle('active', b.dataset.font === v);
  });
}
let fontPref = 'm';
try{ fontPref = localStorage.getItem(FONT_KEY) || 'm'; }catch(e){}
applyFont(fontPref);
$('#font-switch').addEventListener('click', e => {
  const b = e.target.closest('[data-font]');
  if(b) applyFont(b.dataset.font);
});

// ---------------- ВСТАВКА И ПЕРЕТАСКИВАНИЕ ----------------

function filesFromClipboard(ev){
  const items = ev.clipboardData && ev.clipboardData.items;
  if(!items) return [];
  const out = [];
  for(const it of items){
    if(it.kind === 'file'){
      const f = it.getAsFile();
      if(f) out.push(f);
    }
  }
  return out;
}

async function sendFiles(files){
  if(!files || !files.length || !current) return;
  if(!canPostHere()){ toast('В канале пишут только администраторы'); return; }
  for(const f of files){
    const kind = f.type.indexOf('image/') === 0 ? 'photo'
      : (f.type.indexOf('video/') === 0 ? 'video' : 'file');
    try{
      toast('Отправка ' + (f.name || 'файла') + '…');
      await uploadFile(f, kind);
    }catch(e){ toast(e.message); }
  }
}

$('#input').addEventListener('paste', ev => {
  const files = filesFromClipboard(ev);
  if(files.length){
    ev.preventDefault();
    sendFiles(files);
  }
});

(function initDrop(){
  const zone = $('#drop-zone');
  if(!zone) return;
  let depth = 0;
  window.addEventListener('dragenter', e => {
    if(!current) return;
    if(e.dataTransfer && [...e.dataTransfer.types].indexOf('Files') >= 0){
      depth++;
      zone.classList.remove('hidden');
    }
  });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if(!depth) zone.classList.add('hidden');
  });
  window.addEventListener('dragover', e => { if(current) e.preventDefault(); });
  window.addEventListener('drop', e => {
    if(!current) return;
    e.preventDefault();
    depth = 0;
    zone.classList.add('hidden');
    const files = e.dataTransfer ? [...e.dataTransfer.files] : [];
    if(files.length) sendFiles(files);
  });
})();


// ---------------- АРХИВ ЧАТОВ ----------------

function archKey(){ return 'volna.archive.' + (me && me.id ? me.id : 'anon'); }
function getArchive(){
  try{ return JSON.parse(localStorage.getItem(archKey()) || '[]'); }catch(e){ return []; }
}
function isArchived(id){ return getArchive().some(x => String(x) === String(id)); }
function setArchived(id, on){
  let list = getArchive().filter(x => String(x) !== String(id));
  if(on) list.push(String(id));
  try{ localStorage.setItem(archKey(), JSON.stringify(list)); }catch(e){}
}
function archiveViewOn(){
  try{ return sessionStorage.getItem('volna.archiveView') === '1'; }catch(e){ return false; }
}
function setArchiveView(on){
  try{ sessionStorage.setItem('volna.archiveView', on ? '1' : '0'); }catch(e){}
  updateArchiveToggle();
  renderChats();
}
function updateArchiveToggle(){
  const btn = $('#archive-toggle');
  if(!btn) return;
  const n = getArchive().length;
  btn.classList.toggle('hidden', !n && !archiveViewOn());
  const cnt = $('#archive-count');
  if(cnt) cnt.textContent = n ? String(n) : '';
  btn.classList.toggle('active', archiveViewOn());
  btn.querySelector('span').textContent = archiveViewOn() ? 'Назад к чатам' : 'Архив';
}
async function toggleArchiveCurrent(){
  if(!current) return;
  const on = !isArchived(current.id);
  setArchived(current.id, on);
  updateArchiveToggle();
  updateArchiveButton();
  renderChats();
  toast(on ? 'Чат в архиве' : 'Чат возвращён');
}
function updateArchiveButton(){
  const b = $('#btn-archive');
  if(b){
    const on = current && isArchived(current.id);
    b.classList.toggle('active', !!on);
    b.title = on ? 'Вернуть из архива' : 'В архив';
  }
  syncChatMenu();
}

// ---------------- БЕЗ ЗВУКА ----------------

function muteKey(){ return 'volna.mute.' + (me && me.id ? me.id : 'anon'); }
function getMuteMap(){
  try{
    const raw = JSON.parse(localStorage.getItem(muteKey()) || '{}');
    if(Array.isArray(raw)){
      const m = {};
      raw.forEach(id => { m[String(id)] = 0; });
      return m;
    }
    return raw && typeof raw === 'object' ? raw : {};
  }catch(e){ return {}; }
}
function saveMuteMap(m){
  try{ localStorage.setItem(muteKey(), JSON.stringify(m)); }catch(e){}
}
function isMuted(id){
  const m = getMuteMap();
  const v = m[String(id)];
  if(v === undefined) return false;
  if(v === 0) return true;
  if(v > Date.now()) return true;
  delete m[String(id)];
  saveMuteMap(m);
  return false;
}
function setMute(id, value){
  const m = getMuteMap();
  if(value === null) delete m[String(id)];
  else m[String(id)] = value;
  saveMuteMap(m);
  updateMuteButton();
}
function muteLabel(){
  const m = getMuteMap();
  const v = current ? m[String(current.id)] : undefined;
  if(v === undefined) return 'Уведомления включены';
  if(v === 0) return 'Без звука навсегда';
  const left = Math.round((v - Date.now()) / 60000);
  return 'Без звука ещё ' + Math.max(1, left) + ' мин';
}
function openMuteMenu(){
  if(!current) return;
  const m = getMuteMap();
  const v = m[String(current.id)];
  document.querySelectorAll('#mute-menu [data-mute]').forEach(b => {
    b.classList.toggle('active', v !== undefined && (
      (b.dataset.mute === 'forever' && v === 0) ||
      (b.dataset.mute === 'off' && v === undefined)));
  });
  $('#mute-menu').classList.remove('hidden');
}
$('#mute-close').addEventListener('click', () => $('#mute-menu').classList.add('hidden'));
$('#mute-menu').addEventListener('click', e => {
  const b = e.target.closest('[data-mute]');
  if(!b) return;
  const val = b.dataset.mute;
  if(val === 'off') setMute(current.id, null);
  else if(val === 'forever') setMute(current.id, 0);
  else setMute(current.id, Date.now() + parseInt(val, 10));
  closeModal('mute-menu');
  toast(muteLabel());
});
function updateMuteButton(){
  const b = $('#btn-mute');
  if(b){
    const on = current && isMuted(current.id);
    b.classList.toggle('active', !!on);
    b.title = on ? 'Включить звук' : 'Без звука';
  }
  syncChatMenu();
}

// ---------------- ЭКСПОРТ И СКАЧИВАНИЕ ----------------

function saveBlob(blob, name){
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name || 'file';
  document.body.append(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
}

async function downloadMedia(url, name){
  if(!url) return;
  try{
    toast('Скачиваю…');
    const r = await fetch(url);
    if(!r.ok) throw new Error('Не удалось скачать');
    const blob = await r.blob();
    saveBlob(blob, name);
  }catch(e){ toast(e.message); }
}

function addDownload(bubble, url, name){
  if(!url) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'dl-btn';
  b.title = 'Скачать';
  b.innerHTML = '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M12 3v10.2l3.6-3.6L17 11l-5 5-5-5 1.4-1.4L12 13.2V3h0zM5 19h14v2H5z" fill="currentColor"/></svg>';
  b.addEventListener('click', e => { e.stopPropagation(); downloadMedia(url, name); });
  bubble.append(b);
}

async function loadChatStats(chat){
  const box = $('#ci-stats');
  if(!box || !chat) return;
  box.innerHTML = '';
  try{
    const d = await api('/api/chat/stats?chat_id=' + encodeURIComponent(chat.id));
    const s = d.stats || {};
    const chips = [
      ['сообщений', s.messages],
      ['медиа', s.media],
      ['участников', s.members]
    ];
    chips.forEach(([label, val]) => {
      const el = document.createElement('div');
      el.className = 'stat-chip';
      el.innerHTML = '<b>' + (val == null ? '—' : val) + '</b><span>' + label + '</span>';
      box.append(el);
    });
    if(s.created){
      const el = document.createElement('div');
      el.className = 'stat-chip wide';
      el.innerHTML = '<b>' + new Date(s.created).toLocaleDateString('ru-RU') + '</b><span>создан</span>';
      box.append(el);
    }
  }catch(e){ box.innerHTML = ''; }
}


document.addEventListener('click', e => {
  const m = e.target.closest('.mention');
  if(!m) return;
  e.preventDefault();
  e.stopPropagation();
  openMentionProfile(m.dataset.username);
}, true);

async function openMentionProfile(username){
  if(!username) return;
  try{
    const d = await api('/api/users?q=' + encodeURIComponent(username));
    const u = (d.users || []).find(x => (x.username || '').toLowerCase() === username.toLowerCase());
    if(u) openProfile(u);
    else toast('Пользователь @' + username + ' не найден');
  }catch(e){ toast(e.message); }
}

// ---------- автодополнение @ ----------
let mentionCache = [], mentionActive = 0;

function mentionToken(){
  const input = $('#input');
  if(!input) return null;
  const pos = input.selectionStart || 0;
  const before = (input.value || '').slice(0, pos);
  const m = before.match(/(^|\s)@([a-z0-9_]{1,20})$/i);
  if(!m) return null;
  return { start: pos - m[2].length - 1, end: pos, q: m[2] };
}

function hideMentions(){
  const box = $('#mention-list');
  if(box){ box.classList.add('hidden'); box.innerHTML = ''; }
  mentionCache = [];
}

async function updateMentions(){
  const tok = mentionToken();
  const box = $('#mention-list');
  if(!tok || !box){ hideMentions(); return; }
  try{
    const d = await api('/api/users?q=' + encodeURIComponent(tok.q));
    mentionCache = (d.users || []).slice(0, 6);
    if(!mentionCache.length){ hideMentions(); return; }
    mentionActive = 0;
    box.innerHTML = '';
    mentionCache.forEach((u, i) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'mention-item' + (i === 0 ? ' active' : '');
      const av = document.createElement('span'); av.className = 'mi-av'; av.textContent = initials(u.name);
      const nm = document.createElement('span'); nm.className = 'mi-name'; nm.textContent = u.name;
      const un = document.createElement('span'); un.className = 'mi-user'; un.textContent = '@' + u.username;
      el.append(av, nm, un);
      el.addEventListener('mousedown', ev => { ev.preventDefault(); pickMention(u); });
      box.append(el);
    });
    box.classList.remove('hidden');
  }catch(e){ hideMentions(); }
}

function pickMention(u){
  const input = $('#input');
  const tok = mentionToken();
  if(!input || !tok) return;
  const v = input.value;
  const insert = '@' + u.username + ' ';
  input.value = v.slice(0, tok.start) + insert + v.slice(tok.end);
  const pos = tok.start + insert.length;
  try{ input.setSelectionRange(pos, pos); }catch(e){}
  input.dispatchEvent(new Event('input'));
  hideMentions();
  input.focus();
}

function moveMention(dir){
  const box = $('#mention-list');
  if(!box || box.classList.contains('hidden') || !mentionCache.length) return false;
  mentionActive = (mentionActive + dir + mentionCache.length) % mentionCache.length;
  [...box.children].forEach((el, i) => el.classList.toggle('active', i === mentionActive));
  return true;
}

$('#input').addEventListener('input', debounce(() => updateMentions(), 180));
$('#input').addEventListener('keydown', e => {
  if(moveMention(e.key === 'ArrowDown' ? 1 : (e.key === 'ArrowUp' ? -1 : 0))) e.preventDefault();
  if(e.key === 'Enter' && mentionCache.length && !$('#mention-list').classList.contains('hidden')){
    e.preventDefault();
    pickMention(mentionCache[mentionActive]);
  }
  if(e.key === 'Escape') hideMentions();
});
document.addEventListener('click', e => {
  if(!e.target.closest('#mention-list') && !e.target.closest('#input')) hideMentions();
});

// ---------- слэш-команды ----------
function openStickers(){
  const btn = $('#btn-emoji');
  const panel = $('#emoji-panel');
  const closed = !panel || panel.classList.contains('hidden');
  if(closed && btn) btn.click();
  setTimeout(() => {
    const tabs = document.querySelectorAll('.ep-tab');
    if(tabs[1]) tabs[1].click();
  }, 40);
}

const SLASH_COMMANDS = [
  { cmd: 'poll', icon: '📊', title: 'Опрос', desc: 'вопрос и варианты ответа', run: () => openPollModal() },
  { cmd: 'photo', icon: '🖼', title: 'Фото или видео', desc: 'отправить из галереи', run: () => $('#file-input').click() },
  { cmd: 'file', icon: '📎', title: 'Файл', desc: 'документ любого типа', run: () => $('#file-any').click() },
  { cmd: 'voice', icon: '🎤', title: 'Голосовое', desc: 'записать голос', run: () => $('#btn-voice-msg').click() },
  { cmd: 'circle', icon: '⭕', title: 'Кружок', desc: 'видео-сообщение', run: () => $('#btn-record').click() },
  { cmd: 'sticker', icon: '😊', title: 'Стикер', desc: 'отправить стикер', run: openStickers }
];

let slashCache = [], slashActive = 0;

function slashBox(){ return $('#slash-list'); }

function slashOpen(){
  const b = slashBox();
  return !!b && !b.classList.contains('hidden');
}

function slashQuery(){
  const input = $('#input');
  if(!input) return null;
  const m = String(input.value || '').match(/^\/([a-zA-Zа-яА-Я0-9_]*)$/);
  return m ? m[1].toLowerCase() : null;
}

function hideSlash(){
  const b = slashBox();
  if(b){ b.classList.add('hidden'); b.innerHTML = ''; }
  slashCache = [];
}

function updateSlash(){
  const q = slashQuery();
  const box = slashBox();
  if(q === null || !box){ hideSlash(); return; }

  const list = SLASH_COMMANDS.filter(c =>
    !q || c.cmd.indexOf(q) === 0 || c.title.toLowerCase().indexOf(q) >= 0
  ).slice(0, 8);

  slashCache = list;
  if(!list.length){ hideSlash(); return; }

  const comp = document.querySelector('.composer');
  if(comp) box.style.bottom = Math.round(comp.getBoundingClientRect().height + 8) + 'px';

  slashActive = 0;
  box.innerHTML = '';
  list.forEach((c, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'slash-item' + (i === 0 ? ' active' : '');
    const ic = document.createElement('span');
    ic.className = 'slash-ic';
    ic.textContent = c.icon;
    const nm = document.createElement('span');
    nm.className = 'slash-name';
    nm.textContent = '/' + c.cmd + ' · ' + c.title;
    const ds = document.createElement('span');
    ds.className = 'slash-desc';
    ds.textContent = c.desc;
    b.append(ic, nm, ds);
    b.addEventListener('mousedown', e => { e.preventDefault(); runSlash(c); });
    box.append(b);
  });
  box.classList.remove('hidden');
}

function moveSlash(dir){
  if(!slashOpen() || !slashCache.length) return false;
  slashActive = (slashActive + dir + slashCache.length) % slashCache.length;
  [...slashBox().children].forEach((el, i) => el.classList.toggle('active', i === slashActive));
  return true;
}

function runSlash(c){
  const input = $('#input');
  if(input){ input.value = ''; autoGrow(); }
  if(current) draftSet(current.id, '');
  hideSlash();
  try{ c.run(); }catch(e){ toast(e.message); }
}

function runSlashActive(){
  const c = slashCache[slashActive];
  if(c) runSlash(c);
}

$('#input').addEventListener('input', () => updateSlash());
$('#input').addEventListener('keydown', e => {
  if(!slashOpen()) return;
  if(e.key === 'ArrowDown'){ e.preventDefault(); moveSlash(1); }
  if(e.key === 'ArrowUp'){ e.preventDefault(); moveSlash(-1); }
  if(e.key === 'Tab'){ e.preventDefault(); runSlashActive(); }
  if(e.key === 'Escape'){ e.preventDefault(); hideSlash(); }
});
document.addEventListener('click', e => {
  if(!e.target.closest('#slash-list') && !e.target.closest('#input')) hideSlash();
});

$('#file-any').addEventListener('change', async () => {
  const input = $('#file-any');
  const file = input.files && input.files[0];
  input.value = '';
  if(!file || !current) return;
  try{
    await uploadFile(file, 'file');
  }catch(e){ toast(e.message); }
});

const BG_KEY = 'volna.chatbg';
const BGS = ['default', 'waves', 'dots', 'grid', 'aurora', 'sunset', 'ocean', 'forest', 'neon', 'paper', 'winter', 'candy', 'galaxy', 'ember', 'mint', 'sakura'];

function applyChatBg(name){
  const bg = BGS.indexOf(name) >= 0 ? name : 'default';
  const el = document.getElementById('chat-bg');
  if(el) el.dataset.bg = bg;
  const appBg = document.getElementById('app-bg');
  if(appBg) appBg.dataset.bg = bg;
  const msgs = document.getElementById('messages');
  if(msgs) msgs.dataset.bg = bg;
  try{ localStorage.setItem(BG_KEY, bg); }catch(e){}
  document.querySelectorAll('#bg-switch button').forEach(b => {
    b.classList.toggle('active', b.dataset.bg === bg);
  });
}
let bgPref = 'default';
try{ bgPref = localStorage.getItem(BG_KEY) || 'default'; }catch(e){}
applyChatBg(bgPref);
setTimeout(updateThemeScheduleRow, 0);
$('#bg-switch').addEventListener('click', e => {
  const b = e.target.closest('[data-bg]');
  if(b) applyChatBg(b.dataset.bg);
});


// ---------- акцентные цвета ----------
const ACCENT_KEY = 'volna.accent';
const ACCENT_CUSTOM_KEY = 'volna.accent.custom';
const ACCENTS = {
  blue:    { a: '#4a9eff', a2: '#2563eb', soft: 'rgba(74,158,255,.14)' },
  green:   { a: '#2fbf71', a2: '#159a55', soft: 'rgba(47,191,113,.14)' },
  violet:  { a: '#a06bff', a2: '#7c3aed', soft: 'rgba(160,107,255,.16)' },
  orange:  { a: '#ff9f43', a2: '#e07b1f', soft: 'rgba(255,159,67,.16)' },
  pink:    { a: '#ff6fa5', a2: '#e0457c', soft: 'rgba(255,111,165,.16)' },
  cyan:    { a: '#22d3ee', a2: '#0891b2', soft: 'rgba(34,211,238,.16)' },
  teal:    { a: '#2dd4bf', a2: '#0f766e', soft: 'rgba(45,212,191,.16)' },
  red:     { a: '#f43f5e', a2: '#be123c', soft: 'rgba(244,63,94,.16)' },
  gold:    { a: '#f0b429', a2: '#b7791f', soft: 'rgba(240,180,41,.18)' },
  lime:    { a: '#84cc16', a2: '#4d7c0f', soft: 'rgba(132,204,22,.16)' },
  indigo:  { a: '#6366f1', a2: '#4338ca', soft: 'rgba(99,102,241,.18)' },
  magenta: { a: '#e879f9', a2: '#a21caf', soft: 'rgba(232,121,249,.16)' },
  coral:   { a: '#ff7a59', a2: '#dc4a24', soft: 'rgba(255,122,89,.16)' },
  steel:   { a: '#94a3b8', a2: '#475569', soft: 'rgba(148,163,184,.18)' },
  bronze:  { a: '#cd7f32', a2: '#8b5a2b', soft: 'rgba(205,127,50,.18)' },
  emerald: { a: '#10b981', a2: '#047857', soft: 'rgba(16,185,129,.16)' },
  wine:    { a: '#b91c5c', a2: '#7f1d3a', soft: 'rgba(185,28,92,.18)' },
  sky:     { a: '#38bdf8', a2: '#0284c7', soft: 'rgba(56,189,248,.16)' }
};

function normalizeHexColor(v){
  let h = String(v || '').trim();
  if(!h) return null;
  if(h.charAt(0) !== '#') h = '#' + h;
  if(/^#[0-9a-f]{3}$/i.test(h)){
    h = '#' + h.charAt(1) + h.charAt(1) + h.charAt(2) + h.charAt(2) + h.charAt(3) + h.charAt(3);
  }
  if(!/^#[0-9a-f]{6}$/i.test(h)) return null;
  return h.toLowerCase();
}
function hexToRgb(hex){
  const h = normalizeHexColor(hex) || '#4a9eff';
  return [parseInt(h.slice(1,3),16), parseInt(h.slice(3,5),16), parseInt(h.slice(5,7),16)];
}
function accentFromHex(hex){
  const h = normalizeHexColor(hex) || '#4a9eff';
  const rgb = hexToRgb(h);
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  const k = lum > 0.62 ? 0.55 : 0.76;
  const a2 = '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v * k))).toString(16).padStart(2, '0')).join('');
  return { a: h, a2: a2, soft: 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',.17)' };
}
let customAccent = '#4a9eff';
try{ customAccent = normalizeHexColor(localStorage.getItem(ACCENT_CUSTOM_KEY)) || '#4a9eff'; }catch(e){}

function applyAccent(name, customHex){
  let a = name;
  let c;
  if(a === 'custom'){
    const hx = normalizeHexColor(customHex) || normalizeHexColor(customAccent) || '#4a9eff';
    customAccent = hx;
    c = accentFromHex(hx);
    try{ localStorage.setItem(ACCENT_CUSTOM_KEY, hx); }catch(e){}
  } else {
    a = ACCENTS[a] ? a : 'blue';
    c = ACCENTS[a];
  }
  const root = document.documentElement;
  root.dataset.accent = a;
  root.style.setProperty('--accent', c.a);
  root.style.setProperty('--accent-strong', c.a2);
  root.style.setProperty('--accent-soft', c.soft);
  root.style.setProperty('--v2-a', c.a);
  try{ localStorage.setItem(ACCENT_KEY, a); }catch(e){}
  document.querySelectorAll('#accent-switch button[data-accent]').forEach(b => {
    b.classList.toggle('active', b.dataset.accent === a);
  });
  const customInput = document.getElementById('accent-custom');
  if(customInput) customInput.value = customAccent;
  const customWrap = document.getElementById('accent-custom-wrap');
  if(customWrap){
    customWrap.classList.toggle('active', a === 'custom');
    customWrap.style.setProperty('--accent-custom', customAccent);
    customWrap.title = a === 'custom' ? ('Свой цвет: ' + customAccent.toUpperCase()) : 'Свой цвет — выберите любой';
  }
  const hexInput = document.getElementById('accent-custom-hex');
  if(hexInput) hexInput.value = c.a.toUpperCase();
}
let accentPref = 'blue';
try{ accentPref = localStorage.getItem(ACCENT_KEY) || 'blue'; }catch(e){}
applyAccent(accentPref);
$('#accent-switch').addEventListener('click', e => {
  const b = e.target.closest('[data-accent]');
  if(b) applyAccent(b.dataset.accent);
});
const accentCustomInput = document.getElementById('accent-custom');
if(accentCustomInput){
  const applyCustomColor = () => applyAccent('custom', accentCustomInput.value);
  accentCustomInput.addEventListener('input', applyCustomColor);
  accentCustomInput.addEventListener('change', applyCustomColor);
}
const accentHexInput = document.getElementById('accent-custom-hex');
const accentCustomApply = document.getElementById('accent-custom-apply');
function applyAccentFromHex(){
  const h = normalizeHexColor(accentHexInput ? accentHexInput.value : '');
  if(!h){
    if(accentHexInput){
      const cur = normalizeHexColor(getComputedStyle(document.documentElement).getPropertyValue('--accent'));
      accentHexInput.value = (cur || customAccent).toUpperCase();
    }
    toast('Введите цвет в формате #RRGGBB');
    return;
  }
  applyAccent('custom', h);
  toast('Свой цвет акцента: ' + h.toUpperCase());
}
if(accentHexInput){
  accentHexInput.addEventListener('keydown', e => {
    if(e.key === 'Enter'){ e.preventDefault(); applyAccentFromHex(); accentHexInput.blur(); }
  });
}
if(accentCustomApply){
  accentCustomApply.addEventListener('click', applyAccentFromHex);
}

// ---------- свайп-ответ ----------
function attachSwipeReply(bubble, m){
  if(!('ontouchstart' in window)) return;
  let x0 = 0, y0 = 0, dx = 0, active = false, moved = false;
  bubble.addEventListener('touchstart', e => {
    if(e.touches.length !== 1) return;
    if(e.target.closest('video, audio, a, .file-chip, .note, .voice-bubble')) return;
    x0 = e.touches[0].clientX; y0 = e.touches[0].clientY;
    dx = 0; active = true; moved = false;
    bubble.style.transition = 'none';
  }, { passive: true });
  bubble.addEventListener('touchmove', e => {
    if(!active) return;
    dx = e.touches[0].clientX - x0;
    const dy = e.touches[0].clientY - y0;
    if(!moved && Math.abs(dy) > Math.abs(dx)) { active = false; bubble.style.transform = ''; return; }
    if(dx < 0){
      moved = true;
      bubble.style.transform = 'translateX(' + Math.max(dx, -70) + 'px)';
    }
  }, { passive: true });
  const end = () => {
    if(!active) return;
    active = false;
    bubble.style.transition = 'transform .18s ease';
    bubble.style.transform = '';
    if(dx < -60){
      setReply(m);
      if(window.__volnaNotify && window.__volnaNotify.vibrate) window.__volnaNotify.vibrate([8]);
    }
    dx = 0;
  };
  bubble.addEventListener('touchend', end);
  bubble.addEventListener('touchcancel', end);
}

// ---------- галерея медиа ----------
async function openMediaGallery(){
  if(!current) return;
  const modal = $('#media-modal');
  const grid = $('#media-grid');
  if(!modal || !grid) return;
  grid.innerHTML = '<div class="gs-hint">Загружаю…</div>';
  modal.classList.remove('hidden');
  try{
    const d = await api('/api/chat/media?chat_id=' + encodeURIComponent(current.id));
    const items = d.media || [];
    grid.innerHTML = '';
    if(!items.length){ grid.innerHTML = '<div class="gs-hint">В этом чате пока нет фото и видео</div>'; return; }
    items.forEach(it => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = 'media-cell';
      if(it.kind === 'photo'){
        const img = document.createElement('img');
        img.src = it.url;
        img.loading = 'lazy';
        img.alt = '';
        cell.append(img);
      } else {
        const v = document.createElement('video');
        v.src = it.url;
        v.preload = 'metadata';
        v.muted = true;
        cell.append(v);
        const badge = document.createElement('span');
        badge.className = 'media-play';
        badge.textContent = '▶';
        cell.append(badge);
      }
      cell.addEventListener('click', () => {
        if(it.kind === 'photo') openImage(it.url);
        else openVideo(it.url);
      });
      grid.append(cell);
    });
  }catch(e){
    grid.innerHTML = '<div class="gs-hint">Не удалось загрузить медиа</div>';
  }
}

$('#ci-media').addEventListener('click', openMediaGallery);
$('#media-close').addEventListener('click', () => $('#media-modal').classList.add('hidden'));
$('#media-modal').addEventListener('click', e => { if(e.target.id === 'media-modal') $('#media-modal').classList.add('hidden'); });

// ---------- горячие клавиши ----------
document.addEventListener('keydown', e => {
  if(e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')){
    e.preventDefault();
    const list = chats.slice().sort((a, b) => (b.last ? b.last.id : 0) - (a.last ? a.last.id : 0));
    if(!list.length) return;
    let idx = current ? list.findIndex(c => String(c.id) === String(current.id)) : -1;
    idx = e.key === 'ArrowDown' ? (idx + 1) % list.length
      : (idx - 1 + list.length) % list.length;
    openChat(list[idx].id);
  }
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && current){
    e.preventDefault();
    openChatSearch();
  }
});


// ---------------- ПРОВЕРКА ОБНОВЛЕНИЙ ----------------

(function initVersionCheck(){
  const meta = document.querySelector('meta[name="volna-build"]');
  const build = meta ? meta.getAttribute('content') : '';
  let dismissed = '';
  try { dismissed = sessionStorage.getItem('volna.dismissedUpdate') || ''; } catch(e){}

  function showUpdate(info){
    const b = $('#update-banner');
    if(!b) return;
    b.dataset.apk = info.apk || '';
    b.dataset.version = info.v || '';
    const native = !!window.VolnaNative || /VolnaAndroid/i.test(navigator.userAgent);
    $('#ub-action').textContent = native && info.apk ? 'Скачать' : 'Обновить';
    $('#ub-sub').textContent = native && info.apk
      ? 'Новая версия уже доступна — скачайте APK'
      : 'Обновите страницу, чтобы получить все изменения';
    b.classList.remove('hidden');
    b.classList.add('show');
  }

  async function check(){
    if(!build) return;
    try{
      const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
      if(!r.ok) return;
      const info = await r.json();
      if(!(info && info.v && info.v !== build && info.v !== dismissed)) return;
      showUpdate(info);
      if(window.__volnaAutoRefreshTimer) return;
      window.__volnaAutoRefreshTimer = setTimeout(() => {
        try { sessionStorage.removeItem('volna.dismissedUpdate'); } catch(e){}
        if(!/VolnaAndroid|VolnaNative/i.test(navigator.userAgent)) location.replace(location.pathname + '?r=' + Date.now());
      }, 40000);
    }catch(e){}
  }

  $('#ub-action').addEventListener('click', () => {
    const b = $('#update-banner');
    const apk = b ? b.dataset.apk : '';
    const bridge = window.VolnaNative;
    if(apk && bridge && bridge.openUrl){
      try{ bridge.openUrl(apk); }catch(e){ location.href = apk; }
      return;
    }
    if(apk && /VolnaAndroid/i.test(navigator.userAgent)){
      location.href = apk;
      return;
    }
    location.replace(location.pathname + '?r=' + Date.now());
  });
  $('#ub-close').addEventListener('click', () => {
    const b = $('#update-banner');
    dismissed = b ? b.dataset.version : '';
    try { sessionStorage.setItem('volna.dismissedUpdate', dismissed); } catch(e){}
    b.classList.add('hidden');
    b.classList.remove('show');
  });

  window.__volnaShowUpdate = showUpdate;
  window.__volnaNativeUpdate = function(latest, apk){
    if(!latest) return;
    showUpdate({ v: String(latest), apk: String(apk || '') });
  };
  window.__volnaVersionCheck = check;
  setTimeout(check, 4000);
  setInterval(check, 180000);
})();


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


// ---------------- ИСТОРИИ ----------------

let storyGroups = [];
let storyGroup = null;
let storyPos = 0;
let storyClock = null;
let storyStarted = 0;
let storyLength = 0;

function storyAgo(ts){
  const min = Math.max(1, Math.round((Date.now() - (ts || 0)) / 60000));
  if(min < 60) return min + ' мин назад';
  const h = Math.round(min / 60);
  if(h < 24) return h + ' ч назад';
  return 'давно';
}

async function loadStories(){
  if(!me) return;
  try{
    const d = await api('/api/stories');
    storyGroups = d.groups || [];
    renderStoryBar();
  }catch(e){}
}

function renderStoryBar(){
  if(!$('#story-viewer').classList.contains('hidden')) return;
  const bar = $('#story-bar');
  if(!bar || !me) return;
  bar.innerHTML = '';
  const own = storyGroups.find(g => String(g.user.id) === String(me.id));
  const ownStories = own && own.stories.length ? own.stories : [];

  const ownBtn = document.createElement('button');
  ownBtn.type = 'button';
  ownBtn.className = 'story-item';
  const ownRing = document.createElement('div');
  ownRing.className = 'story-ring' + (ownStories.length ? '' : ' viewed');
  const ownAv = document.createElement('div');
  ownAv.className = 'avatar';
  setAvatar(ownAv, me.color, me.name, me.avatar, me.avatar_url);
  ownRing.append(ownAv);
  const ownPlus = document.createElement('span');
  ownPlus.className = 'story-add';
  ownPlus.textContent = '+';
  ownPlus.addEventListener('click', e => {
    e.stopPropagation();
    $('#story-file').click();
  });
  ownRing.append(ownPlus);
  const ownName = document.createElement('span');
  ownName.className = 'story-name';
  ownName.textContent = 'Ваша';
  ownBtn.append(ownRing, ownName);
  ownBtn.addEventListener('click', () => {
    if(ownStories.length) openStoryViewer(me.id);
    else $('#story-file').click();
  });
  bar.append(ownBtn);

  for(const g of storyGroups){
    if(String(g.user.id) === String(me.id)) continue;
    if(!g.stories.length) continue;
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'story-item';
    const ring = document.createElement('div');
    ring.className = 'story-ring' + (g.unseen ? '' : ' viewed');
    const av = document.createElement('div');
    av.className = 'avatar';
    setAvatar(av, g.user.color, g.user.name, g.user.avatar, g.user.avatar_url);
    if(g.user.badges) applyBadges(Object.assign(document.createElement('span'), {className:'badges'}), g.user.badges);
    ring.append(av);
    const name = document.createElement('span');
    name.className = 'story-name';
    name.textContent = g.user.name || 'История';
    item.append(ring, name);
    item.addEventListener('click', () => openStoryViewer(g.user.id));
    bar.append(item);
  }
}

function openStoryViewer(userId){
  const g = storyGroups.find(x => String(x.user.id) === String(userId));
  if(!g || !g.stories.length) return;
  storyGroup = g;
  storyPos = 0;
  $('#story-viewer').classList.remove('hidden');
  showStory(0);
}

function closeStoryViewer(){
  if(storyClock){ clearInterval(storyClock); storyClock = null; }
  const v = $('#story-video');
  if(v){
    try{ v.pause(); v.removeAttribute('src'); v.load(); }catch(e){}
  }
  const img = $('#story-img');
  if(img) img.removeAttribute('src');
  $('#story-viewer').classList.add('hidden');
  storyGroup = null;
  renderStoryBar();
  setTimeout(loadStories, 200);
}

function buildStoryProgress(){
  const box = $('#story-progress');
  if(!box || !storyGroup) return;
  box.innerHTML = '';
  storyGroup.stories.forEach((s, i) => {
    const seg = document.createElement('span');
    seg.className = 'story-seg' + (i < storyPos ? ' done' : '') + (i === storyPos ? ' active' : '');
    const fill = document.createElement('i');
    fill.style.width = i < storyPos ? '100%' : '0%';
    seg.append(fill);
    seg.addEventListener('click', e => {
      e.stopPropagation();
      showStory(i);
    });
    box.append(seg);
  });
}

function startStoryTimer(ms){
  if(storyClock){ clearInterval(storyClock); storyClock = null; }
  storyLength = Math.max(1500, ms || 5000);
  storyStarted = performance.now();
  const seg = document.querySelector('#story-progress .story-seg.active i');
  if(seg) seg.style.width = '0%';
  storyClock = setInterval(() => {
    const p = Math.min(1, (performance.now() - storyStarted) / storyLength);
    const fill = document.querySelector('#story-progress .story-seg.active i');
    if(fill) fill.style.width = (p * 100) + '%';
    if(p >= 1){
      clearInterval(storyClock);
      storyClock = null;
      nextStory();
    }
  }, 50);
}

function showStory(pos){
  if(!storyGroup) return;
  const list = storyGroup.stories;
  if(pos < 0) return;
  if(pos >= list.length){ closeStoryViewer(); return; }
  storyPos = pos;
  const s = list[pos];
  const own = String(storyGroup.user.id) === String(me.id);

  setAvatar($('#story-avatar'), storyGroup.user.color, storyGroup.user.name,
    storyGroup.user.avatar, storyGroup.user.avatar_url);
  $('#story-name').textContent = storyGroup.user.name || 'История';
  $('#story-time').textContent = storyAgo(s.ts);

  buildStoryProgress();
  const img = $('#story-img');
  const video = $('#story-video');
  img.classList.add('hidden');
  img.removeAttribute('src');
  video.classList.add('hidden');
  try{ video.pause(); video.removeAttribute('src'); }catch(e){}

  const cap = $('#story-caption');
  cap.textContent = s.text || '';
  cap.classList.toggle('hidden', !s.text);

  $('#story-views').textContent = own
    ? ((s.views || 0) + ' ' + plural(s.views || 0, ['просмотр', 'просмотра', 'просмотров']))
    : '';
  $('#story-delete').classList.toggle('hidden', !own);
  $('#story-comments-box').classList.add('hidden');
  updateStoryCommentsBadge();

  if(s.kind === 'video'){
    video.classList.remove('hidden');
    video.src = s.media;
    video.onloadedmetadata = () => {
      const dur = isFinite(video.duration) ? video.duration * 1000 : 15000;
      startStoryTimer(dur);
    };
    video.onended = () => nextStory();
    const play = video.play();
    if(play && play.catch){
      play.catch(() => {
        video.muted = true;
        video.play().catch(() => {});
      });
    }
    startStoryTimer(15000);
  } else {
    img.src = s.media;
    img.classList.remove('hidden');
    startStoryTimer(5000);
  }

  markStoryViewed(s);
}

async function markStoryViewed(s){
  if(!storyGroup || String(storyGroup.user.id) === String(me.id) || s.viewed) return;
  try{
    const r = await api('/api/story/view', { method: 'POST', body: { story_id: s.id } });
    s.viewed = true;
    s.views = r.views || s.views || 0;
    storyGroup.unseen = Math.max(0, (storyGroup.unseen || 0) - 1);
  }catch(e){}
}

function nextStory(){
  if(!storyGroup) return;
  if(storyPos + 1 < storyGroup.stories.length){
    showStory(storyPos + 1);
    return;
  }
  const idx = storyGroups.indexOf(storyGroup);
  for(let i = idx + 1; i < storyGroups.length; i++){
    const g = storyGroups[i];
    if(String(g.user.id) === String(me.id)) continue;
    if(g.stories.length){ storyGroup = g; showStory(0); return; }
  }
  closeStoryViewer();
  renderStoryBar();
}

function prevStory(){
  if(!storyGroup) return;
  if(storyPos > 0){ showStory(storyPos - 1); return; }
  const idx = storyGroups.indexOf(storyGroup);
  for(let i = idx - 1; i >= 0; i--){
    const g = storyGroups[i];
    if(String(g.user.id) === String(me.id)) continue;
    if(g.stories.length){ storyGroup = g; showStory(g.stories.length - 1); return; }
  }
}

let storyCommentsLoaded = false;

function storyCurrent(){
  return storyGroup && storyGroup.stories ? storyGroup.stories[storyPos] : null;
}

async function loadStoryComments(){
  const s = storyCurrent();
  if(!s){ return; }
  try{
    const d = await api('/api/story/comments?story_id=' + s.id);
    const box = $('#story-comments-list');
    box.innerHTML = '';
    (d.comments || []).forEach(c => {
      const el = document.createElement('div');
      el.className = 'story-comment';
      const av = document.createElement('div');
      av.className = 'avatar';
      setAvatar(av, c.color, c.name, c.avatar, c.avatar_url);
      const body = document.createElement('div');
      body.className = 'chat-body';
      const un = document.createElement('div');
      un.className = 'un';
      un.textContent = c.name || '?';
      const tx = document.createElement('div');
      tx.className = 'uh';
      tx.textContent = c.text;
      body.append(un, tx);
      el.append(av, body);
      box.append(el);
    });
    $('#story-comments-count').textContent = (d.comments || []).length;
  }catch(e){}
}

function toggleStoryComments(){
  const box = $('#story-comments-box');
  if(!box) return;
  box.classList.toggle('hidden');
  if(!box.classList.contains('hidden')){
    storyCommentsLoaded = true;
    loadStoryComments();
    setTimeout(() => { try{ $('#story-comment-field').focus(); }catch(e){} }, 60);
  }
}

async function sendStoryComment(){
  const s = storyCurrent();
  const inp = $('#story-comment-field');
  if(!s || !inp) return;
  const text = inp.value.trim();
  if(!text){ return; }
  try{
    await api('/api/story/comment', { method: 'POST', body: { story_id: s.id, text: text } });
    inp.value = '';
    s.comments = (s.comments || 0) + 1;
    updateStoryCommentsBadge();
    loadStoryComments();
  }catch(e){ toast(e.message); }
}

function updateStoryCommentsBadge(){
  const s = storyCurrent();
  const el = $('#story-comments');
  if(el && s) el.innerHTML = '💬 ' + (s.comments || 0);
}

function initStoryUpload(){
  const input = $('#story-file');
  if(!input) return;
  input.addEventListener('change', async () => {
    const f = input.files && input.files[0];
    input.value = '';
    if(!f) return;
    const kind = f.type.indexOf('video/') === 0 ? 'video' : (f.type.indexOf('image/') === 0 ? 'photo' : '');
    if(!kind){ toast('Можно загрузить только фото или видео'); return; }
    if(f.size > 60 * 1024 * 1024){ toast('Файл больше 60 МБ'); return; }
    try{
      toast('Загружаю историю…');
      let file = f;
      if(kind === 'photo'){ try{ file = await compressPhoto(f); }catch(e){} }
      const up = await uploadRequest('/api/story/upload?kind=' + kind, file);
      await api('/api/story/create', { method: 'POST', body: { media: up.media, kind: kind, text: '' } });
      await loadStories();
      toast('История опубликована');
    }catch(e){ toast(e.message); }
  });
}

$('#story-close').addEventListener('click', closeStoryViewer);
$('#story-next').addEventListener('click', e => { e.stopPropagation(); nextStory(); });
$('#story-prev').addEventListener('click', e => { e.stopPropagation(); prevStory(); });
$('#story-delete').addEventListener('click', async () => {
  if(!storyGroup || String(storyGroup.user.id) !== String(me.id)) return;
  const s = storyGroup.stories[storyPos];
  if(!s) return;
  try{
    await api('/api/story/delete', { method: 'POST', body: { story_id: s.id } });
    storyGroup.stories.splice(storyPos, 1);
    if(!storyGroup.stories.length){ closeStoryViewer(); await loadStories(); renderStoryBar(); return; }
    showStory(Math.min(storyPos, storyGroup.stories.length - 1));
    await loadStories();
  }catch(e){ toast(e.message); }
});
document.addEventListener('keydown', e => {
  if($('#story-viewer').classList.contains('hidden')) return;
  if(e.key === 'Escape') closeStoryViewer();
  else if(e.key === 'ArrowRight') nextStory();
  else if(e.key === 'ArrowLeft') prevStory();
});
initStoryUpload();

$('#story-comments').addEventListener('click', toggleStoryComments);
$('#story-comment-send').addEventListener('click', sendStoryComment);
$('#story-comment-field').addEventListener('keydown', e => {
  if(e.key === 'Enter'){ e.preventDefault(); sendStoryComment(); }
});


// открытие чата по клику на push / ссылке #chat=
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', e => {
    const d = e.data || {};
    if (d.type === 'open-chat' && d.chatId) openChat(d.chatId);
  });
}
(function openFromHash(){
  const m = String(location.hash || '').match(/^#chat=([0-9a-f-]{36})$/i);
  if (m && me) setTimeout(() => openChat(m[1]), 900);
})();
