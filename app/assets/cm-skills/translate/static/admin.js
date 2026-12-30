// admin.js - 管理后台逻辑(需管理员账号登录)

const $ = (id) => document.getElementById(id);

async function loadStatus() {
  try {
    const r = await fetch('/api/admin/status', {
      headers: { 'Authorization': 'Bearer ' + Auth.token },
    });
    const d = await r.json();
    if (!d.ok) {
      if (d.error === '需要管理员权限') {
        Auth.sessionExpired(loadStatus, 'admin');
        return;
      }
      $('keyStatus').textContent = '无法连接服务';
      return;
    }
    $('keyStatus').textContent = d.has_key ? `已配置 (${d.masked})` : '未配置';
    $('proxyStatus').textContent = d.proxy ? d.proxy : '直连（未配置）';
    if (!$('proxyInput').value) $('proxyInput').value = d.proxy || '';
    $('userBadge').querySelector('span:last-child').textContent = '管理员: ' + (Auth.user || '');
    $('svcInfo').innerHTML =
      `翻译模型: <b>${d.model}</b><br />` +
      `主播语言: ${d.host_lang}<br />` +
      `主播在线: ${d.host_online ? '是' : '否'} · 观众连接: ${d.viewers} 人`;
  } catch (err) {
    $('keyStatus').textContent = '无法连接服务';
  }
}

async function saveProxy() {
  const proxy = $('proxyInput').value.trim();
  const err = $('proxyError');
  err.textContent = '';
  const btn = $('btnSaveProxy');
  btn.disabled = true; btn.textContent = '保存中…';
  try {
    const r = await fetch('/api/admin/proxy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + Auth.token },
      body: JSON.stringify({ proxy }),
    });
    const d = await r.json();
    if (!d.ok) {
      if (d.error === '需要管理员权限') {
        btn.disabled = false; btn.textContent = '保存代理';
        Auth.sessionExpired(loadStatus, 'admin');
        return;
      }
      err.textContent = d.error || '保存失败';
    } else {
      $('proxyStatus').textContent = d.proxy ? d.proxy : '直连（未配置）';
      err.textContent = '已保存并生效';
    }
  } catch (e2) {
    err.textContent = '网络错误, 请确认服务已启动';
  }
  btn.disabled = false; btn.textContent = '保存代理';
  setTimeout(() => { err.textContent = ''; }, 4000);
}

async function saveKey() {
  const key = $('keyInput').value.trim();
  const err = $('saveError');
  err.textContent = '';
  if (!key) { err.textContent = '请输入 API Key'; return; }
  const btn = $('btnSave');
  btn.disabled = true; btn.textContent = '保存中…';
  try {
    const r = await fetch('/api/admin/key', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + Auth.token },
      body: JSON.stringify({ api_key: key }),
    });
    const d = await r.json();
    if (!d.ok) {
      if (d.error === '需要管理员权限') {
        btn.disabled = false; btn.textContent = '保存';
        Auth.sessionExpired(loadStatus, 'admin');
        return;
      }
      err.textContent = d.error || '保存失败';
    } else {
      $('keyStatus').textContent = `已配置 (${d.masked})`;
      $('keyInput').value = '';
      err.textContent = '已保存并生效';
    }
  } catch (e2) {
    err.textContent = '网络错误, 请确认服务已启动';
  }
  btn.disabled = false; btn.textContent = '保存';
  setTimeout(() => { err.textContent = ''; }, 4000);
}

async function netCheck() {
  const out = $('netResult');
  const btn = $('btnNetCheck');
  btn.disabled = true; btn.textContent = '诊断中…';
  out.textContent = '正在测试直连和代理到 Google API 的连通性…';
  try {
    const r = await fetch('/api/admin/netcheck', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + Auth.token },
    });
    const d = await r.json();
    if (!d.ok) {
      out.textContent = d.error || '诊断失败';
    } else {
      let lines = `当前网络模式: ${d.proxy}\n`;
      lines += `直连 Google API: ${d.direct}\n`;
      lines += `经代理 Google API: ${d.via_proxy}\n`;
      if (d.direct.startsWith('不通') && d.via_proxy.startsWith('通')) {
        lines += '\n✅ 结论: 直连被墙, 代理可用 — 保持当前代理配置即可';
      } else if (d.direct.startsWith('不通') && !d.via_proxy.startsWith('通')) {
        lines += '\n❌ 结论: 代理也不通! 请检查主系统代理软件是否运行、节点是否已连接、是否勾选「允许来自局域网的连接」、防火墙是否放行';
      } else if (d.direct.startsWith('通')) {
        lines += '\n✅ 结论: 直连可用, 可以清空代理地址走直连';
      }
      out.textContent = lines;
    }
  } catch (err) {
    out.textContent = '网络错误, 请确认服务已启动';
  }
  btn.disabled = false; btn.textContent = '网络诊断';
}

Auth.requireLogin(() => {
  loadStatus();
  $('btnSave').addEventListener('click', saveKey);
  $('keyInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveKey(); });
  $('btnSaveProxy').addEventListener('click', saveProxy);
  $('proxyInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveProxy(); });
  $('btnNetCheck').addEventListener('click', netCheck);
}, { role: 'admin' });
