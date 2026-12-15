/* ============================================================
   ВОЛНА 2.0 «АВРОРА» — функции и оптимизации
   Загружается после app.js и дополняет его, не меняя ядро.
   ============================================================ */
(function(){
  'use strict';

  const V2_VERSION = '2.1';
  const root = document.documentElement;
  const $v2 = s => document.querySelector(s);
  const $$v2 = (s, r) => Array.from((r || document).querySelectorAll(s));
  const store = {
    get(k, d){ try { const v = localStorage.getItem(k); return v === null ? d : v; } catch(e){ return d; } },
    set(k, v){ try { localStorage.setItem(k, v); } catch(e){} }
  };

  root.classList.add('v2');

  // ---------- настройки 2.0: компактный режим и эффекты ----------
  let compact = store.get('volna.v2.compact', '0') === '1';
  const autoLite = (() => {
    try{
      const c = navigator.connection || {};
      if(c.saveData) return true;
      if(navigator.deviceMemory && navigator.deviceMemory <= 2) return true;
      if(navigator.hardwareConcurrency && navigator.hardwareConcurrency <= 2) return true;
    }catch(e){}
    return false;
  })();
  let fx = store.get('volna.v2.fx', autoLite ? 'off' : 'on') !== 'off';

  function syncSettingsUI(){
    root.classList.toggle('v2-compact', compact);
    root.classList.toggle('v2-fx-off', !fx);
    const cBtn = $v2('#v2-compact-toggle');
    if(cBtn){ cBtn.textContent = compact ? 'Вкл' : 'Выкл'; cBtn.classList.toggle('on', compact); }
    const fBtn = $v2('#v2-fx-toggle');
    if(fBtn){ fBtn.textContent = fx ? 'Вкл' : 'Выкл'; fBtn.classList.toggle('on', fx); }
  }
  function toggleCompact(force){
    compact = typeof force === 'boolean' ? force : !compact;
    store.set('volna.v2.compact', compact ? '1' : '0');
    syncSettingsUI();
    return compact;
  }
  function toggleFx(force){
    fx = typeof force === 'boolean' ? force : !fx;
    store.set('volna.v2.fx', fx ? 'on' : 'off');
    syncSettingsUI();
    return fx;
  }
  syncSettingsUI();

  const compactBtn = $v2('#v2-compact-toggle');
  if(compactBtn) compactBtn.addEventListener('click', () => {
    const on = toggleCompact();
    notify(on ? 'Компактный режим включён' : 'Компактный режим выключен');
  });
  const fxBtn = $v2('#v2-fx-toggle');
  if(fxBtn) fxBtn.addEventListener('click', () => {
    const on = toggleFx();
    notify(on ? 'Плавные эффекты включены' : 'Плавные эффекты выключены');
  });

  function notify(text){
    if(typeof window.toast === 'function'){ try{ window.toast(text); return; }catch(e){} }
    const t = $v2('#toast');
    if(!t) return;
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(t._v2tm);
    t._v2tm = setTimeout(() => t.classList.add('hidden'), 2400);
  }

  // ---------- режим фокуса ----------
  const focusExit = $v2('#v2-focus-exit');
  function focusOn(){ const app = $v2('#app'); return !!(app && app.classList.contains('v2-focus')); }
  function setFocus(on){
    const app = $v2('#app');
    if(!app) return;
    if(window.innerWidth <= 780) on = false;
    app.classList.toggle('v2-focus', !!on);
    if(focusExit) focusExit.classList.toggle('hidden', !on);
    notify(on ? 'Режим фокуса включён — Esc для выхода' : 'Режим фокуса выключен');
  }
  if(focusExit) focusExit.addEventListener('click', () => setFocus(false));

  // ---------- панель команд ----------
  const cmdk = $v2('#v2-cmdk');
  const cmdkInput = $v2('#v2-cmdk-input');
  const cmdkList = $v2('#v2-cmdk-list');
  let cmdkOpen = false;
  let cmdkItems = [];
  let cmdkActive = 0;
  let cmdkChats = [];
  let cmdkChatsAt = 0;
  const verEl = $v2('#v2-cmdk-ver');
  if(verEl) verEl.textContent = 'Волна ' + V2_VERSION;

  function collectDomChats(){
    const res = [];
    $$v2('#chat-list .chat-item').forEach(el => {
      const id = el.dataset.chat;
      if(!id) return;
      const nameEl = el.querySelector('.chat-name');
      const prevEl = el.querySelector('.chat-preview');
      const avEl = el.querySelector('.avatar');
      const name = (nameEl ? nameEl.textContent : '').trim();
      if(!name) return;
      res.push({
        id: String(id),
        name,
        preview: (prevEl ? prevEl.textContent : '').trim(),
        initials: ((avEl && avEl.textContent) || name.slice(0, 2)).trim().slice(0, 2).toUpperCase()
      });
    });
    return res;
  }

  function fetchChatsForPalette(){
    if(Date.now() - cmdkChatsAt < 12000 && cmdkChats.length) return;
    fetch('/api/chats', { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if(!d || !Array.isArray(d.chats)) return;
        cmdkChatsAt = Date.now();
        cmdkChats = d.chats.map(c => ({
          id: String(c.id),
          name: (c.title || 'Чат').trim(),
          preview: c.type === 'channel' ? 'Канал' : c.type === 'group' ? 'Группа' : 'Личный чат',
          initials: (c.title || '?').trim().slice(0, 2).toUpperCase(),
          unread: c.unread || 0
        }));
        if(cmdkOpen) renderCmdk(cmdkInput ? cmdkInput.value : '');
      })
      .catch(() => {});
  }

  const ACTIONS = [
    { id:'new-chat', icon:'✏️', title:'Новое сообщение', sub:'Начать личный чат, группу или канал', kw:'написать создать чат диалог новый', run(){ closeCmdk(); click('#btn-new'); } },
    { id:'new-channel', icon:'📣', title:'Создать канал', sub:'Приватный канал с адресом volna://', kw:'канал создать новый', run(){ closeCmdk(); click('#btn-new'); setTimeout(() => click('[data-ntab="channel"]'), 60); } },
    { id:'search-msgs', icon:'🔎', title:'Поиск по сообщениям', sub:'Найти текст в чатах и медиа', kw:'поиск найти сообщения', run(){ closeCmdk(); setTimeout(() => click('#btn-search'), 40); } },
    { id:'profile', icon:'👤', title:'Мой профиль', sub:'Аватар, статус, рамки и подарки', kw:'профиль аккаунт аватар', run(){ closeCmdk(); click('#me-info'); } },
    { id:'shop', icon:'🎁', title:'Подарки и рынок', sub:'Магазин, инвентарь, витрина и рамки', kw:'рынок магазин подарки рамки колесо', run(){ closeCmdk(); if(typeof window.openShop === 'function') window.openShop(); else { click('#btn-settings'); setTimeout(() => click('#am-shop'), 80); } } },
    { id:'settings', icon:'⚙️', title:'Настройки', sub:'Тема, фон, акценты и оформление 2.1', kw:'настройки тема оформление', run(){ closeCmdk(); openSettingsViaMenu(); } },
    { id:'admin', icon:'🛡', title:'Админ-панель', sub:'Пользователи, чаты, галочки, рынок и экономика', kw:'админка админ панель управление', run(){ closeCmdk(); location.href = 'admin.html'; } },
    { id:'push-test', icon:'🔔', title:'Проверить уведомления', sub:'Отправить тестовое уведомление на телефон', kw:'уведомления push тест телефон', run(){ closeCmdk(); try{ if(window.VolnaV3) window.VolnaV3.testPush(); }catch(e){} } },
    { id:'theme', icon:'🌗', title:'Сменить тему', sub:'Переключить тёмную и светлую тему', kw:'тема светлая тёмная ночь день', run(){ closeCmdk(); try{ if(typeof window.applyTheme === 'function') window.applyTheme(root.dataset.theme === 'light' ? 'dark' : 'light', true); }catch(e){} } },
    { id:'focus', icon:'🎯', title:'Режим фокуса', sub:'Скрыть список чатов и остаться в переписке', kw:'фокус режим скрыть сайдбар', run(){ closeCmdk(); setFocus(!focusOn()); } },
    { id:'compact', icon:'🪶', title:'Компактный режим', sub:'Больше чатов и сообщений на экране', kw:'компактный плотный размер', run(){ closeCmdk(); const on = toggleCompact(); notify(on ? 'Компактный режим включён' : 'Компактный режим выключен'); } },
    { id:'fx', icon:'✨', title:'Плавные эффекты', sub:'Аврора-фон, размытие и анимации', kw:'эффекты анимации фон аврора размытие', run(){ closeCmdk(); const on = toggleFx(); notify(on ? 'Плавные эффекты включены' : 'Плавные эффекты выключены'); } },
    { id:'whatsnew', icon:'🚀', title:'Что нового в 2.1', sub:'Возможности обновления «Праздничное издание»', kw:'что нового обновление 2.1 релиз', run(){ closeCmdk(); openWhatsNew(); } },
    { id:'install', icon:'⬇️', title:'Установить приложение', sub:'Volna для телефона и компьютера', kw:'установить скачать приложение apk пк', run(){ closeCmdk(); const b = $v2('#btn-install'); if(b && !b.classList.contains('hidden')) b.click(); else location.href = 'install.html'; } }
  ];

  function click(sel){ const el = $v2(sel); if(el) el.click(); }
  function openSettingsViaMenu(){
    click('#btn-settings');
    setTimeout(() => click('#am-settings'), 60);
  }

  function normalize(s){ return String(s || '').toLowerCase().replace(/ё/g, 'е').trim(); }

  function renderCmdk(rawQuery){
    if(!cmdkList) return;
    const q = normalize(rawQuery);
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];

    const match = (item) => tokens.every(t => normalize(item.title + ' ' + (item.sub || '') + ' ' + (item.kw || '')).includes(t));

    const actions = ACTIONS.filter(match);

    let chats = (cmdkChats.length ? cmdkChats : collectDomChats());
    if(!chats.length) chats = cmdkChats;
    if(tokens.length){
      chats = chats.filter(c => tokens.every(t => normalize(c.name + ' ' + (c.preview || '')).includes(t)));
    }
    chats = chats.slice(0, tokens.length ? 8 : 5);

    cmdkItems = [];
    const frag = document.createDocumentFragment();

    function addGroup(label){
      const g = document.createElement('div');
      g.className = 'v2-cmdk-group';
      g.textContent = label;
      frag.append(g);
    }
    function addItem(item){
      const idx = cmdkItems.length;
      item._idx = idx;
      cmdkItems.push(item);
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'v2-cmdk-item';
      b.setAttribute('role', 'option');
      b.dataset.idx = String(idx);
      const ic = document.createElement('span');
      ic.className = 'v2-cmdk-ic';
      ic.textContent = item.icon || '•';
      if(item.chatColor) ic.style.background = item.chatColor;
      const main = document.createElement('span');
      main.className = 'v2-cmdk-main';
      const tt = document.createElement('span');
      tt.className = 'v2-cmdk-title';
      tt.textContent = item.title;
      const sb = document.createElement('span');
      sb.className = 'v2-cmdk-sub';
      sb.textContent = item.sub || '';
      main.append(tt, sb);
      b.append(ic, main);
      if(item.unread){
        const kb = document.createElement('kbd');
        kb.textContent = item.unread + ' новых';
        b.append(kb);
      }
      b.addEventListener('mousemove', () => setCmdkActive(idx, false));
      b.addEventListener('click', () => runCmdkItem(idx));
      frag.append(b);
    }

    if(actions.length){
      addGroup(tokens.length ? 'Действия' : 'Быстрые действия');
      actions.forEach(a => addItem(a));
    }
    if(chats.length){
      const offset = cmdkItems.length;
      addGroup('Чаты');
      chats.forEach(c => addItem({
        icon: c.initials || '💬',
        chatColor: 'linear-gradient(135deg, rgba(108,139,255,.75), rgba(34,211,238,.55))',
        title: c.name,
        sub: c.preview || 'Открыть чат',
        unread: c.unread || 0,
        _chatId: c.id,
        run(){ closeCmdk(); openChatV2(c.id); }
      }));
      void offset;
    }

    cmdkList.innerHTML = '';
    if(!cmdkItems.length){
      const e = document.createElement('div');
      e.className = 'v2-cmdk-empty';
      e.textContent = 'Ничего не нашлось. Попробуйте «настройки», «тема» или имя чата.';
      cmdkList.append(e);
      cmdkActive = 0;
      return;
    }
    cmdkList.append(frag);
    setCmdkActive(tokens.length ? 0 : 0, true);
  }

  function openChatV2(id){
    if(typeof window.__volnaOpenChat === 'function'){ try{ window.__volnaOpenChat(id); return; }catch(e){} }
    const el = document.querySelector('.chat-item[data-chat="' + String(id).replace(/"/g, '') + '"]');
    if(el) el.click();
  }

  function setCmdkActive(idx, scroll){
    if(!cmdkItems.length) return;
    cmdkActive = Math.max(0, Math.min(cmdkItems.length - 1, idx));
    $$v2('.v2-cmdk-item', cmdkList).forEach(el => {
      const on = Number(el.dataset.idx) === cmdkActive;
      el.classList.toggle('active', on);
      if(on && scroll !== false) el.scrollIntoView({ block:'nearest' });
    });
  }
  function moveCmdk(d){
    if(!cmdkItems.length) return;
    setCmdkActive((cmdkActive + d + cmdkItems.length) % cmdkItems.length);
  }
  function runCmdkItem(idx){
    const item = cmdkItems[idx];
    if(!item) return;
    try{ item.run(); }catch(e){ notify(e.message || 'Не получилось выполнить действие'); }
  }
  function runCmdkActive(){ runCmdkItem(cmdkActive); }

  function openCmdk(){
    if(!cmdk) return;
    cmdkOpen = true;
    cmdk.classList.remove('hidden');
    if(cmdkInput){ cmdkInput.value = ''; }
    const domChats = collectDomChats();
    cmdkChats = domChats.concat(cmdkChats.filter(c => !domChats.some(d => d.id === c.id)));
    renderCmdk('');
    fetchChatsForPalette();
    setTimeout(() => { if(cmdkInput) cmdkInput.focus(); }, 30);
  }
  function closeCmdk(){
    if(!cmdk) return;
    cmdkOpen = false;
    cmdk.classList.add('hidden');
    if(cmdkInput) cmdkInput.blur();
  }

  if(cmdkInput){
    cmdkInput.addEventListener('input', () => renderCmdk(cmdkInput.value));
    cmdkInput.addEventListener('keydown', e => {
      if(e.key === 'ArrowDown'){ e.preventDefault(); moveCmdk(1); }
      else if(e.key === 'ArrowUp'){ e.preventDefault(); moveCmdk(-1); }
      else if(e.key === 'Enter'){ e.preventDefault(); runCmdkActive(); }
      else if(e.key === 'Escape'){ e.preventDefault(); e.stopPropagation(); closeCmdk(); }
    });
  }
  if(cmdk){
    cmdk.addEventListener('mousedown', e => { if(e.target === cmdk) closeCmdk(); });
  }
  const cmdkBtn = $v2('#btn-cmdk');
  if(cmdkBtn) cmdkBtn.addEventListener('click', openCmdk);

  // Ctrl+K / Cmd+K перехватываем в capture-фазе, чтобы открыть панель команд
  window.addEventListener('keydown', e => {
    const isK = (e.ctrlKey || e.metaKey) && !e.altKey && String(e.key).toLowerCase() === 'k';
    if(isK){
      const auth = $v2('#auth');
      const app = $v2('#app');
      const appVisible = app && !app.classList.contains('hidden');
      if(appVisible || (auth && auth.classList.contains('hidden'))){
        e.preventDefault();
        e.stopImmediatePropagation();
        if(cmdkOpen) closeCmdk(); else openCmdk();
      }
      return;
    }
    if(e.key === 'Escape'){
      if(cmdkOpen){ e.stopPropagation(); closeCmdk(); return; }
      const wn = $v2('#v2-whatsnew');
      if(wn && !wn.classList.contains('hidden')){ wn.classList.add('hidden'); markWelcomeSeen(); return; }
      if(focusOn() && window.innerWidth > 780){ setFocus(false); }
    }
  }, true);

  // ---------- «Что нового в 2.0» ----------
  const wn = $v2('#v2-whatsnew');
  const WELCOME_KEY = 'volna.v21.welcome';
  function markWelcomeSeen(){ store.set(WELCOME_KEY, '1'); }
  function openWhatsNew(){
    if(!wn) return;
    wn.classList.remove('hidden');
    markWelcomeSeen();
  }
  function closeWhatsNew(){
    if(!wn) return;
    wn.classList.add('hidden');
    markWelcomeSeen();
  }
  const wnClose = $v2('#v2-wn-close');
  if(wnClose) wnClose.addEventListener('click', closeWhatsNew);
  const wnSettings = $v2('#v2-wn-settings');
  if(wnSettings) wnSettings.addEventListener('click', () => { closeWhatsNew(); setTimeout(openSettingsViaMenu, 60); });
  if(wn) wn.addEventListener('mousedown', e => { if(e.target === wn) closeWhatsNew(); });
  const brandVer = $v2('#v2-brand-ver');
  if(brandVer) brandVer.addEventListener('click', openWhatsNew);
  const wnMenuBtn = $v2('#v2-open-whatsnew');
  if(wnMenuBtn) wnMenuBtn.addEventListener('click', () => {
    const set = $v2('#settings');
    if(set) set.classList.add('hidden');
    openWhatsNew();
  });

  // показываем окно новинок один раз после входа в приложение
  let welcomeShown = false;
  function maybeShowWelcome(){
    if(welcomeShown) return;
    if(store.get(WELCOME_KEY, '0') === '1'){ welcomeShown = true; return; }
    const app = $v2('#app');
    const gate = $v2('#gate');
    if(!app || app.classList.contains('hidden')) return;
    if(gate && !gate.classList.contains('hidden')) return;
    welcomeShown = true;
    setTimeout(() => {
      if(!wn) return;
      if(store.get(WELCOME_KEY, '0') === '1') return;
      if(!cmdkOpen && wn.classList.contains('hidden')) openWhatsNew();
    }, 1100);
  }
  const appEl = $v2('#app');
  if(appEl){
    const moWelcome = new MutationObserver(() => maybeShowWelcome());
    moWelcome.observe(appEl, { attributes:true, attributeFilter:['class'] });
    setTimeout(maybeShowWelcome, 2500);
  }

  // ---------- производительность ----------
  // пауза декоративных анимаций, когда вкладка не видна
  document.addEventListener('visibilitychange', () => {
    root.classList.toggle('v2-paused', document.hidden);
  });

  // пауза анимаций внутри сообщений во время прокрутки
  const msgBox = $v2('#messages');
  if(msgBox){
    let scTimer = 0;
    msgBox.addEventListener('scroll', () => {
      if(!root.classList.contains('v2-fx-off')) msgBox.classList.add('v2-scrolling');
      clearTimeout(scTimer);
      scTimer = setTimeout(() => msgBox.classList.remove('v2-scrolling'), 150);
    }, { passive:true });
  }

  // ленивые изображения и метаданные видео в новых сообщениях
  function optimizeMedia(node){
    if(!node || node.nodeType !== 1) return;
    if(node.matches && node.matches('img')){
      if(!node.hasAttribute('loading')) node.setAttribute('loading', 'lazy');
      if(!node.hasAttribute('decoding')) node.setAttribute('decoding', 'async');
    }
    if(node.matches && node.matches('video')){
      if(!node.hasAttribute('preload')) node.setAttribute('preload', 'metadata');
    }
    if(node.querySelectorAll){
      node.querySelectorAll('img:not([loading])').forEach(im => { im.loading = 'lazy'; im.decoding = 'async'; });
      node.querySelectorAll('video:not([preload])').forEach(v => { v.preload = 'metadata'; });
    }
  }
  if(msgBox && 'MutationObserver' in window){
    let pendingNodes = [];
    let raf = 0;
    const mediaObserver = new MutationObserver(muts => {
      for(const m of muts){
        for(const n of m.addedNodes){ if(n.nodeType === 1) pendingNodes.push(n); }
      }
      if(raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const batch = pendingNodes; pendingNodes = [];
        batch.forEach(optimizeMedia);
      });
    });
    mediaObserver.observe(msgBox, { childList:true, subtree:true });
  }

  // актуальный цвет системной панели под тему 2.0
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  function syncThemeColor(){
    if(!themeMeta) return;
    themeMeta.setAttribute('content', root.dataset.theme === 'light' ? '#eef2fc' : '#070b14');
  }
  syncThemeColor();
  if('MutationObserver' in window){
    new MutationObserver(syncThemeColor).observe(root, { attributes:true, attributeFilter:['data-theme'] });
  }

  // экспортируем API на случай отладки/интеграции
  window.VolnaV2 = {
    version: V2_VERSION,
    openPalette: openCmdk,
    closePalette: closeCmdk,
    openWhatsNew,
    toggleCompact,
    toggleFx,
    toggleFocus(){ setFocus(!focusOn()); }
  };
})();
