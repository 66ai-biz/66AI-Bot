/* 66AI Chat — client (zero dependencies) */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const DICT = window.I18N;
  const STORE = {
    token: '66ai.token', lang: '66ai.lang', theme: '66ai.theme',
    ai: '66ai.ai', aiKey: '66ai.aiKey', room: '66ai.room', aiMode: '66ai.aiMode',
    view: '66ai.view', viewV2: '66ai.viewV2', aiModeV2: '66ai.aiModeV2', aiSession: '66ai.aiSession'
  };
  const EMOJIS = ['😀','😄','😊','😍','🤔','😎','🥳','🙌','👍','👏','❤️','🔥','✨','🎉','💡','🚀','🤝','✅','📌','🧠','🌐','🔒','⚖️','🛠️','📚','☕','🐱','🌈','💬','⭐','🙏','🤖'];

  const state = {
    token: localStorage.getItem(STORE.token) || '',
    config: null, trial: null, cmSync: null,
    user: null, users: [], rooms: [], messages: [],
    friends: [], friendRequests: [], posts: [], postCounts: { friends: 0, public: 0 },
    view: localStorage.getItem(STORE.viewV2)
      ? (localStorage.getItem(STORE.view) || 'assistant')
      : 'assistant',
    postScope: 'friends', postAttachment: null, searchResults: [], groupInfoRoomId: null,
    admin: null, editingKbId: null,
    currentRoom: null, lang: localStorage.getItem(STORE.lang) || (navigator.language.startsWith('zh') ? 'zh' : 'en'),
    theme: localStorage.getItem(STORE.theme) || 'light',
    ai: { preset: '66ai', base: 'https://api2.66ai.biz', model: 'z-ai/glm-5.3-flash', system: "You are 66AI Assistant, a helpful bilingual assistant. Reply in the user's language." },
    aiKey: sessionStorage.getItem(STORE.aiKey) || '',
    aiMode: localStorage.getItem(STORE.aiModeV2)
      ? localStorage.getItem(STORE.aiMode) !== 'off'
      : true,
    es: null, sending: false, search: '', authMode: 'login', socialTimer: null,
    aiSessions: [], aiSession: null, aiSending: false, aiSendingTimer: null
  };
  try { state.ai = Object.assign(state.ai, JSON.parse(localStorage.getItem(STORE.ai) || '{}')); } catch {}
  if (state.ai.preset === '66ai' && state.ai.model === '66ai') state.ai.model = 'z-ai/glm-5.3-flash';
  if (!['zh', 'en'].includes(state.lang)) state.lang = 'zh';
  if (!['assistant', 'chat', 'contacts', 'moments', 'admin'].includes(state.view)) state.view = 'assistant';

  const t = (key, vars) => {
    let s = (DICT[state.lang] && DICT[state.lang][key]) || DICT.en[key] || key;
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v);
    return s;
  };
  const roomName = r => (state.lang === 'zh' && r.nameZh) ? r.nameZh : r.name;
  const avatarText = name => String(name || '?').trim().slice(0, 1).toUpperCase();
  const timeOf = ts => new Date(ts).toLocaleTimeString(state.lang === 'zh' ? 'zh-CN' : 'en-US', { hour: '2-digit', minute: '2-digit' });
  const dateOf = ts => new Date(ts).toLocaleString(state.lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

  function makeEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }
  function avatar(name, extra = '') {
    return makeEl('span', 'avatar avatar-sm' + (extra ? ' ' + extra : ''), avatarText(name));
  }
  function isMember() { return !!(state.user && !state.user.isGuest && !state.user.isBot); }

  let toastTimer = null;
  function toast(msg) {
    const el = $('toast'); el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
  }
  function handleCommonError(err) {
    if (!err) return toast(t('toastError'));
    if (err.code === 'TRIAL_EXPIRED') {
      state.trial = { allowed: false, remainingMs: 0 };
      updateTrialBanner(); toast(t('trialExpiredToast')); openRegisterModal(); return;
    }
    if (err.code === 'REGISTER_REQUIRED') {
      toast(t('registerRequired')); openRegisterModal(); return;
    }
    if (err.code === 'USER_DELETED' || err.code === 'CM_USER_BANNED' || err.code === 'CM_SESSION_EXPIRED') {
      state.token = ''; localStorage.removeItem(STORE.token); state.user = null;
      if (state.es) { state.es.close(); state.es = null; }
      toast(err.code === 'CM_USER_BANNED' ? t('cmUserBanned')
        : err.code === 'CM_SESSION_EXPIRED' ? t('cmSessionExpired') : t('userDeleted'));
      openRegisterModal(); return;
    }
    if (err.code === 'MODERATION_BLOCKED') {
      const cat = err.hit ? (state.lang === 'zh' ? err.hit.labelZh : err.hit.labelEn) : 'content';
      toast(t('modBlocked', { category: cat, n: err.violations || 1 })); return;
    }
    if (err.code === 'ADMIN_REQUIRED') { toast(t('adminRequired')); return; }
    if (err.code === 'COMPLIANCE_REJECTED') {
      toast(state.lang === 'zh' ? '合规限制：不允许第三方私有协议接入' : 'Compliance: third-party private protocol access is not allowed'); return;
    }
    const map = {
      ALREADY_FRIENDS: 'alreadyFriend', REQUEST_EXISTS: 'requestExists',
      NOT_FRIENDS: 'notFriends', CANNOT_ADD_SELF: 'cannotAddSelf',
      NOT_YOUR_POST: 'notFriends'
    };
    toast(map[err.code] ? t(map[err.code]) : t('toastError'));
  }
  async function api(path, opts = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    if (state.token) headers.Authorization = `Bearer ${state.token}`;
    const res = await fetch(path, Object.assign({}, opts, { headers }));
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `HTTP ${res.status}`);
      err.code = data.error;
      throw err;
    }
    return data;
  }

  /* ---------- views & i18n ---------- */
  function setView(view) {
    state.view = view;
    localStorage.setItem(STORE.view, view);
    localStorage.setItem(STORE.viewV2, '1');
    ['assistant', 'chat', 'contacts', 'moments', 'admin'].forEach(v => {
      $('panel' + v[0].toUpperCase() + v.slice(1)).hidden = v !== view;
      $('view' + v[0].toUpperCase() + v.slice(1)).hidden = v !== view;
    });
    document.querySelectorAll('.main-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    $('sidebar').classList.remove('open');
    if (view === 'assistant') {
      if (state.token) loadAiSessions().catch(handleCommonError);
      else renderAssistantMessages();
    }
    if (view === 'contacts') refreshSocial().catch(handleCommonError);
    if (view === 'moments') loadPosts().catch(handleCommonError);
    if (view === 'admin') loadAdmin().catch(handleCommonError);
    renderHeader();
    updateAiModeChip();
  }

  function setI18nText(el, text) {
    if (text === undefined || text === null) return;
    // Preserve nested elements (e.g. count chips inside headings) when translating.
    if (!el.children.length) { el.textContent = text; return; }
    const textNodes = [...el.childNodes].filter(n => n.nodeType === 3);
    if (!textNodes.length) { el.insertBefore(document.createTextNode(text), el.firstChild); return; }
    const trailing = (textNodes[0].nodeValue || '').match(/\s+$/)?.[0] || '';
    textNodes[0].nodeValue = text + trailing;
    for (let i = 1; i < textNodes.length; i++) textNodes[i].remove();
  }

  function applyI18n() {
    document.documentElement.lang = state.lang === 'zh' ? 'zh-CN' : 'en';
    document.querySelectorAll('[data-i18n]').forEach(el => setI18nText(el, t(el.dataset.i18n)));
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
    document.querySelectorAll('[data-i18n-title]').forEach(el => { el.title = t(el.dataset.i18nTitle); });
    $('langSelect').value = state.lang;
    $('themeSelect').value = state.theme;
    document.documentElement.dataset.theme = state.theme;
    $('thinkingText').textContent = t('thinking');
    $('authSubmit').textContent = t(state.authMode === 'login' ? 'login' : 'register');
    updateAiModeChip(); updateAssistantModelUi(); updateTrialBanner(); updateAccountStatus(); renderNav();
    renderRooms(); renderUsers(); renderMessages(); renderHeader();
    renderAiSessions(); renderAssistantMessages();
    renderSideRequests(); renderSideFriends(); renderSidePosts();
    renderRequests(); renderFriendGrid(); renderFeed(); renderSearchResults(); renderAdmin();
  }

  function updateAccountStatus() {
    const el = $('accountStatus');
    if (!state.user) { el.hidden = true; return; }
    el.hidden = false;
    if (state.user.isGuest) el.textContent = t('accountGuest');
    else {
      const sub = state.user.summary && state.user.summary.sub;
      const active = sub && (sub.text || sub.analysis || sub.fp);
      const pts = state.user.points || (state.user.summary && state.user.summary.points);
      const pointsText = pts ? ` · ${t('points')}: ${Object.values(pts).reduce((a, b) => a + (Number(b) || 0), 0)}` : '';
      el.textContent = `${t('accountCm')} · ${active ? t('accountMember') : t('accountTrial')}${pointsText}`;
    }
    $('contactsGuestHint').hidden = isMember();
    const syncInfo = $('cmSyncInfo');
    if (syncInfo) {
      const s = state.cmSync || state.config && state.config.cm;
      syncInfo.hidden = false;
      syncInfo.textContent = state.user.isGuest ? ''
        : `${t('cmUsernameLabel')}: ${state.user.cmUsername || state.user.username}`
          + (s && s.lastSyncAt ? ` · ${dateOf(s.lastSyncAt)}` : '');
    }
  }

  function updateTrialBanner() {
    const guest = state.user && state.user.isGuest;
    const trial = state.trial;
    const expired = !!(guest && trial && trial.allowed === false);
    const left = trial ? Math.max(0, trial.remaining !== undefined ? trial.remaining : (trial.allowed ? 1 : 0)) : 1;
    for (const [bannerId, textId] of [['trialBanner', 'trialText'], ['assistantTrialBanner', 'assistantTrialText']]) {
      const banner = $(bannerId);
      if (!banner) continue;
      banner.hidden = !guest;
      if (!guest) continue;
      banner.classList.toggle('expired', expired);
      $(textId).textContent = expired ? t('trialExpiredBanner') : t('trialBanner', { count: left });
    }
    $('composerLock').hidden = !expired;
    $('assistantLock').hidden = !expired;
    // Keep the send button clickable so clicking always explains why and opens login,
    // instead of silently doing nothing with a disabled control.
    $('sendBtn').classList.toggle('locked', expired);
    $('assistantSendBtn').classList.toggle('locked', expired);
    $('sendBtn').disabled = !!state.sending;
    $('assistantSendBtn').disabled = !!state.aiSending;
    $('attachBtn').disabled = expired || !!state.sending;
  }

  function renderHeader() {
    const r = state.currentRoom;
    $('membersBtn').hidden = !(r && r.type === 'group' && Array.isArray(r.memberIds) && state.view === 'chat');
    if (state.view !== 'chat' || !r) return;
    $('roomTitle').textContent = roomName(r);
    $('roomTopic').textContent = r.topic || '';
    $('roomAiBadge').hidden = !r.aiEnabled;
  }

  function renderNav() {
    const pending = state.friendRequests.filter(f => f.status === 'pending' && f.targetId === state.user?.id).length;
    const btn = document.querySelector('.main-nav-btn[data-view="contacts"]');
    if (btn) {
      let dot = btn.querySelector('.nav-dot');
      if (pending > 0) {
        if (!dot) { dot = makeEl('span', 'nav-dot'); btn.appendChild(dot); }
        dot.textContent = String(pending);
      } else if (dot) dot.remove();
    }
    const reqCount = $('reqCount'); if (reqCount) reqCount.textContent = String(pending);
    const pendingBadge = $('pendingBadge'); if (pendingBadge) pendingBadge.textContent = String(pending);
  }

  function renderRooms() {
    const q = state.search.trim().toLowerCase();
    const list = state.rooms.filter(r => !q || roomName(r).toLowerCase().includes(q) || (r.topic || '').toLowerCase().includes(q));
    $('roomCount').textContent = String(state.rooms.length);
    const box = $('roomList'); box.textContent = '';
    if (!list.length) {
      const d = makeEl('div', 'hint', t('noRooms')); d.style.padding = '10px'; box.appendChild(d); return;
    }
    for (const r of list) {
      const btn = makeEl('button', 'room-item' + (state.currentRoom && state.currentRoom.id === r.id ? ' active' : ''));
      const ico = makeEl('span', 'room-ico' + (r.aiEnabled ? ' ai' : ''), r.type === 'direct' ? '@' : r.aiEnabled ? '✦' : '#');
      const main = makeEl('span', 'room-item-main');
      const name = makeEl('span', 'room-item-name', roomName(r));
      if (r.aiEnabled) {
        const tag = makeEl('span', 'mini-ai', 'AI'); tag.style.marginLeft = '6px'; name.appendChild(tag);
      }
      const sub = makeEl('span', 'room-item-sub', r.topic || (state.lang === 'zh' ? '开放会话' : 'Open conversation'));
      main.append(name, sub);
      btn.append(ico, main);
      btn.addEventListener('click', () => selectRoom(r.id));
      box.appendChild(btn);
    }
  }

  function renderUsers() {
    $('onlineCount').textContent = String(state.users.length);
    const box = $('userList'); box.textContent = '';
    for (const u of state.users) {
      const row = makeEl('div', 'user-item');
      const av = makeEl('span', 'avatar avatar-sm' + (u.isBot ? ' bot' : ''), u.isBot ? '✦' : avatarText(u.displayName));
      const nm = makeEl('span', '', u.displayName);
      const dot = makeEl('span', 'presence');
      row.append(av, nm, dot); box.appendChild(row);
    }
  }

  function renderMessages() {
    const box = $('messages'); box.textContent = '';
    if (!state.messages.length) {
      const empty = makeEl('div', 'empty-state');
      const logo = document.createElement('img');
      logo.className = 'brand-mark-img'; logo.src = '/66ai-icon.jpg'; logo.alt = '66AI'; logo.style.width = '64px'; logo.style.height = '64px';
      empty.append(logo, makeEl('h2', '', t('emptyTitle')), makeEl('p', '', t('emptyDesc')));
      const btn = makeEl('button', 'btn btn-primary', t('emptyCta'));
      btn.addEventListener('click', () => openModal('modalRoom'));
      empty.appendChild(btn); box.appendChild(empty); return;
    }
    let lastDay = '';
    for (const m of state.messages) {
      const day = new Date(m.createdAt).toDateString();
      if (day !== lastDay) {
        lastDay = day;
        box.appendChild(makeEl('div', 'day-divider', new Date(m.createdAt).toLocaleDateString(state.lang === 'zh' ? 'zh-CN' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' })));
      }
      const mine = state.user && m.userId === state.user.id && !m.isBot;
      const row = makeEl('div', 'msg' + (mine ? ' me' : '') + (m.role === 'assistant' ? ' assistant' : '') + (m.kind === 'system' ? ' system' : ''));
      if (m.kind === 'system') {
        row.appendChild(makeEl('div', 'sys-pill', m.text)); box.appendChild(row); continue;
      }
      const av = makeEl('div', 'msg-avatar avatar' + (m.role === 'assistant' ? ' bot' : ''), m.role === 'assistant' ? '✦' : avatarText(m.author));
      const body = makeEl('div', 'msg-body');
      const meta = makeEl('div', 'msg-meta');
      meta.appendChild(makeEl('span', 'msg-author', mine ? t('authorYou') : m.author));
      if (m.broadcast) meta.appendChild(makeEl('span', 'badge badge-ai', t('broadcastBadge')));
      else if (m.role === 'assistant') meta.appendChild(makeEl('span', 'badge badge-ai', t('aiBadge')));
      meta.appendChild(makeEl('span', '', timeOf(m.createdAt)));
      if (m.aiMode) meta.appendChild(makeEl('span', 'msg-mode', t(m.aiMode === 'live' ? 'liveMode' : m.aiMode === 'fallback' ? 'fallbackMode' : 'demoMode')));
      const bubble = makeEl('div', 'msg-bubble');
      if (m.text) bubble.textContent = m.text;
      if (m.attachment) {
        const att = m.attachment;
        if ((att.mime || '').startsWith('image/')) {
          const img = document.createElement('img'); img.className = 'attachment-img'; img.src = att.url; img.alt = att.name;
          bubble.appendChild(img);
        } else {
          const a = makeEl('a', 'attachment', `📎 ${att.name} (${Math.ceil(att.size / 1024)} KB)`);
          a.href = att.url; a.download = att.name; bubble.appendChild(a);
        }
      }
      const actions = makeEl('div', 'msg-actions');
      const copy = makeEl('button', 'msg-action', t('copy'));
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(m.text || ''); toast(t('toastCopied')); } catch { toast(t('toastError')); }
      });
      actions.appendChild(copy);
      body.append(meta, bubble, actions);
      row.append(av, body);
      box.appendChild(row);
    }
    box.scrollTop = box.scrollHeight;
  }

  function updateAiModeChip() {
    const btn = $('aiModeBtn');
    btn.classList.toggle('on', state.aiMode);
    const accountReady = state.aiKey || (state.user && (state.user.hasAccount || state.user.hasOwnKey)) || !!state.config?.hasDefaultKey;
    $('aiModeState').textContent = accountReady ? (state.ai.model || '66ai') : t('demoMode');
  }

  async function selectRoom(id) {
    state.currentRoom = state.rooms.find(r => r.id === id) || null;
    if (!state.currentRoom) return;
    localStorage.setItem(STORE.room, id);
    // AI mode is an explicit user toggle — switching rooms must not silently turn it off.
    updateAiModeChip(); renderRooms(); renderHeader();
    try {
      const data = await api(`/api/rooms/${encodeURIComponent(id)}/messages`);
      state.messages = data.messages || [];
      renderMessages();
    } catch (err) { handleCommonError(err); }
  }

  /* ---------- social: friends, groups, posts ---------- */
  async function refreshSocial() {
    const data = await api('/api/rooms');
    state.rooms = data.rooms || [];
    state.users = data.users || [];
    state.friends = data.friends || [];
    state.friendRequests = data.friendRequests || [];
    state.postCounts = data.postCounts || state.postCounts;
    if (data.trial) state.trial = data.trial;
    if (state.currentRoom && !state.rooms.some(r => r.id === state.currentRoom.id)) state.currentRoom = null;
    updateTrialBanner(); renderNav(); renderRooms(); renderUsers(); renderHeader();
    renderSideRequests(); renderRequests(); renderSideFriends(); renderFriendGrid();
    return data;
  }

  function friendRow(u, actions = []) {
    const row = makeEl('div', 'friend-row');
    row.append(avatar(u.displayName));
    const meta = makeEl('div', 'friend-meta');
    meta.append(makeEl('b', '', u.displayName), makeEl('small', '', '@' + u.username));
    row.appendChild(meta);
    for (const a of actions) row.appendChild(a);
    return row;
  }
  function miniBtn(label, cls, fn) {
    const b = makeEl('button', 'mini-btn' + (cls ? ' ' + cls : ''), label);
    b.addEventListener('click', e => { e.stopPropagation(); fn(); });
    return b;
  }
  function renderSideRequests() {
    const box = $('sideRequests'); box.textContent = '';
    const incoming = state.friendRequests.filter(f => f.status === 'pending' && f.targetId === state.user?.id);
    if (!incoming.length) { box.appendChild(makeEl('div', 'empty-social', t('noRequests'))); return; }
    for (const r of incoming) {
      const row = friendRow(r.from, [
        miniBtn(t('accept'), 'primary', () => respondRequest(r.id, true)),
        miniBtn(t('decline'), '', () => respondRequest(r.id, false))
      ]);
      box.appendChild(row);
    }
  }
  function renderRequests() {
    const box = $('requestList'); box.textContent = '';
    const list = state.friendRequests.filter(f => f.status === 'pending');
    if (!list.length) { box.appendChild(makeEl('div', 'empty-social', t('noRequests'))); return; }
    for (const r of list) {
      const incoming = r.targetId === state.user?.id;
      const u = incoming ? r.from : r.to;
      if (!u) continue;
      const row = makeEl('div', 'request-row');
      row.append(avatar(u.displayName));
      const meta = makeEl('div', 'friend-meta');
      meta.append(makeEl('b', '', u.displayName), makeEl('small', '', '@' + u.username));
      if (r.message) meta.appendChild(makeEl('div', 'request-msg', r.message));
      row.appendChild(meta);
      const acts = makeEl('div', 'request-actions');
      if (incoming) {
        acts.append(
          miniBtn(t('accept'), 'primary', () => respondRequest(r.id, true)),
          miniBtn(t('decline'), '', () => respondRequest(r.id, false))
        );
      } else {
        acts.appendChild(miniBtn(t('cancelRequest'), '', () => respondRequest(r.id, false)));
      }
      row.appendChild(acts); box.appendChild(row);
    }
  }
  function renderSideFriends() {
    $('friendCount').textContent = String(state.friends.length);
    const badge = $('friendsBadge'); if (badge) badge.textContent = String(state.friends.length);
    const box = $('sideFriends'); box.textContent = '';
    if (!state.friends.length) { box.appendChild(makeEl('div', 'empty-social', t('noFriends'))); return; }
    for (const u of state.friends) {
      const row = friendRow(u, [miniBtn(t('chatNow'), 'primary', () => openDirectChat(u.id))]);
      row.addEventListener('click', () => openDirectChat(u.id));
      box.appendChild(row);
    }
  }
  function renderFriendGrid() {
    const box = $('friendGrid'); box.textContent = '';
    if (!state.friends.length) { box.appendChild(makeEl('div', 'empty-social', t('noFriends'))); return; }
    for (const u of state.friends) {
      const card = makeEl('div', 'friend-card');
      card.append(avatar(u.displayName));
      const meta = makeEl('div', 'friend-meta');
      meta.append(makeEl('b', '', u.displayName), makeEl('small', '', '@' + u.username));
      card.appendChild(meta);
      const acts = makeEl('div', 'request-actions');
      acts.append(
        miniBtn(t('chatNow'), 'primary', () => openDirectChat(u.id)),
        miniBtn(t('removeFriend'), '', () => removeFriend(u))
      );
      card.appendChild(acts); box.appendChild(card);
    }
  }
  function renderSearchResults() {
    const box = $('friendSearchResults'); box.textContent = '';
    for (const u of state.searchResults) {
      const row = makeEl('div', 'result-row');
      row.append(avatar(u.displayName));
      const meta = makeEl('div', 'friend-meta');
      meta.append(makeEl('b', '', u.displayName), makeEl('small', '', '@' + u.username));
      row.appendChild(meta);
      if (u.relation === 'friend') row.appendChild(miniBtn(t('chatNow'), 'primary', () => openDirectChat(u.id)));
      else if (u.relation === 'none') row.appendChild(miniBtn(t('sendRequest'), 'primary', () => sendFriendRequest(u)));
      else row.appendChild(miniBtn(u.relation === 'outgoing' ? t('cancelRequest') : t('accept'), '', () =>
        u.relation === 'outgoing' ? respondRequest(u.requestId, false) : respondRequest(u.requestId, true)));
      box.appendChild(row);
    }
  }

  async function doFriendSearch() {
    const q = $('friendSearch').value.trim();
    if (!q) { state.searchResults = []; return renderSearchResults(); }
    try {
      const data = await api('/api/users/search?q=' + encodeURIComponent(q));
      state.searchResults = data.users || [];
      renderSearchResults();
    } catch (err) { handleCommonError(err); }
  }
  async function sendFriendRequest(u) {
    try {
      const message = state.lang === 'zh' ? `你好，我是 ${state.user.displayName}` : `Hi, I'm ${state.user.displayName}`;
      await api('/api/friends/request', { method: 'POST', body: JSON.stringify({ targetUserId: u.id, message }) });
      toast(t('requestSent'));
      await doFriendSearch(); await refreshSocial();
    } catch (err) { handleCommonError(err); }
  }
  async function respondRequest(requestId, accept) {
    try {
      await api('/api/friends/respond', { method: 'POST', body: JSON.stringify({ requestId, accept }) });
      if (accept) toast(t('friendAdded'));
      await refreshSocial(); await doFriendSearch();
      if (state.view === 'moments') await loadPosts();
    } catch (err) { handleCommonError(err); }
  }
  async function removeFriend(u) {
    if (!confirm(state.lang === 'zh' ? `确定删除好友「${u.displayName}」？` : `Remove ${u.displayName} from friends?`)) return;
    try {
      await api('/api/friends/' + encodeURIComponent(u.id), { method: 'DELETE' });
      toast(t('friendRemoved'));
      await refreshSocial();
    } catch (err) { handleCommonError(err); }
  }
  async function openDirectChat(targetUserId) {
    try {
      const data = await api('/api/rooms/direct', { method: 'POST', body: JSON.stringify({ targetUserId }) });
      await refreshSocial();
      state.currentRoom = state.rooms.find(r => r.id === data.room.id) || data.room;
      setView('chat');
      await selectRoom(data.room.id);
    } catch (err) { handleCommonError(err); }
  }
  function openCreateGroup() {
    if (!isMember()) return handleCommonError({ code: 'REGISTER_REQUIRED' });
    const box = $('groupFriendList'); box.textContent = '';
    $('groupFriendCount').textContent = String(state.friends.length);
    if (!state.friends.length) box.appendChild(makeEl('div', 'empty-social', t('noFriends')));
    for (const u of state.friends) {
      const label = makeEl('label', 'group-check');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.value = u.id;
      label.append(cb, avatar(u.displayName), makeEl('span', '', u.displayName));
      box.appendChild(label);
    }
    openModal('modalGroup');
  }
  async function submitGroup(e) {
    e.preventDefault();
    const name = $('groupName').value.trim(); if (!name) return;
    const memberIds = [...document.querySelectorAll('#groupFriendList input:checked')].map(x => x.value);
    try {
      const data = await api('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ name, topic: $('groupTopic').value.trim(), memberIds })
      });
      closeModals(); e.target.reset();
      toast(t('groupCreated'));
      await refreshSocial();
      setView('chat');
      await selectRoom(data.room.id);
    } catch (err) { handleCommonError(err); }
  }
  function openGroupInfo() {
    const room = state.currentRoom;
    if (!room || !Array.isArray(room.memberIds)) return;
    state.groupInfoRoomId = room.id;
    $('groupInfoTitle').textContent = roomName(room);
    renderGroupMembers(room);
    const sel = $('inviteFriendSelect'); sel.textContent = '';
    const invitable = state.friends.filter(u => !room.memberIds.includes(u.id));
    if (!invitable.length) {
      const o = document.createElement('option'); o.value = ''; o.textContent = t('noInvitable'); sel.appendChild(o);
    } else for (const u of invitable) {
      const o = document.createElement('option'); o.value = u.id; o.textContent = `${u.displayName} (@${u.username})`; sel.appendChild(o);
    }
    $('leaveGroupBtn').hidden = room.ownerId === state.user?.id;
    openModal('modalGroupInfo');
  }
  function renderGroupMembers(room) {
    const box = $('groupMemberList'); box.textContent = '';
    box.appendChild(makeEl('div', 'hint', t('memberCount', { n: (room.memberIds || []).length })));
    for (const id of room.memberIds || []) {
      const u = state.users.find(x => x.id === id);
      if (u) box.appendChild(friendRow(u));
    }
  }
  async function inviteToGroup() {
    const id = $('inviteFriendSelect').value;
    if (!id || !state.groupInfoRoomId) return;
    try {
      const data = await api(`/api/rooms/${encodeURIComponent(state.groupInfoRoomId)}/members`, {
        method: 'POST', body: JSON.stringify({ userId: id })
      });
      renderGroupMembers(data.room);
      await refreshSocial();
    } catch (err) { handleCommonError(err); }
  }
  async function leaveGroup() {
    if (!state.groupInfoRoomId) return;
    try {
      await api(`/api/rooms/${encodeURIComponent(state.groupInfoRoomId)}/members/${encodeURIComponent(state.user.id)}`, { method: 'DELETE' });
      closeModals(); toast(t('toastSent'));
      await refreshSocial(); setView('chat');
    } catch (err) { handleCommonError(err); }
  }

  function renderSidePosts() {
    $('postCount').textContent = String(state.postCounts[state.postScope] || 0);
    const box = $('sidePosts'); box.textContent = '';
    if (!state.posts.length) { box.appendChild(makeEl('div', 'empty-social', t('noPosts'))); return; }
    for (const p of state.posts.slice(0, 12)) {
      const card = makeEl('div', 'side-post');
      card.append(makeEl('b', '', p.author), makeEl('p', '', p.text || '📎'),
        makeEl('small', '', `${p.scope === 'public' ? t('publicCircle') : t('friendsCircle')} · ${dateOf(p.createdAt)}`));
      card.addEventListener('click', () => {
        setScope(p.scope);
        document.getElementById('post_' + p.id)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      box.appendChild(card);
    }
  }
  function syncScopeButtons() {
    document.querySelectorAll('.scope-btn').forEach(b => b.classList.toggle('active', b.dataset.scope === state.postScope));
    $('postScope').value = state.postScope;
  }
  function setScope(scope) {
    state.postScope = scope;
    syncScopeButtons();
    loadPosts().catch(handleCommonError);
  }
  async function loadPosts() {
    const data = await api('/api/posts?scope=' + encodeURIComponent(state.postScope));
    state.posts = data.posts || [];
    renderFeed(); renderSidePosts();
  }
  function renderFeed() {
    const box = $('feedList'); box.textContent = '';
    if (!state.posts.length) { box.appendChild(makeEl('div', 'social-card empty-social', t('noPosts'))); return; }
    for (const p of state.posts) {
      const card = makeEl('div', 'post-card'); card.id = 'post_' + p.id;
      const head = makeEl('div', 'post-head');
      head.append(avatar(p.author));
      const meta = makeEl('div', 'friend-meta');
      meta.append(makeEl('b', '', p.author), makeEl('small', '', `@${p.authorUsername} · ${dateOf(p.createdAt)}`));
      head.append(meta, makeEl('span', 'scope-pill' + (p.scope === 'public' ? ' public' : ''),
        p.scope === 'public' ? t('publicCircle') : t('friendsCircle')));
      card.appendChild(head);
      if (p.text) card.appendChild(makeEl('div', 'post-text', p.text));
      if (p.attachment) {
        if ((p.attachment.mime || '').startsWith('image/')) {
          const img = document.createElement('img'); img.className = 'post-img'; img.src = p.attachment.url; img.alt = p.attachment.name;
          card.appendChild(img);
        } else {
          const a = makeEl('a', 'attachment', `📎 ${p.attachment.name}`); a.href = p.attachment.url; a.download = p.attachment.name;
          card.appendChild(a);
        }
      }
      const acts = makeEl('div', 'post-actions');
      const like = makeEl('button', 'post-action' + (p.liked ? ' liked' : ''), `${p.liked ? '♥' : '♡'} ${t('like')} ${p.likes || 0}`);
      like.addEventListener('click', () => toggleLike(p.id));
      acts.appendChild(like);
      if (p.authorId === state.user?.id) {
        const del = makeEl('button', 'post-action', t('deletePost'));
        del.addEventListener('click', () => deletePost(p.id));
        acts.appendChild(del);
      }
      card.appendChild(acts);
      if ((p.comments || []).length) {
        const cl = makeEl('div', 'post-comments');
        for (const c of p.comments) {
          const item = makeEl('div', 'comment-item');
          item.append(makeEl('b', '', c.author), document.createTextNode(c.text));
          cl.appendChild(item);
        }
        card.appendChild(cl);
      }
      const form = makeEl('form', 'comment-form');
      const input = makeEl('input', '', ''); input.placeholder = t('commentPlaceholder'); input.maxLength = 500;
      form.appendChild(input);
      const send = makeEl('button', 'mini-btn primary', t('comment'));
      form.appendChild(send);
      form.addEventListener('submit', async e => {
        e.preventDefault();
        const text = input.value.trim(); if (!text) return;
        try { await api(`/api/posts/${encodeURIComponent(p.id)}/comments`, { method: 'POST', body: JSON.stringify({ text }) }); input.value = ''; await loadPosts(); }
        catch (err) { handleCommonError(err); }
      });
      card.appendChild(form);
      box.appendChild(card);
    }
  }
  async function submitPost(e) {
    e.preventDefault();
    const text = $('postInput').value.trim();
    if (!text && !state.postAttachment) return;
    try {
      await api('/api/posts', {
        method: 'POST',
        body: JSON.stringify({ text, scope: $('postScope').value, attachment: state.postAttachment })
      });
      $('postInput').value = ''; state.postAttachment = null; $('postAttachmentPreview').hidden = true;
      toast(t('postSuccess'));
      await loadPosts();
    } catch (err) { handleCommonError(err); }
  }
  /* ---------- admin console: knowledge, AI control, broadcast ---------- */
  async function loadAdmin() {
    const data = await api('/api/admin/overview');
    state.admin = data;
    $('adminNavBtn').hidden = !data.isAdmin;
    if (!data.isAdmin && state.view === 'admin') { setView('chat'); return; }
    renderAdmin();
  }
  function renderAdmin() {
    const a = state.admin;
    $('adminNavBtn').hidden = !(a && a.isAdmin);
    if (!a) return;
    const kb = a.knowledge || [];
    $('kbCount').textContent = String(kb.length);
    const kbBadge = $('adminKbCount'); if (kbBadge) kbBadge.textContent = String(kb.length);
    const side = $('sideKnowledge'); side.textContent = '';
    const list = $('adminKnowledgeList'); list.textContent = '';
    if (!kb.length) {
      list.appendChild(makeEl('div', 'empty-social', t('kbEmpty')));
      side.appendChild(makeEl('div', 'empty-social', t('kbEmpty')));
    }
    for (const k of kb) {
      const card = makeEl('div', 'kb-item' + (k.enabled === false ? ' kb-item-off' : ''));
      const head = makeEl('div', 'kb-item-head');
      head.append(makeEl('b', '', k.title), makeEl('span', 'scope-pill', k.enabled === false ? t('off') : t('on')));
      head.append(
        miniBtn(t('kbEdit'), '', () => {
          $('kbTitle').value = k.title; $('kbContent').value = k.content;
          $('kbEnabled').checked = k.enabled !== false;
          state.editingKbId = k.id; $('kbAddBtn').textContent = t('kbEdit');
        }),
        miniBtn(t('kbDelete'), '', () => deleteKnowledge(k.id))
      );
      card.append(head, makeEl('p', '', k.content));
      list.appendChild(card);
      const s = makeEl('div', 'side-post');
      s.append(makeEl('b', '', k.title), makeEl('p', '', k.content));
      s.addEventListener('click', () => { setView('admin'); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
      side.appendChild(s);
    }
    const ctrl = a.aiControl || {};
    $('autoReplyEnabled').value = ctrl.autoReply ? 'true' : 'false';
    $('autoReplyScope').value = ctrl.autoReplyScope || 'public';
    $('adminSystemPrompt').value = ctrl.systemPrompt || '';
    $('adminBlockedWords').value = (a.blockedWords || []).join(', ');
    const cs = a.cmSync || {};
    const cmSyncCount = $('cmSyncCount'); if (cmSyncCount) cmSyncCount.textContent = String(cs.directoryCount || 0);
    $('cmSyncStatus').textContent = cs.lastSyncAt
      ? `${t('cmSyncResult', { n: cs.lastCount || 0, a: 0, t: cs.directoryCount || 0 })} · ${dateOf(cs.lastSyncAt)}`
      : '';
    const picker = $('broadcastRoomPicker'); picker.textContent = '';
    for (const r of (a.rooms || [])) {
      const label = makeEl('label', 'group-check');
      const cb = document.createElement('input'); cb.type = 'checkbox'; cb.value = r.id;
      label.append(cb, makeEl('span', '', roomName(r)));
      picker.appendChild(label);
    }
    picker.hidden = $('broadcastScope').value !== 'selected';
    $('broadcastInputLabel').textContent = t($('broadcastGenerate').value === 'true' ? 'broadcastHint' : 'broadcastText');
    const al = $('auditList'); al.textContent = '';
    const logs = a.auditLog || [];
    if (!logs.length) al.appendChild(makeEl('div', 'empty-social', t('auditEmpty')));
    for (const l of logs.slice(0, 30)) {
      const row = makeEl('div', 'audit-item');
      const head = makeEl('div', 'kb-item-head');
      const label = state.lang === 'zh' ? l.labelZh : l.labelEn;
      head.append(
        makeEl('b', '', `${l.displayName || l.username} · ${label || l.category}`),
        makeEl('span', 'audit-action' + (l.action === 'user_deleted' ? ' deleted' : ''),
          l.action === 'user_deleted' ? t('userDeleted') : l.action === 'sent' ? `×${l.count}` : `${l.violations}/2`)
      );
      row.append(head, makeEl('small', '', dateOf(l.createdAt)));
      al.appendChild(row);
    }
  }
  async function deleteKnowledge(id) {
    try { await api('/api/knowledge/' + encodeURIComponent(id), { method: 'DELETE' }); await loadAdmin(); }
    catch (err) { handleCommonError(err); }
  }
  async function saveKnowledge() {
    const title = $('kbTitle').value.trim(); const content = $('kbContent').value.trim();
    if (!title || !content) return toast(t('toastError'));
    const enabled = $('kbEnabled').checked;
    try {
      if (state.editingKbId) {
        await api('/api/knowledge/' + encodeURIComponent(state.editingKbId), {
          method: 'PATCH', body: JSON.stringify({ title, content, enabled })
        });
        state.editingKbId = null; $('kbAddBtn').textContent = t('kbAdd');
      } else {
        await api('/api/knowledge', { method: 'POST', body: JSON.stringify({ title, content, enabled }) });
      }
      $('kbTitle').value = ''; $('kbContent').value = '';
      toast(t('kbUpdated')); await loadAdmin();
    } catch (err) { handleCommonError(err); }
  }
  async function saveAdminSettings() {
    try {
      const data = await api('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          autoReply: $('autoReplyEnabled').value === 'true',
          autoReplyScope: $('autoReplyScope').value,
          systemPrompt: $('adminSystemPrompt').value,
          blockedWords: $('adminBlockedWords').value.split(/[,，]/).map(s => s.trim()).filter(Boolean)
        })
      });
      state.admin.aiControl = data.aiControl; state.admin.blockedWords = data.blockedWords;
      toast(t('settingsSaved'));
    } catch (err) { handleCommonError(err); }
  }
  async function sendBroadcast() {
    const generate = $('broadcastGenerate').value === 'true';
    const scope = $('broadcastScope').value;
    const roomIds = scope === 'selected'
      ? [...document.querySelectorAll('#broadcastRoomPicker input:checked')].map(x => x.value) : [];
    const body = { scope, roomIds, generate, lang: state.lang };
    body[generate ? 'prompt' : 'text'] = $('broadcastText').value.trim();
    try {
      const data = await api('/api/admin/broadcast', { method: 'POST', body: JSON.stringify(body) });
      $('broadcastText').value = '';
      $('broadcastResult').textContent = t('broadcastResult', { n: data.sent });
      toast(t('broadcastResult', { n: data.sent }));
    } catch (err) { handleCommonError(err); }
  }

  async function toggleLike(id) {
    try { await api(`/api/posts/${encodeURIComponent(id)}/like`, { method: 'POST' }); await loadPosts(); }
    catch (err) { handleCommonError(err); }
  }
  async function deletePost(id) {
    if (!confirm(state.lang === 'zh' ? '确定删除这条动态？' : 'Delete this post?')) return;
    try { await api(`/api/posts/${encodeURIComponent(id)}`, { method: 'DELETE' }); await loadPosts(); }
    catch (err) { handleCommonError(err); }
  }

  /* ---------- SSE ---------- */
  function connectSSE() {
    if (state.es) state.es.close();
    const es = new EventSource(`/api/events?token=${encodeURIComponent(state.token)}`);
    state.es = es;
    const markConn = off => {
      ['connStatus', 'connStatus2', 'connStatus3', 'connStatus4'].forEach(id => $(id)?.classList.toggle('off', off));
    };
    es.addEventListener('ready', () => markConn(false));
    es.addEventListener('message', e => {
      const { message } = JSON.parse(e.data);
      if (state.currentRoom && message.roomId === state.currentRoom.id) {
        if (!state.messages.some(m => m.id === message.id)) {
          state.messages.push(message); renderMessages();
        }
      }
    });
    es.addEventListener('room', () => { refreshSocial().catch(() => {}); });
    es.addEventListener('social', e => {
      let data = {}; try { data = JSON.parse(e.data); } catch {}
      if (data.type === 'friend_request' && data.targetId === state.user?.id) toast(t('requestReceived'));
      clearTimeout(state.socialTimer);
      state.socialTimer = setTimeout(() => {
        refreshSocial().catch(() => {});
        if (state.view === 'moments') loadPosts().catch(() => {});
        if (state.admin && state.admin.isAdmin) loadAdmin().catch(() => {});
      }, 180);
    });
    es.addEventListener('users', e => { state.users = JSON.parse(e.data).users || []; renderUsers(); });
    es.addEventListener('trial', e => {
      state.trial = JSON.parse(e.data);
      updateTrialBanner();
    });
    es.onerror = () => markConn(true);
  }

  /* ---------- AI assistant: continuous prompt chat (WorkBuddy-style) ---------- */
  function updateAssistantModelUi() {
    const model = state.ai.model || '66ai';
    const labels = (state.config && state.config.modelLabels) || {};
    const label = labels[model] || model;
    const badge = $('assistantModelBadge');
    if (badge) badge.textContent = label;
    const chip = $('assistantModelChip');
    if (chip) chip.textContent = t('assistantModelLabel', { model: label });
    const sel = $('assistantModel');
    if (sel) {
      if (!Array.from(sel.options).some(o => o.value === model)) {
        const o = document.createElement('option'); o.value = model; o.textContent = label; sel.appendChild(o);
      }
      sel.value = model;
    }
    updateAiModeChip();
  }

  async function refreshAiSessionList() {
    const data = await api('/api/ai/sessions');
    state.aiSessions = data.sessions || [];
    renderAiSessions();
  }

  function renderAiSessions() {
    const box = $('aiSessionList');
    if (!box) return;
    box.textContent = '';
    $('aiSessionCount').textContent = String(state.aiSessions.length);
    if (!state.aiSessions.length) {
      box.appendChild(makeEl('div', 'hint', state.lang === 'zh' ? '还没有对话，点「新对话」开始提问' : 'No chats yet — click New chat to start'));
      return;
    }
    state.aiSessions.forEach(s => {
      const row = makeEl('div', 'room-item' + (state.aiSession && state.aiSession.id === s.id ? ' active' : ''));
      row.append(makeEl('div', 'room-ico', '✦'));
      const main = makeEl('div', 'room-item-main');
      main.append(makeEl('div', 'room-item-name', s.title || t('newChat')),
        makeEl('div', 'room-item-sub', `${s.model || ''} · ${dateOf(s.updatedAt || s.createdAt)}`));
      row.append(main);
      row.addEventListener('click', () => selectAiSession(s.id).catch(handleCommonError));
      const del = makeEl('button', 'ai-session-del', '✕');
      del.title = t('assistantDeleteSession');
      del.addEventListener('click', async e => {
        e.stopPropagation();
        try {
          await api('/api/ai/sessions/' + encodeURIComponent(s.id), { method: 'DELETE' });
          if (state.aiSession && state.aiSession.id === s.id) {
            state.aiSession = null; localStorage.removeItem(STORE.aiSession);
          }
          await refreshAiSessionList();
          if (!state.aiSession) renderAssistantMessages();
        } catch (err) { handleCommonError(err); }
      });
      row.appendChild(del);
      box.appendChild(row);
    });
  }

  function renderAssistantMessages(sessionOverride) {
    const box = $('assistantMessages');
    if (!box) return;
    box.textContent = '';
    const sess = sessionOverride || state.aiSession;
    const msgs = sess && Array.isArray(sess.messages) ? sess.messages : [];
    if (!msgs.length) {
      const empty = makeEl('div', 'ai-welcome');
      empty.append(makeEl('div', 'brand-mark', '✦'),
        makeEl('h2', '', t('assistantWelcomeTitle')),
        makeEl('p', '', t('assistantWelcomeBody')));
      const sug = makeEl('div', 'ai-suggestions');
      (t('assistantSuggestions') || '').split('|').filter(Boolean).forEach(q => {
        const b = makeEl('button', 'ai-suggestion', q);
        b.addEventListener('click', () => { $('assistantInput').value = q; sendAssistantMessage(); });
        sug.appendChild(b);
      });
      empty.appendChild(sug);
      box.appendChild(empty);
      return;
    }
    msgs.forEach(m => {
      const mine = m.role === 'user';
      const row = makeEl('div', 'msg' + (mine ? ' me' : ' assistant'));
      const av = makeEl('div', 'msg-avatar avatar' + (mine ? '' : ' bot'), mine ? avatarText(state.user && state.user.displayName) : '✦');
      const body = makeEl('div', 'msg-body');
      const meta = makeEl('div', 'msg-meta');
      meta.append(makeEl('span', 'msg-author', mine ? t('authorYou') : '66AI Assistant'));
      if (!mine && m.model) meta.appendChild(makeEl('span', 'msg-mode', m.model));
      if (!mine && m.mode && m.mode !== 'live') meta.appendChild(makeEl('span', 'msg-mode', t(m.mode === 'fallback' ? 'fallbackMode' : 'demoMode')));
      meta.appendChild(makeEl('span', '', timeOf(m.createdAt || Date.now())));
      const bubble = makeEl('div', 'msg-bubble');
      bubble.textContent = m.content || '';
      const actions = makeEl('div', 'msg-actions');
      const copy = makeEl('button', 'msg-action', t('copy'));
      copy.addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(m.content || ''); toast(t('toastCopied')); } catch { toast(t('toastError')); }
      });
      actions.appendChild(copy);
      body.append(meta, bubble, actions);
      row.append(av, body);
      box.appendChild(row);
    });
    box.scrollTop = box.scrollHeight;
  }

  async function selectAiSession(id) {
    const data = await api('/api/ai/sessions/' + encodeURIComponent(id));
    state.aiSession = data.session;
    localStorage.setItem(STORE.aiSession, id);
    renderAssistantMessages(); renderAiSessions();
    $('assistantInput').focus();
  }

  async function loadAiSessions() {
    if (!state.token) return;
    await refreshAiSessionList();
    const saved = localStorage.getItem(STORE.aiSession);
    const target = state.aiSession && state.aiSessions.some(s => s.id === state.aiSession.id) ? state.aiSession.id
      : (state.aiSessions.find(s => s.id === saved) || state.aiSessions[0] || {}).id;
    if (target) {
      const data = await api('/api/ai/sessions/' + encodeURIComponent(target));
      state.aiSession = data.session;
      localStorage.setItem(STORE.aiSession, target);
      renderAiSessions();
    } else {
      state.aiSession = null;
    }
    renderAssistantMessages();
  }

  async function newAiSession() {
    const data = await api('/api/ai/sessions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: state.ai.model })
    });
    state.aiSession = data.session;
    localStorage.setItem(STORE.aiSession, data.session.id);
    await refreshAiSessionList();
    renderAssistantMessages();
    $('assistantInput').focus();
  }

  async function sendAssistantMessage() {
    if (state.aiSending) {
      toast(state.lang === 'zh' ? '正在等待上一条回复，请稍候…' : 'Waiting for the previous reply…');
      return;
    }
    if (state.trial && state.trial.allowed === false) {
      toast(t('trialExpiredToast')); openRegisterModal(); return;
    }
    const input = $('assistantInput');
    const text = input.value.trim();
    if (!text) return;
    state.aiSending = true;
    $('assistantSendBtn').disabled = true;
    $('assistantSendBtn').classList.add('sending');
    $('assistantThinking').hidden = false;
    $('assistantThinkingText').textContent = t('thinking');
    clearTimeout(state.aiSendingTimer);
    state.aiSendingTimer = setTimeout(() => {
      if (!state.aiSending) return;
      state.aiSending = false;
      $('assistantSendBtn').disabled = false;
      $('assistantSendBtn').classList.remove('sending');
      $('assistantThinking').hidden = true;
      toast(state.lang === 'zh' ? '回复超时，请重试或切换更快模型' : 'Reply timed out — please retry or switch to a faster model');
    }, 110000);
    input.value = ''; input.style.height = 'auto';
    const pending = {
      id: state.aiSession && state.aiSession.id,
      messages: (state.aiSession && state.aiSession.messages || []).concat([{ role: 'user', content: text, createdAt: Date.now() }])
    };
    renderAssistantMessages(pending);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (state.aiKey) headers['x-ai-key'] = state.aiKey;
      if (state.ai.base) headers['x-ai-base'] = state.ai.base;
      if (state.ai.system) headers['x-ai-system'] = state.ai.system;
      const data = await api('/api/ai/chat', {
        method: 'POST', headers,
        body: JSON.stringify({
          sessionId: state.aiSession && state.aiSession.id,
          text, model: state.ai.model, lang: state.lang
        })
      });
      state.aiSession = data.session;
      state.trial = data.trial || state.trial;
      localStorage.setItem(STORE.aiSession, data.session.id);
      updateTrialBanner();
      renderAssistantMessages();
      await refreshAiSessionList().catch(() => {});
      if (state.user && state.user.isGuest && state.trial && state.trial.allowed === false) {
        toast(t('trialExpiredToast')); openRegisterModal();
      }
    } catch (err) {
      input.value = text;
      renderAssistantMessages();
      handleCommonError(err);
    } finally {
      state.aiSending = false;
      clearTimeout(state.aiSendingTimer);
      $('assistantSendBtn').disabled = false;
      $('assistantSendBtn').classList.remove('sending');
      $('assistantThinking').hidden = true;
      updateTrialBanner();
    }
  }

  /* ---------- chat send ---------- */
  async function sendMessage() {
    if (state.sending) {
      toast(state.lang === 'zh' ? '正在等待上一条回复，请稍候…' : 'Waiting for the previous reply…');
      return;
    }
    if (state.trial && state.trial.allowed === false) {
      toast(t('trialExpiredToast')); openRegisterModal(); return;
    }
    if (!state.currentRoom && state.rooms && state.rooms.length) state.currentRoom = state.rooms[0];
    if (!state.currentRoom) return toast(t('toastError'));
    const input = $('messageInput');
    const text = input.value.trim();
    if (!text) return;
    state.sending = true;
    $('sendBtn').disabled = true;
    $('sendBtn').classList.add('sending');
    clearTimeout(state.sendingTimer);
    state.sendingTimer = setTimeout(() => {
      if (!state.sending) return;
      state.sending = false;
      $('sendBtn').disabled = false;
      $('sendBtn').classList.remove('sending');
      $('thinkingBar').hidden = true;
      toast(state.lang === 'zh' ? '回复超时，请稍后重试或切换更快模型' : 'Reply timed out — please retry or switch to a faster model');
    }, 110000);
    input.value = ''; input.style.height = 'auto';
    if (state.aiMode) $('thinkingBar').hidden = false;
    const headers = {};
    if (state.aiKey) headers['x-ai-key'] = state.aiKey;
    if (state.ai.base) headers['x-ai-base'] = state.ai.base;
    if (state.ai.model) headers['x-ai-model'] = state.ai.model;
    if (state.ai.system) headers['x-ai-system'] = state.ai.system;
    try {
      const sent = await api(`/api/rooms/${encodeURIComponent(state.currentRoom.id)}/messages`, {
        method: 'POST', headers,
        body: JSON.stringify({ text, ai: state.aiMode, lang: state.lang, clientId: `c_${Date.now()}` })
      });
      if (sent.trial) state.trial = sent.trial;
      updateTrialBanner();
      if (state.user && state.user.isGuest && state.trial && state.trial.allowed === false) {
        toast(t('trialExpiredToast')); openRegisterModal();
      }
    } catch (err) {
      input.value = text; handleCommonError(err);
    } finally {
      state.sending = false;
      clearTimeout(state.sendingTimer);
      $('sendBtn').disabled = false;
      $('sendBtn').classList.remove('sending');
      $('thinkingBar').hidden = true;
    }
  }

  async function handleFile(file) {
    if (file.size > 2 * 1024 * 1024) return toast(t('toastFileTooLarge'));
    const data = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    const { attachment } = await api('/api/upload', {
      method: 'POST', body: JSON.stringify({ name: file.name, mime: file.type, data })
    });
    await api(`/api/rooms/${encodeURIComponent(state.currentRoom.id)}/messages`, {
      method: 'POST', body: JSON.stringify({ text: file.name, attachment, ai: false })
    });
  }

  /* ---------- modals ---------- */
  function openModal(id) {
    $('modalBackdrop').hidden = false;
    document.querySelectorAll('.modal').forEach(m => { m.hidden = m.id !== id; });
  }
  function closeModals() { $('modalBackdrop').hidden = true; document.querySelectorAll('.modal').forEach(m => { m.hidden = true; }); }
  function openRegisterModal() { setAuthMode('register'); openModal('modalProfile'); }
  function setAuthMode(mode) {
    state.authMode = mode;
    document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === mode));
    $('authSubmit').textContent = t(mode === 'login' ? 'login' : 'register');
    $('confirmField').hidden = mode !== 'register';
    $('authPassword2').required = mode === 'register';
  }
  function currentPreset() {
    return ((state.config && state.config.aiPresets) || []).find(p => p.id === state.ai.preset) || null;
  }
  function modelChoices() {
    const p = currentPreset();
    const list = p && Array.isArray(p.models) ? p.models.slice() : ((state.config && state.config.models) || []).slice();
    if (state.ai.model && !list.includes(state.ai.model)) list.unshift(state.ai.model);
    return list.length ? list : [state.ai.model || '66ai'];
  }
  function syncQuickModel() {
    const sel = $('quickModel');
    if (!sel) return;
    if (!Array.from(sel.options).some(o => o.value === state.ai.model)) {
      const o = document.createElement('option'); o.value = state.ai.model; o.textContent = state.ai.model; sel.appendChild(o);
    }
    sel.value = state.ai.model;
  }
  function fillModelSelects() {
    const choices = modelChoices();
    const labels = (state.config && state.config.modelLabels) || {};
    const settingsSel = $('aiModel');
    const quickSel = $('quickModel');
    const assistantSel = $('assistantModel');
    for (const sel of [settingsSel, quickSel, assistantSel]) if (sel) sel.textContent = '';
    choices.forEach(m => {
      for (const sel of [settingsSel, quickSel, assistantSel]) {
        if (!sel) continue;
        const o = document.createElement('option'); o.value = m; o.textContent = labels[m] || m; sel.appendChild(o);
      }
    });
    const customOpt = document.createElement('option');
    customOpt.value = '__custom__'; customOpt.textContent = t('modelCustom');
    settingsSel.appendChild(customOpt);
    const isKnown = choices.includes(state.ai.model);
    settingsSel.value = isKnown ? state.ai.model : '__custom__';
    $('aiModelCustomWrap').hidden = isKnown;
    $('aiModelCustom').value = isKnown ? '' : (state.ai.model || '');
    quickSel.value = isKnown ? state.ai.model : (choices[0] || '');
  }
  function currentModelInput() {
    return $('aiModel').value === '__custom__' ? $('aiModelCustom').value.trim() : $('aiModel').value;
  }
  function fillAiPresets(config) {
    const sel = $('aiPreset'); sel.textContent = '';
    (config.aiPresets || []).forEach(p => {
      const o = document.createElement('option'); o.value = p.id; o.textContent = p.label; sel.appendChild(o);
    });
    sel.value = state.ai.preset || '66ai';
    $('aiBase').value = state.ai.base || config.aiBase;
    $('aiSystem').value = state.ai.system;
    $('aiKey').value = state.aiKey;
    fillModelSelects();
  }
  function saveAiSettings(explicitModel) {
    const model = explicitModel || currentModelInput() || state.ai.model;
    state.ai = { preset: $('aiPreset').value, base: $('aiBase').value.trim(), model, system: $('aiSystem').value };
    state.aiKey = $('aiKey').value.trim();
    localStorage.setItem(STORE.ai, JSON.stringify(state.ai));
    if (state.aiKey) sessionStorage.setItem(STORE.aiKey, state.aiKey); else sessionStorage.removeItem(STORE.aiKey);
    syncQuickModel();
    updateAssistantModelUi();
  }
  async function applyAccount(data) {
    state.token = data.token;
    localStorage.setItem(STORE.token, state.token);
    state.user = data.user;
    if (data.summary) state.user.summary = data.summary;
    if (data.points) state.user.points = data.points;
    state.trial = data.trial || state.trial;
    if (data.cmSync) state.cmSync = data.cmSync;
    $('myName').textContent = state.user.displayName;
    $('myAvatar').textContent = avatarText(state.user.displayName);
    $('profileName').value = state.user.cmUsername || state.user.displayName;
    updateTrialBanner(); updateAccountStatus(); updateAssistantModelUi();
    try {
      state.config = await api('/api/config');
      fillAiPresets(state.config);
      updateAssistantModelUi();
    } catch { /* keep previous preset list */ }
  }

  async function boot() {
    const config = await api('/api/config');
    state.config = config;
    fillAiPresets(config);
    const status = await api('/api/auth/status');
    state.trial = status.trial;

    if (state.token) {
      try { await applyAccount(await api('/api/me')); }
      catch { state.token = ''; localStorage.removeItem(STORE.token); }
    }
    if (!state.token) {
      try {
        const guest = await api('/api/auth/guest', {
          method: 'POST', body: JSON.stringify({ displayName: state.lang === 'zh' ? '访客' : 'Guest' })
        });
        await applyAccount(guest);
      } catch (err) {
        if (err.code === 'TRIAL_EXPIRED') {
          state.trial = { allowed: false, remaining: 0, used: true };
          state.user = { id: '', displayName: state.lang === 'zh' ? '未注册' : 'Not registered', isGuest: true };
          $('myName').textContent = state.user.displayName;
          updateTrialBanner(); openRegisterModal();
        } else throw err;
      }
    }
    applyI18n();
    if (state.token) {
      await refreshSocial();
      await loadAdmin().catch(() => {});
      syncScopeButtons();
      connectSSE();
      const saved = localStorage.getItem(STORE.room);
      const initial = state.rooms.find(r => r.id === saved) || state.rooms.find(r => r.id === 'ai-desk') || state.rooms[0];
      if (initial) await selectRoom(initial.id);
    }
    const targetView = state.admin && state.admin.isAdmin ? state.view
      : (state.view === 'admin' || !['assistant', 'chat', 'contacts', 'moments'].includes(state.view) ? 'assistant' : state.view);
    setView(targetView);
  }

  /* ---------- events ---------- */
  document.querySelectorAll('.main-nav-btn').forEach(b => b.addEventListener('click', () => setView(b.dataset.view)));
  document.querySelectorAll('.scope-btn').forEach(b => b.addEventListener('click', () => setScope(b.dataset.scope)));
  ['langBtn', 'langBtn2', 'langBtn3', 'langBtn4', 'langBtn5'].forEach(id => $(id).addEventListener('click', () => {
    state.lang = state.lang === 'zh' ? 'en' : 'zh';
    localStorage.setItem(STORE.lang, state.lang); applyI18n();
  }));
  ['mobileMenuBtn', 'mobileMenuBtn2', 'mobileMenuBtn3', 'mobileMenuBtn4', 'mobileMenuBtn5'].forEach(id => $(id).addEventListener('click', () => $('sidebar').classList.toggle('open')));
  $('langSelect').addEventListener('change', () => { state.lang = $('langSelect').value; localStorage.setItem(STORE.lang, state.lang); applyI18n(); });
  $('themeBtn').addEventListener('click', () => {
    state.theme = state.theme === 'light' ? 'dark' : 'light';
    localStorage.setItem(STORE.theme, state.theme); applyI18n();
  });
  $('themeSelect').addEventListener('change', () => { state.theme = $('themeSelect').value; localStorage.setItem(STORE.theme, state.theme); applyI18n(); });

  $('newRoomBtn').addEventListener('click', () => openModal('modalRoom'));
  $('createGroupBtn').addEventListener('click', openCreateGroup);
  $('createGroupBtn2').addEventListener('click', openCreateGroup);
  $('membersBtn').addEventListener('click', openGroupInfo);
  $('settingsBtn').addEventListener('click', () => openModal('modalSettings'));
  $('settingsBtn5').addEventListener('click', () => openModal('modalSettings'));
  $('profileBtn').addEventListener('click', () => openModal('modalProfile'));
  $('complianceBtn').addEventListener('click', () => openModal('modalCompliance'));
  $('stripComplianceBtn').addEventListener('click', () => openModal('modalCompliance'));
  $('trialRegBtn').addEventListener('click', openRegisterModal);
  $('assistantTrialRegBtn').addEventListener('click', openRegisterModal);
  $('assistantLoginBtn').addEventListener('click', openRegisterModal);
  $('assistantNewChatBtn').addEventListener('click', () => newAiSession().catch(handleCommonError));
  $('panelNewChatBtn').addEventListener('click', () => newAiSession().catch(handleCommonError));
  $('assistantSendBtn').addEventListener('click', sendAssistantMessage);
  $('assistantInput').addEventListener('input', e => {
    e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 150) + 'px';
  });
  $('assistantInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendAssistantMessage(); }
  });
  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', closeModals));
  $('modalBackdrop').addEventListener('click', e => { if (e.target === $('modalBackdrop')) closeModals(); });

  $('searchInput').addEventListener('input', e => { state.search = e.target.value; renderRooms(); });
  $('friendSearch').addEventListener('input', () => { clearTimeout(state.friendSearchTimer); state.friendSearchTimer = setTimeout(doFriendSearch, 220); });
  $('friendSearchBtn').addEventListener('click', doFriendSearch);
  $('friendSearch').addEventListener('keydown', e => { if (e.key === 'Enter') doFriendSearch(); });
  $('groupForm').addEventListener('submit', submitGroup);
  $('inviteFriendBtn').addEventListener('click', inviteToGroup);
  $('leaveGroupBtn').addEventListener('click', leaveGroup);
  $('kbAddBtn').addEventListener('click', saveKnowledge);
  $('adminSaveBtn').addEventListener('click', saveAdminSettings);
  $('broadcastScope').addEventListener('change', () => {
    $('broadcastRoomPicker').hidden = $('broadcastScope').value !== 'selected';
  });
  $('broadcastGenerate').addEventListener('change', () => {
    $('broadcastInputLabel').textContent = t($('broadcastGenerate').value === 'true' ? 'broadcastHint' : 'broadcastText');
  });
  $('broadcastSendBtn').addEventListener('click', sendBroadcast);

  $('postSubmitBtn').addEventListener('click', submitPost);
  $('postAttachBtn').addEventListener('click', () => $('postFileInput').click());
  $('postFileInput').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const att = await api('/api/upload', {
        method: 'POST',
        body: JSON.stringify({ name: f.name, mime: f.type, data: await new Promise((resolve, reject) => {
          const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1]); r.onerror = reject; r.readAsDataURL(f);
        }) })
      });
      state.postAttachment = att.attachment;
      $('postAttachmentPreview').textContent = '📎 ' + att.attachment.name;
      $('postAttachmentPreview').hidden = false;
    } catch (err) { handleCommonError(err); }
  });
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('searchInput').focus(); }
    if (e.key === 'Escape') { closeModals(); $('emojiPopover').hidden = true; }
  });

  $('aiModeBtn').addEventListener('click', () => {
    state.aiMode = !state.aiMode;
    localStorage.setItem(STORE.aiMode, state.aiMode ? 'on' : 'off');
    localStorage.setItem(STORE.aiModeV2, '1');
    updateAiModeChip();
  });
  $('sendBtn').addEventListener('click', sendMessage);
  $('composerLoginBtn').addEventListener('click', () => openRegisterModal());
  $('messageInput').addEventListener('input', e => {
    e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 150) + 'px';
  });
  $('messageInput').addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); }
  });
  $('attachBtn').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f || !state.currentRoom) return;
    try { await handleFile(f); } catch { toast(t('toastError')); }
  });
  $('emojiBtn').addEventListener('click', () => {
    const pop = $('emojiPopover');
    if (!pop.hidden) { pop.hidden = true; return; }
    pop.textContent = '';
    EMOJIS.forEach(em => {
      const b = document.createElement('button'); b.textContent = em;
      b.addEventListener('click', () => { $('messageInput').value += em; $('messageInput').focus(); pop.hidden = true; });
      pop.appendChild(b);
    });
    pop.hidden = false;
  });

  $('roomForm').addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('roomName').value.trim(); if (!name) return;
    try {
      const { room } = await api('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({ name, nameZh: $('roomNameZh').value.trim(), topic: $('roomTopicInput').value.trim(), aiEnabled: $('roomAiEnabled').checked })
      });
      closeModals(); e.target.reset();
      await refreshSocial(); await selectRoom(room.id);
    } catch (err) { handleCommonError(err); }
  });

  $('refreshModelsBtn').addEventListener('click', async () => {
    try {
      const res = await api('/api/models?refresh=1');
      state.config = await api('/api/config');
      fillAiPresets(state.config);
      toast(state.lang === 'zh'
        ? `已同步 ${(res.models || []).length} 个官方模型预设`
        : `Synced ${(res.models || []).length} official model presets`);
    } catch { toast(t('toastError')); }
  });

  $('aiPreset').addEventListener('change', () => {
    const p = (state.config && state.config.aiPresets || []).find(x => x.id === $('aiPreset').value);
    if (p) {
      state.ai.preset = p.id;
      state.ai.base = p.baseUrl;
      state.ai.model = p.model;
      $('aiBase').value = p.baseUrl;
      fillModelSelects();
      saveAiSettings();
    }
  });
  $('aiModel').addEventListener('change', () => {
    $('aiModelCustomWrap').hidden = $('aiModel').value !== '__custom__';
    if ($('aiModel').value !== '__custom__') saveAiSettings();
  });
  $('quickModel').addEventListener('change', () => {
    state.ai.model = $('quickModel').value;
    saveAiSettings(state.ai.model);
    toast(`${t('model')}: ${state.ai.model}`);
  });
  $('assistantModel').addEventListener('change', () => {
    state.ai.model = $('assistantModel').value;
    const settingsSel = $('aiModel');
    if (!Array.from(settingsSel.options).some(o => o.value === state.ai.model)) {
      const o = document.createElement('option'); o.value = state.ai.model; o.textContent = state.ai.model; settingsSel.appendChild(o);
    }
    settingsSel.value = state.ai.model;
    $('aiModelCustomWrap').hidden = true;
    saveAiSettings(state.ai.model);
    toast(t('assistantModelSwitched', { model: state.ai.model }));
  });
  ['aiBase','aiModelCustom','aiSystem','aiKey'].forEach(id => $(id).addEventListener('change', saveAiSettings));

  $('renameBtn').addEventListener('click', async () => {
    if (!isMember()) { openRegisterModal(); return; }
    try {
      const data = await api('/api/me?refresh=1', { method: 'PATCH', body: JSON.stringify({}) });
      state.user = data.user;
      if (data.cmSync) state.cmSync = data.cmSync;
      $('profileName').value = data.user.cmUsername || data.user.displayName;
      $('myName').textContent = data.user.displayName;
      $('myAvatar').textContent = avatarText(data.user.displayName);
      updateAccountStatus();
      toast(t('cmSyncDone'));
    } catch (err) { handleCommonError(err); }
  });

  $('cmSyncUsersBtn').addEventListener('click', async () => {
    const raw = $('cmSyncUsersInput').value.trim();
    if (!raw) { toast(t('cmSyncInput')); return; }
    try {
      const data = await api('/api/admin/sync-users', {
        method: 'POST', body: JSON.stringify({ usernames: raw.split(/[\s,;，；\n]+/) })
      });
      $('cmSyncStatus').textContent = t('cmSyncResult', {
        n: data.synced, a: data.activated, t: data.total
      }) + ` · ${dateOf(data.cmSync.lastSyncAt)}`;
      toast($('cmSyncStatus').textContent);
      await loadAdmin();
      await refreshSocial();
    } catch (err) { handleCommonError(err); }
  });

  document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => setAuthMode(tab.dataset.tab)));
  $('authForm').addEventListener('submit', async e => {
    e.preventDefault();
    const body = { username: $('authUsername').value.trim(), password: $('authPassword').value };
    if (state.authMode === 'register') body.password2 = $('authPassword2').value;
    try {
      const data = await api(`/api/auth/${state.authMode}`, { method: 'POST', body: JSON.stringify(body) });
      await applyAccount(data);
      await refreshSocial(); await loadPosts();
      connectSSE(); closeModals();
      toast(state.lang === 'zh' ? '账号已连接 cm.66ai.biz，66ai 模型已就绪' : 'Connected to cm.66ai.biz, 66ai model ready');
    } catch (err) {
      const map = {
        INVALID_USERNAME: state.lang === 'zh' ? '用户名需 1–32 位字母/数字/._-' : 'Username must be 1–32 chars (letters/digits/._-)',
        PASSWORD_TOO_SHORT: state.lang === 'zh' ? '密码至少 6 位' : 'Password must be at least 6 characters',
        USERNAME_TAKEN: state.lang === 'zh' ? '用户名已被注册' : 'Username already taken'
      };
      toast(map[err.code] || `${state.lang === 'zh' ? '注册/登录失败' : 'Authentication failed'}: ${err.message}`);
    }
  });

  boot().catch(err => { console.error(err); toast(t('toastError')); });
})();
