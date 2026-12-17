/* ============================================================
   ВОЛНА 2.1 «ПРАЗДНИЧНОЕ ИЗДАНИЕ» — функции 2.1
   Уведомления на телефон, фоновый мост Android, полировка.
   ============================================================ */
(function(){
  'use strict';

  const root = document.documentElement;
  root.classList.add('v3', 'v3-ready');
  const $v3 = s => document.querySelector(s);

  function toast(text){
    if(typeof window.toast === 'function'){ try{ window.toast(text); return; }catch(e){} }
    const t = $v3('#toast');
    if(!t) return;
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(t._v3tm);
    t._v3tm = setTimeout(() => t.classList.add('hidden'), 2400);
  }

  const N = window.VolnaNative;
  const isNative = !!N;
  let notifPermAsked = false;
  function ensureNativeNotifPerm(){
    if(!isNative || !window.__volnaNotify) return;
    const ok = window.__volnaNotify.notifEnabled ? window.__volnaNotify.notifEnabled() : true;
    if(ok || notifPermAsked) return;
    notifPermAsked = true;
    try{
      if(window.__volnaNotify.requestNotifPerm) window.__volnaNotify.requestNotifPerm();
    }catch(e){}
    setTimeout(() => { syncPushButton(); }, 1500);
  }

  // ============================================================
  // УВЕДОМЛЕНИЯ НА ТЕЛЕФОН
  // ============================================================

  function pushHintEl(){ return $v3('#push-hint'); }
  function syncPushButton(){
    const btn = $v3('#push-toggle');
    const hint = pushHintEl();
    if(!btn) return;
    if(isNative){
      const ok = window.__volnaNotify && window.__volnaNotify.notifEnabled
        ? window.__volnaNotify.notifEnabled() : true;
      btn.textContent = ok ? 'Включены' : 'Разрешить';
      btn.classList.toggle('active-badge', ok);
      if(hint){
        hint.innerHTML = ok
          ? 'Уведомления на телефон <b class="ok">включены</b>: новые сообщения приходят, даже когда приложение свёрнуто.'
          : 'Разрешите уведомления, чтобы получать сообщения, когда приложение свёрнуто. <span class="warn">Сейчас они выключены.</span>';
      }
      return;
    }
    const supported = ('serviceWorker' in navigator) && ('PushManager' in window) && window.isSecureContext;
    const enabled = typeof window.pushEnabled === 'function' ? window.pushEnabled() : false;
    btn.textContent = enabled ? 'Выключить' : 'Включить';
    btn.classList.toggle('active-badge', enabled);
    if(hint){
      if(!supported){
        hint.innerHTML = 'В этом окне push недоступен. <b>Установите приложение на телефон</b> или откройте сайт в Chrome — там уведомления включатся в один клик.';
      } else if(enabled){
        hint.innerHTML = 'Push-уведомления <b class="ok">включены</b> в этом браузере. Они приходят, даже когда вкладка закрыта.';
      } else {
        hint.innerHTML = 'Включите push-уведомления, чтобы получать новые сообщения, когда сайт закрыт.';
      }
    }
  }

  async function nativeTogglePush(){
    if(window.__volnaNotify.notifEnabled && window.__volnaNotify.notifEnabled()){
      window.__volnaNotify.openNotifSettings();
      return;
    }
    window.__volnaNotify.requestNotifPerm();
    toast('Разрешите уведомления в появившемся окне');
    setTimeout(syncPushButton, 800);
  }

  async function testPush(){
    if(isNative){
      if(window.__volnaNotify.notifEnabled && !window.__volnaNotify.notifEnabled()){
        window.__volnaNotify.requestNotifPerm();
        toast('Сначала разрешите уведомления');
        return;
      }
      window.__volnaNotify.notify('Волна 2.1', 'Уведомления работают — это тестовое сообщение');
      toast('Тестовое уведомление отправлено');
      return;
    }
    try{
      const res = await fetch('/api/push', {
        method:'POST', credentials:'same-origin',
        headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ action: 'test' })
      });
      const d = await res.json().catch(() => ({}));
      if(!res.ok) throw new Error(d.error || 'Не удалось отправить');
      toast(d.sent ? 'Тестовое уведомление отправлено' : 'Нет активной push-подписки — сначала включите уведомления');
    }catch(e){
      toast(e.message || 'Не удалось проверить уведомления');
    }
  }

  if(isNative){
    document.addEventListener('click', e => {
      const btn = e.target && e.target.closest && e.target.closest('#push-toggle');
      if(!btn) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      nativeTogglePush();
    }, true);
  }
  const testBtn = $v3('#push-test');
  if(testBtn) testBtn.addEventListener('click', testPush);
  const settingsOpen = $v3('#am-settings');
  if(settingsOpen) settingsOpen.addEventListener('click', () => setTimeout(syncPushButton, 60));
  const menuOpen = $v3('#btn-settings');
  if(menuOpen) menuOpen.addEventListener('click', () => setTimeout(syncPushButton, 120));
  syncPushButton();
  setInterval(syncPushButton, 5000);

  // ============================================================
  // ANDROID: фоновая проверка сообщений -> системные уведомления
  // ============================================================
  let nativePushSynced = false;
  async function syncNativePushSession(){
    if(!isNative || !window.__volnaCloud || !window.VOLNA_CLOUD) return;
    try{
      const r = await window.__volnaCloud.auth.getSession();
      const sess = r && r.data && r.data.session;
      if(sess && sess.access_token && sess.user && N.setPushSession){
        N.setPushSession(VOLNA_CLOUD.url, VOLNA_CLOUD.key, sess.access_token, sess.user.id);
        if(sess.refresh_token && N.setPushRefresh) N.setPushRefresh(sess.refresh_token);
        window.__volnaNativePoller = true;
        nativePushSynced = true;
      } else if(N.clearPushSession && nativePushSynced){
        N.clearPushSession();
        window.__volnaNativePoller = false;
        nativePushSynced = false;
      }
    }catch(e){}
  }

  if(isNative){
    try{ if(N.setActiveChat) N.setActiveChat(''); }catch(e){}
    setTimeout(syncNativePushSession, 1500);
    setTimeout(() => { ensureNativeNotifPerm(); syncNativePushSession(); }, 2200);
    setInterval(syncNativePushSession, 20000);
    document.addEventListener('visibilitychange', () => {
      if(!document.hidden) syncNativePushSession();
      else ensureNativeNotifPerm();
    });
    window.addEventListener('online', syncNativePushSession);
    window.addEventListener('focus', ensureNativeNotifPerm);
  }

  // ============================================================
  // МЕЛКИЕ ПРИЯТНЫЕ ДЕТАЛИ 2.1
  // ============================================================
  // обновляем счётчик монет в шапке сайдбара при возврате в приложение
  document.addEventListener('visibilitychange', () => {
    if(document.hidden) return;
    const mc = $v3('#me-coins');
    if(mc && window.__volnaCloud){ /* значение обновится при следующем sync */ }
  });

  // подсказка при первом запуске 2.1 уже обрабатывается v2.js (ключ volna.v21.welcome)

  window.VolnaV3 = {
    version: '2.1',
    testPush,
    syncNativePushSession,
    syncPushButton
  };
})();
