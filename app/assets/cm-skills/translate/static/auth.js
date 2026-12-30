// auth.js - 登录鉴权(共享模块)
// 登录 → token 存 localStorage → API 带 Authorization, WS 带 ?token=
// 会话过期自动弹出登录框

const Auth = {
  get token() { return localStorage.getItem('lt_token'); },
  get role() { return localStorage.getItem('lt_role'); },
  get user() { return localStorage.getItem('lt_user'); },

  async check() {
    if (!this.token) return { valid: false };
    try {
      const r = await fetch('/api/check', { headers: { 'Authorization': 'Bearer ' + this.token } });
      return await r.json();
    } catch (err) {
      return { valid: false };
    }
  },

  async login(username, password) {
    try {
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      return await r.json();
    } catch (err) {
      return { ok: false, error: '网络错误, 请确认服务已启动' };
    }
  },

  logout() {
    localStorage.removeItem('lt_token');
    localStorage.removeItem('lt_role');
    localStorage.removeItem('lt_user');
  },

  saveSession(data) {
    localStorage.setItem('lt_token', data.token);
    localStorage.setItem('lt_role', data.role);
    localStorage.setItem('lt_user', data.username || '');
  },

  wsQuery() {
    return 'token=' + encodeURIComponent(this.token || '');
  },

  // 校验当前登录态(可要求指定角色), 通过则回调 onSuccess, 否则弹出登录框
  async requireLogin(onSuccess, options = {}) {
    const needRole = options.role || null;
    const check = await this.check();
    if (check.valid) {
      if (!needRole || check.role === needRole) {
        onSuccess(check);
        return;
      }
      // 已登录但角色不符 → 重新登录
      this.logout();
    }
    this._showLogin(onSuccess, needRole);
  },

  // 会话过期: 清除登录态并弹出登录框
  sessionExpired(onSuccess, needRole) {
    this.logout();
    document.querySelectorAll('.auth-overlay').forEach((el) => el.remove());
    this._showLogin(onSuccess, needRole);
  },

  _showLogin(onSuccess, needRole) {
    const overlay = document.createElement('div');
    overlay.className = 'auth-overlay';
    overlay.innerHTML = `
      <div class="auth-card">
        <div class="auth-title">登录</div>
        <div class="auth-sub">${needRole === 'admin' ? '管理员后台' : '实时直播同传'}</div>
        <input type="text" id="authUser" placeholder="账号" autocomplete="username" />
        <input type="password" id="authPass" placeholder="密码" autocomplete="current-password" />
        <div class="auth-error" id="authError"></div>
        <button class="btn btn-start auth-btn" id="authBtn">登 录</button>
      </div>`;
    document.body.appendChild(overlay);

    const submit = async () => {
      const u = document.getElementById('authUser').value.trim();
      const p = document.getElementById('authPass').value;
      const err = document.getElementById('authError');
      if (!u || !p) { err.textContent = '请输入账号和密码'; return; }
      const btn = document.getElementById('authBtn');
      btn.disabled = true; btn.textContent = '登录中…';
      const res = await this.login(u, p);
      btn.disabled = false; btn.textContent = '登 录';
      if (!res.ok) { err.textContent = res.error || '登录失败'; return; }
      if (needRole && res.role !== needRole) { err.textContent = '该账号无管理员权限'; return; }
      this.saveSession(res);
      overlay.remove();
      onSuccess(res);
    };

    document.getElementById('authBtn').addEventListener('click', submit);
    overlay.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
    setTimeout(() => document.getElementById('authUser').focus(), 50);
  },
};
