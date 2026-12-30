// host.js - 主播控制台逻辑
// 说中文 → 实时翻译 → 播放目标语言语音(OBS 可采集) + 双语字幕
// 观众说外语 → 实时翻成中文 → 播放 + 字幕

const $ = (id) => document.getElementById(id);

// ---------------- 语言表 ----------------
const LANGS = [
  { code: 'en-US', name: '英语 (美式)' },
  { code: 'ja-JP', name: '日语' },
  { code: 'ko-KR', name: '韩语' },
  { code: 'es-ES', name: '西班牙语' },
  { code: 'fr-FR', name: '法语' },
  { code: 'de-DE', name: '德语' },
  { code: 'ru-RU', name: '俄语' },
  { code: 'pt-BR', name: '葡萄牙语 (巴西)' },
  { code: 'it-IT', name: '意大利语' },
  { code: 'ar-EG', name: '阿拉伯语' },
  { code: 'th-TH', name: '泰语' },
  { code: 'vi-VN', name: '越南语' },
  { code: 'id-ID', name: '印尼语' },
  { code: 'hi-IN', name: '印地语' },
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

// ---------------- 状态 ----------------
const state = {
  running: false,
  ws: null,
  targetLang: localStorage.getItem('lt_target') || 'en-US',
  voice: localStorage.getItem('lt_voice') || '',
  inputDeviceId: localStorage.getItem('lt_input') || '',
  hearMyTrans: (localStorage.getItem('lt_hear_my_trans') || '1') === '1',  // 对方/直播流听到译文
  hearMyRaw: (localStorage.getItem('lt_hear_my_raw') || '0') === '1',      // 对方/直播流听到我的原声
  hearGuestZh: (localStorage.getItem('lt_hear_guest_zh') || '1') === '1',  // 我听到对方的中文翻译
  pingTimer: null,
  reconnectDelay: 500,
  micStream: null,
  audioCtxIn: null,
  audioCtxOut: null,
  captureNode: null,
  playHost: null,
  playGuest: null,
  playRaw: null,
  gainHost: null,
  gainGuest: null,
  gainRaw: null,
  analyser: null,
  rafTimer: null,
};

// ---------------- 字幕流定义 ----------------
const STREAMS = {
  host_original:   { panel: 'panelMy',    tag: () => '你说 · 中文' },
  host_translated: { panel: 'panelMy',    tag: () => `译文 · ${langLabel(currentLangName())}` },
  guest_original:  { panel: 'panelGuest', tag: (m) => `对方 · ${langLabel(m.lang)}` },
  guest_chinese:   { panel: 'panelGuest', tag: () => '对方 · 中文' },
};
const lineState = {}; // stream -> { el, textEl, lastAt }

function currentLangName() {
  const sel = $('targetLang');
  const opt = sel.options[sel.selectedIndex];
  return opt ? opt.value : state.targetLang;
}

function addEmptyLine(panelEl) {
  const div = document.createElement('div');
  div.className = 'line empty';
  div.textContent = '开始说话后, 实时字幕会显示在这里';
  panelEl.appendChild(div);
  return div;
}

function removeEmptyHint(panelEl) {
  const hint = panelEl.querySelector('.line.empty');
  if (hint) hint.remove();
}

function trimLines(panelEl) {
  while (panelEl.children.length > 60) panelEl.removeChild(panelEl.firstChild);
}

function handleTranscript(msg) {
  const def = STREAMS[msg.stream];
  if (!def) return;
  const panelEl = $(def.panel);
  const subsEl = panelEl.querySelector('.subs');
  removeEmptyHint(subsEl);

  const st = lineState[msg.stream] || (lineState[msg.stream] = { el: null, textEl: null, lastAt: 0 });
  const now = performance.now();
  // 同一流超过 1.5 秒没有新片段 → 视为新一轮话轮, 另起一行
  if (!st.el || !st.el.isConnected || now - st.lastAt > 1500) {
    const div = document.createElement('div');
    div.className = `line t-${msg.stream}`;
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
    trimLines(subsEl);
  }
  st.textEl.textContent += msg.text;
  st.lastAt = now;
  subsEl.scrollTop = subsEl.scrollHeight;

  // 面板活跃指示
  panelEl.querySelector('.panel-head').classList.add('active');
  clearTimeout(st.activeTimer);
  st.activeTimer = setTimeout(() => {
    panelEl.querySelector('.panel-head').classList.remove('active');
  }, 700);
}

function addSystemLine(text) {
  const subsEl = $('panelMy').querySelector('.subs');
  removeEmptyHint(subsEl);
  const div = document.createElement('div');
  div.className = 'line';
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = '系统';
  const t = document.createElement('span');
  t.className = 'text';
  t.textContent = text;
  div.appendChild(tag);
  div.appendChild(t);
  subsEl.appendChild(div);
  trimLines(subsEl);
  subsEl.scrollTop = subsEl.scrollHeight;
}

// ---------------- WebSocket ----------------
function wsUrl(path) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${proto}://${location.host}${path}`;
}

function setStatus(mode) {
  const badge = $('statusBadge');
  const dot = badge.querySelector('.dot');
  const label = badge.querySelector('span:last-child');
  badge.className = 'badge';
  if (mode === 'connected') { badge.classList.add('ok'); label.textContent = '已连接'; }
  else if (mode === 'connecting' || mode === 'reconnecting') { badge.classList.add('warn'); label.textContent = mode === 'connecting' ? '连接中…' : '重连中…'; }
  else { label.textContent = '未连接'; }
}

function connect() {
  const target = encodeURIComponent(state.targetLang);
  const voice = encodeURIComponent(state.voice || '');
  const ws = new WebSocket(`${wsUrl('/ws/host')}?target=${target}&voice=${voice}&${Auth.wsQuery()}`);
  state.ws = ws;
  ws.binaryType = 'arraybuffer';
  setStatus('connecting');

  ws.onopen = () => {
    setStatus('connected');
    state.reconnectDelay = 500;
    startPing();
  };
  ws.onmessage = (e) => {
    if (e.data instanceof ArrayBuffer) {
      playChunk(e.data); // 主播译文语音 (24kHz PCM16)
    } else {
      try { handleEvent(JSON.parse(e.data)); } catch (err) { /* ignore */ }
    }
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

function reconnectNow() {
  if (state.ws) {
    try { state.ws.close(); } catch (err) { /* ignore */ }
  }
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

function handleEvent(msg) {
  switch (msg.type) {
    case 'transcript':
      handleTranscript(msg);
      break;
    case 'unauthorized': // 登录过期
      stop();
      Auth.sessionExpired(onAuthed);
      break;
    case 'interrupted': // 自己说话打断了译文输出
      if (state.playHost) state.playHost.port.postMessage({ type: 'clear' });
      break;
    case 'guest_audio': { // 对方的中文翻译语音
      if (state.playGuest && state.hearGuestZh) {
        const bytes = base64ToBytes(msg.data);
        state.playGuest.port.postMessage({ type: 'audio', data: bytes.buffer }, [bytes.buffer]);
      }
      break;
    }
    case 'guest_interrupted':
      if (state.playGuest) state.playGuest.port.postMessage({ type: 'clear' });
      break;
    case 'viewers':
      $('viewerCount').textContent = msg.count;
      break;
    case 'session_renewing':
      addSystemLine('会话即将到期, 正在自动续接…');
      break;
    case 'error':
      addSystemLine('错误: ' + msg.message);
      break;
    default:
      break;
  }
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return arr;
}

function playChunk(arrayBuffer) {
  if (state.playHost && state.hearMyTrans) {
    state.playHost.port.postMessage({ type: 'audio', data: arrayBuffer }, [arrayBuffer]);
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
    throw new Error('当前页面不是安全上下文(非 localhost 的 http 页面), 浏览器禁止使用麦克风。请使用 https 链接或在 localhost 打开');
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    throw new Error('当前环境不支持麦克风采集(可能在内置预览面板中)。请用系统浏览器(Chrome/Edge)直接打开本页地址');
  }
  state.micStream = await navigator.mediaDevices.getUserMedia({ audio: currentInputConstraints() });

  // 采集: 16kHz 上下文 (浏览器自动重采样)
  state.audioCtxIn = new AudioContext({ sampleRate: 16000 });
  await state.audioCtxIn.audioWorklet.addModule('/static/pcm-worklet.js');
  const srcIn = state.audioCtxIn.createMediaStreamSource(state.micStream);
  state.captureNode = new AudioWorkletNode(state.audioCtxIn, 'capture-processor');
  state.captureNode.port.onmessage = (e) => {
    if (state.ws && state.ws.readyState === WebSocket.OPEN) {
      state.ws.send(e.data); // 3200 字节 = 100ms PCM16
    }
    // 我的原声回放 (直播/通话里对方听到你的中文, 可开关)
    if (state.playRaw && state.hearMyRaw) {
      const copy = e.data.slice(0);
      state.playRaw.port.postMessage({ type: 'audio', data: copy }, [copy]);
    }
  };
  srcIn.connect(state.captureNode);

  // 麦克风电平表
  state.analyser = state.audioCtxIn.createAnalyser();
  state.analyser.fftSize = 512;
  srcIn.connect(state.analyser);

  // 播放: 24kHz 上下文, 两个通道 (翻译声音 / 对方中文)
  state.audioCtxOut = new AudioContext({ sampleRate: 24000 });
  await state.audioCtxOut.audioWorklet.addModule('/static/pcm-worklet.js');
  state.playHost = new AudioWorkletNode(state.audioCtxOut, 'play-processor', { outputChannelCount: [1] });
  state.playGuest = new AudioWorkletNode(state.audioCtxOut, 'play-processor', { outputChannelCount: [1] });
  state.gainHost = state.audioCtxOut.createGain();
  state.gainGuest = state.audioCtxOut.createGain();
  state.gainHost.gain.value = $('volHost') ? parseFloat($('volHost').value) : 1.0;
  state.gainGuest.gain.value = $('volGuest') ? parseFloat($('volGuest').value) : 1.0;
  state.playHost.connect(state.gainHost).connect(state.audioCtxOut.destination);
  state.playGuest.connect(state.gainGuest).connect(state.audioCtxOut.destination);

  // 我的原声回放: 16kHz (与采集同上下文), 给通话/直播里的对方听你的中文
  state.playRaw = new AudioWorkletNode(state.audioCtxIn, 'play-processor', { outputChannelCount: [1] });
  state.gainRaw = state.audioCtxIn.createGain();
  state.gainRaw.gain.value = 1.0;
  state.playRaw.connect(state.gainRaw).connect(state.audioCtxIn.destination);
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

// ---------------- 启动/停止 ----------------
async function start() {
  if (state.running) return;
  try {
    await setupAudio();
  } catch (err) {
    // 清理半初始化的资源, 避免麦克风流泄漏
    if (state.micStream) { state.micStream.getTracks().forEach((t) => t.stop()); state.micStream = null; }
    if (state.audioCtxIn) { state.audioCtxIn.close().catch(() => {}); state.audioCtxIn = null; }
    if (state.audioCtxOut) { state.audioCtxOut.close().catch(() => {}); state.audioCtxOut = null; }
    state.captureNode = null; state.playHost = null; state.playGuest = null; state.playRaw = null; state.analyser = null;
    const name = err && err.name;
    if (name === 'NotAllowedError') {
      addSystemLine('无法访问麦克风: 权限被拒绝。请点浏览器地址栏左侧的图标 → 将「麦克风」设为允许 → 再点开始。如果在内置预览面板中打开, 请改用系统浏览器(Chrome/Edge)直接打开本页地址。');
    } else if (name === 'NotFoundError') {
      addSystemLine('未检测到麦克风设备, 请检查系统声音输入设置。');
    } else {
      addSystemLine('无法访问麦克风: ' + (err && err.message ? err.message : String(err)));
    }
    return;
  }
  state.running = true;
  $('btnStart').disabled = true;
  $('btnStop').disabled = false;
  $('targetLang').disabled = false;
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
  state.captureNode = null; state.playHost = null; state.playGuest = null; state.playRaw = null;
  state.analyser = null;
  cancelAnimationFrame(state.rafTimer);
  $('meterBar').style.width = '0%';
  $('btnStart').disabled = false;
  $('btnStop').disabled = true;
  setStatus('idle');
}

// ---------------- 初始化(登录后) ----------------
let uiInited = false;
function onAuthed() {
  if (uiInited) return; // 重新登录后无需重复初始化
  uiInited = true;
  init();
}

function populateLangs() {
  const sel = $('targetLang');
  sel.innerHTML = '';
  for (const l of LANGS) {
    const opt = document.createElement('option');
    opt.value = l.code;
    opt.textContent = `${l.name} (${l.code})`;
    sel.appendChild(opt);
  }
  sel.value = state.targetLang;
  sel.addEventListener('change', () => {
    state.targetLang = sel.value;
    localStorage.setItem('lt_target', state.targetLang);
    if (state.running) {
      addSystemLine(`切换目标语言 → ${sel.options[sel.selectedIndex].text}, 正在重连…`);
      reconnectNow();
    }
  });
}

function initInfo() {
  fetch('/api/info').then((r) => r.json()).then((info) => {
    if (!info.has_key) {
      addSystemLine('未配置 API Key! 请管理员在管理后台填写 (地址栏加 /admin), 保存后立即生效。');
    }
    const ip = (info.lan_ips && info.lan_ips[0]) || location.hostname;
    const url = info.port_ssl
      ? `https://${ip}:${info.port_ssl}/viewer`
      : `${location.protocol}//${ip}:${info.port}/viewer`;
    $('viewerUrl').textContent = url;
  }).catch(() => {
    $('viewerUrl').textContent = `${location.protocol}//${location.hostname}:${location.port || 8000}/viewer`;
  });
}

function populateVoices() {
  const sel = $('voiceHost');
  sel.innerHTML = '';
  for (const v of VOICES) {
    const opt = document.createElement('option');
    opt.value = v.name;
    opt.textContent = v.label;
    sel.appendChild(opt);
  }
  sel.value = state.voice;
  if (sel.value !== state.voice) { // 存储值无效 → 回到默认
    state.voice = '';
    sel.value = '';
  }
  sel.addEventListener('change', () => {
    state.voice = sel.value;
    localStorage.setItem('lt_voice', state.voice);
    if (state.running) {
      const label = sel.options[sel.selectedIndex].textContent;
      addSystemLine(`切换译文人声 → ${label}, 正在重连…`);
      reconnectNow();
    }
  });
}

function bindSwitches() {
  const swMy = $('swMyTrans');
  const swRaw = $('swMyRaw');
  const swGuest = $('swGuestZh');
  swMy.checked = state.hearMyTrans;
  swRaw.checked = state.hearMyRaw;
  swGuest.checked = state.hearGuestZh;
  swMy.addEventListener('change', () => {
    state.hearMyTrans = swMy.checked;
    localStorage.setItem('lt_hear_my_trans', swMy.checked ? '1' : '0');
    if (!swMy.checked && state.playHost) state.playHost.port.postMessage({ type: 'clear' });
  });
  swRaw.addEventListener('change', () => {
    state.hearMyRaw = swRaw.checked;
    localStorage.setItem('lt_hear_my_raw', swRaw.checked ? '1' : '0');
    if (!swRaw.checked && state.playRaw) state.playRaw.port.postMessage({ type: 'clear' });
  });
  swGuest.addEventListener('change', () => {
    state.hearGuestZh = swGuest.checked;
    localStorage.setItem('lt_hear_guest_zh', swGuest.checked ? '1' : '0');
    if (!swGuest.checked && state.playGuest) state.playGuest.port.postMessage({ type: 'clear' });
  });
}

// ---------------- 输入源选择 ----------------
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
  } catch (err) { /* 权限未授予时列表为空, 保留默认项 */ }
  sel.value = state.inputDeviceId;
  if (sel.value !== state.inputDeviceId) {
    sel.value = ''; // 记忆的设备不存在 → 默认
    state.inputDeviceId = '';
  }
  sel.addEventListener('change', async () => {
    state.inputDeviceId = sel.value;
    localStorage.setItem('lt_input', state.inputDeviceId);
    if (state.running) {
      const label = sel.options[sel.selectedIndex].textContent;
      addSystemLine(`切换输入源 → ${label}…`);
      await switchInput();
    }
  });
  // 设备插拔时刷新列表
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => { populateInputs().catch(() => {}); });
  }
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
      if (state.playRaw && state.hearMyRaw) {
        const copy = e.data.slice(0);
        state.playRaw.port.postMessage({ type: 'audio', data: copy }, [copy]);
      }
    };
    srcIn.connect(state.captureNode);
    if (state.analyser) { try { state.analyser.disconnect(); } catch (err) { /* ignore */ } srcIn.connect(state.analyser); }
  } catch (err) {
    addSystemLine('切换输入源失败: ' + (err && err.message ? err.message : String(err)));
  }
}

function init() {
  populateLangs();
  populateVoices();
  bindSwitches();
  initInfo();
  addEmptyLine($('panelMy').querySelector('.subs'));
  addEmptyLine($('panelGuest').querySelector('.subs'));
  populateInputs(); // 输入源列表 (需先有权限才有设备名, start 后再刷新)
  $('btnStart').addEventListener('click', start);
  $('btnStop').addEventListener('click', stop);
  $('btnCopyUrl').addEventListener('click', () => {
    navigator.clipboard.writeText($('viewerUrl').textContent).then(() => {
      $('btnCopyUrl').textContent = '已复制';
      setTimeout(() => { $('btnCopyUrl').textContent = '复制'; }, 1500);
    });
  });
  $('volHost').addEventListener('input', (e) => {
    if (state.gainHost) state.gainHost.gain.value = parseFloat(e.target.value);
  });
  $('volGuest').addEventListener('input', (e) => {
    if (state.gainGuest) state.gainGuest.gain.value = parseFloat(e.target.value);
  });
}
Auth.requireLogin(onAuthed);
