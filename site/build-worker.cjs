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
const DL_PROXY = 'https://gh-proxy.com/https://github.com/66ai-biz/66AI-Bot/releases/download/v0.2.22/66ai-bot-0.2.22-win-x64.exe';
const DL_RAW = 'https://github.com/66ai-biz/66AI-Bot/releases/download/v0.2.22/66ai-bot-0.2.22-win-x64.exe';

// Homepage screenshots: base64-embedded JPEGs served at /shots/N.jpg.
const SHOTS = [1, 2, 3].map(i => fs.readFileSync(`shots/shot-${i}.jpg`).toString('base64'));

const w = `// 66AI Bot homepage + download worker - generated
const HTML = ${JSON.stringify(html)};
const DL_PROXY = ${JSON.stringify(DL_PROXY)};
const DL_RAW = ${JSON.stringify(DL_RAW)};
const SHOTS = ${JSON.stringify(SHOTS)};

function redirect(loc) {
  return new Response(null, { status: 302, headers: { Location: loc, 'cache-control': 'no-store' } });
}

// The model phrase on the page follows the backend's "中转模型管理" table so an
// admin edit shows up here without a rebuild; an empty table leaves the phrase blank.
const MODEL_BACKEND = 'https://cm.66ai.biz/api/prices_full';
let modelCache = { at: 0, list: [], phrase: '' };
async function modelState() {
  if (Date.now() - modelCache.at < 60_000) return modelCache;
  try {
    const r = await fetch(MODEL_BACKEND + '?t=' + Date.now());
    const d = await r.json();
    if (!d || d.ok === false) return modelCache;
    const list = Array.isArray(d.aibot_model_list) ? d.aibot_model_list
      : typeof d.aibot_models === 'string' ? d.aibot_models.split(/[,，\\n\\r]+/).filter(Boolean)
      : null;
    if (list === null) return modelCache;
    const first = list.length ? String(list[0]) : '';
    modelCache = {
      at: Date.now(),
      list: list.map(String),
      phrase: list.length ? (list.length > 1 ? \`内置 \${first} 等 \${list.length} 款模型\` : \`内置 \${first} 模型\`) : '',
    };
  } catch { /* offline: keep the last known phrase */ }
  return modelCache;
}

export default {
  async fetch(request) {
    const u = new URL(request.url);
    if (u.pathname === '/download') return redirect(DL_PROXY);
    if (u.pathname === '/download-raw') return redirect(DL_RAW);
    if (u.pathname === '/api/models') {
      const state = await modelState();
      return new Response(JSON.stringify({ ok: true, models: state.list, phrase: state.phrase }), {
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
      const state = await modelState();
      let page = HTML.split('__AIBOT_MODELS__').join(state.phrase);
      if (state.phrase === '') page = page.replace('均（Key 云端自动下发）', '（Key 云端自动下发）');
      return new Response(page, {
        headers: { 'content-type': 'text/html;charset=utf-8', 'cache-control': 'no-cache', 'x-66ai-site': 'aibot-home' }
      });
    }
    return new Response('Not Found', { status: 404 });
  }
};
`;
fs.writeFileSync('worker.js', w);
console.log('worker.js bytes:', w.length);
