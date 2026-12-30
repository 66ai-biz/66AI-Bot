// viewer.js - 观众端/翻译工具逻辑
// 作为翻译工具: 要翻译的声音(对方通话声音经虚拟声卡, 或自己说话) → 实时翻成中文播放
// 同时可收听主播页的译文语音(连麦/双页面模式)

const $ = (id) => document.getElementById(id);

// ---------------- 人声表 ----------------
const VOICES = [
  { name: '',        label: '默认人声' },
  { name: 'Puck',    label: 'Puck · 女声 · 明快自然（推荐）' },
  { name: 'Aoede',   label: 'Aoede · 女声 · 轻柔悦耳' },
  { name: 'Kore',    label: 'Kore · 女声 · 沉稳坚定' },
  { name: 'Leda',    label: 'Leda · 女声 · 年轻活泼' },
  { name: 'Zephyr',  label: 'Zephyr · 女声 · 明亮轻快' },
  { name: 'Achernar',label: 'Achernar · 女声 · 温柔柔和' },
  { name: 'Sulafat', label: 'Sulafat · 女声 · 温暖亲切' },
  { name: 'Vindemiatrix', label: 'Vindemiatrix · 女声 · 平缓从容' },
  { name: 'Gacrux',  label: 'Gacrux · 女声 · 成熟大气' },
  { name: 'Umbriel', label: 'Umbriel · 女声 · 松弛悠闲' },
  { name: 'Charon',  label: 'Charon · 男声 · 播音风（推荐）' },
  { name: 'Orus',    label: 'Orus · 男声 · 厚实坚定' },
  { name: 'Fenrir',  label: 'Fenrir · 男声 · 富有激情' },
  { name: 'Enceladus', label: 'Enceladus · 男声 · 低沉气声' },
  { name: 'Iapetus', label: 'Iapetus · 男声 · 清晰干净' },
  { name: 'Algieba', label: 'Algieba · 男声 · 圆润温和' },
  { name: 'Schedar', label: 'Schedar · 男声 · 沉稳老练' },
];

const LANG_LABELS = {
  'cmn-CN': '中文', 'zh': '中文', 'zh-CN': '中文',
  'en-US': '英语', 'en-GB': '英语', 'ja-JP': '日语', 'ko-KR': '韩语',
  'es-ES': '西语', 'es-US': '西语', 'fr-FR': '法语', 'fr-CA': '法语',
  'de-DE': '德语', 'ru-RU': '俄语', 'pt-BR': '葡语', 'pt-PT': '葡语',
  'it-IT': '意语', 'ar-EG': '阿语', 'ar-XA': '阿语', 'th-TH': '泰语',
  'vi-VN': '越语', 'id-ID': '印尼语', 'hi-IN': '印地语',
};
const langLabel = (code) => LANG_LABELS[code] || code || '';

const state = {
  running: false,
  ws: null,
  voice: localStorage.getItem('lt_v_voice') || '',
  inputDeviceId: localStorage.getItem('lt_v_input') || '',
  hearGuestZh: (localStorage.getItem('lt_v_hear_guest_zh') || '1') === '1',    // 听中文翻译
  hearHostTrans: (localStorage.getItem('lt_v_hear_host_trans') || '1') === '1', // 听主播页译文(连麦)
  pingTimer: null,
  reconnectDelay: 500,
  micStream: null,
  audioCtxIn: null,
  audioCtxOut: null,
  captureNode: null,
  playGuest: null,   // 中文翻译 (24kHz)
  playHostTrans: null, // 主播页译文 (24kHz)
  gainGuest: null,
  gainHostTrans: null,
  analyser: null,
  rafTimer: null,
};

// 字幕流: 主播原声/译文 + 自己原声/中文
const STREAMS = {
  host_original:   { tag: () => '主播 · 中文' },
  host_translated: { tag: (m) => `主播译文 · ${langLabel(m.lang)}` },
  self_original:   { tag: (m) => `你 · ${langLabel(m.lang)}` },
  self_chinese:    { tag: () => '你的中文' },
};
const lineState = {};

function setStatus(mode) {
  const badge = $('statusBadge');
  const label = badge.querySelector('span:last-child');
  badge.className = 'badge';
  if (mode === 'connected') { badge.classList.add('ok'); label.textContent = '已连接'; }
  else if (mode === 'connecting' || mode === 'reconnecting') { badge.classList.add('warn'); label.textContent = mode === 'connecting' ? '连接中…' : '重连中…'; }
  else { label.textContent = '未连接'; }
}

function setHostOnline(online) {
  const badge = $('hostBadge');
  const label = badge.querySelector('span:last-child');
  badge.className = 'badge';
  if (online) { badge.classList.add('ok'); label.textContent = '主播在线'; }
  else { badge.textContent = '主播不在线'; }
}

function addEmptyLine(subsEl) {
  const div = document.createElement('div');
  div.className = 'line empty';
  div.textContent = '点「开始」后, 实时字幕会显示在这里';
  subsEl.appendChild(div);
}

function handleTranscript(msg) {
  const def = STREAMS[msg.stream];
  if (!def) return;
  const subsEl = $('subs');
  const hint = subsEl.querySelector('.line.empty');
  if (hint) hint.remove();

  const st = lineState[msg.stream] || (lineState[msg.stream] = { el: null, textEl: null, lastAt: 0 });
  const now = performance.now();
  if (!st.el || !st.el.isConnected || now - st.lastAt > 1500) {
    const div = document.createElement('div');
    div.className = `line t-${msg.stream.startsWith('self_') ? (msg.stream === 'self_chinese' ? 'guest_chinese' : 'guest_original') : msg.stream}`;
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = def.tag(msg);
    const text = document.createElement('span');
    text.className = 'text';
    div.appendChild(tag);
    div.appendChild(text);
    subsEl.appendChild(div);
    st.el = div;
    st.textEl = text;
    while (subsEl.children.length > 60) subsEl.removeChild(subsEl.firstChild);
  }
  st.textEl.textContent += msg.text;
  st.lastAt = now;
  subsEl.scrollTop = subsEl.scrollHeight;
}

// ---------------- WebSocket ----------------
function wsUrl(path) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}${path}`;
}

function connect() {
  const voice = encodeURIComponent(state.voice || '');
  const ws = new WebSocket(`${wsUrl('/ws/viewer')}?voice=${voice}&${Auth.wsQuery()}`);
  state.ws = ws;
  ws.binaryType = 'arraybuffer';
  setStatus('connecting');

  ws.onopen = () => {
    setStatus('connected');
    state.reconnectDelay = 500;
    startPing();
  };
  ws.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data);
      handleEvent(msg);
    } catch (err) { /* ignore */ }
  };
  ws.onclose = () => {
    stopPing();
    if (state.running) {
      setStatus('reconnecting');
      setTimeout(() => { if (state.running) connect(); }, state.reconnectDelay);
      state.reconnectDelay = Math.min(state.reconnectDelay * 2, 5000);
    } else {
      setStatus('idle');
    }
  };
  ws.onerror = () => { /* onclose 会处理 */ };
}

function startPing() {
  stopPing();
  state.pingTimer = setInterval(() => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(JSON.stringify({ type: 'ping' }));
    }
  }, 10000);
}
function stopPing() {
  if (state.pingTimer) { clearInterval(state.pingTimer); state.pingTimer = null; }
}

function b64ToBuf(b64) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr.buffer;
}

function handleEvent(msg) {
  switch (msg.type) {
    case 'unauthorized': // 登录过期
      stop();
      Auth.sessionExpired(onAuthed);
      break;
    case 'hello':
      setHostOnline(msg.host_online);
      break;
    case 'host_online':
      setHostOnline(true);
      break;
    case 'host_offline':
      setHostOnline(false);
      break;
    case 'guest_audio': { // 自己说话的中文翻译 (本页可收听)
      if (state.playGuest && state.hearGuestZh) {
        const buf = b64ToBuf(msg.data);
        state.playGuest.port.postMessage({ type: 'audio', data: buf }, [buf]);
      }
      break;
    }
    case 'host_audio': { // 主播页的译文语音(连麦/双页面模式收听)
      if (state.playHostTrans && state.hearHostTrans) {
        const buf = b64ToBuf(msg.data);
        state.playHostTrans.port.postMessage({ type: 'audio', data: buf }, [buf]);
      }
      break;
    }
    case 'interrupted':
      if (state.playGuest) state.playGuest.port.postMessage({ type: 'clear' });
      if (state.playHostTrans) state.playHostTrans.port.postMessage({ type: 'clear' });
      break;
    case 'guest_interrupted':
      if (state.playGuest) state.playGuest.port.postMessage({ type: 'clear' });
      break;
    case 'transcript':
      handleTranscript(msg);
      break;
    case 'error':
      console.error('server error:', msg.message);
      break;
    default:
      break;
  }
}

// ---------------- 音频管线 ----------------
function currentInputConstraints() {
  const c = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
  if (state.inputDeviceId) c.deviceId = { exact: state.inputDeviceId };
  return c;
}

async function setupAudio() {
  if (!window.isSecureContext) {
    throw new Error('当前页面不是安全上下文(非 localhost 的 http 页面), 浏览器禁止使用麦克风。请使用 https 链接打开');
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('当前环境不支持麦克风采集(可能在内置预览面板中)。请用系统浏览器(Chrome/Edge)直接打开本页地址');
  }
  state.micStream = await navigator.mediaDevices.getUserMedia({ audio: currentInputConstraints() });

  state.audioCtxIn = new AudioContext({ sampleRate: 16000 });
  await state.audioCtxIn.audioWorklet.addModule('/static/pcm-worklet.js');
  const srcIn = state.audioCtxIn.createMediaStreamSource(state.micStream);
  state.captureNode = new AudioWorkletNode(state.audioCtxIn, 'capture-processor');
  state.captureNode.port.onmessage = (e) => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(e.data);
    }
  };
  srcIn.connect(state.captureNode);

  state.analyser = state.audioCtxIn.createAnalyser();
  state.analyser.fftSize = 512;
  srcIn.connect(state.analyser);

  // 播放: 24kHz, 两个通道 (中文翻译 / 主播页译文)
  state.audioCtxOut = new AudioContext({ sampleRate: 24000 });
  await state.audioCtxOut.audioWorklet.addModule('/static/pcm-worklet.js');
  state.playGuest = new AudioWorkletNode(state.audioCtxOut, 'play-processor', { outputChannelCount: [1] });
  state.playHostTrans = new AudioWorkletNode(state.audioCtxOut, 'play-processor', { outputChannelCount: [1] });
  state.gainGuest = state.audioCtxOut.createGain();
  state.gainHostTrans = state.audioCtxOut.createGain();
  state.gainGuest.gain.value = $('vol') ? parseFloat($('vol').value) : 1.0;
  state.gainHostTrans.gain.value = $('vol') ? parseFloat($('vol').value) : 1.0;
  state.playGuest.connect(state.gainGuest).connect(state.audioCtxOut.destination);
  state.playHostTrans.connect(state.gainHostTrans).connect(state.audioCtxOut.destination);
}

function meterLoop() {
  if (!state.analyser) return;
  const buf = new Float32Array(state.analyser.fftSize);
  state.analyser.getFloatTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / buf.length);
  $('meterBar').style.width = Math.min(100, Math.round(rms * 300)) + '%';
  state.rafTimer = requestAnimationFrame(meterLoop);
}

async function switchInput() {
  // 只重建采集链, 不动播放和 WS (切换输入源无需断开同传会话)
  if (state.micStream) { state.micStream.getTracks().forEach((t) => t.stop()); state.micStream = null; }
  if (state.captureNode) { try { state.captureNode.disconnect(); } catch (err) { /* ignore */ } state.captureNode = null; }
  try {
    state.micStream = await navigator.mediaDevices.getUserMedia({ audio: currentInputConstraints() });
    const srcIn = state.audioCtxIn.createMediaStreamSource(state.micStream);
    state.captureNode = new AudioWorkletNode(state.audioCtxIn, 'capture-processor');
    state.captureNode.port.onmessage = (e) => {
      if (state.ws && state.ws.readyState === WebSocket.OPEN) {
        state.ws.send(e.data);
      }
    };
    srcIn.connect(state.captureNode);
    if (state.analyser) { try { state.analyser.disconnect(); } catch (err) { /* ignore */ } srcIn.connect(state.analyser); }
  } catch (err) {
    console.error('切换输入源失败:', err);
  }
}

async function start() {
  if (state.running) return;
  try {
    await setupAudio();
  } catch (err) {
    if (state.micStream) { state.micStream.getTracks().forEach((t) => t.stop()); state.micStream = null; }
    if (state.audioCtxIn) { state.audioCtxIn.close().catch(() => {}); state.audioCtxIn = null; }
    if (state.audioCtxOut) { state.audioCtxOut.close().catch(() => {}); state.audioCtxOut = null; }
    state.captureNode = null; state.playGuest = null; state.playHostTrans = null; state.analyser = null;
    const name = err && err.name;
    if (name === 'NotAllowedError') {
      alert('无法访问麦克风: 权限被拒绝。\n\n请点浏览器地址栏左侧的图标 → 将「麦克风」设为允许 → 再点开始。');
    } else if (name === 'NotFoundError') {
      alert('未检测到麦克风设备, 请检查系统声音输入设置。');
    } else {
      alert('无法访问麦克风: ' + (err && err.message ? err.message : String(err)));
    }
    return;
  }
  state.running = true;
  $('btnStart').disabled = true;
  $('btnStop').disabled = false;
  connect();
  meterLoop();
  populateInputs(); // 授权后重新枚举, 设备名可用
}

function stop() {
  state.running = false;
  if (state.ws) { try { state.ws.close(); } catch (err) { /* ignore */ } state.ws = null; }
  stopPing();
  if (state.micStream) { state.micStream.getTracks().forEach((t) => t.stop()); state.micStream = null; }
  if (state.audioCtxIn) { state.audioCtxIn.close().catch(() => {}); state.audioCtxIn = null; }
  if (state.audioCtxOut) { state.audioCtxOut.close().catch(() => {}); state.audioCtxOut = null; }
  state.captureNode = null; state.playGuest = null; state.playHostTrans = null;
  state.analyser = null;
  cancelAnimationFrame(state.rafTimer);
  $('meterBar').style.width = '0%';
  $('btnStart').disabled = false;
  $('btnStop').disabled = true;
  setStatus('idle');
}

function populateVoices() {
  const sel = $('voiceViewer');
  sel.innerHTML = '';
  for (const v of VOICES) {
    const opt = document.createElement('option');
    opt.value = v.name;
    opt.textContent = v.label;
    sel.appendChild(opt);
  }
  sel.value = state.voice;
  if (sel.value !== state.voice) {
    state.voice = '';
    sel.value = '';
  }
  sel.addEventListener('change', () => {
    state.voice = sel.value;
    localStorage.setItem('lt_v_voice', state.voice);
    if (state.running) {
      // 观众会话切换人声 = 重连 WS
      const label = sel.options[sel.selectedIndex].textContent;
      setStatus('reconnecting');
      if (state.ws) { try { state.ws.close(); } catch (err) { /* ignore */ } }
    }
  });
}

async function populateInputs() {
  const sel = $('inputSel');
  sel.innerHTML = '';
  const def = document.createElement('option');
  def.value = '';
  def.textContent = '系统默认输入设备';
  sel.appendChild(def);
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    let i = 0;
    for (const d of devices) {
      if (d.kind !== 'audioinput') continue;
      i += 1;
      const opt = document.createElement('option');
      opt.value = d.deviceId;
      opt.textContent = d.label || `输入设备 ${i}`;
      sel.appendChild(opt);
    }
  } catch (err) { /* ignore */ }
  sel.value = state.inputDeviceId;
  if (sel.value !== state.inputDeviceId) {
    sel.value = '';
    state.inputDeviceId = '';
  }
  sel.addEventListener('change', async () => {
    state.inputDeviceId = sel.value;
    localStorage.setItem('lt_v_input', state.inputDeviceId);
    if (state.running) await switchInput();
  });
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => { populateInputs().catch(() => {}); });
  }
}

function bindSwitches() {
  const swGuest = $('swGuestZh');
  const swHostTrans = $('swHostTrans');
  swGuest.checked = state.hearGuestZh;
  swHostTrans.checked = state.hearHostTrans;
  swGuest.addEventListener('change', () => {
    state.hearGuestZh = swGuest.checked;
    localStorage.setItem('lt_v_hear_guest_zh', swGuest.checked ? '1' : '0');
    if (!swGuest.checked && state.playGuest) state.playGuest.port.postMessage({ type: 'clear' });
  });
  swHostTrans.addEventListener('change', () => {
    state.hearHostTrans = swHostTrans.checked;
    localStorage.setItem('lt_v_hear_host_trans', swHostTrans.checked ? '1' : '0');
    if (!swHostTrans.checked && state.playHostTrans) state.playHostTrans.port.postMessage({ type: 'clear' });
  });
}

function init() {
  addEmptyLine($('subs'));
  $('btnStart').addEventListener('click', start);
  $('btnStop').addEventListener('click', stop);
  $('vol').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    if (state.gainGuest) state.gainGuest.gain.value = v;
    if (state.gainHostTrans) state.gainHostTrans.gain.value = v;
  });
  setStatus('idle');
  populateVoices();
  bindSwitches();
  populateInputs();
}

// ---------------- 启动(登录后) ----------------
let uiInited = false;
function onAuthed() {
  if (uiInited) return; // 重新登录后无需重复初始化
  uiInited = true;
  init();
}

(async () => {
  // 观众端是否需要登录由服务端配置 (.env: VIEWER_NEED_LOGIN)
  let need = true;
  try {
    const info = await (await fetch('/api/info')).json();
    need = info.viewer_need_login !== false;
  } catch (err) {
    /* 默认需要登录 */
  }
  if (need) {
    Auth.requireLogin(onAuthed);
  } else {
    onAuthed();
  }
})();
