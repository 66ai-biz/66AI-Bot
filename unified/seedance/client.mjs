// 66AI media generation client (video / animation / image), shared by desktop and mobile gateway.
// Talks directly to the official 66AI HTTP API at https://api2.66ai.biz/v1.

export const DEFAULT_BASE = 'https://api2.66ai.biz';

function baseOf(opts = {}) {
  return String(opts.base || process.env.AI66_BASE || DEFAULT_BASE).replace(/\/+$/, '');
}

function keyOf(opts = {}) {
  const key = opts.apiKey || process.env.AI66_API_KEY || process.env.AI_KEY || '';
  if (!key) throw new Error('缺少 66AI API Key：请先登录 cm.66ai.biz 或在 api2.66ai.biz 领取 Key');
  return key;
}

async function request(path, opts, init = {}) {
  const res = await fetch(baseOf(opts) + path, {
    ...init,
    headers: {
      Authorization: 'Bearer ' + keyOf(opts),
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
    signal: AbortSignal.timeout(init.timeoutMs || 240000),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 500) }; }
  if (!res.ok) {
    const err = new Error(data?.error?.message || data?.message || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export function extractMediaUrl(j = {}) {
  const v = j.video || j.image || j.media;
  if (v && typeof v === 'object' && v.url) return v.url;
  const d = j.data;
  if (Array.isArray(d) && d.length && typeof d[0] === 'object' && d[0].url) return d[0].url;
  if (d && typeof d === 'object' && d.url) return d.url;
  return j.url || '';
}

export function usage(opts = {}) {
  return request('/v1/usage', opts);
}

export function submitVideo({ prompt, orientation = '横屏', quality = '1080p', ...opts }) {
  const ori = ['竖屏', 'portrait', '9:16', 'vertical'].includes(String(orientation)) ? '竖屏' : '横屏';
  const tier = String(quality).toLowerCase() === '4k' ? '4k' : '1080p';
  return request('/v1/videos', opts, {
    method: 'POST',
    body: JSON.stringify({ model: '66ai', prompt, orientation: ori, quality: tier }),
  });
}

export function getVideo(taskId, opts = {}) {
  return request('/v1/videos/' + encodeURIComponent(taskId), opts);
}

export function submitAnimation({ prompt, orientation = '横屏', quality = '1080p', ...opts }) {
  const ori = ['竖屏', 'portrait', '9:16', 'vertical'].includes(String(orientation)) ? '竖屏' : '横屏';
  const tier = String(quality).toLowerCase() === '4k' ? '4k' : '1080p';
  return request('/v1/animations', opts, {
    method: 'POST',
    body: JSON.stringify({ model: '66ai', prompt, orientation: ori, quality: tier }),
  });
}

export function getAnimation(taskId, opts = {}) {
  return request('/v1/animations/' + encodeURIComponent(taskId), opts);
}

export function submitImage({ prompt, size = '1080P', ratio = '1:1', ref, ...opts }) {
  const endpoint = ref ? '/v1/images/edits' : '/v1/images/generations';
  return request(endpoint, opts, {
    method: 'POST',
    body: JSON.stringify({ model: '66ai', prompt, size, ratio, ...(ref ? { ref } : {}) }),
  });
}

export function getImageStatus(taskId, opts = {}) {
  return request('/v1/images/status?task_id=' + encodeURIComponent(taskId), opts);
}

export async function waitTask(kind, taskId, opts = {}) {
  const intervalMs = opts.intervalMs || 20000;
  const maxMs = opts.maxMs || 1800000;
  const getter = kind === 'animation' ? getAnimation : kind === 'image' ? getImageStatus : getVideo;
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    await new Promise(r => setTimeout(r, intervalMs));
    const data = await getter(taskId, opts);
    const status = String(data.status || '');
    if (['succeeded', 'completed', 'success'].includes(status)) {
      return { status, url: extractMediaUrl(data), data };
    }
    if (['failed', 'error'].includes(status)) {
      const err = new Error('生成失败（积分已自动退）：' + JSON.stringify(data).slice(0, 300));
      err.data = data;
      throw err;
    }
  }
  return { status: 'timeout', taskId, url: '' };
}
