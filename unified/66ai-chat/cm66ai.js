'use strict';

/**
 * 66AI account integration (official open web endpoints of the user's own platform).
 * - Registration / login: https://cm.66ai.biz/register, /login (username + password, no phone)
 * - Entitlement summary: https://cm.66ai.biz/api/me/summary
 * - SSO to API console: https://api2.66ai.biz/sso?u=...&t=... -> /console (auto-provisions user key)
 * No private messaging protocol, no bypassing of authentication.
 */

const CM_BASE = (process.env.CM_BASE || 'https://cm.66ai.biz').replace(/\/+$/, '');
const API_BASE = (process.env.AI_BASE || 'https://api2.66ai.biz').replace(/\/+$/, '');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function extractSession(res) {
  const cookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie') || ''];
  for (const c of cookies) {
    const m = String(c).match(/(?:^|,\s*)session=([^;]+)/);
    if (m) return m[1];
  }
  return '';
}

function htmlError(html) {
  const m = String(html).match(/class="msg err"[^>]*>([^<]+)/);
  return m ? m[1].trim() : '';
}

async function cmPost(formPath, fields) {
  const body = new URLSearchParams(fields).toString();
  const res = await fetch(`${CM_BASE}${formPath}`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': UA,
      Origin: CM_BASE,
      Referer: `${CM_BASE}/login`
    },
    body
  });
  const session = extractSession(res);
  if (!session) {
    const text = await res.text().catch(() => '');
    const err = new Error(htmlError(text) || `CM_AUTH_FAILED_${res.status}`);
    err.status = 400;
    throw err;
  }
  return session;
}

async function cmGet(path, session) {
  const res = await fetch(`${CM_BASE}${path}`, {
    redirect: 'manual',
    headers: { Cookie: `session=${session}`, 'User-Agent': UA }
  });
  return res.text();
}

async function getSummary(session, timeoutMs = 8000) {
  if (!session) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${CM_BASE}/api/me/summary`, {
      headers: { Cookie: `session=${session}`, 'User-Agent': UA },
      signal: controller.signal
    });
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
  finally { clearTimeout(timer); }
}

// Only the user's own cm.66ai.biz host may serve a user directory (no arbitrary SSRF).
function safeDirectoryUrl(raw) {
  const value = String(raw || process.env.CM_USERS_SYNC_URL || '').trim();
  if (!value) return '';
  let url;
  try { url = new URL(value); } catch {
    const e = new Error('CM_SYNC_URL_INVALID'); e.status = 400; throw e;
  }
  if (!['http:', 'https:'].includes(url.protocol) || !/(^|\.)66ai\.biz$/.test(url.hostname)) {
    const e = new Error('CM_SYNC_URL_INVALID'); e.status = 400; throw e;
  }
  return url.toString();
}

/**
 * Optional admin-triggered directory sync from the owner's own cm.66ai.biz backend.
 * Accepts JSON: { users: ["alice", ...] } or ["alice", ...] or
 * { users: [{ username: "alice", displayName: "..." }] }.
 * Never enumerates or scrapes accounts without an authorised endpoint.
 */
async function fetchDirectory(rawUrl) {
  const url = safeDirectoryUrl(rawUrl);
  if (!url) return [];
  const headers = { 'User-Agent': UA, Accept: 'application/json' };
  const token = process.env.CM_SYNC_TOKEN || '';
  if (token) headers.Authorization = `Bearer ${token}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let json;
  try {
    const res = await fetch(url, { headers, redirect: 'manual', signal: controller.signal });
    if (!res.ok) {
      const e = new Error(`CM_SYNC_FAILED_${res.status}`); e.status = 502; throw e;
    }
    json = await res.json();
  } catch (err) {
    if (err.status) throw err;
    const e = new Error('CM_SYNC_UNAVAILABLE'); e.status = 502; throw e;
  } finally { clearTimeout(timer); }
  const rows = Array.isArray(json) ? json : (Array.isArray(json?.users) ? json.users : []);
  return rows.map(row => {
    if (typeof row === 'string') return { username: row.trim() };
    if (row && typeof row === 'object') {
      return {
        username: String(row.username || row.cmUsername || '').trim(),
        displayName: String(row.displayName || row.nickname || row.username || '').trim()
      };
    }
    return null;
  }).filter(Boolean);
}

function profileFromSummary(summary, fallbackUsername) {
  if (!summary || summary.ok === false) return null;
  return {
    username: String(summary.username || fallbackUsername || ''),
    displayName: String(summary.nickname || summary.displayName || summary.username || fallbackUsername || ''),
    points: summary.points || null,
    sub: summary.sub || null,
    member: !!(summary.member || summary.isMember || (summary.sub && (summary.sub.text || summary.sub.analysis || summary.sub.fp))),
    raw: summary
  };
}

async function provisionApiKey(session, username) {
  const payHtml = await cmGet('/pay', session);
  const decoded = payHtml.replace(/&amp;/g, '&');
  const m = decoded.match(/https:\/\/api2\.66ai\.biz\/sso\?u=([^&"']+)&t=([^"'\s<]+)/);
  if (!m) return null;
  const ssoUrl = `https://api2.66ai.biz/sso?u=${encodeURIComponent(m[1])}&t=${m[2]}&next=/console`;
  try {
    const ssoRes = await fetch(ssoUrl, { redirect: 'manual', headers: { 'User-Agent': UA } });
    const apiSession = extractSession(ssoRes);
    if (!apiSession) return null;
    const consoleRes = await fetch(`${API_BASE}/console`, {
      headers: { Cookie: `session=${apiSession}`, 'User-Agent': UA }
    });
    const html = await consoleRes.text();
    const key = html.match(/sk-66ai-[A-Za-z0-9]{20,}/);
    return key ? key[0] : null;
  } catch { return null; }
}

async function authenticate(mode, username, password) {
  const u = String(username || '').trim();
  const p = String(password || '');
  // cm.66ai.biz allows short usernames (e.g. "22"); match its 1-32 char rule.
  if (!/^[A-Za-z0-9_.-]{1,32}$/.test(u)) {
    const e = new Error('INVALID_USERNAME'); e.status = 400; throw e;
  }
  if (p.length < 6) {
    const e = new Error('PASSWORD_TOO_SHORT'); e.status = 400; throw e;
  }
  const fields = mode === 'register'
    ? { username: u, password: p, password2: p, ref: '', next: '' }
    : { username: u, password: p, next: '' };
  const session = await cmPost(mode === 'register' ? '/register' : '/login', fields);
  const summary = await getSummary(session);
  if (summary && summary.ok === false) {
    const e = new Error('CM_SESSION_INVALID'); e.status = 401; throw e;
  }
  let apiKey = null;
  try { apiKey = await provisionApiKey(session, u); } catch { /* non-fatal */ }
  return {
    username: u,
    cmSession: session,
    summary,
    apiKey,
    payUrl: `${CM_BASE}/pay`,
    ssoUrl: `${API_BASE}/sso`
  };
}

const FALLBACK_MODELS = [
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'hy4.1-flash-free', 'Hy4.1-flash', 'deepseek-v4-1-flash-1017',
  'gpt-6-luna', 'gpt-6-1-terra', 'gpt-6-1-sol', 'gpt-6-2-sol',
  'z-ai/glm-5.3-flash', 'GLM-5.3-Flash', 'Qwen3.8-Flash-Next',
  'Muse-Glimmer-1.5-30B', 'qwen/qwen4-35b-a3b',
  'stepfun-ai/step-5-preview', 'minimaxai/minimax-m3.1-flash',
  'MiniMaxAI/MiniMax-M2.7', 'deepseek-ai/DeepSeek-V4-Flash-0731',
  'zai-org/GLM-5.3-Flash', 'kilo-auto/free',
  'nemotron-3-5-super-vl:free', 'DeepSeek-V4.1-Flash',
  'glm-5.3-flash', '66ai', 'chatgpt-image2.5',
  'seedance2.5', 'animation', 'file-analysis'
];
let modelsCache = { models: null, labels: {}, at: 0 };

async function getJsonWithTimeout(url, timeoutMs = 6000, headers = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: Object.assign({ 'User-Agent': UA, Accept: 'application/json' }, headers),
      signal: controller.signal
    });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Authoritative model catalogue: cm.66ai.biz/api/prices_full -> relay_models
 * (the same "中转模型管理" list shown in the official cm admin console).
 * Falls back to api2.66ai.biz/v1/models, then to the bundled full list.
 */
async function listModels(force = false, ttlMs = 5 * 60 * 1000) {
  if (!force && modelsCache.models && Date.now() - modelsCache.at < ttlMs) {
    return { models: modelsCache.models.slice(), labels: Object.assign({}, modelsCache.labels), source: 'cache' };
  }
  try {
    const prices = await getJsonWithTimeout(`${CM_BASE}/api/prices_full`);
    const entries = Array.isArray(prices?.relay_models) && prices.relay_models.length
      ? prices.relay_models
      : (Array.isArray(prices?.aibot_model_entries) ? prices.aibot_model_entries : []);
    const models = [];
    const labels = {};
    for (const row of entries) {
      const id = String(typeof row === 'string' ? row : (row?.id || '')).trim();
      if (!id || models.includes(id)) continue;
      models.push(id);
      const label = String(typeof row === 'object' && (row?.label || row?.displayName) || id).trim();
      if (label && label !== id) labels[id] = label;
    }
    if (models.length) {
      // Keep legacy special endpoints available in the dropdown as well.
      for (const extra of ['66ai', 'glm-5.3-flash', 'chatgpt-image2.5', 'seedance2.5', 'animation', 'file-analysis']) {
        if (!models.includes(extra)) models.push(extra);
      }
      modelsCache = { models: models.slice(), labels, at: Date.now() };
      return { models: models.slice(), labels: Object.assign({}, labels), source: 'cm-prices' };
    }
  } catch { /* try /v1/models next */ }

  try {
    const json = await getJsonWithTimeout(`${API_BASE}/v1/models`);
    const rows = Array.isArray(json?.data) ? json.data : [];
    const models = [...new Set(rows.map(r => String(r?.id || '').trim()).filter(Boolean))];
    if (models.length) {
      modelsCache = { models: models.slice(), labels: {}, at: Date.now() };
      return { models: models.slice(), labels: {}, source: 'live-v1' };
    }
  } catch { /* use bundled list */ }

  return { models: FALLBACK_MODELS.slice(), labels: {}, source: 'fallback' };
}

module.exports = {
  CM_BASE, API_BASE, authenticate, getSummary, provisionApiKey,
  fetchDirectory, safeDirectoryUrl, profileFromSummary,
  FALLBACK_MODELS, listModels
};
