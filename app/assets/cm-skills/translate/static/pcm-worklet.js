// pcm-worklet.js - AudioWorklet 处理器
// 1) capture-processor: 麦克风 Float32 → Int16 PCM, 每 1600 采样(100ms@16kHz)打包上报
// 2) play-processor:   接收 Int16 PCM 队列, 转回 Float32 播放; 支持 clear 清空(打断)

// ---------- 采集 ----------
class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Int16Array(1600);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input[0]) {
      const ch = input[0];
      for (let i = 0; i < ch.length; i++) {
        let s = ch[i];
        if (s > 1) s = 1;
        else if (s < -1) s = -1;
        this._buffer[this._offset++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this._offset >= 1600) {
          const copy = this._buffer.buffer.slice(0);
          this.port.postMessage(copy, [copy]);
          this._offset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('capture-processor', CaptureProcessor);

// ---------- 播放 ----------
class PlayProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._queue = [];
    this._pos = 0;
    this._maxQueueSamples = 36000; // 约 1.5 秒积压上限, 防止延迟越滚越大
    this.port.onmessage = (e) => {
      const msg = e.data;
      if (msg.type === 'audio') {
        this._queue.push(new Int16Array(msg.data));
        let total = 0;
        for (const q of this._queue) total += q.length;
        while (total > this._maxQueueSamples && this._queue.length > 1) {
          total -= this._queue[0].length;
          this._queue.shift();
          this._pos = 0;
        }
      } else if (msg.type === 'clear') {
        this._queue = [];
        this._pos = 0;
      }
    };
  }
  process(inputs, outputs) {
    const out = outputs[0][0];
    let written = 0;
    while (written < out.length) {
      if (this._queue.length === 0) {
        for (let i = written; i < out.length; i++) out[i] = 0;
        break;
      }
      const q = this._queue[0];
      const avail = q.length - this._pos;
      const need = out.length - written;
      const n = Math.min(avail, need);
      for (let i = 0; i < n; i++) {
        out[written + i] = q[this._pos + i] / 32768;
      }
      this._pos += n;
      written += n;
      if (this._pos >= q.length) {
        this._queue.shift();
        this._pos = 0;
      }
    }
    return true;
  }
}
registerProcessor('play-processor', PlayProcessor);
