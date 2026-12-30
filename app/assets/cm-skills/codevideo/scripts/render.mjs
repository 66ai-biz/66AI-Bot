#!/usr/bin/env node
// render.mjs — 逐帧渲染 HTML 动画为 PNG 序列（配合 FFmpeg 合成 MP4）
// 用法:
//   node render.mjs --html video.html --out frames --mode keyframes
//   node render.mjs --html video.html --out frames --mode full --fps 30
//   node render.mjs --html video.html --out frames --mode range --start 0.2 --end 0.6
// 依赖: playwright-core（通过 NODE_PATH 提供时自动解析）
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
import { createRequire } from 'node:module';

// ---------- 参数解析 ----------
const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf('--' + name);
  if (i === -1) return def;
  const v = args[i + 1];
  return (!v || v.startsWith('--')) ? true : v;
}
const doCheck    = arg('check', false) === true;         // 渲染时运行 window.selfCheck()
const htmlPath   = path.resolve(String(arg('html', '') || ''));
const outDir     = path.resolve(String(arg('out', 'frames')));
const mode       = String(arg('mode', 'full'));           // keyframes | full | range
const fps        = Number(arg('fps', 30));
const width      = Number(arg('width', 1280));
const height     = Number(arg('height', 720));
const scale      = Number(arg('scale', 1));              // deviceScaleFactor
const startRatio = Number(arg('start', 0));
const endRatio   = Number(arg('end', 1));
const browserArg = arg('browser', null);                 // 显式浏览器路径

if (!htmlPath || !existsSync(htmlPath)) {
  console.error('[render] 找不到 --html 文件: ' + htmlPath);
  process.exit(1);
}

// ---------- 浏览器探测 ----------
const candidates = [];
if (browserArg && browserArg !== true) candidates.push(String(browserArg));
candidates.push(
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
);
const browserExe = candidates.find(p => existsSync(p));
if (!browserExe) {
  console.error('[render] 未找到 Chrome/Edge，请用 --browser "浏览器exe路径" 指定');
  process.exit(1);
}

// playwright-core 解析: 环境变量 CODE_VIDEO_NODE_MODULES → 本技能目录(及 scripts)的 node_modules → NODE_PATH（ESM 的 import 不吃 NODE_PATH，必须走 require）
const require_ = createRequire(import.meta.url);
function loadChromium() {
  const thisFile = fileURLToPath(import.meta.url);
  const scriptDir = path.dirname(thisFile);            // .../scripts
  const skillDir = path.dirname(scriptDir);            // 技能根目录
  const candidates = [];
  if (process.env.CODE_VIDEO_NODE_MODULES) candidates.push(path.join(process.env.CODE_VIDEO_NODE_MODULES, 'playwright-core'));
  candidates.push(
    path.join(scriptDir, 'node_modules', 'playwright-core'),
    path.join(skillDir, 'node_modules', 'playwright-core'),
    'playwright-core',
  );
  for (const c of candidates) {
    try { return require_(c); } catch { /* next */ }
  }
  console.error('[render] 无法加载 playwright-core。请在技能目录里执行:\n  cd 本技能目录 && npm install playwright-core\n或设置环境变量 CODE_VIDEO_NODE_MODULES 指向含 playwright-core 的 node_modules 目录');
  process.exit(1);
}
const { chromium } = loadChromium();

const browser = await chromium.launch({
  executablePath: browserExe,
  headless: true,
  args: ['--force-color-profile=srgb', '--hide-scrollbars', '--mute-audio'],
});
const page = await browser.newPage({
  viewport: { width, height },
  deviceScaleFactor: scale,
});

page.on('pageerror', e => console.error('[render] 页面JS错误: ' + e.message));
page.on('console', m => { if (m.type() === 'error') console.error('[render] console.error: ' + m.text()); });

const url = pathToFileURL(htmlPath).href;
await page.goto(url, { waitUntil: 'load' });
await page.evaluate(() => { window.__RENDER__ = true; });

// 等待页面契约就绪: window.DURATION + window.renderFrame
await page.waitForFunction(
  () => typeof window.renderFrame === 'function' && Number.isFinite(Number(window.DURATION)),
  null, { timeout: 15000 },
).catch(() => {
  console.error('[render] 页面缺少全局 window.renderFrame(t) / window.DURATION，请检查 SKILL.md 核心契约');
  return Promise.reject(new Error('contract missing'));
});

const duration = await page.evaluate(() => Number(window.DURATION));
const totalFrames = Math.max(1, Math.round(duration * fps));

// 计划要截的帧
let plan = []; // [{ index(从0), t }]
if (mode === 'keyframes') {
  const ratios = [0.08, 0.25, 0.5, 0.75, 0.95, 0.999];
  plan = ratios.map(r => ({ index: Math.round(r * (totalFrames - 1)), t: r * duration }));
  plan = plan.filter((f, i, a) => a.findIndex(x => x.index === f.index) === i);
} else if (mode === 'range') {
  const a = Math.max(0, Math.floor(startRatio * totalFrames));
  const b = Math.min(totalFrames - 1, Math.ceil(endRatio * totalFrames) - 1);
  for (let i = a; i <= b; i++) plan.push({ index: i, t: i / fps });
} else {
  for (let i = 0; i < totalFrames; i++) plan.push({ index: i, t: i / fps });
}

mkdirSync(outDir, { recursive: true });
const t0 = Date.now();
let lastPct = -1;

const issues = new Set();
for (const f of plan) {
  await page.evaluate(t => window.renderFrame(t), f.t);
  if (doCheck) {
    const msgs = await page.evaluate(t => {
      try {
        return (typeof window.selfCheck === 'function')
          ? window.selfCheck(t).map(i => `${i.level || 'warn'}: ${i.msg}`) : [];
      } catch (e) { return [`error: selfCheck 执行异常: ${e.message}`]; }
    }, f.t);
    msgs.forEach(m => issues.add(m));
  }
  // 渲染同步完成后微等一帧，确保合成器提交
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => r())));
  const buf = await page.screenshot({ type: 'png' });
  writeFileSync(path.join(outDir, `f_${String(f.index).padStart(5, '0')}.png`), buf);
  const pct = Math.floor((plan.indexOf(f) / plan.length) * 100);
  if (pct !== lastPct && pct % 10 === 0) {
    lastPct = pct;
    const el = ((Date.now() - t0) / 1000).toFixed(0);
    const eta = plan.length > 10 ? ` ETA ${(((Date.now() - t0) / (plan.indexOf(f) + 1)) * (plan.length - plan.indexOf(f) - 1) / 1000).toFixed(0)}s` : '';
    console.log(`[render] ${pct}% (${plan.indexOf(f) + 1}/${plan.length}) ${el}s${eta}`);
  }
}

await browser.close();
if (issues.size) {
  console.log(`[render] 自检发现 ${issues.size} 个问题:`);
  [...issues].forEach(m => console.log('  - ' + m));
  console.log('[render] 建议修复后重新渲染（页面可自定义 window.selfCheck() 扩展断言）');
}
console.log(`[render] 完成: ${plan.length} 帧 → ${outDir}`);
console.log(`[render] 合成: ffmpeg -y -framerate ${fps} -i "${path.join(outDir, 'f_%05d.png')}" -c:v libx264 -pix_fmt yuv420p -crf 18 output.mp4`);
