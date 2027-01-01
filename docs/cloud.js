/* Облачный режим «Волны»: тот же интерфейс, но данные живут в Supabase,
   а сайт — статикой на GitHub Pages. Скрипт подменяет только сетевой слой:
   запросы к /api/... выполняются напрямую к Supabase. */
(function () {
  var cfg = window.VOLNA_CLOUD || {};

  function notConfigured() {
    function paint() {
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:9999;background:#3b1f26;' +
        'color:#ffd0d0;font:14px/1.4 sans-serif;padding:10px 14px;text-align:center';
      box.textContent = 'Облако не настроено: укажите Project URL и anon key в config.js';
      document.body.appendChild(box);
    }
    if (document.body) paint();
    else document.addEventListener('DOMContentLoaded', paint);
  }

  // Секретный ключ (sb_secret_...) обходит RLS и не должен попадать в браузер.
  if (String(cfg.key || '').indexOf('sb_secret_') === 0) {
    console.error('В config.js лежит секретный ключ Supabase. Нужен publishable/anon.');
    function paintSecret() {
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;left:0;right:0;top:0;z-index:9999;background:#3b1f26;' +
        'color:#ffd0d0;font:14px/1.4 sans-serif;padding:10px 14px;text-align:center';
      box.textContent = 'В config.js указан секретный ключ. Нужен публичный (publishable / anon) — иначе данные доступны всем.';
      document.body.appendChild(box);
    }
    if (document.body) paintSecret();
    else document.addEventListener('DOMContentLoaded', paintSecret);
    return;
  }

  if (!cfg.url || !cfg.key || !window.supabase) {
    console.warn('Supabase не настроен: заполните cloud/config.js');
    notConfigured();
    // чтобы вместо «Ошибка 404» пользователь видел понятный текст
    var orig = window.fetch.bind(window);
    window.fetch = function (input, init) {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.indexOf('/api/') === 0) {
        return Promise.resolve(new Response(
          JSON.stringify({ error: 'Облако не настроено: нужны Project URL и anon key в config.js' }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        ));
      }
      return orig(input, init);
    };
    return;
  }

  var sb = window.supabase.createClient(cfg.url, cfg.key, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });
  window.__volnaCloud = sb;

  var PALETTE = ['#e17076', '#7bc862', '#e5ca77', '#65aadd', '#a695e7',
                 '#ee7aae', '#6ec9cb', '#faa774', '#97b3d6', '#c99e6b'];
  var MSG = '*';

  async function withAuthors(rows, single) {
    var list = single ? [rows] : (rows || []);
    if (!list.length) return rows;
    var ids = [];
    list.forEach(function (r) {
      if (r && r.user_id && ids.indexOf(r.user_id) === -1) ids.push(r.user_id);
    });
    if (!ids.length) return rows;
    var res = await sb.from('profiles').select('id,display_name,color,badges').in('id', ids);
    var map = {};
    (res.data || []).forEach(function (p) { map[p.id] = p; });
    list.forEach(function (r) { if (r) r.profiles = map[r.user_id] || null; });
    return rows;
  }

  var meCache = null;
  var peerCache = {};
  var syncCalls = 0;

  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  var DAILY_REWARDS = [50, 75, 100, 150, 200, 300, 500];
  function isVipProfile(p) {
    return !!(p && p.premium && (!p.premium_until || Date.parse(p.premium_until) > Date.now()));
  }
  function dailyBonusInfo(p) {
    var vip = isVipProfile(p);
    var last = p && p.last_bonus ? Date.parse(p.last_bonus) : 0;
    var gap = last ? Date.now() - last : 1e15;
    var streak = Number((p && p.bonus_streak) || 0);
    if (streak > 7) streak = streak % 7 || 7;
    var claimStreak = (last && gap < 44 * 3600000) ? (streak % 7) + 1 : 1;
    var available = vip && (!last || gap > 20 * 3600000);
    return {
      available: available,
      vip: vip,
      streak: available ? claimStreak : (streak || 1),
      nextStreak: claimStreak,
      amount: DAILY_REWARDS[claimStreak - 1] || 50
    };
  }

  function fail(message) {
    var e = new Error(message || 'Ошибка');
    e.status = 400;
    throw e;
  }

  function failCode(message, code, status) {
    var e = new Error(message || 'Ошибка');
    e.status = status || 403;
    e.code = code || '';
    throw e;
  }

  async function signOutLocal() {
    try { await sb.auth.signOut(); } catch (e) {}
    meCache = null;
    peerCache = {};
    peerTs = {};
    extrasCache = {};
    extrasTs = {};
    syncCalls = 0;
    teardownRealtime();
  }

  async function refreshAccess(me) {
    if (!me || !me.id) return;
    try {
      var r = await sb.from('profiles').select('banned,beta,beta_pending').eq('id', me.id).maybeSingle();
      if (r.data) {
        me.banned = !!r.data.banned;
        me.beta = !!r.data.beta;
        me.beta_pending = !!(r.data.beta_pending && !r.data.beta);
      }
    } catch (e) {}
  }

  async function betaRequestStatus(uid) {
    try {
      var r = await sb.from('beta_requests')
        .select('status')
        .eq('user_id', uid)
        .order('id', { ascending: false })
        .limit(1);
      if (r.data && r.data[0] && r.data[0].status) return r.data[0].status;
    } catch (e) {}
    return 'new';
  }

  var ERR_RU = {
    E_NO_ACCESS: 'Нет доступа к чату',
    E_HOURS_RANGE: 'Срок: от 0 до 720 часов',
    E_OWNER_ONLY: 'Настраивать может только владелец или админ чата',
    E_QUESTION_LEN: 'Вопрос: от 1 до 300 символов',
    E_NEED_TWO_OPTIONS: 'Нужно минимум два варианта',
    E_MAX_OPTIONS: 'Не больше 10 вариантов',
    E_POLL_NOT_FOUND: 'Опрос не найден',
    E_OPTION_NOT_FOUND: 'Вариант не найден',
    E_NO_USER: 'Пользователь не найден',
    E_PRICE_RANGE: 'Цена: от 1 до 1 000 000 монет',
    E_NOT_OWNER: 'Это не ваш подарок',
    E_ALREADY_LISTED: 'Подарок уже выставлен на продажу',
    E_NOT_LISTING: 'Лот уже продан или снят',
    E_SELF_BUY: 'Нельзя купить свой лот',
    E_NO_MONEY: 'Недостаточно монет',
    E_NO_GIFT: 'Подарок не найден',
    E_VIP_ONLY: 'Доступно только для VIP',
    E_VIP_BONUS: 'Ежедневный бонус доступен только VIP',
    E_SELF_GIFT: 'Нельзя подарить самому себе',
    E_NO_ITEM: 'Товар не найден',
    E_OWNED: 'Уже куплено',
    E_ALREADY_CLAIMED: 'Бонус дня уже получен',
    E_TITLE_LEN: 'Название: от 1 до 40 символов',
    E_TOO_MANY_PACKS: 'Слишком много паков',
    E_NOT_OWNER_PACK: 'Это не ваш пак',
    E_NO_URL: 'Нет ссылки на стикер',
    E_PACK_FULL: 'В паке уже 40 стикеров',
    E_ALREADY: 'Заявка уже отправлена',
    E_NOT_UPGRADE: 'Улучшить можно только на более дорогой подарок или рамку',
    E_FRAME_NS: 'Рамки нельзя купить: их получают за улучшение подарков или покупают на рынке',
    E_REQUEST_ONLY: 'Чат приватный — подайте заявку на вступление',
    E_NOT_CHAT: 'Это не группа и не канал',
    E_CHAT_TAKEN: 'Этот адрес уже занят',
    E_CHATNAME: 'Адрес: 3–24 символа, латиница, цифры и _',
    E_NOT_OWNED: 'У вас нет этого предмета',
    E_VIP_COVER: 'Такой фон профиля доступен только VIP',
    E_BAD_COVER: 'Неизвестный фон профиля',
    E_CHAT_REQ: 'Заявка уже отправлена',
    E_NO_STYLE: 'Такого стиля подарка нет',
    E_MAX_STYLE: 'У подарка уже максимальный стиль — улучшать дальше некуда',
    E_STYLE_MARKET: 'Этот стиль нельзя купить напрямую — получите его на колесе стилей или купите на рынке',
    E_SOLD_OUT: 'Лимитированный тираж этого подарка закончился'
  };

  function giftStock(x) {
    var total = x && x.stock_total ? Number(x.stock_total) : null;
    var used = Number((x && x.stock_used) || 0);
    return {
      stock_total: total,
      stock_used: used,
      stock_left: total ? Math.max(0, total - used) : null,
      sold_out: !!(total && used >= total)
    };
  }

  function ruErr(msg) {
    var s = String(msg || '');
    if (Object.prototype.hasOwnProperty.call(ERR_RU, s)) return ERR_RU[s];
    for (var k in ERR_RU) {
      if (s.indexOf(k) >= 0) return ERR_RU[k];
    }
    return s;
  }

  function colorFor(username) {
    var h = 0;
    for (var i = 0; i < username.length; i++) h = (h * 31 + username.charCodeAt(i)) % 100000;
    return PALETTE[h % PALETTE.length];
  }

  function nowAge(ts) {
    if (!ts) return null;
    var d = Date.parse(ts);
    return isNaN(d) ? null : d;
  }

  function presenceOf(p) {
    if (!p) return { online: false, last_seen: null, hide_online: false };
    var hide = !!p.hide_online;
    var last = nowAge(p.last_seen);
    return {
      hide_online: hide,
      last_seen: hide ? null : last,
      online: !hide && !!last && (Date.now() - last) < 90000
    };
  }

  function selfJson(p) {
    var u = userJson(p);
    if (!u) return u;
    u.email = p.email || '';
    u.twofa = !!p.twofa;
    u.premium = !!p.premium && (!p.premium_until || Date.parse(p.premium_until) > Date.now());
    u.premium_until = p.premium_until || null;
    u.coins = Number(p.coins || 0);
    u.frame = p.frame || '';
    u.beta = !!p.beta;
    u.beta_pending = !!(p.beta_pending && !p.beta);
    u.banned = !!p.banned;
    u.push_enabled = p.push_enabled !== false;
    return u;
  }

  function maskEmail(email) {
    var parts = String(email || '').split('@');
    if (parts.length < 2) return 'почту';
    var n = parts[0];
    return (n.length > 2 ? n.slice(0, 2) : n.slice(0, 1)) + '***@' + parts[1];
  }

  function callFn(name, body) {
    return sb.auth.getSession().then(function (s) {
      var tok = s && s.data && s.data.session ? s.data.session.access_token : '';
      return fetch(cfg.url + '/functions/v1/' + name, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: cfg.key,
          Authorization: 'Bearer ' + tok
        },
        body: JSON.stringify(body || {})
      });
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        return { ok: r.ok, data: d };
      });
    }).catch(function () {
      return { ok: false, data: {} };
    });
  }

  function userJson(p) {
    if (!p) return null;
    var pr = presenceOf(p);
    return {
      id: p.id,
      username: p.username,
      name: p.display_name,
      color: p.color,
      bio: p.bio || '',
      avatar: p.avatar || '',
      avatar_url: p.avatar_url || '',
      avatar_video: p.avatar_video || '',
      badges: p.badges || '',
      music_url: p.music_url || '',
      music_title: p.music_title || '',
      status: p.status || '',
      online: pr.online,
      last_seen: pr.last_seen,
      hide_online: pr.hide_online,
      premium: !!p.premium && (!p.premium_until || Date.parse(p.premium_until) > Date.now()),
      premium_until: p.premium_until || null,
      frame: p.frame || '',
      cover: p.cover || 'brand',
      accent: p.accent || '#3f7bff',
      city: p.city || '',
      city_lat: p.city_lat == null ? null : Number(p.city_lat),
      city_lon: p.city_lon == null ? null : Number(p.city_lon),
      birthday: p.birthday || '',
      website: p.website || '',
      beta: !!p.beta
    };
  }

  function msgJson(m) {
    var p = m.profiles || {};
    return {
      id: m.id,
      chat_id: m.chat_id,
      user_id: m.user_id,
      author: p.display_name || m.author || '',
      author_badges: p.badges || '',
      color: p.color || '#9db2c5',
      kind: m.kind,
      text: m.text,
      media: m.media_url || null,
      duration: m.duration,
      ts: Date.parse(m.created_at),
      edited: !!m.edited_at,
      deleted: !!m.deleted,
      forwarded: m.forwarded_from || null,
      reply_to_id: m.reply_id || null,
      reactions: []
    };
  }

  async function attachReactions(list, meId) {
    if (!list || !list.length) return list;
    var ids = list.map(function (m) { return m.id; });
    var res = await sb.from('message_reactions')
      .select('message_id,user_id,emoji')
      .in('message_id', ids);
    if (res.error) return list;
    var by = {};
    (res.data || []).forEach(function (x) {
      by[x.message_id] = by[x.message_id] || {};
      var e = by[x.message_id][x.emoji] || { emoji: x.emoji, count: 0, me: false };
      e.count++;
      if (x.user_id === meId) e.me = true;
      by[x.message_id][x.emoji] = e;
    });
    list.forEach(function (m) {
      var map = by[m.id] || {};
      m.reactions = Object.keys(map).map(function (k) { return map[k]; });
    });
    return list;
  }

  function rowChat(r) {
    return {
      id: r.chat_id,
      type: r.ctype,
      title: (r.ctype === 'group' || r.ctype === 'channel') ? (r.title || (r.ctype === 'channel' ? 'Канал' : 'Группа')) : '',
      about: r.about || '',
      role: r.role || 'member',
      avatar: r.avatar || '',
      avatar_url: r.avatar_url || '',
      peer_badges: r.peer_badges || '',
      color: r.color,
      peer_id: r.peer_id,
      peer_username: r.peer_username,
      members: r.member_count,
      unread: r.unread,
      last: r.last_id ? {
        id: r.last_id,
        chat_id: r.chat_id,
        user_id: r.last_user_id,
        author: r.last_author,
        kind: r.last_kind,
        text: r.last_text,
        media: r.last_media,
        duration: r.last_duration,
        ts: Date.parse(r.last_ts)
      } : null,
      peer_last_read: r.peer_last_read,
      typing: r.typing_names || [],
      is_private: !!r.is_private,
      is_official: !!r.is_official
    };
  }

  // имя собеседника в личном чате приходит только из профилей участников
  var peerTs = {};

  async function decorateDm(chats) {
    var nowTs = Date.now();
    var need = chats.filter(function (c) {
      if (c.type !== 'dm') return false;
      if (!peerCache[c.id]) return true;
      // профиль собеседника (имя, аватарка) обновляем раз в минуту
      return (nowTs - (peerTs[c.id] || 0)) > 60000;
    }).map(function (c) { return c.id; });

    if (need.length) {
      if (!meCache || !meCache.id) {
        var s = await sb.auth.getSession();
        var uid = s.data.session && s.data.session.user && s.data.session.user.id;
        if (!uid) return chats;
        meCache = { id: uid };
      }
      var myId = meCache.id;
      var res = await sb.from('chat_members')
        .select('chat_id, profiles(*)')
        .in('chat_id', need);
      if (!res.error) {
        (res.data || []).forEach(function (row) {
          var p = row.profiles;
          if (!p || p.id === myId) return;
          peerCache[row.chat_id] = p;
          peerTs[row.chat_id] = nowTs;
        });
      }
    }

    // свежие статусы: «в сети»/призрак меняются, поэтому обновляем их каждый раз
    var dmPeers = chats.filter(function (c) { return c.type === 'dm' && c.peer_id; });
    var peerIds = [];
    dmPeers.forEach(function (c) {
      if (peerIds.indexOf(c.peer_id) === -1) peerIds.push(c.peer_id);
    });
    if (peerIds.length) {
      var pres = await sb.from('profiles').select('id,last_seen,hide_online').in('id', peerIds);
      if (!pres.error) {
        (pres.data || []).forEach(function (pr) {
          var cw = dmPeers.find(function (c) { return c.peer_id === pr.id; });
          if (cw && peerCache[cw.id]) {
            peerCache[cw.id].last_seen = pr.last_seen;
            peerCache[cw.id].hide_online = pr.hide_online;
          }
        });
      }
    }

    // добираем аватарку-медиа и описание из резервного JSON (кэшируется)
    var pKeys = Object.keys(peerCache);
    for (var pi = 0; pi < pKeys.length; pi++) {
      peerCache[pKeys[pi]] = await enrich(peerCache[pKeys[pi]]);
    }

    chats.forEach(function (c) {
      if (c.type !== 'dm') return;
      var p = peerCache[c.id];
      if (p) {
        c.title = p.display_name;
        c.color = p.color;
        c.peer_id = p.id;
        c.peer_username = p.username;
        c.avatar = p.avatar || '';
        c.avatar_url = p.avatar_url || '';
        c.bio = p.bio || '';
        c.peer_status = p.status || '';
        c.peer_city = p.city || '';
        c.peer_city_lat = p.city_lat == null ? null : Number(p.city_lat);
        c.peer_city_lon = p.city_lon == null ? null : Number(p.city_lon);
        c.peer_birthday = p.birthday || '';
        c.peer_website = p.website || '';
        var ppr = presenceOf(p);
        c.peer_online = ppr.online;
        c.peer_last_seen = ppr.last_seen;
        c.peer_hide_online = ppr.hide_online;
      } else {
        c.title = c.title || 'Чат';
      }
    });
    return chats;
  }

  async function loadChats() {
    var res = await sb.rpc('api_chats');
    if (res.error) fail(res.error.message);
    var chats = (res.data || []).map(rowChat);
    var ids = chats.filter(function (c) { return c.type !== 'dm'; }).map(function (c) { return c.id; });
    if (ids.length) {
      try {
        var ur = await sb.from('chats').select('id,username,is_private,is_official,verified').in('id', ids);
        if (!ur.error && ur.data) {
          var byId = {};
          ur.data.forEach(function (x) { byId[x.id] = x; });
          chats.forEach(function (c) {
            var x = byId[c.id];
            if (x) {
              c.username = x.username || '';
              c.is_private = x.is_private !== false;
              c.is_official = !!x.is_official || !!c.is_official;
              c.verified = !!x.verified;
            }
          });
        }
      } catch (e) {}
    }
    return decorateDm(chats);
  }

  async function ensureMe() {
    if (meCache) return meCache;
    var s = await sb.auth.getSession();
    var user = s.data.session && s.data.session.user;
    if (!user) return null;
    var p = await sb.from('profiles').select('*').eq('id', user.id).maybeSingle();
    if (p.error) fail(p.error.message);
    if (!p.data) return null;
    meCache = p.data;
    return meCache;
  }

  // Если в таблице ещё нет колонок bio/avatar, храним их JSON-файлом в Storage.
  var extrasCache = {};

  function hasProfileColumns(p) {
    return !!p && Object.prototype.hasOwnProperty.call(p, 'bio');
  }

  async function storageExtras(uid) {
    try {
      var list = await sb.storage.from('media').list('profiles/' + uid, { limit: 50 });
      if (list.error || !list.data || !list.data.length) return {};
      // имена файлов — это отметки времени, сортируем сами: свежий сверху
      var files = list.data.slice().sort(function (a, b) {
        return a.name < b.name ? 1 : (a.name > b.name ? -1 : 0);
      });
      var latest = files[0];
      var pub = sb.storage.from('media').getPublicUrl('profiles/' + uid + '/' + latest.name);
      var res = await fetch(pub.data.publicUrl, { cache: 'no-store' });
      if (!res.ok) return {};
      var j = await res.json();
      var out = { bio: j.bio || '', avatar: j.avatar || '', avatar_url: j.avatar_url || '' };
      if (j.city) out.city = String(j.city).slice(0, 80);
      if (j.city_lat != null && j.city_lat !== '' && isFinite(Number(j.city_lat))) out.city_lat = Number(j.city_lat);
      if (j.city_lon != null && j.city_lon !== '' && isFinite(Number(j.city_lon))) out.city_lon = Number(j.city_lon);
      if (j.birthday) out.birthday = String(j.birthday).slice(0, 10);
      if (j.website) out.website = String(j.website).slice(0, 160);
      return out;
    } catch (e) {
      return {};
    }
  }

  async function saveExtras(uid, data) {
    var path = 'profiles/' + uid + '/' + Date.now() + '.json';
    var blob = new Blob([JSON.stringify(data || {})], { type: 'application/json' });
    var up = await sb.storage.from('media').upload(path, blob, {
      contentType: 'application/json',
      upsert: false
    });
    return !up.error;
  }

  var extrasTs = {};

  async function enrich(p) {
    if (!p) return p;
    var nowEx = Date.now();
    if (!extrasCache[p.id] || (nowEx - (extrasTs[p.id] || 0)) > 60000) {
      extrasCache[p.id] = await storageExtras(p.id);
      extrasTs[p.id] = nowEx;
    }
    var ex = extrasCache[p.id] || {};
    var out = Object.assign({}, p);
    if (out.bio == null && ex.bio) out.bio = ex.bio;
    if (out.avatar == null && ex.avatar) out.avatar = ex.avatar;
    if (!out.avatar_url && ex.avatar_url) out.avatar_url = ex.avatar_url;
    if (out.city == null) out.city = ex.city || '';
    if (out.city_lat == null) out.city_lat = ex.city_lat == null ? null : Number(ex.city_lat);
    if (out.city_lon == null) out.city_lon = ex.city_lon == null ? null : Number(ex.city_lon);
    if (out.birthday == null) out.birthday = ex.birthday || '';
    if (out.website == null) out.website = ex.website || '';
    return out;
  }

  var hbTimer = null;
  async function heartbeatTick() {
    try {
      if (!meCache || meCache.hide_online) return;
      var user = await sb.auth.getUser().catch(function () { return null; });
      if (!user || !user.data || !user.data.user) return;
      await sb.rpc('touch_presence');
    } catch (e) {}
  }
  function startHeartbeat() {
    if (hbTimer) clearInterval(hbTimer);
    heartbeatTick();
    hbTimer = setInterval(heartbeatTick, 30000);
  }


  // ---- мгновенная доставка: Supabase Realtime + запасной опрос ----
  var rtChannel = null;
  var rtWake = null;

  function wakeSync(msgs) {
    var fn = rtWake;
    rtWake = null;
    if (fn) fn(msgs || []);
  }

  async function setupRealtime() {
    try {
      if (rtChannel) { rtChannel.unsubscribe(); rtChannel = null; }
      var s = await sb.auth.getSession();
      var uid = s && s.data && s.data.session && s.data.session.user && s.data.session.user.id;
      if (!uid) return;
      var chan = sb.channel('rt-msgs-' + uid, { config: { broadcast: { self: false }, presence: { key: uid } } });
      chan.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, function (payload) {
        var m = payload && payload.new;
        if (!m || m.user_id === uid) return;
        wakeSync([{ _rt: true, id: m.id }]);
      }).subscribe();
      rtChannel = chan;
    } catch (e) {}
  }

  function teardownRealtime() {
    if (rtChannel) { try { rtChannel.unsubscribe(); } catch (e) {} rtChannel = null; }
    wakeSync([]);
  }

  async function chatJsonById(cid) {
    var chats = await loadChats();
    var chat = chats.find(function (c) { return c.id === cid; }) || null;
    if (!chat) return null;
    chat = Object.assign({}, chat);
    chat.pinned = null;
    try {
      var pr = await sb.from('chats').select('pinned_id,ttl_hours,username,is_private,is_official,verified').eq('id', cid).maybeSingle();
      chat.ttl_hours = pr.data && pr.data.ttl_hours ? Number(pr.data.ttl_hours) : 0;
      chat.username = (pr.data && pr.data.username) || chat.username || '';
      chat.is_private = pr.data ? pr.data.is_private !== false : chat.is_private;
      chat.is_official = !!(pr.data && pr.data.is_official) || !!chat.is_official;
      chat.verified = !!(pr.data && pr.data.verified) || !!chat.verified;
      var pid = pr.data && pr.data.pinned_id;
      if (pid) {
        var pm = await sb.from('messages').select(MSG).eq('id', pid).maybeSingle();
        if (pm.data && !pm.data.deleted) {
          await withAuthors(pm.data, true);
          chat.pinned = msgJson(pm.data);
        }
      }
    } catch (e) {}
    return chat;
  }

  async function apiPin(body) {
    var res = await sb.rpc('set_pinned', {
      cid: body.chat_id,
      mid: Number(body.message_id || 0)
    });
    if (res.error) fail(res.error.message);
    var chat = await chatJsonById(body.chat_id);
    return { chat: chat };
  }

  async function apiMyChannel() {
    var res = await sb.rpc('my_channel');
    if (res.error) fail(res.error.message);
    if (!res.data) return { channel: null };
    var ch = await channelInfo(res.data);
    return { channel: ch };
  }

  async function channelInfo(cid) {
    if (!cid) return null;
    var c = await sb.from('chats').select('id,title,about').eq('id', cid).maybeSingle();
    if (c.error || !c.data) return null;
    var mem = await sb.from('chat_members').select('user_id').eq('chat_id', cid);
    var joined = (mem.data || []).some(function (m) {
      return m.user_id === (meCache && meCache.id);
    });
    return {
      id: c.data.id,
      title: c.data.title || 'Канал',
      about: c.data.about || '',
      members: (mem.data || []).length,
      joined: joined
    };
  }

  async function apiUserChannel(q) {
    var uid = q.get('user_id');
    if (!uid) return { channel: null };
    var res = await sb.rpc('user_channel', { uid: uid });
    if (res.error) fail(res.error.message);
    var row = res.data && res.data[0];
    if (!row) return { channel: null };
    var ver = false;
    try {
      var cv = await sb.from('chats').select('verified').eq('id', row.id).maybeSingle();
      ver = !!(cv.data && cv.data.verified);
    } catch (e) {}
    return {
      channel: {
        id: row.id,
        title: row.title || 'Канал',
        about: row.about || '',
        members: row.members,
        joined: row.joined,
        verified: ver
      }
    };
  }

  async function apiProfileMusic(file, me) {
    if (!file) fail('Пустой файл');
    var type = String(file.type || '').split(';')[0];
    if (type.indexOf('audio/') !== 0) fail('Нужен аудиофайл');
    var EXTS = { 'audio/mpeg': '.mp3', 'audio/mp4': '.m4a', 'audio/ogg': '.ogg',
      'audio/webm': '.webm', 'audio/wav': '.wav', 'audio/x-wav': '.wav',
      'audio/aac': '.aac', 'audio/flac': '.flac' };
    var ext = EXTS[type] || '.mp3';
    var path = 'music/' + me.id + '/' + Date.now() + ext;
    var up = await sb.storage.from('media').upload(path, file, { contentType: type, upsert: false });
    if (up.error) fail('Не удалось загрузить трек: ' + up.error.message);
    var url = sb.storage.from('media').getPublicUrl(path).data.publicUrl;
    var title = String(file.name || 'Трек').slice(0, 80);
    var upd = await sb.from('profiles')
      .update({ music_url: url, music_title: title })
      .eq('id', me.id)
      .select('*')
      .maybeSingle();
    if (upd.error) fail(upd.error.message);
    meCache = upd.data || meCache;
    return { user: selfJson(await enrich(meCache)) };
  }

  async function apiProfileMusicRemove(me) {
    var upd = await sb.from('profiles')
      .update({ music_url: null, music_title: null })
      .eq('id', me.id)
      .select('*')
      .maybeSingle();
    if (upd.error) fail(upd.error.message);
    meCache = upd.data || meCache;
    return { user: selfJson(await enrich(meCache)) };
  }

  async function insertAndReturn(cid, row) {
    var ins = await sb.from('messages').insert(row).select(MSG).single();
    if (ins.error) fail(ins.error.message);
    await withAuthors(ins.data, true);
    Promise.resolve(sb.from('reads').upsert(
      { chat_id: cid, user_id: row.user_id, last_id: ins.data.id },
      { onConflict: 'chat_id,user_id' }
    )).catch(function () {});
    return msgJson(ins.data);
  }

  // ---------------- API ----------------

  async function apiMe() {
    var p = await ensureMe();
    if (!p) return { user: null };
    await refreshAccess(p);
    if (p.banned) {
      await signOutLocal();
      return { user: null, banned: true };
    }
    if (p.beta_pending && !p.beta) {
      var st = await betaRequestStatus(p.id);
      await signOutLocal();
      return { user: null, pending: true, requestStatus: st };
    }
    startHeartbeat();
    setupRealtime();
    return { user: selfJson(await enrich(p)) };
  }

  async function apiRegister(body) {
    var username = String(body.username || '').trim().toLowerCase();
    var name = String(body.name || '').trim();
    var password = String(body.password || '');
    if (!/^[a-z0-9_]{3,20}$/.test(username)) fail('Логин: 3–20 символов, латиница, цифры и _');
    if (!name || name.length > 40) fail('Имя: от 1 до 40 символов');
    if (password.length < 6) fail('Пароль — не короче 6 символов');

    var taken = await sb.from('profiles').select('id').eq('username', username).maybeSingle();
    if (taken.data) fail('Такой логин уже занят');

    var up = await sb.auth.signUp({
      email: username + '@volna.app',
      password: password,
      options: { data: { username: username, name: name } }
    });
    if (up.error) {
      var msg = up.error.message || '';
      if (/signups? (are )?disabled/i.test(msg)) {
        fail('В Supabase выключен вход по email: Authentication → Sign In / Providers → Email → Enable Email provider');
      }
      if (/already/i.test(msg)) fail('Такой логин уже занят');
      fail(msg);
    }
    if (!up.data.session) {
      var ids = up.data.user && up.data.user.identities;
      if (Array.isArray(ids) && !ids.length) fail('Такой логин уже занят');
      fail('В проекте Supabase включено подтверждение email — отключите его в Authentication → Providers → Email');
    }

    var ins = await sb.from('profiles').insert({
      id: up.data.user.id,
      username: username,
      display_name: name,
      color: colorFor(username),
      beta: false,
      beta_pending: true
    }).select('*').single();
    if (ins.error) {
      await sb.auth.signOut();
      fail(ins.error.code === '23505' ? 'Такой логин уже занят' : ins.error.message);
    }
    // Новые аккаунты попадают на бету: заявка уже создана триггером в базе,
    // сессию закрываем и в мессенджер не пускаем до одобрения.
    await signOutLocal();
    return { pending: true, beta: true, requestStatus: 'new' };
  }

  async function apiLogin(body) {
    var username = String(body.username || '').trim().toLowerCase();
    var password = String(body.password || '');
    var res = await sb.auth.signInWithPassword({ email: username + '@volna.app', password: password });
    if (res.error) fail('Неверный логин или пароль');

    meCache = null;
    peerCache = {};
    syncCalls = 0;
    var p = await ensureMe();
    if (!p) {
      await signOutLocal();
      fail('Аккаунт без профиля — зарегистрируйтесь заново');
    }
    if (p.banned) {
      await signOutLocal();
      failCode('Аккаунт забанен администрацией', 'BANNED', 403);
    }
    if (p.beta_pending && !p.beta) {
      var bst = await betaRequestStatus(p.id);
      await signOutLocal();
      return { pending: true, beta: true, requestStatus: bst };
    }
    startHeartbeat();
    setupRealtime();
    var full = await enrich(p);
    if (full.twofa && full.email) {
      var sent = await callFn('send-otp', {});
      return {
        twofa: true,
        cloud: true,
        email: maskEmail(full.email),
        sent: !!(sent && sent.ok && sent.data && sent.data.sent)
      };
    }
    return { user: selfJson(full) };
  }

  async function apiUser(q) {
    var id = q.get('id');
    if (!id) fail('Не указан пользователь');
    var r = await sb.from('profiles').select('*').eq('id', id).maybeSingle();
    if (r.error) fail(r.error.message);
    if (!r.data) fail('Профиль не найден');
    return { user: userJson(await enrich(r.data)) };
  }

  async function apiUsers(q) {
    var s = (q.get('q') || '').trim().toLowerCase().replace(/^@+/, '').replace(/[%,()*]/g, '');
    if (s.length < 1) return { users: [] };
    var query = sb.from('profiles').select('*').limit(30)
      .or('username.ilike.*' + s + '*,display_name.ilike.*' + s + '*');
    var res = await query;
    if (res.error) fail(res.error.message);
    var me = await ensureMe();
    return {
      users: (res.data || [])
        .filter(function (u) { return !me || u.id !== me.id; })
        .map(function (u) {
          return {
            id: u.id, username: u.username, name: u.display_name,
            color: u.color, bio: u.bio || '', avatar: u.avatar || ''
          };
        })
    };
  }

  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  async function apiDm(body) {
    var other = String(body.user_id || '');
    if (!UUID_RE.test(other)) fail('Не указан собеседник');
    var res = await sb.rpc('create_dm', { other: other });
    if (res.error) fail(res.error.message);
    return { chat_id: res.data };
  }

  async function apiGroup(body) {
    var username = String(body.username || '').trim() || null;
    if (body.type === 'channel') {
      var ch = await sb.rpc('create_channel', {
        ctitle: body.title || 'Канал',
        cabout: body.about || '',
        cprivate: true,
        cusername: username
      });
      if (ch.error) fail(ruErr(ch.error.message));
      chatsCache = null;
      return { chat_id: ch.data, private: true };
    }
    var members = (body.members || []).map(String).filter(function (m) { return UUID_RE.test(m); });
    var res = await sb.rpc('create_group', {
      gtitle: body.title || 'Группа',
      members: members,
      gprivate: true,
      gusername: username
    });
    if (res.error) fail(ruErr(res.error.message));
    chatsCache = null;
    return { chat_id: res.data, private: true };
  }

  async function apiResolve(q) {
    var term = String(q.get('q') || '').trim();
    if (!term) return { result: null };
    var res = await sb.rpc('resolve_ref', { p_ref: term });
    if (res.error) fail(res.error.message);
    return { result: res.data || null };
  }

  async function apiChatRequest(body) {
    var res = await sb.rpc('request_join', { p_chat: body.chat_id });
    if (res.error) fail(ruErr(res.error.message));
    return { status: res.data || 'pending' };
  }

  async function apiChatRequests(q) {
    var cid = q.get('chat_id');
    if (!cid) fail('Не указан чат');
    var res = await sb.rpc('chat_join_requests_list', { cid: cid });
    if (res.error) fail(ruErr(res.error.message));
    return { requests: (res.data || []).map(function (r) {
      return {
        id: r.id, user_id: r.user_id, username: r.username, name: r.display_name,
        color: r.color, avatar: r.avatar || '', ts: r.created_at ? Date.parse(r.created_at) : null
      };
    }) };
  }

  async function apiChatRequestDecide(body) {
    var res = await sb.rpc('decide_join_request', {
      p_request: Number(body.request_id) || 0,
      p_approve: !!body.approve
    });
    if (res.error) fail(ruErr(res.error.message));
    return { ok: true };
  }

  async function ensureCanPost(chatId, me) {
    var ch = await sb.from('chats').select('type').eq('id', chatId).maybeSingle();
    if (!ch.data || ch.data.type !== 'channel') return;
    var mr = await sb.from('chat_members').select('role')
      .eq('chat_id', chatId).eq('user_id', me.id).maybeSingle();
    var role = mr.data && mr.data.role;
    if (role !== 'owner' && role !== 'admin') fail('В канале пишут только администраторы');
  }

  async function apiSearch(q) {
    var term = String(q.get('q') || '').trim();
    if (term.length < 2) return { chats: [], messages: [] };
    var low = term.toLowerCase();
    var all = await loadChats();
    var chats = all.filter(function (c) {
      return (c.title || '').toLowerCase().indexOf(low) >= 0;
    }).slice(0, 10);
    var onlyChat = q.get('chat_id');
    var mq = sb.from('messages').select('*')
      .ilike('text', '%' + term + '%')
      .order('id', { ascending: false })
      .limit(onlyChat ? 50 : 30);
    if (onlyChat) mq = mq.eq('chat_id', onlyChat);
    var res = await mq;
    if (res.error) fail(res.error.message);
    await withAuthors(res.data || []);
    var titleById = {};
    all.forEach(function (c) { titleById[c.id] = c.title || 'Чат'; });
    var messages = (res.data || []).filter(function (m) { return !m.deleted; }).map(function (m) {
      var p = m.profiles || {};
      return {
        id: m.id,
        chat_id: m.chat_id,
        chat_title: titleById[m.chat_id] || 'Чат',
        author: p.display_name || '',
        color: p.color || '#5288c1',
        text: m.text || '',
        ts: Date.parse(m.created_at)
      };
    });
    return { chats: chats, messages: messages };
  }

  async function apiMediaSearch(q) {
    var term = String(q.get('q') || '').trim();
    var mq = sb.from('messages')
      .select('id,chat_id,user_id,kind,text,media_url,created_at')
      .eq('deleted', false)
      .not('media_url', 'is', null)
      .in('kind', ['photo', 'video', 'video_note', 'voice', 'file'])
      .order('id', { ascending: false })
      .limit(60);
    if (term) mq = mq.ilike('text', '%' + term + '%');
    var res = await mq;
    if (res.error) fail(res.error.message);
    var rows = res.data || [];
    await withAuthors(rows);
    var all = await loadChats();
    var titleById = {};
    all.forEach(function (c) { titleById[c.id] = c.title || 'Чат'; });
    return { media: rows.map(function (m) {
      var p = m.profiles || {};
      return {
        id: m.id,
        chat_id: m.chat_id,
        chat_title: titleById[m.chat_id] || 'Чат',
        author: p.display_name || '',
        color: p.color || '#5288c1',
        kind: m.kind,
        media: m.media_url,
        text: m.text || '',
        ts: Date.parse(m.created_at)
      };
    }) };
  }

  async function apiChannels(q) {
    var res = await sb.rpc('channel_list', { q: q.get('q') || '' });
    if (res.error) fail(res.error.message);
    var chats = await loadChats();
    var mine = {};
    chats.forEach(function (c) { if (c.type === 'channel') mine[c.id] = true; });
    var chIds = (res.data || []).map(function (c) { return c.id; });
    var verifiedById = {};
    if (chIds.length) {
      try {
        var cv = await sb.from('chats').select('id,verified').in('id', chIds);
        (cv.data || []).forEach(function (x) { verifiedById[x.id] = !!x.verified; });
      } catch (e) {}
    }
    return { channels: (res.data || []).map(function (c) {
      return {
        id: c.id,
        title: c.title || 'Канал',
        about: c.about || '',
        members: c.members,
        joined: c.joined || !!mine[c.id],
        private: !!c.is_private,
        official: !!c.is_official,
        verified: !!verifiedById[c.id]
      };
    }) };
  }

  async function apiChannelPreview(q) {
    var cid = q.get('chat_id');
    if (!cid) fail('Не указан канал');
    var res = await sb.rpc('channel_preview', { cid: cid });
    if (res.error) fail(res.error.message);
    var row = res.data && res.data[0];
    if (!row) fail('Канал не найден');
    var ver = false;
    try {
      var cv = await sb.from('chats').select('verified').eq('id', row.id).maybeSingle();
      ver = !!(cv.data && cv.data.verified);
    } catch (e) {}
    return {
      preview: {
        id: row.id,
        title: row.title || 'Канал',
        about: row.about || '',
        members: row.members,
        private: !!row.is_private,
        joined: !!row.joined,
        official: !!row.is_official,
        verified: ver || !!row.verified,
        owner_name: row.owner_name || '',
        owner_id: row.owner_id || null
      }
    };
  }

  async function apiJoin(body) {
    var res = await sb.rpc('request_join', { p_chat: body.chat_id });
    if (res.error) fail(ruErr(res.error.message));
    chatsCache = null;
    return { chat_id: body.chat_id, status: res.data || 'pending' };
  }

  async function apiUserStats(q) {
    var uid = q.get('user_id');
    if (!uid) fail('Не указан пользователь');
    var res = await sb.rpc('user_stats', { uid: uid });
    if (res.error) fail(res.error.message);
    var row = res.data && res.data[0];
    if (!row) fail('Пользователь не найден');
    return { stats: {
      messages: row.messages,
      media: row.media,
      chats: row.chats,
      days: row.days,
      created: row.created ? Date.parse(row.created) : null
    } };
  }

  async function apiChatMedia(q, me) {
    var cid = q.get('chat_id');
    if (!cid) fail('Не указан чат');
    var res = await sb.from('messages')
      .select('id,kind,media_url,created_at')
      .eq('chat_id', cid)
      .eq('deleted', false)
      .not('media_url', 'is', null)
      .in('kind', ['photo', 'video', 'video_note'])
      .order('id', { ascending: false })
      .limit(120);
    if (res.error) fail(res.error.message);
    return { media: (res.data || []).map(function (m) {
      return { id: m.id, kind: m.kind, url: m.media_url, ts: Date.parse(m.created_at) };
    }) };
  }

  async function apiChatStats(q, me) {
    var cid = q.get('chat_id');
    if (!cid) fail('Не указан чат');
    var mem = await sb.from('chat_members').select('user_id').eq('chat_id', cid);
    if (mem.error) fail(mem.error.message);
    var cnt = await sb.from('messages').select('id', { count: 'exact', head: true })
      .eq('chat_id', cid).eq('deleted', false);
    var media = await sb.from('messages').select('id', { count: 'exact', head: true })
      .eq('chat_id', cid).eq('deleted', false)
      .in('kind', ['photo', 'video', 'video_note', 'voice', 'file']);
    var first = await sb.from('messages').select('created_at')
      .eq('chat_id', cid).order('id', { ascending: true }).limit(1);
    var created = null;
    if (first.data && first.data[0]) created = Date.parse(first.data[0].created_at);
    return { stats: {
      messages: cnt.count || 0,
      media: media.count || 0,
      members: (mem.data || []).length,
      created: created
    } };
  }

  async function apiChatMembers(q, me) {
    var cid = q.get('chat_id');
    var res = await sb.rpc('chat_members_list', { cid: cid });
    if (res.error) fail(res.error.message);
    var chat = await chatJsonById(cid);
    var members = (res.data || []).map(function (m) {
      return {
        id: m.id,
        username: m.username,
        name: m.display_name,
        color: m.color,
        avatar: m.avatar || '',
        avatar_url: '',
        badges: m.badges || '',
        role: m.role,
        online: false,
        last_seen: null,
        hide_online: false
      };
    });
    var ids = members.map(function (m) { return m.id; });
    if (ids.length) {
      var ps = await sb.from('profiles').select('id,status').in('id', ids);
      if (!ps.error && ps.data) {
        var smap = {};
        ps.data.forEach(function (p) { smap[p.id] = p.status || ''; });
        members.forEach(function (m) { m.status = smap[m.id] || ''; });
      }
    }
    var mine = members.filter(function (m) { return m.id === me.id; })[0];
    return {
      members: members,
      my_role: mine ? mine.role : '',
      type: chat ? chat.type : ''
    };
  }

  async function apiSetRole(body) {
    var res = await sb.rpc('set_member_role', {
      cid: body.chat_id, uid: body.user_id, newrole: body.role
    });
    if (res.error) fail(res.error.message);
    return { ok: true, role: body.role };
  }

  async function apiAddMember(body) {
    var res = await sb.rpc('add_chat_member', { cid: body.chat_id, uid: body.user_id });
    if (res.error) fail(res.error.message);
    chatsCache = null;
    return { ok: true };
  }

  async function apiChatUpdate(body) {
    var needInfo = body.title !== undefined || body.about !== undefined ||
      body.avatar !== undefined || !!body.remove_avatar;
    if (needInfo) {
      var res = await sb.rpc('update_chat_info', {
        cid: body.chat_id,
        ctitle: body.title === undefined ? null : String(body.title || ''),
        cabout: body.about === undefined ? null : String(body.about || ''),
        cavatar: body.avatar === undefined ? null : String(body.avatar || ''),
        cavatar_url: body.remove_avatar ? '' : null
      });
      if (res.error) fail(res.error.message);
    }
    if (body.ttl_hours !== undefined) {
      var ttl = await sb.rpc('set_chat_ttl', { p_chat: body.chat_id, p_hours: Number(body.ttl_hours) || 0 });
      if (ttl.error) fail(ruErr(ttl.error.message));
    }
    if (body.username !== undefined) {
      var un = await sb.rpc('set_chat_username', {
        cid: body.chat_id,
        p_username: String(body.username || '')
      });
      if (un.error) fail(ruErr(un.error.message));
    }
    chatsCache = null;
    var chat = await chatJsonById(body.chat_id);
    return { chat: chat };
  }

  async function apiChatAvatar(q, file, me) {
    var cid = q.get('chat_id');
    if (!cid) fail('Не указан чат');
    if (!file) fail('Пустой файл');
    var type = String(file.type || '').split(';')[0];
    var EXTS = {
      'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
      'video/webm': '.webm', 'video/mp4': '.mp4'
    };
    var ext = EXTS[type];
    if (!ext) fail('Нужно фото или короткое видео');
    var path = 'chats/' + cid + '/' + Date.now() + ext;
    var up = await sb.storage.from('media').upload(path, file, { contentType: type, upsert: false });
    if (up.error) fail('Не удалось загрузить: ' + up.error.message);
    var url = sb.storage.from('media').getPublicUrl(path).data.publicUrl;
    var res = await sb.rpc('update_chat_info', {
      cid: cid, ctitle: null, cabout: null, cavatar: null, cavatar_url: url
    });
    if (res.error) fail(res.error.message);
    chatsCache = null;
    var chat = await chatJsonById(cid);
    return { chat: chat };
  }

  async function apiLeaveChat(body) {
    var res = await sb.rpc('leave_channel', { cid: body.chat_id });
    if (res.error) fail(res.error.message);
    chatsCache = null;
    return { ok: true };
  }

  async function apiMessages(q, me) {
    var cid = q.get('chat_id');
    var before = q.get('before_id');
    var query = sb.from('messages').select(MSG).eq('chat_id', cid)
      .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString())
      .order('id', { ascending: false }).limit(60);
    if (before) query = query.lt('id', Number(before));
    var res = await query;
    if (res.error) fail(res.error.message);
    var chatP = chatJsonById(cid);
    await withAuthors(res.data);
    var list = (res.data || []).slice().reverse().map(msgJson);
    await attachReactions(list, me.id);
    await attachPolls(list, cid);
    return { messages: list, chat: await chatP };
  }

  async function attachPolls(list, chatId) {
    if (!list || !list.length) return list;
    var ids = list.filter(function (m) { return m.kind === 'poll'; }).map(function (m) { return m.id; });
    if (!ids.length) return list;

    var incoming = new Set(ids);
    list.forEach(function (m) {
      if (!incoming.has(m.id)) return;
      m.poll = { question: m.text || '', options: [], multiple: false, anonymous: false, total: 0, voted: false };
    });

    var res = await sb.rpc('poll_data', { p_chat: chatId, p_ids: ids });
    if (res.error) return list;
    var byMsg = {};
    (res.data || []).forEach(function (r) {
      var p = byMsg[r.message_id] || { question: r.question, multiple: r.multiple, anonymous: r.anonymous, options: [], total: 0, voted: false };
      p.options.push({ id: r.option_id, text: r.option_text, votes: r.votes, mine: r.mine });
      p.total += r.votes;
      if (r.mine) p.voted = true;
      byMsg[r.message_id] = p;
    });
    list.forEach(function (m) {
      if (byMsg[m.id]) m.poll = byMsg[m.id];
    });
    return list;
  }

  async function apiCreatePoll(body, me) {
    var text = String(body.text || '').trim();
    var opts = (body.options || []).map(function (x) { return String(x || '').trim(); }).filter(Boolean);
    if (!text) fail('Напишите вопрос');
    if (opts.length < 2) fail('Добавьте хотя бы два варианта');
    if (opts.length > 10) fail('Не больше 10 вариантов');
    await ensureCanPost(body.chat_id, me);
    var res = await sb.rpc('create_poll', {
      p_chat: body.chat_id,
      p_question: text,
      p_options: opts,
      p_multiple: !!body.multiple,
      p_anonymous: !!body.anonymous
    });
    if (res.error) fail(ruErr(res.error.message));
    var mid = Number(res.data);
    var m = await sb.from('messages').select(MSG).eq('id', mid).maybeSingle();
    if (m.error || !m.data) fail('Опрос создан, но сообщение не найдено');
    await withAuthors(m.data, true);
    var list = [msgJson(m.data)];
    await attachPolls(list, body.chat_id);
    return { message: list[0] };
  }

  async function apiPollVote(body) {
    var mid = Number(body.message_id || 0);
    var opt = Number(body.option_id || 0);
    if (!mid || !opt) fail('Не выбран вариант');
    var res = await sb.rpc('poll_vote', { p_message: mid, p_option: opt });
    if (res.error) fail(ruErr(res.error.message));
    return { ok: true };
  }

  async function apiPollState(q) {
    var cid = q.get('chat_id');
    var mid = Number(q.get('message_id') || 0);
    if (!cid || !mid) fail('Не указан опрос');
    var res = await sb.rpc('poll_data', { p_chat: cid, p_ids: [mid] });
    if (res.error) fail(res.error.message);
    var rows = res.data || [];
    if (!rows.length) fail('Опрос не найден');
    var poll = {
      question: rows[0].question,
      multiple: !!rows[0].multiple,
      anonymous: !!rows[0].anonymous,
      options: [],
      total: 0,
      voted: false
    };
    rows.forEach(function (r) {
      poll.options.push({ id: r.option_id, text: r.option_text, votes: r.votes, mine: r.mine });
      poll.total += r.votes;
      if (r.mine) poll.voted = true;
    });
    return { poll: poll };
  }

  async function apiSend(body, me) {
    var text = String(body.text || '').trim();
    if (!text) fail('Пустое сообщение');

    // проверки параллельно: антиспам, тип/ttl чата, reply — один сетевой раунд
    var since = new Date(Date.now() - 10000).toISOString();
    var replyId = Number(body.reply_to || 0) || null;
    var checks = await Promise.all([
      sb.from('messages').select('id', { count: 'exact', head: true })
        .eq('user_id', me.id).gte('created_at', since),
      sb.from('chats').select('type,ttl_hours').eq('id', body.chat_id).maybeSingle(),
      replyId ? sb.from('messages').select('chat_id,deleted').eq('id', replyId).maybeSingle() : Promise.resolve({ data: null })
    ]);
    var flood = checks[0], cht = checks[1], chk = checks[2];
    if (!flood.error && (flood.count || 0) >= 15) {
      fail('Слишком часто — подождите пару секунд');
    }
    if (!cht.data) fail('Чат не найден');
    if (cht.data.type === 'channel') {
      var mr = await sb.from('chat_members').select('role')
        .eq('chat_id', body.chat_id).eq('user_id', me.id).maybeSingle();
      var role = mr.data && mr.data.role;
      if (role !== 'owner' && role !== 'admin') fail('В канале пишут только администраторы');
    }

    // срок жизни сообщения в чате с автоудалением
    var expiresAt = null;
    var ttl = Number(cht.data.ttl_hours || 0);
    if (ttl > 0) expiresAt = new Date(Date.now() + ttl * 3600000).toISOString();

    if (replyId) {
      if (!chk.data || chk.data.chat_id !== body.chat_id || chk.data.deleted) replyId = null;
    }
    var msg = await insertAndReturn(body.chat_id, {
      chat_id: body.chat_id,
      user_id: me.id,
      kind: 'text',
      text: text,
      reply_id: replyId,
      expires_at: expiresAt
    });
    return { message: msg };
  }

  var EXT = {
    'video/webm': '.webm', 'video/mp4': '.mp4', 'video/ogg': '.ogv',
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif',
    'image/webp': '.webp', 'audio/webm': '.webm', 'audio/ogg': '.ogg'
  };

  async function apiStories(me) {
    var mine = await sb.from('chat_members').select('chat_id').eq('user_id', me.id);
    var chatIds = (mine.data || []).map(function (x) { return x.chat_id; });
    var allow = [me.id];
    if (chatIds.length) {
      var peers = await sb.from('chat_members').select('user_id').in('chat_id', chatIds);
      (peers.data || []).forEach(function (x) {
        if (x.user_id !== me.id) allow.push(x.user_id);
      });
    }
    allow = Array.from(new Set(allow));

    var nowIso = new Date().toISOString();
    var rs = await sb.from('stories').select('*')
      .eq('deleted', false)
      .gt('expires_at', nowIso)
      .in('user_id', allow)
      .order('created_at', { ascending: true });
    if (rs.error) fail(rs.error.message);
    var list = rs.data || [];
    if (!list.length) return { groups: [], now: Date.now() };

    var userIds = Array.from(new Set(list.map(function (s) { return s.user_id; })));
    var pr = await sb.from('profiles')
      .select('id,display_name,color,avatar,avatar_url,badges')
      .in('id', userIds);
    var pmap = {};
    (pr.data || []).forEach(function (x) { pmap[x.id] = x; });

    var sids = list.map(function (s) { return s.id; });
    var vr = await sb.from('story_views').select('story_id,user_id').in('story_id', sids);
var counts = {}, seen = {}, cmts = {};
    var vr = await sb.from('story_views').select('story_id,user_id').in('story_id', sids);
    (vr.data || []).forEach(function (v) {
      counts[v.story_id] = (counts[v.story_id] || 0) + 1;
      if (v.user_id === me.id) seen[v.story_id] = true;
    });
    var cr = await sb.from('story_comments').select('story_id').in('story_id', sids);
    (cr.data || []).forEach(function (c) { cmts[c.story_id] = (cmts[c.story_id] || 0) + 1; });

    var groups = {};
    list.forEach(function (s) {
      var uid = s.user_id;
      var p = pmap[uid] || {};
      var g = groups[uid];
      if (!g) {
        g = groups[uid] = {
          user: {
            id: uid,
            name: p.display_name || 'Без имени',
            color: p.color || '#5288c1',
            avatar: p.avatar || '',
            avatar_url: p.avatar_url || '',
            badges: p.badges || ''
          },
          stories: [],
          unseen: 0
        };
      }
      var viewed = !!seen[s.id];
      if (uid !== me.id && !viewed) g.unseen++;
      g.stories.push({
        id: s.id,
        kind: s.kind,
        media: s.media,
        text: s.text || '',
        ts: new Date(s.created_at).getTime(),
        views: counts[s.id] || 0,
        comments: cmts[s.id] || 0,
        viewed: viewed
      });
    });

    var out = Object.keys(groups).map(function (k) { return groups[k]; });
    out.sort(function (a, b) {
      var oa = a.user.id === me.id ? 0 : 1;
      var ob = b.user.id === me.id ? 0 : 1;
      if (oa !== ob) return oa - ob;
      if ((a.unseen > 0) !== (b.unseen > 0)) return a.unseen > 0 ? -1 : 1;
      return b.stories[b.stories.length - 1].ts - a.stories[a.stories.length - 1].ts;
    });
    return { groups: out, now: Date.now() };
  }

  async function apiStoryUpload(q, file, me) {
    var kind = q.get('kind') || 'photo';
    if (kind !== 'photo' && kind !== 'video') fail('История может быть фото или видео');
    if (!file) fail('Пустой файл');
    if (file.size && file.size > 200 * 1024 * 1024) fail('Файл слишком большой');
    if (file.size && file.size > 50 * 1024 * 1024 && !isPremiumMe(me)) {
      fail('Файл больше 50 МБ — лимит бесплатного тарифа');
    }
    var type = (file.type || 'application/octet-stream').split(';')[0];
    var ext = EXT[type] || '.' + ((file.name || '').split('.').pop() || 'bin').slice(0, 6);
    var path = 'stories/' + me.id + '/' +
      (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())) + ext;
    var up = await sb.storage.from('media').upload(path, file, {
      contentType: type,
      upsert: false
    });
    if (up.error) fail('Не удалось загрузить историю: ' + up.error.message);
    var pub = sb.storage.from('media').getPublicUrl(path);
    return { media: pub.data.publicUrl, kind: kind };
  }

  async function apiStoryCreate(body, me) {
    var media = String(body.media || '');
    var kind = String(body.kind || 'photo');
    var text = String(body.text || '').trim().slice(0, 200);
    if (kind !== 'photo' && kind !== 'video') fail('Неизвестный тип истории');
    if (!media) fail('Нет медиа');
    var nowIso = new Date().toISOString();
    var active = await sb.from('stories').select('id', { count: 'exact', head: true })
      .eq('user_id', me.id).eq('deleted', false).gt('expires_at', nowIso);
    if ((active.count || 0) >= 20) fail('Слишком много историй');
    if (!isPremiumMe(me)) {
      var start = new Date();
      start.setHours(0, 0, 0, 0);
      var todayN = await sb.from('stories').select('id', { count: 'exact', head: true })
        .eq('user_id', me.id).eq('deleted', false).gte('created_at', start.toISOString());
      if ((todayN.count || 0) >= 1) fail('Лимит: 1 история в день для обычных. Включите VIP');
    }
    var ins = await sb.from('stories').insert({
      user_id: me.id,
      kind: kind,
      media: media,
      text: text || null,
      expires_at: new Date(Date.now() + 24 * 3600 * 1000).toISOString()
    }).select('*').single();
    if (ins.error) fail(ins.error.message);
    return { story: {
      id: ins.data.id, kind: ins.data.kind, media: ins.data.media,
      text: ins.data.text || '', ts: new Date(ins.data.created_at).getTime(),
      views: 0, viewed: false
    } };
  }

  async function apiStoryView(body, me) {
    var sid = Number(body.story_id);
    if (!sid) fail('Не указана история');
    var nowIso = new Date().toISOString();
    var st = await sb.from('stories').select('*')
      .eq('id', sid).eq('deleted', false).gt('expires_at', nowIso).maybeSingle();
    if (!st.data) fail('История не найдена');
    if (st.data.user_id !== me.id) {
      await sb.from('story_views').upsert(
        { story_id: sid, user_id: me.id },
        { onConflict: 'story_id,user_id', ignoreDuplicates: true }
      );
    }
    var cnt = await sb.from('story_views').select('story_id', { count: 'exact', head: true })
      .eq('story_id', sid);
    return { views: cnt.count || 0 };
  }

  async function apiStoryComments(q, me) {
    var sid = Number(q.get('story_id'));
    if (!sid) fail('Не указана история');
    var rs = await sb.from('story_comments')
      .select('id,user_id,text,created_at')
      .eq('story_id', sid)
      .order('id', { ascending: true })
      .limit(100);
    if (rs.error) fail(rs.error.message);
    var ids = Array.from(new Set((rs.data || []).map(function (c) { return c.user_id; })));
    var profs = {};
    if (ids.length) {
      var pr = await sb.from('profiles').select('id,display_name,color,avatar,avatar_url').in('id', ids);
      (pr.data || []).forEach(function (p) { profs[p.id] = p; });
    }
    var comments = (rs.data || []).map(function (c) {
      var p = profs[c.user_id] || {};
      return {
        id: c.id, user_id: c.user_id, text: c.text,
        ts: Date.parse(c.created_at),
        name: p.display_name || '', color: p.color || '#5288c1',
        avatar: p.avatar || '', avatar_url: p.avatar_url || ''
      };
    });
    return { comments: comments };
  }

  async function apiStoryComment(body, me) {
    var sid = Number(body.story_id);
    var text = String(body.text || '').trim().slice(0, 500);
    if (!sid) fail('Не указана история');
    if (!text) fail('Пустой комментарий');
    var ins = await sb.from('story_comments').insert({
      story_id: sid, user_id: me.id, text: text
    }).select('id').single();
    if (ins.error) fail(ins.error.message);
    return { id: ins.data.id };
  }

  async function apiStoryDelete(body, me) {
    var sid = Number(body.story_id);
    if (!sid) fail('Не указана история');
    var st = await sb.from('stories').select('*').eq('id', sid).eq('user_id', me.id).maybeSingle();
    if (!st.data) fail('История не найдена');
    var upd = await sb.from('stories').update({ deleted: true })
      .eq('id', sid).eq('user_id', me.id);
    if (upd.error) fail(upd.error.message);
    try {
      var u = new URL(st.data.media);
      var i = u.pathname.indexOf('/media/');
      if (i >= 0) await sb.storage.from('media').remove([u.pathname.slice(i + 7)]);
    } catch (e) {}
    return { ok: true };
  }

  function isPremiumMe(me) {
    if (!me) return false;
    var until = me.premium_until ? Date.parse(me.premium_until) : 0;
    return !!me.premium && (!until || until > Date.now());
  }

  function uploadLimit() {
    return isPremiumMe(meCache) ? 200 * 1024 * 1024 : 50 * 1024 * 1024;
  }

  async function apiVipActivate(body) {
    var res = await callFn('vip', { code: String(body.code || '') });
    if (!res.ok) fail((res.data && res.data.error) || 'Не удалось активировать код');
    var until = res.data.until || null;
    meCache = Object.assign({}, meCache, { premium: true, premium_until: until });
    peerCache = {};
    return { ok: true, until: until, days: res.data.days || 0 };
  }

  var PREMIUM_PLANS = [
    { code: 'month', title: '1 месяц', days: 30, amount: 199 },
    { code: 'quarter', title: '3 месяца', days: 90, amount: 499 },
    { code: 'forever', title: 'Навсегда', days: 36500, amount: 1499 }
  ];

  async function apiBotPremium(me) {
    var res = await sb.from('premium_orders')
      .select('id,plan,days,amount,status,paid_via,paid_at,created_at')
      .order('id', { ascending: false })
      .limit(10);
    if (res.error) fail(res.error.message);

    // фактическое состояние премиума (вебхук мог выдать его только что)
    var prof = await sb.from('profiles')
      .select('premium,premium_until')
      .eq('id', me.id)
      .maybeSingle();
    if (prof.data) {
      var pUntil = prof.data.premium_until || null;
      var pOn = !!prof.data.premium && (!pUntil || Date.parse(pUntil) > Date.now());
      meCache = Object.assign({}, meCache, { premium: pOn, premium_until: pUntil });
      me.premium = pOn;
      me.premium_until = pUntil;
    }

    var pay = { yoomoney: '', donationalerts: '' };
    var st = await sb.from('payment_settings')
      .select('yoomoney_wallet,donationalerts_link')
      .eq('id', 1)
      .maybeSingle();
    if (st.data) {
      pay.yoomoney = String(st.data.yoomoney_wallet || '').trim();
      pay.donationalerts = String(st.data.donationalerts_link || '').trim();
    }

    var tokens = { yoomoney: false, donationalerts: false };
    var ts = await sb.rpc('admin_payment_status');
    if (!ts.error && Array.isArray(ts.data) && ts.data[0]) {
      tokens.yoomoney = !!ts.data[0].has_yoomoney;
      tokens.donationalerts = !!ts.data[0].has_donationalerts;
    }

    var da = { has_app: false, has_token: false, expires_at: null, client_id: '' };
    var das = await sb.rpc('admin_da_status');
    if (!das.error && Array.isArray(das.data) && das.data[0]) {
      da.has_app = !!das.data[0].has_app;
      da.has_token = !!das.data[0].has_token;
      da.expires_at = das.data[0].expires_at || null;
      da.client_id = String(das.data[0].client_id || '');
    }

    return {
      plans: PREMIUM_PLANS,
      premium: !!me.premium,
      premium_until: me.premium_until || null,
      pay: pay,
      tokens: tokens,
      da: da,
      orders: (res.data || []).map(function (o) {
        return {
          id: o.id,
          plan: o.plan,
          days: o.days,
          amount: o.amount,
          status: o.status,
          paid_via: o.paid_via || '',
          paid_at: o.paid_at ? Date.parse(o.paid_at) : null,
          ts: Date.parse(o.created_at)
        };
      })
    };
  }

  async function apiBotPaySettings(body) {
    var res = await sb.rpc('admin_set_payment_settings', {
      wallet: String(body.yoomoney || ''),
      dalink: String(body.donationalerts || '')
    });
    if (res.error) fail(res.error.message);
    if (body.ym_token !== undefined || body.da_token !== undefined) {
      var t = await sb.rpc('admin_set_payment_tokens', {
        ym_token: String(body.ym_token || ''),
        da_token: String(body.da_token || '')
      });
      if (t.error) fail(t.error.message);
    }
    if (body.da_client_id !== undefined || body.da_client_secret !== undefined) {
      var a = await sb.rpc('admin_set_da_app', {
        da_client_id: String(body.da_client_id || ''),
        da_secret: String(body.da_client_secret || '')
      });
      if (a.error) fail(a.error.message);
    }
    return { ok: true };
  }

  async function apiDaConnect(body) {
    var s = await sb.auth.getSession();
    var tok = s && s.data && s.data.session ? s.data.session.access_token : '';
    var cfg = window.VOLNA_CLOUD;
    var res = await fetch(cfg.url + '/functions/v1/pay-da-connect', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: cfg.key,
        Authorization: 'Bearer ' + tok
      },
      body: JSON.stringify(body || {})
    });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) fail(data.error || 'Не удалось подключить DonationAlerts');
    return data;
  }

  async function apiBotOrder(body) {
    var res = await sb.rpc('create_premium_order', { plan_code: String(body.plan || '') });
    if (res.error) fail(res.error.message);
    var row = (res.data && res.data[0]) || null;
    return { order: row ? { id: row.id, plan: row.plan, days: row.days, amount: row.amount, status: row.status } : null };
  }

  async function apiBotPaid(body) {
    var res = await sb.rpc('mark_order_review', { oid: Number(body.order_id) || 0 });
    if (res.error) fail(res.error.message);
    return { ok: true };
  }

  async function apiBotAdminOrders() {
    var res = await sb.rpc('admin_premium_orders');
    if (res.error) fail(res.error.message);
    return {
      orders: (res.data || []).map(function (o) {
        return {
          id: o.id,
          user_id: o.user_id,
          username: o.username,
          name: o.display_name,
          plan: o.plan,
          days: o.days,
          amount: o.amount,
          status: o.status,
          ts: o.created_at ? Date.parse(o.created_at) : null
        };
      })
    };
  }

  async function apiBotAdminConfirm(body) {
    var res = await sb.rpc('admin_confirm_order', {
      p_order: Number(body.order_id) || 0,
      p_paid_amount: Number(body.amount) || null
    });
    if (res.error) fail(res.error.message);
    return { ok: true, until: res.data || null };
  }

  async function apiUpload(q, file, me) {
    var cid = q.get('chat_id');
    var kind = q.get('kind') || 'photo';
    var duration = parseFloat(q.get('duration') || '0') || null;
    if (!file) fail('Пустой файл');
    if (file.size && file.size > 60 * 1024 * 1024 && !isPremiumMe(me)) {
      fail('Файл больше 50 МБ — лимит бесплатного тарифа');
    }
    if (file.size && file.size > 200 * 1024 * 1024) {
      fail('Файл слишком большой');
    }

    var type = (file.type || 'application/octet-stream').split(';')[0];
    var ext = EXT[type] || '.' + ((file.name || '').split('.').pop() || 'bin').slice(0, 6);
    var path = cid + '/' + (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())) + ext;

    var up = await sb.storage.from('media').upload(path, file, {
      contentType: type,
      upsert: false
    });
    if (up.error) {
      var m = String(up.error.message || '');
      if (/bucket/i.test(m) && /not found/i.test(m)) {
        fail('В Supabase нет бакета media: выполните блок Storage из supabase/schema.sql');
      }
      fail('Не удалось загрузить файл: ' + m);
    }

    var pub = sb.storage.from('media').getPublicUrl(path);
    var row = {
      chat_id: cid,
      user_id: me.id,
      kind: kind,
      text: kind === 'file' ? (file.name || null) : null,
      media_url: pub.data.publicUrl,
      duration: duration
    };
    var msg;
    try {
      msg = await insertAndReturn(cid, row);
    } catch (e) {
      // если в базе ещё старое ограничение на kind — сохраняем как файл с пометкой
      if (kind === 'voice' && /check|constraint|kind/i.test(String(e && e.message))) {
        row.kind = 'file';
        row.text = 'voice';
        msg = await insertAndReturn(cid, row);
      } else {
        throw e;
      }
    }
    return { message: msg };
  }

  async function apiRead(body, me) {
    await sb.from('reads').upsert(
      { chat_id: body.chat_id, user_id: me.id, last_id: Number(body.last_id) || 0 },
      { onConflict: 'chat_id,user_id' }
    );
    return { ok: true };
  }

  async function apiTyping(body, me) {
    await sb.from('typing').upsert(
      { chat_id: body.chat_id, user_id: me.id, ts: new Date().toISOString() },
      { onConflict: 'chat_id,user_id' }
    );
    return { ok: true };
  }

  async function apiProfile(body, me) {
    var name = String(body.name || '').trim();
    var bio = String(body.bio || '').trim().slice(0, 200);
    var avatar = String(body.avatar || '').trim().slice(0, 8);
    if (!name || name.length > 40) fail('Имя: от 1 до 40 символов');

    var email = String(body.email || '').trim().slice(0, 120);
    if (email && !/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(email)) {
      fail('Похоже, email указан неверно');
    }
    var wantTwofa = !!body.twofa;
    if (wantTwofa && !email) fail('Для кода на почту нужен email');

    var COVERS = ['brand', 'aurora', 'sunset', 'night', 'forest', 'winter', 'candy', 'galaxy', 'ocean', 'fire', 'royal', 'neon', 'sakura'];
    var cover = body.cover === undefined ? (me.cover || 'brand') : String(body.cover || 'brand');
    if (COVERS.indexOf(cover) < 0) fail(ruErr('E_BAD_COVER'));
    var accent = String(body.accent || me.accent || '#3f7bff').trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(accent)) accent = '#3f7bff';
    var vipNow = !!me.premium && (!me.premium_until || Date.parse(me.premium_until) > Date.now());
    if (cover !== 'brand' && !vipNow) fail(ruErr('E_VIP_COVER'));

    // Дополнительные поля профиля (место, день рождения, сайт) храним
    // в JSON рядом с профилем в Storage, чтобы не зависеть от колонок таблицы.
    var curEx = extrasCache[me.id];
    if (!curEx || (Date.now() - (extrasTs[me.id] || 0)) > 60000) {
      curEx = await storageExtras(me.id);
      extrasCache[me.id] = curEx;
      extrasTs[me.id] = Date.now();
    }
    var city = body.city === undefined ? (curEx.city || '') : String(body.city || '').trim().slice(0, 80);
    var cityLat = body.city_lat === undefined
      ? (curEx.city_lat != null && curEx.city_lat !== '' ? Number(curEx.city_lat) : null)
      : Number(body.city_lat);
    var cityLon = body.city_lon === undefined
      ? (curEx.city_lon != null && curEx.city_lon !== '' ? Number(curEx.city_lon) : null)
      : Number(body.city_lon);
    if (cityLat === null || !isFinite(cityLat) || Math.abs(cityLat) > 90) cityLat = null;
    if (cityLon === null || !isFinite(cityLon) || Math.abs(cityLon) > 180) cityLon = null;
    if (!city) { cityLat = null; cityLon = null; }
    var birthday = body.birthday === undefined ? (curEx.birthday || '') : String(body.birthday || '').trim().slice(0, 10);
    if (birthday && !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) birthday = '';
    var website = body.website === undefined ? (curEx.website || '') : String(body.website || '').trim().slice(0, 160);
    var extraPatch = {
      bio: bio, avatar: avatar,
      city: city, city_lat: cityLat, city_lon: cityLon,
      birthday: birthday, website: website
    };

    var upd = await sb.from('profiles')
      .update({
        display_name: name,
        bio: bio || null,
        status: String(body.status || '').trim().slice(0, 60) || null,
        avatar: avatar || null,
        avatar_url: body.remove_avatar ? null : undefined,
        email: email || null,
        twofa: wantTwofa,
        cover: cover,
        accent: accent
      })
      .eq('id', me.id)
      .select('*')
      .single();
    if (upd.error) {
      if (/does not exist|schema cache|could not find/i.test(upd.error.message)) {
        // колонок нет — сохраняем описание и аватарку файлом в Storage
        var onlyName = await sb.from('profiles')
          .update({ display_name: name }).eq('id', me.id).select('*').single();
        if (onlyName.error) fail(onlyName.error.message);
        var keepUrl = body.remove_avatar ? ''
          : ((curEx && curEx.avatar_url) || (meCache && meCache.avatar_url) || '');
        var fallbackEx = Object.assign({}, curEx, extraPatch, { avatar_url: keepUrl });
        if (!(await saveExtras(me.id, fallbackEx))) {
          fail('Не удалось сохранить профиль');
        }
        extrasCache[me.id] = fallbackEx;
        extrasTs[me.id] = Date.now();
        meCache = Object.assign({}, onlyName.data, {
          bio: bio, avatar: avatar, avatar_url: keepUrl,
          city: city, city_lat: cityLat, city_lon: cityLon, birthday: birthday, website: website
        });
        peerCache = {};
        return { user: selfJson(meCache) };
      }
      fail(upd.error.message);
    }
    meCache = upd.data;
    try {
      await sb.from('profiles')
        .update({
          hide_online: !!body.hide_online,
          last_seen: body.hide_online ? null : undefined
        })
        .eq('id', me.id);
      meCache.hide_online = !!body.hide_online;
      if (!body.hide_online) meCache.last_seen = new Date().toISOString();
    } catch (e) {}
    var keepUrlNow = '';
    if (body.remove_avatar) {
      meCache.avatar_url = '';
    } else if (meCache.avatar_url) {
      keepUrlNow = meCache.avatar_url;
    } else if (curEx && curEx.avatar_url) {
      keepUrlNow = curEx.avatar_url;
      meCache.avatar_url = keepUrlNow;
    }
    // сохраняем расширенные поля в Storage (место, день рождения, сайт)
    var nextEx = Object.assign({}, curEx, extraPatch, { avatar_url: keepUrlNow });
    var savedEx = await saveExtras(me.id, nextEx);
    if (savedEx) {
      extrasCache[me.id] = nextEx;
      extrasTs[me.id] = Date.now();
    }
    meCache.city = city;
    meCache.city_lat = cityLat;
    meCache.city_lon = cityLon;
    meCache.birthday = birthday;
    meCache.website = website;
    peerCache = {};
    return { user: selfJson(meCache) };
  }

  async function apiAvatar(file, me) {
    if (!file) fail('Пустой файл');
    var type = String(file.type || '').split(';')[0];
    var EXT = {
      'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
      'video/webm': '.webm', 'video/mp4': '.mp4'
    };
    var ext = EXT[type];
    if (!ext) fail('Нужно фото или короткое видео');

    var path = 'avatars/' + me.id + '/' + Date.now() + ext;
    var up = await sb.storage.from('media').upload(path, file, { contentType: type, upsert: false });
    if (up.error) fail('Не удалось загрузить: ' + up.error.message);

    var url = sb.storage.from('media').getPublicUrl(path).data.publicUrl;
    var isVideo = ext === '.webm' || ext === '.mp4';
    var upd = await sb.from('profiles')
      .update(isVideo ? { avatar_url: url, avatar_video: url } : { avatar_url: url, avatar_video: null })
      .eq('id', me.id)
      .select('*')
      .single();
    if (upd.error) {
      if (/does not exist|schema cache|could not find|0 rows|no rows/i.test(upd.error.message)) {
        // колонки avatar_url ещё нет — держим ссылку в JSON рядом с профилем
        var base = Object.assign({}, meCache || {});
        var curExAv = extrasCache[me.id] || await storageExtras(me.id);
        var newExAv = Object.assign({}, curExAv, {
          bio: base.bio || '',
          avatar: base.avatar || '',
          avatar_url: url
        });
        var okSave = await saveExtras(me.id, newExAv);
        if (!okSave) fail('Не удалось сохранить аватарку');
        extrasCache[me.id] = newExAv;
        extrasTs[me.id] = Date.now();
        base.avatar_url = url;
        meCache = base;
        peerCache = {};
        return { user: selfJson(meCache) };
      }
      fail(upd.error.message);
    }
    meCache = upd.data;
    peerCache = {};
    return { user: selfJson(meCache) };
  }


  async function apiShop(me) {
    var g = await sb.from('gifts').select('id,code,price,vip_only,tier,description,emoji,upgrade_to,stock_total,stock_used').eq('active', true).order('price');
    var stl = await sb.from('gift_styles').select('code,name,rarity,rarity_name,multiplier,animation,sort').eq('active', true).order('sort');
    var styles = (stl.data || []).map(function (x) {
      return { code: x.code, name: x.name, rarity: Number(x.rarity || 1), rarity_name: x.rarity_name || '', multiplier: Number(x.multiplier || 1), animation: x.animation || x.code };
    });
    var m = await sb.from('market_items').select('id,code,kind,price,vip_only').eq('active', true).order('price');
    var buys = await sb.from('purchases').select('item_id').eq('user_id', me.id);
    var recv = await sb.from('gift_sends').select('id,gift_id,from_id,note,created_at')
      .eq('to_id', me.id).order('id', { ascending: false }).limit(30);
    var prof = await sb.from('profiles').select('coins,frame,last_bonus,bonus_streak,premium,premium_until')
      .eq('id', me.id).maybeSingle();

    var giftById = {};
    (g.data || []).forEach(function (x) { giftById[x.id] = x.code; });
    var fromIds = [];
    (recv.data || []).forEach(function (r) { if (r.from_id && fromIds.indexOf(r.from_id) < 0) fromIds.push(r.from_id); });
    var names = {};
    if (fromIds.length) {
      var pr = await sb.from('profiles').select('id,display_name').in('id', fromIds);
      (pr.data || []).forEach(function (x) { names[x.id] = x.display_name; });
    }

    var p = prof.data || {};
    var last = p.last_bonus ? Date.parse(p.last_bonus) : 0;
    var vip = !!p.premium && (!p.premium_until || Date.parse(p.premium_until) > Date.now());
    var dailyInfo = dailyBonusInfo(p);

    meCache = Object.assign({}, meCache, {
      coins: Number(p.coins || 0),
      frame: p.frame || '',
      premium: vip,
      premium_until: p.premium_until || null
    });

    return {
      coins: Number(p.coins || 0),
      frame: p.frame || '',
      vip: vip,
      daily_available: dailyInfo.available,
      daily_vip: dailyInfo.vip,
      daily_amount: dailyInfo.amount,
      daily_streak: dailyInfo.streak,
      daily_next_streak: dailyInfo.nextStreak,
      styles: styles,
      gifts: (g.data || []).map(function (x) {
        return Object.assign({
          id: x.id, code: x.code, price: x.price, vip_only: !!x.vip_only,
          tier: Number(x.tier || 0), description: x.description || '',
          emoji: x.emoji || '', upgrade_to: x.upgrade_to || null
        }, giftStock(x));
      }),
      market: (m.data || []).map(function (x) {
        return {
          id: x.id, code: x.code, kind: x.kind, price: x.price,
          vip_only: !!x.vip_only,
          owned: (buys.data || []).some(function (b) { return b.item_id === x.id; })
        };
      }),
      received: (recv.data || []).map(function (r) {
        return {
          id: r.id,
          code: giftById[r.gift_id] || 'gift',
          from: names[r.from_id] || '',
          note: r.note || '',
          ts: Date.parse(r.created_at)
        };
      })
    };
  }

  async function apiGift(me, body) {
    var res = await sb.rpc('send_gift', {
      p_gift: Number(body.gift_id) || 0,
      p_to: body.to_user_id,
      p_note: String(body.note || '').slice(0, 200) || null,
      p_style: String(body.style || 'classic')
    });
    if (res.error) fail(ruErr(res.error.message));
    meCache = Object.assign({}, meCache, { coins: Number(res.data) });
    return { coins: Number(res.data) };
  }

  async function apiShopBuy(me, body) {
    var res = await sb.rpc('buy_market_item', { p_item: Number(body.item_id) || 0 });
    if (res.error) fail(ruErr(res.error.message));
    var prof = await sb.from('profiles').select('coins,frame').eq('id', me.id).maybeSingle();
    meCache = Object.assign({}, meCache, {
      coins: Number((prof.data && prof.data.coins) || 0),
      frame: (prof.data && prof.data.frame) || ''
    });
    return { code: res.data, coins: Number((prof.data && prof.data.coins) || 0), frame: (prof.data && prof.data.frame) || '' };
  }

  async function apiBonus(me) {
    var prof0 = await sb.from('profiles').select('coins,bonus_streak,last_bonus,premium,premium_until').eq('id', me.id).maybeSingle();
    if (!isVipProfile(prof0.data)) fail(ruErr('E_VIP_BONUS'));
    var res = await sb.rpc('claim_daily');
    if (res.error) fail(ruErr(res.error.message));
    var prof = await sb.from('profiles').select('coins,bonus_streak,last_bonus').eq('id', me.id).maybeSingle();
    var coins = Number((prof.data && prof.data.coins) || 0);
    meCache = Object.assign({}, meCache, { coins: coins });
    return { coins: coins, amount: Number(res.data), streak: Number((prof.data && prof.data.bonus_streak) || 0) };
  }

  async function apiFrame(me, body) {
    if (body && body.remove) {
      var r0 = await sb.rpc('remove_frame');
      if (r0.error) fail(ruErr(r0.error.message));
      meCache = Object.assign({}, meCache, { frame: '' });
      return { frame: '' };
    }
    if (body && body.frame !== undefined) {
      var r1 = await sb.rpc('equip_frame', { p_code: String(body.frame || '') });
      if (r1.error) fail(ruErr(r1.error.message));
      var fr = r1.data || '';
      meCache = Object.assign({}, meCache, { frame: fr });
      return { frame: fr };
    }
    return { frame: (meCache && meCache.frame) || '' };
  }

  async function apiStickers(me) {
    var res = await sb.from('sticker_packs').select('id,owner_id,title,cover,is_public,created_at')
      .order('id', { ascending: false });
    if (res.error) fail(res.error.message);
    var packs = res.data || [];
    var ids = packs.map(function (p) { return p.id; });
    var st = ids.length
      ? await sb.from('stickers').select('id,pack_id,url,emoji,pos').in('pack_id', ids)
      : { data: [] };
    var byPack = {};
    (st.data || []).forEach(function (x) {
      (byPack[x.pack_id] = byPack[x.pack_id] || []).push({ id: x.id, url: x.url, emoji: x.emoji || '' });
    });
    return { packs: packs.map(function (p) {
      return {
        id: p.id,
        title: p.title,
        cover: p.cover || '',
        is_public: !!p.is_public,
        mine: p.owner_id === me.id,
        stickers: byPack[p.id] || []
      };
    }) };
  }

  async function apiStickerCreate(me, body) {
    var res = await sb.rpc('create_sticker_pack', {
      p_title: String(body.title || '').trim(),
      p_public: !!body.public
    });
    if (res.error) fail(ruErr(res.error.message));
    return { pack_id: Number(res.data) };
  }

  async function apiStickerUpload(q, file, me) {
    var pack = Number(q.get('pack_id') || 0);
    if (!pack) fail('Не указан стикер-пак');
    if (!file) fail('Пустой файл');
    var type = (file.type || '').split(';')[0];
    if (['image/webp', 'image/png', 'image/gif', 'image/jpeg'].indexOf(type) < 0) {
      fail('Стикер — картинка PNG, WebP или GIF');
    }
    var ext = type === 'image/webp' ? '.webp' : (type === 'image/png' ? '.png' : (type === 'image/gif' ? '.gif' : '.jpg'));
    var path = 'stickers/' + me.id + '/' + Date.now() + '-' + Math.floor(Math.random() * 1000) + ext;
    var up = await sb.storage.from('media').upload(path, file, { contentType: type, upsert: false });
    if (up.error) fail('Не удалось загрузить стикер: ' + up.error.message);
    var url = sb.storage.from('media').getPublicUrl(path).data.publicUrl;
    var res = await sb.rpc('add_sticker', { p_pack: pack, p_url: url, p_emoji: '' });
    if (res.error) fail(ruErr(res.error.message));
    return { id: Number(res.data), url: url };
  }



  async function apiMarket(me) {
    var prof = await sb.from('profiles').select('coins,frame,premium,premium_until,last_bonus,bonus_streak').eq('id', me.id).maybeSingle();
    var p = prof.data || {};
    var vip = !!p.premium && (!p.premium_until || Date.parse(p.premium_until) > Date.now());
    var dailyInfo = dailyBonusInfo(p);

    var gifts = await sb.from('gifts').select('id,code,price,vip_only,tier,description,emoji,upgrade_to,stock_total,stock_used').eq('active', true).order('price');
    var catalog = (gifts.data || []).map(function (g) {
      return Object.assign({
        id: g.id, code: g.code, price: g.price, vip_only: !!g.vip_only,
        tier: Number(g.tier || 0), description: g.description || '',
        emoji: g.emoji || '', upgrade_to: g.upgrade_to || null
      }, giftStock(g));
    });
    var giftById = {};
    catalog.forEach(function (g) { giftById[g.id] = g; });
    var codeById = {};
    catalog.forEach(function (g) { codeById[g.id] = g.code; });

    var stl = await sb.from('gift_styles')
      .select('code,name,rarity,rarity_name,multiplier,animation,sort')
      .eq('active', true).order('sort');
    var styles = (stl.data || []).map(function (x) {
      return {
        code: x.code, name: x.name, rarity: Number(x.rarity || 1),
        rarity_name: x.rarity_name || '', multiplier: Number(x.multiplier || 1),
        animation: x.animation || x.code, sort: Number(x.sort || 0)
      };
    });
    var multBy = { classic: 1 };
    styles.forEach(function (s) { multBy[s.code] = Number(s.multiplier || 1); });
    function stylePrice(base, style) {
      return Math.ceil(Number(base || 0) * (multBy[style || 'classic'] || 1));
    }

    var lst = await sb.from('market_listings')
      .select('id,seller_id,gift_send_id,price,created_at,kind,frame_code,title')
      .eq('status', 'active').order('id', { ascending: false }).limit(200);
    var listingsRaw = lst.data || [];

    var mine = await sb.from('gift_sends').select('id,gift_id,from_id,note,created_at,serial,style,level')
      .eq('to_id', me.id).order('id', { ascending: false }).limit(200);
    var myList = await sb.from('market_listings').select('id,gift_send_id,price,status,kind,frame_code,title')
      .eq('seller_id', me.id).eq('status', 'active');

    var sendIds = listingsRaw.filter(function (l) { return l.kind !== 'frame' && l.gift_send_id; })
      .map(function (l) { return l.gift_send_id; });
    var sendMap = {};
    if (sendIds.length) {
      var snd = await sb.from('gift_sends').select('id,gift_id,serial,style,level').in('id', sendIds);
      (snd.data || []).forEach(function (x) {
        sendMap[x.id] = {
          gift_id: x.gift_id, code: codeById[x.gift_id] || 'gift',
          serial: x.serial || null, style: x.style || 'classic',
          level: Math.min(3, Math.max(1, Number(x.level || 1)))
        };
      });
    }

    var userIds = [];
    listingsRaw.forEach(function (l) { if (userIds.indexOf(l.seller_id) < 0) userIds.push(l.seller_id); });
    (mine.data || []).forEach(function (x) { if (x.from_id && userIds.indexOf(x.from_id) < 0) userIds.push(x.from_id); });
    var names = {};
    if (userIds.length) {
      var pr = await sb.from('profiles').select('id,display_name').in('id', userIds);
      (pr.data || []).forEach(function (x) { names[x.id] = x.display_name; });
    }

    var listBySend = {};
    var listByFrame = {};
    (myList.data || []).forEach(function (l) {
      if (l.gift_send_id) listBySend[l.gift_send_id] = l;
      if (l.kind === 'frame' && l.frame_code) listByFrame[l.frame_code] = l;
    });

    var items = await sb.from('market_items').select('id,code,kind,price,vip_only').eq('active', true).order('price');
    var buys = await sb.from('purchases').select('item_id').eq('user_id', me.id);
    var owned = {};
    (buys.data || []).forEach(function (b) { owned[b.item_id] = true; });
    var frames = (items.data || []).filter(function (it) { return it.kind === 'frame'; }).map(function (it) {
      var ll = listByFrame[it.code];
      return {
        id: it.id, code: it.code, price: it.price, vip_only: !!it.vip_only,
        owned: !!owned[it.id], equipped: p.frame === it.code,
        listed: !!ll, listing_id: ll ? ll.id : null, listing_price: ll ? ll.price : null
      };
    });
    var framesByCode = {};
    frames.forEach(function (f) { framesByCode[f.code] = f; });

    return {
      coins: Number(p.coins || 0),
      frame: p.frame || '',
      vip: vip,
      daily_available: dailyInfo.available,
      daily_vip: dailyInfo.vip,
      daily_amount: dailyInfo.amount,
      daily_streak: dailyInfo.streak,
      daily_next_streak: dailyInfo.nextStreak,
      catalog: catalog,
      styles: styles,
      listings: listingsRaw.map(function (l) {
        if (l.kind === 'frame') {
          var fm = framesByCode[l.frame_code] || {};
          return {
            id: l.id, kind: 'frame', code: l.frame_code || 'frame', price: l.price,
            seller: names[l.seller_id] || 'Продавец', seller_id: l.seller_id,
            mine: l.seller_id === me.id, ts: Date.parse(l.created_at),
            tier: 0, vip_only: !!fm.vip_only, gift_id: null, serial: null
          };
        }
        var s = sendMap[l.gift_send_id] || {};
        var g = giftById[s.gift_id] || {};
        return {
          id: l.id, kind: 'gift', code: s.code || 'gift', gift_id: s.gift_id || null,
          serial: s.serial || null, style: s.style || 'classic', level: s.level || 1, price: l.price,
          seller: names[l.seller_id] || 'Продавец', seller_id: l.seller_id,
          mine: l.seller_id === me.id, ts: Date.parse(l.created_at),
          tier: Number(g.tier || 0), vip_only: !!g.vip_only
        };
      }),
      inventory: (mine.data || []).map(function (x) {
        var ll = listBySend[x.id];
        var g = giftById[x.gift_id] || {};
        var st = x.style || 'classic';
        return {
          id: x.id, gift_id: x.gift_id, code: g.code || 'gift',
          serial: x.serial || null, style: st, level: Math.min(3, Math.max(1, Number(x.level || 1))),
          tier: Number(g.tier || 0),
          base_price: Number(g.price || 0),
          exchange_price: stylePrice(g.price, st),
          from: x.from_id ? (names[x.from_id] || '') : '',
          note: x.note || '',
          listed: !!ll,
          listing_id: ll ? ll.id : null,
          listing_price: ll ? ll.price : null,
          ts: Date.parse(x.created_at)
        };
      }),
      frames: frames
    };
  }

  async function apiGiftExchange(me, body) {
    var res = await sb.rpc('exchange_gift', { p_gift_send: Number(body.gift_send_id) || 0 });
    if (res.error) fail(ruErr(res.error.message));
    var coins = Number(res.data);
    meCache = Object.assign({}, meCache, { coins: coins });
    return { coins: coins };
  }

  async function apiGiftWheelInfo(q) {
    var gsid = Number(q.get('gift_send_id')) || 0;
    if (!gsid) fail('Не указан подарок');
    var res = await sb.rpc('gift_wheel_info', { p_gift_send: gsid });
    if (res.error) fail(ruErr(res.error.message));
    return { wheel: res.data || null };
  }

  async function apiGiftWheelSpin(me, body) {
    var res = await sb.rpc('spin_gift_upgrade', { p_gift_send: Number(body.gift_send_id) || 0 });
    if (res.error) fail(ruErr(res.error.message));
    var out = res.data || {};
    meCache = Object.assign({}, meCache, { coins: Number(out.coins || 0) });
    return out;
  }

  async function apiFrameBuy(me, body) {
    var res = await sb.rpc('buy_frame', { p_code: String(body.code || '') });
    if (res.error) fail(ruErr(res.error.message));
    var out = res.data || {};
    meCache = Object.assign({}, meCache, {
      coins: Number(out.coins || 0),
      frame: out.frame || out.code || ''
    });
    return out;
  }

  async function apiFrameUpgrade(me, body) {
    var res = await sb.rpc('upgrade_frame', {
      p_from: String(body.from_code || ''),
      p_to: String(body.to_code || '')
    });
    if (res.error) fail(ruErr(res.error.message));
    var out = res.data || {};
    meCache = Object.assign({}, meCache, { coins: Number(out.coins || 0), frame: out.frame || '' });
    return out;
  }

  async function apiMarketFrameList(me, body) {
    var res = await sb.rpc('list_frame', {
      p_frame: String(body.frame_code || ''),
      p_price: Number(body.price) || 0
    });
    if (res.error) fail(ruErr(res.error.message));
    return { listing_id: Number(res.data) };
  }

  async function apiMarketPrice(me, body) {
    var res = await sb.rpc('update_listing', {
      p_listing: Number(body.listing_id) || 0,
      p_price: Number(body.price) || 0
    });
    if (res.error) fail(ruErr(res.error.message));
    return { ok: true };
  }

  async function apiMarketList(me, body) {
    var res = await sb.rpc('list_gift', {
      p_gift_send: Number(body.gift_send_id) || 0,
      p_price: Number(body.price) || 0
    });
    if (res.error) fail(ruErr(res.error.message));
    return { listing_id: Number(res.data) };
  }

  async function apiMarketCancel(me, body) {
    var res = await sb.rpc('cancel_listing', { p_listing: Number(body.listing_id) || 0 });
    if (res.error) fail(ruErr(res.error.message));
    return { ok: true };
  }

  async function apiMarketBuy(me, body) {
    var res = await sb.rpc('buy_listing', { p_listing: Number(body.listing_id) || 0 });
    if (res.error) fail(ruErr(res.error.message));
    var prof = await sb.from('profiles').select('coins,frame').eq('id', me.id).maybeSingle();
    meCache = Object.assign({}, meCache, {
      coins: Number((prof.data && prof.data.coins) || 0),
      frame: (prof.data && prof.data.frame) || (meCache && meCache.frame) || ''
    });
    return {
      code: res.data,
      coins: Number((prof.data && prof.data.coins) || 0),
      frame: (prof.data && prof.data.frame) || ''
    };
  }

  async function apiGiftBuy(me, body) {
    var res = await sb.rpc('buy_gift', {
      p_gift: Number(body.gift_id) || 0,
      p_style: String(body.style || 'classic')
    });
    if (res.error) fail(ruErr(res.error.message));
    meCache = Object.assign({}, meCache, { coins: Number(res.data) });
    return { coins: Number(res.data), style: String(body.style || 'classic') };
  }

  async function apiGiftTransfer(me, body) {
    var res = await sb.rpc('transfer_gift', {
      p_gift_send: Number(body.gift_send_id) || 0,
      p_to: body.to_user_id
    });
    if (res.error) fail(ruErr(res.error.message));
    return { ok: true };
  }

  async function apiUserGifts(q) {
    var uid = q.get('user_id');
    if (!uid) fail('Не указан пользователь');
    var rows = await sb.from('gift_sends').select('id,gift_id,from_id,note,created_at,serial,style,level')
      .eq('to_id', uid).order('id', { ascending: false }).limit(60);
    if (rows.error) fail(rows.error.message);
    var gifts = await sb.from('gifts').select('id,code');
    var codeById = {};
    (gifts.data || []).forEach(function (g) { codeById[g.id] = g.code; });
    var fromIds = [];
    (rows.data || []).forEach(function (r) { if (r.from_id && fromIds.indexOf(r.from_id) < 0) fromIds.push(r.from_id); });
    var names = {};
    if (fromIds.length) {
      var pr = await sb.from('profiles').select('id,display_name').in('id', fromIds);
      (pr.data || []).forEach(function (x) { names[x.id] = x.display_name; });
    }
    return { gifts: (rows.data || []).map(function (r) {
      return {
        id: r.id,
        code: codeById[r.gift_id] || 'gift',
        serial: r.serial || null,
        style: r.style || 'classic',
        level: Math.min(3, Math.max(1, Number(r.level || 1))),
        from: names[r.from_id] || '',
        note: r.note || '',
        ts: Date.parse(r.created_at)
      };
    }) };
  }

  async function apiStickerSend(body, me) {
    await ensureCanPost(body.chat_id, me);
    var url = String(body.url || '');
    if (!url) fail('Нет стикера');
    var m = await insertAndReturn(body.chat_id, {
      chat_id: body.chat_id,
      user_id: me.id,
      kind: 'sticker',
      media_url: url
    });
    return { message: m };
  }

  async function apiBeta(me) {
    var res = await sb.from('beta_requests').select('id,status,created_at,contact,about')
      .eq('user_id', me.id).order('id', { ascending: false }).limit(1);
    if (res.error) fail(res.error.message);
    var row = (res.data && res.data[0]) || null;
    return { request: row ? { id: row.id, status: row.status, ts: Date.parse(row.created_at), contact: row.contact, about: row.about } : null, beta: !!(me && me.beta) };
  }

  async function apiBetaApply(me, body) {
    var res = await sb.rpc('apply_beta', {
      p_contact: String(body.contact || '').trim(),
      p_about: String(body.about || '').trim()
    });
    if (res.error) fail(ruErr(res.error.message));
    return { ok: true };
  }

  async function apiPush(me, body) {
    var r = await callFn('push', body || {});
    if (!r.ok) fail((r.data && r.data.error) || 'Не удалось настроить уведомления');
    return r.data;
  }

  async function apiReport(body, me) {
    var kind = ['message', 'user', 'bug', 'other'].indexOf(String(body.kind)) >= 0 ? String(body.kind) : 'message';
    var row = {
      reporter_id: me.id,
      kind: kind,
      reason: String(body.reason || '').slice(0, 300)
    };

    if (kind === 'message') {
      var mid = Number(body.message_id || 0);
      if (!mid) fail('Не указано сообщение');
      var m = await sb.from('messages').select('id,chat_id').eq('id', mid).maybeSingle();
      if (!m.data) fail('Сообщение не найдено');
      row.message_id = mid;
      row.chat_id = m.data.chat_id;
    } else if (kind === 'user') {
      if (!body.target_user) fail('Не указан пользователь');
      row.target_user = body.target_user;
    } else if (kind === 'bug') {
      row.contact = String(body.contact || '').slice(0, 120);
      row.meta = body.meta || null;
    }

    var ins = await sb.from('reports').insert(row);
    if (ins.error) fail(ins.error.message);
    return { ok: true };
  }

  async function messageById(id, me) {
    var r = await sb.from('messages').select(MSG).eq('id', id).maybeSingle();
    if (r.error) schemaHint(r.error);
    if (!r.data) fail('Сообщение не найдено');
    await withAuthors(r.data, true);
    var m = msgJson(r.data);
    await attachReactions([m], me.id);
    return m;
  }

  function schemaHint(err) {
    var m = String((err && err.message) || '');
    if (/does not exist|schema cache|permission denied|0 rows|no rows/i.test(m)) {
      fail('Нужна миграция Supabase: выполните supabase/migrations/003_messages.sql');
    }
    fail(m);
  }

  async function apiEdit(body, me) {
    var id = Number(body.id);
    var text = String(body.text || '').trim();
    if (!id) fail('Сообщение не найдено');
    if (!text) fail('Пустое сообщение');
    var cur = await sb.from('messages').select('user_id,kind,deleted').eq('id', id).maybeSingle();
    if (cur.error) schemaHint(cur.error);
    if (!cur.data) fail('Сообщение не найдено');
    if (cur.data.user_id !== me.id) fail('Можно изменять только свои сообщения');
    if (cur.data.kind !== 'text') fail('Изменять можно только текст');
    if (cur.data.deleted) fail('Сообщение удалено');
    var upd = await sb.from('messages')
      .update({ text: text, edited_at: new Date().toISOString() })
      .eq('id', id).select('id').single();
    if (upd.error) schemaHint(upd.error);
    return { message: await messageById(id, me) };
  }

  async function apiDeleteMessage(body, me) {
    var id = Number(body.id);
    if (!id) fail('Сообщение не найдено');
    var cur = await sb.from('messages').select('user_id').eq('id', id).maybeSingle();
    if (cur.error) schemaHint(cur.error);
    if (!cur.data) fail('Сообщение не найдено');
    if (cur.data.user_id !== me.id) fail('Можно удалять только свои сообщения');
    var upd = await sb.from('messages')
      .update({ deleted: true, text: null, media_url: null })
      .eq('id', id).select('id').single();
    if (upd.error) schemaHint(upd.error);
    await sb.from('message_reactions').delete().eq('message_id', id);
    return { message: await messageById(id, me) };
  }

  async function apiForward(body, me) {
    var id = Number(body.id);
    var cid = String(body.chat_id || '');
    await ensureCanPost(cid, me);
    var src = await sb.from('messages').select(MSG).eq('id', id).maybeSingle();
    if (src.error) schemaHint(src.error);
    if (!src.data || src.data.deleted) fail('Сообщение не найдено');
    await withAuthors(src.data, true);
    var author = (src.data.profiles && src.data.profiles.display_name) || '';
    var ins = await sb.from('messages').insert({
      chat_id: cid,
      user_id: me.id,
      kind: src.data.kind,
      text: src.data.text,
      media_url: src.data.media_url,
      duration: src.data.duration,
      forwarded_from: author
    }).select('id').single();
    if (ins.error) schemaHint(ins.error);
    await sb.from('reads').upsert(
      { chat_id: cid, user_id: me.id, last_id: ins.data.id },
      { onConflict: 'chat_id,user_id' }
    );
    return { message: await messageById(ins.data.id, me) };
  }

  async function apiReaction(body, me) {
    var id = Number(body.message_id);
    var emoji = String(body.emoji || '').trim().slice(0, 8);
    if (!id) fail('Сообщение не найдено');
    var cur = await sb.from('messages').select('deleted').eq('id', id).maybeSingle();
    if (!cur.data || cur.data.deleted) fail('Сообщение не найдено');

    var ex = await sb.from('message_reactions')
      .select('emoji').eq('message_id', id).eq('user_id', me.id).maybeSingle();
    if (ex.data && ex.data.emoji === emoji) {
      await sb.from('message_reactions').delete().eq('message_id', id).eq('user_id', me.id);
    } else if (ex.data) {
      await sb.from('message_reactions').update({ emoji: emoji })
        .eq('message_id', id).eq('user_id', me.id);
    } else {
      var ins = await sb.from('message_reactions').insert({ message_id: id, user_id: me.id, emoji: emoji });
      if (ins.error) {
        if (/relation .* does not exist|schema cache/i.test(ins.error.message)) {
          fail('В базе нет реакций: выполните supabase/migrations/003_messages.sql');
        }
        fail(ins.error.message);
      }
    }

    var r = await sb.from('message_reactions').select('emoji,user_id').eq('message_id', id);
    var map = {};
    (r.data || []).forEach(function (x) {
      map[x.emoji] = map[x.emoji] || { emoji: x.emoji, count: 0, me: false };
      map[x.emoji].count++;
      if (x.user_id === me.id) map[x.emoji].me = true;
    });
    return { message_id: id, reactions: Object.keys(map).map(function (k) { return map[k]; }) };
  }

  async function loadNew(after, meId) {
    var res = await sb.from('messages').select(MSG).gt('id', after)
      .or('expires_at.is.null,expires_at.gt.' + new Date().toISOString())
      .order('id', { ascending: true }).limit(200);
    if (res.error) fail(res.error.message);
    await withAuthors(res.data);
    var list = (res.data || []).map(msgJson);
    await attachReactions(list, meId);
    var byChat = {};
    (res.data || []).forEach(function (m) {
      if (m.kind === 'poll') (byChat[m.chat_id] = byChat[m.chat_id] || []).push(m.id);
    });
    for (var cid in byChat) {
      var subset = list.filter(function (m) { return m.chat_id === cid; });
      await attachPolls(subset, cid);
    }
    return list;
  }

  var chatsCache = null;
  var chatsTs = 0;

  var presTs = 0;
  async function touchPresence(me) {
    if (!me || me.hide_online) return;
    var now = Date.now();
    if (now - presTs < 30000) return;
    presTs = now;
    try {
      await sb.rpc('touch_presence');
    } catch (e) {}
  }

  async function apiSync(after, me) {
    touchPresence(me);
    // первый запрос после входа отдаём сразу, чтобы список чатов появился
    // без ожидания; дальше держим соединение до 20 секунд
    if (syncCalls++ === 0) {
      return { messages: [], chats: await loadChats(), now: Date.now() };
    }

    // список чатов пересобираем не чаще раза в 2 секунды:
    // иначе каждое сообщение ждёт тяжёлый запрос и приходит с задержкой
    var deadline = Date.now() + 12000;
    if (!chatsCache || (Date.now() - chatsTs) > 2000) {
      chatsCache = await loadChats();
      chatsTs = Date.now();
    }
    var chats = chatsCache;

    var lastAccess = Date.now();
    for (;;) {
      if (Date.now() - lastAccess > 2500) {
        await refreshAccess(me);
        lastAccess = Date.now();
        if (me.banned) { await signOutLocal(); failCode('Аккаунт забанен администрацией', 'BANNED', 403); }
        if (me.beta_pending && !me.beta) { await signOutLocal(); failCode('Приложение находится в бете — дождитесь одобрения заявки', 'BETA_PENDING', 403); }
      }
      var msgs = await loadNew(after, me.id);
      if (msgs.length) {
        return { messages: msgs.map(stripRt), chats: chats, now: Date.now() };
      }
      if (Date.now() >= deadline) {
        return { messages: [], chats: chats, now: Date.now() };
      }

      // ждём либо realtime-событие (мгновенно), либо таймер
      var evt = await new Promise(function (resolve) {
        var tm = setTimeout(function () { rtWake = null; resolve(null); }, 400);
        rtWake = function (m) { clearTimeout(tm); resolve(m); };
        if (!rtChannel) wakeSync([]);
      });

      if (evt && evt.length) {
        var fresh = await loadNew(after, me.id);
        if (fresh.length) {
          return { messages: fresh, chats: chats, now: Date.now() };
        }
      }
    }
  }

  function stripRt(m) { if (m && m._rt) return {}; return m; }

  // ---------------- маршрутизация ----------------

  async function handle(path, method, rawBody) {
    var url = new URL(path, location.origin);
    var p = url.pathname;
    var q = url.searchParams;

    // после любого изменения список чатов пересоберём при следующем опросе
    if (method === 'POST') { chatsCache = null; chatsTs = 0; }

    var json = null;
    if (typeof rawBody === 'string' && rawBody) {
      try { json = JSON.parse(rawBody); } catch (e) { json = {}; }
    }

    if (p === '/api/me') return apiMe();
    if (p === '/api/register' && method === 'POST') return apiRegister(json || {});
    if (p === '/api/login' && method === 'POST') return apiLogin(json || {});
    if (p === '/api/logout') {
      await sb.auth.signOut();
      meCache = null;
      peerCache = {};
      peerTs = {};
      extrasCache = {};
      extrasTs = {};
      syncCalls = 0;
      teardownRealtime();
      return { ok: true };
    }

    var me = await ensureMe();
    if (!me) {
      var e = new Error('Нужно войти в аккаунт');
      e.status = 401;
      throw e;
    }
    await refreshAccess(me);
    if (me.banned) {
      await signOutLocal();
      failCode('Аккаунт забанен администрацией', 'BANNED', 403);
    }
    if (me.beta_pending && !me.beta) {
      await signOutLocal();
      failCode('Приложение находится в бете — дождитесь одобрения заявки', 'BETA_PENDING', 403);
    }

    if (p === '/api/sync') return apiSync(Number(q.get('after')) || 0, me);
    if (p === '/api/chats') return { chats: await loadChats() };
    if (p === '/api/users') return apiUsers(q);
    if (p === '/api/channels') return apiChannels(q);
    if (p === '/api/channel/preview') return apiChannelPreview(q);
    if (p === '/api/search') return apiSearch(q);
    if (p === '/api/resolve') return apiResolve(q);
    if (p === '/api/media/search') return apiMediaSearch(q);
    if (p === '/api/chat/members') return apiChatMembers(q, me);
    if (p === '/api/chat/stats') return apiChatStats(q, me);
    if (p === '/api/chat/media') return apiChatMedia(q, me);
    if (p === '/api/user/stats') return apiUserStats(q);
    if (p === '/api/chat/role' && method === 'POST') return apiSetRole(json || {});
    if (p === '/api/chat/member' && method === 'POST') return apiAddMember(json || {});
    if (p === '/api/chat/leave' && method === 'POST') return apiLeaveChat(json || {});
    if (p === '/api/chat/pin' && method === 'POST') return apiPin(json || {});
    if (p === '/api/channels/mine') return apiMyChannel();
    if (p === '/api/user/channel') return apiUserChannel(q);
    if (p === '/api/profile/music' && method === 'POST') return apiProfileMusic(rawBody, me);
    if (p === '/api/profile/music/remove' && method === 'POST') return apiProfileMusicRemove(me);
    if (p === '/api/chat/update' && method === 'POST') return apiChatUpdate(json || {});
    if (p === '/api/chat/requests') return apiChatRequests(q);
    if (p === '/api/chat/request' && method === 'POST') return apiChatRequest(json || {});
    if (p === '/api/chat/request-decide' && method === 'POST') return apiChatRequestDecide(json || {});
    if (p === '/api/chat/avatar' && method === 'POST') return apiChatAvatar(q, rawBody, me);
    if (p === '/api/chats/join' && method === 'POST') return apiJoin(json || {});
    if (p === '/api/user') return apiUser(q);
    if (p === '/api/chats/dm' && method === 'POST') return apiDm(json || {});
    if (p === '/api/chats/group' && method === 'POST') return apiGroup(json || {});
    if (p === '/api/messages' && method === 'GET') return apiMessages(q, me);
    if (p === '/api/messages' && method === 'POST') return apiSend(json || {}, me);
    if (p === '/api/poll' && method === 'POST') return apiCreatePoll(json || {}, me);
    if (p === '/api/poll/vote' && method === 'POST') return apiPollVote(json || {});
    if (p === '/api/poll/state') return apiPollState(q);
    if (p === '/api/market') return apiMarket(me);
    if (p === '/api/market/list' && method === 'POST') return apiMarketList(me, json || {});
    if (p === '/api/market/frame' && method === 'POST') return apiMarketFrameList(me, json || {});
    if (p === '/api/market/price' && method === 'POST') return apiMarketPrice(me, json || {});
    if (p === '/api/market/cancel' && method === 'POST') return apiMarketCancel(me, json || {});
    if (p === '/api/market/buy' && method === 'POST') return apiMarketBuy(me, json || {});
    if (p === '/api/gift/buy' && method === 'POST') return apiGiftBuy(me, json || {});
    if (p === '/api/gift/exchange' && method === 'POST') return apiGiftExchange(me, json || {});
    if (p === '/api/gift/wheel') return apiGiftWheelInfo(q);
    if (p === '/api/gift/wheel-spin' && method === 'POST') return apiGiftWheelSpin(me, json || {});
    if (p === '/api/frame/upgrade' && method === 'POST') return apiFrameUpgrade(me, json || {});
    if (p === '/api/frame/buy' && method === 'POST') return apiFrameBuy(me, json || {});
    if (p === '/api/gift/transfer' && method === 'POST') return apiGiftTransfer(me, json || {});
    if (p === '/api/shop') return apiShop(me);
    if (p === '/api/gift' && method === 'POST') return apiGift(me, json || {});
    if (p === '/api/shop/buy' && method === 'POST') return apiShopBuy(me, json || {});
    if (p === '/api/bonus' && method === 'POST') return apiBonus(me);
    if (p === '/api/frame' && method === 'POST') return apiFrame(me, json || {});
    if (p === '/api/stickers') return apiStickers(me);
    if (p === '/api/stickers/pack' && method === 'POST') return apiStickerCreate(me, json || {});
    if (p === '/api/stickers/upload' && method === 'POST') return apiStickerUpload(q, rawBody, me);
    if (p === '/api/user/gifts') return apiUserGifts(q);
    if (p === '/api/sticker/send' && method === 'POST') return apiStickerSend(json || {}, me);
    if (p === '/api/beta') return apiBeta(me);
    if (p === '/api/beta/apply' && method === 'POST') return apiBetaApply(me, json || {});
    if (p === '/api/push' && method === 'POST') return apiPush(me, json || {});
    if (p === '/api/report' && method === 'POST') return apiReport(json || {}, me);
    if (p === '/api/stories' && method === 'GET') return apiStories(me);
    if (p === '/api/story/upload' && method === 'POST') return apiStoryUpload(q, rawBody, me);
    if (p === '/api/story/create' && method === 'POST') return apiStoryCreate(json || {}, me);
    if (p === '/api/story/view' && method === 'POST') return apiStoryView(json || {}, me);
    if (p === '/api/story/delete' && method === 'POST') return apiStoryDelete(json || {}, me);
    if (p === '/api/story/comments' && method === 'GET') return apiStoryComments(q, me);
    if (p === '/api/story/comment' && method === 'POST') return apiStoryComment(json || {}, me);
    if (p === '/api/upload' && method === 'POST') return apiUpload(q, rawBody, me);
    if (p === '/api/vip/activate' && method === 'POST') return apiVipActivate(json || {});
    if (p === '/api/bot/premium') return apiBotPremium(me);
    if (p === '/api/bot/premium/settings' && method === 'POST') return apiBotPaySettings(json || {});
    if (p === '/api/bot/premium/da-connect' && method === 'POST') return apiDaConnect(json || {});
    if (p === '/api/bot/premium/order' && method === 'POST') return apiBotOrder(json || {});
    if (p === '/api/bot/premium/paid' && method === 'POST') return apiBotPaid(json || {});
    if (p === '/api/bot/premium/admin/orders') return apiBotAdminOrders();
    if (p === '/api/bot/premium/admin/confirm' && method === 'POST') return apiBotAdminConfirm(json || {});
    if (p === '/api/read' && method === 'POST') return apiRead(json || {}, me);
    if (p === '/api/typing' && method === 'POST') return apiTyping(json || {}, me);
    if (p === '/api/profile' && method === 'POST') return apiProfile(json || {}, me);
    if (p === '/api/avatar' && method === 'POST') return apiAvatar(rawBody, me);
    if (p === '/api/message/edit' && method === 'POST') return apiEdit(json || {}, me);
    if (p === '/api/message/delete' && method === 'POST') return apiDeleteMessage(json || {}, me);
    if (p === '/api/message/forward' && method === 'POST') return apiForward(json || {}, me);
    if (p === '/api/reaction' && method === 'POST') return apiReaction(json || {}, me);

    var nf = new Error('Не найдено');
    nf.status = 404;
    throw nf;
  }

  var origFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.indexOf('/api/') !== 0) return origFetch(input, init);

    init = init || {};
    var method = (init.method || (input && input.method) || 'GET').toUpperCase();

    return handle(url, method, init.body).then(function (data) {
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }).catch(function (err) {
      return new Response(JSON.stringify({ error: err.message || 'Ошибка', code: err.code || undefined }), {
        status: err.status || 400,
        headers: { 'Content-Type': 'application/json' }
      });
    });
  };
})();
