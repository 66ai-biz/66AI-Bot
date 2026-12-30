const fs = require('fs');
let h = fs.readFileSync('index.html', 'utf8');
// Normalize legacy download hosts to the canonical aibot.66ai.biz/download route.
const CANONICAL = 'https://aibot.66ai.biz/download';
const LEGACY = ['https://dl.66ai.biz/download', 'https://dl.66ai.biz/66ai-bot-0.2.5-win-x64.exe'];
let n = 0;
for (const legacy of LEGACY) {
  n += h.split(legacy).length - 1;
  h = h.split(legacy).join(CANONICAL);
}
fs.writeFileSync('index.html', h);
console.log('links replaced:', n);

const html = fs.readFileSync('index.html', 'utf8');
const DL_PROXY = 'https://gh-proxy.com/https://github.com/66ai-biz/66AI-Bot/releases/download/v0.2.24/66ai-bot-0.2.24-win-x64.exe';
const DL_RAW = 'https://github.com/66ai-biz/66AI-Bot/releases/download/v0.2.24/66ai-bot-0.2.24-win-x64.exe';
const DL_MAC_ARM64 = 'https://gh-proxy.com/https://github.com/66ai-biz/66AI-Bot/releases/download/v0.2.24/66ai-bot-0.2.24-mac-arm64.zip';
const DL_MAC_X64 = 'https://gh-proxy.com/https://github.com/66ai-biz/66AI-Bot/releases/download/v0.2.24/66ai-bot-0.2.24-mac-x64.zip';
const DOWNLOADS = {
  win:         { url: DL_PROXY,     file: '66ai-bot-0.2.24-win-x64.exe',   size: 331569731 },
  'mac-arm64': { url: DL_MAC_ARM64, file: '66ai-bot-0.2.24-mac-arm64.zip', size: 359477986 },
  'mac-x64':   { url: DL_MAC_X64,   file: '66ai-bot-0.2.24-mac-x64.zip',   size: 372324945 },
};

// Homepage screenshots: base64-embedded JPEGs served at /shots/N.jpg.
const SHOTS = [1, 2, 3].map(i => fs.readFileSync(`shots/shot-${i}.jpg`).toString('base64'));

const w = `// 66AI Bot homepage + download worker - generated
const HTML = ${JSON.stringify(html)};
const DL_PROXY = ${JSON.stringify(DL_PROXY)};
const DL_RAW = ${JSON.stringify(DL_RAW)};
const DL_MAC_ARM64 = ${JSON.stringify(DL_MAC_ARM64)};
const DL_MAC_X64 = ${JSON.stringify(DL_MAC_X64)};
const DOWNLOADS = ${JSON.stringify(DOWNLOADS, null, 2)};
const SHOTS = ${JSON.stringify(SHOTS)};

// Prices and the model phrase both follow cm.66ai.biz: admin "订阅套餐定价" and
// "中转模型管理" edits show up here automatically without a rebuild.
const BACKEND = 'https://cm.66ai.biz/api/prices_full';
const FALLBACK_PRICES = ${JSON.stringify({
  sub_text: 38, sub_analysis: 68, sub_leadflow: 88, sub_ctrol: 88, sub_gimp: 88,
  sub_bundle: 68, sub_aibot_lite: 98, sub_aibot: 138, sub_aibot_max: 198,
})};
let cache = { at: 0, list: [], phrase: '', prices: FALLBACK_PRICES };
async function backendState() {
  if (Date.now() - cache.at < 60_000) return cache;
  try {
    const r = await fetch(BACKEND + '?t=' + Date.now());
    const d = await r.json();
    if (!d || d.ok === false) return cache;
    const list = Array.isArray(d.aibot_model_list) ? d.aibot_model_list
      : typeof d.aibot_models === 'string' ? d.aibot_models.split(/[,，\\n\\r]+/).filter(Boolean)
      : null;
    const prices = (d.sub_prices && typeof d.sub_prices === 'object')
      ? Object.fromEntries(Object.entries(d.sub_prices)
          .filter(([, v]) => Number.isFinite(Number(v)) && Number(v) > 0)
          .map(([k, v]) => [k, Number(v)]))
      : null;
    cache = {
      at: Date.now(),
      list: list === null ? cache.list : list.map(String),
      phrase: list === null ? cache.phrase
        : list.length ? (list.length > 1 ? '内置 ' + String(list[0]) + ' 等 ' + list.length + ' 款模型' : '内置 ' + String(list[0]) + ' 模型') : '',
      prices: prices || cache.prices,
    };
  } catch { /* offline: keep the last known state */ }
  return cache;
}

function renderPage(state) {
  const p = state.prices;
  const num = (k, fallback) => {
    const v = Number(p[k]);
    return Number.isFinite(v) && v > 0 ? v : fallback;
  };
  const lite = num('sub_aibot_lite', 98);
  const aibot = num('sub_aibot', 138);
  const pro = num('sub_aibot_max', 198);
  const bundle = num('sub_bundle', 98);
  const sum = ['sub_text', 'sub_analysis', 'sub_leadflow', 'sub_ctrol', 'sub_gimp']
    .reduce((s, k) => s + num(k, 0), 0);
  const save = Math.max(0, sum - bundle);
  const min = Math.min(lite, aibot, pro);
  let page = HTML.split('__PRICE_LITE__').join(String(lite))
    .split('__PRICE_AIBOT__').join(String(aibot))
    .split('__PRICE_PRO__').join(String(pro))
    .split('__PRICE_BUNDLE__').join(String(bundle))
    .split('__PRICE_MIN__').join(String(min))
    .split('__PRICE_BUNDLE_SUM__').join(String(sum))
    .split('__PRICE_BUNDLE_SAVE__').join(String(save))
    .split('__AIBOT_MODELS__').join(state.phrase);
  if (state.phrase === '') page = page.replace('均（Key 云端自动下发）', '（Key 云端自动下发）');
  return page;
}

function redirect(loc) {
  return new Response(null, { status: 302, headers: { Location: loc, 'cache-control': 'no-store' } });
}

export default {
  async fetch(request) {
    const u = new URL(request.url);
    if (u.pathname === '/download') return redirect(DL_PROXY);
    if (u.pathname === '/download-raw') return redirect(DL_RAW);
    if (u.pathname === '/download-mac-arm64') return redirect(DL_MAC_ARM64);
    if (u.pathname === '/download-mac-x64') return redirect(DL_MAC_X64);
    if (u.pathname === '/api/download-info') {
      const d = DOWNLOADS[u.searchParams.get('p') || 'win'];
      if (!d) return new Response('Not Found', { status: 404 });
      return new Response(JSON.stringify({ ok: true, ...d }), {
        headers: { 'content-type': 'application/json;charset=utf-8', 'cache-control': 'no-cache' }
      });
    }
    if (u.pathname === '/api/models') {
      const state = await backendState();
      return new Response(JSON.stringify({ ok: true, models: state.list, phrase: state.phrase }), {
        headers: { 'content-type': 'application/json;charset=utf-8', 'cache-control': 'no-cache' }
      });
    }
    if (u.pathname === '/api/prices') {
      const state = await backendState();
      return new Response(JSON.stringify({ ok: true, sub_prices: state.prices, phrase: state.phrase }), {
        headers: { 'content-type': 'application/json;charset=utf-8', 'cache-control': 'no-cache' }
      });
    }
    const shot = u.pathname.match(/^\\/shots\\/([1-3])\\.jpg$/);
    if (shot) {
      const bytes = Uint8Array.from(atob(SHOTS[Number(shot[1]) - 1]), c => c.charCodeAt(0));
      return new Response(bytes, {
        headers: { 'content-type': 'image/jpeg', 'cache-control': 'public, max-age=86400' }
      });
    }
    if (u.pathname === '/' || u.pathname === '/index.html') {
      const state = await backendState();
      return new Response(renderPage(state), {
        headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-cache', 'x-66ai-site': 'aibot-home' }
      });
    }
    return new Response('Not Found', { status: 404 });
  }
};
`;
fs.writeFileSync('worker.js', w);
console.log('worker.js bytes:', w.length);
