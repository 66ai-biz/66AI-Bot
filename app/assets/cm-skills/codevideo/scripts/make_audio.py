# -*- coding: utf-8 -*-
"""make_audio.py — 旁白 TTS + BGM 一键生成模板（改 SEGS 表即可复用）

用法:
  1. 修改 SEGS: (编号, 旁白文本, 进入时刻s, 截止时刻s)
  2. 运行: python make_audio.py [输出目录]
  3. 产物: <目录>/audio/v{N}.mp3 + <目录>/bgm.wav，脚本打印时间轴校验表
  4. 合成(旁白进入时刻 t0 → adelay=ms): 见 SKILL.md「配音合成」
依赖: edge-tts (pip install edge-tts), numpy, ffmpeg 在 PATH
"""
import subprocess, os, sys, json, wave
import numpy as np

# ---------- ★ 改这里: (编号, 文本, 进入s, 截止s) ----------
SEGS = [
    (1, "第一段旁白文本", 0.9, 6.0),
    (2, "第二段旁白文本", 6.8, 13.0),
]
VOICE = "zh-CN-YunyangNeural"   # 男声专业播报; 女声可用 zh-CN-XiaoxiaoNeural
BGM_SECONDS = 60                 # 与 DURATION 一致

def _edge():
    for p in [os.path.join(os.path.dirname(sys.executable), "Scripts", "edge-tts.exe"), "edge-tts"]:
        try:
            subprocess.run([p, "--version"], capture_output=True); return p
        except Exception: continue
    raise SystemExit("edge-tts 未安装: pip install edge-tts")

def probe(f):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration",
                        "-of", "json", f], capture_output=True, text=True)
    return float(json.loads(r.stdout)["format"]["duration"])

def tts(out_dir):
    e = _edge(); os.makedirs(out_dir, exist_ok=True); fail = False
    for idx, text, t0, tend in SEGS:
        out = os.path.join(out_dir, f"v{idx}.mp3"); rate = "+6%"
        for _ in range(2):
            subprocess.run([e, "--voice", VOICE, f"--rate={rate}", "--text", text,
                            "--write-media", out], check=True, capture_output=True)
            d = probe(out)
            if t0 + d <= tend + 0.15: break
            rate = "+14%"
        ok = t0 + d <= tend + 0.15
        fail |= not ok
        print(f"[{'OK ' if ok else 'OVER'}] v{idx}  {d:5.2f}s  进入@{t0}s  截止@{tend}s")
    return fail

def bgm(out_path, total):
    sr = 22050
    t = np.arange(int(sr * total)) / sr
    chords = [[130.81,196.00,261.63,329.63],[110.00,164.81,220.00,329.63],
              [87.31,174.61,261.63,349.23],[98.00,196.00,293.66,349.23]]
    per = 4.0
    sig = np.zeros_like(t)
    for i in range(int(total // per)):
        cs = chords[i % 4]; s0 = i * per; e0 = s0 + per
        m = (t >= s0) & (t < e0); tt = t[m] - s0
        env = np.minimum(tt/1.2, 1) * np.minimum((e0-s0-tt)/1.2 + 0.08, 1)
        for f in cs:
            sig[m] += 0.045*np.sin(2*np.pi*f*tt)*env
            sig[m] += 0.018*np.sin(2*np.pi*f*2*tt+0.5)*env
    sig *= np.minimum(t/2.0, 1) * np.minimum((total-t)/3.0, 1)
    pcm = (np.clip(sig, -1, 1) * 32767).astype(np.int16)
    with wave.open(out_path, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
        w.writeframes(pcm.tobytes())
    print(f"[OK ] bgm.wav  {total}s")

if __name__ == "__main__":
    base = sys.argv[1] if len(sys.argv) > 1 else "."
    aud = os.path.join(base, "audio")
    fail = tts(aud)
    bgm(os.path.join(base, "bgm.wav"), BGM_SECONDS)
    sys.exit(1 if fail else 0)
