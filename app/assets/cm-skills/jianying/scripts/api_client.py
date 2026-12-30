# -*- coding: utf-8 -*-
"""
api_client.py - 统一 AI 客户端 (OpenAI 兼容协议 -> api.freetour.fun)

本模块补全了 jianying-editor-skill 原作者未开源的 api_client / antigravity-api-skill 依赖，
改为对接用户自有的 OpenAI 兼容中转 API (默认 https://api.freetour.fun/v1)。

配置优先级: 环境变量 > scripts/.env / 项目根 .env > 内置默认值

环境变量:
    FREETOUR_API_KEY      API 密钥 (必填)
    FREETOUR_BASE_URL     默认 https://api.freetour.fun/v1
    FREETOUR_TEXT_MODEL   文本模型, 默认 glm-5.3-flash
    FREETOUR_VISION_MODEL 视觉/文件分析模型, 默认 file-analysis
    FREETOUR_IMAGE_MODEL  图像生成模型, 默认 chatgpt-image2.5

用法 A (库调用, 兼容 smart_rough_cut.py 原有约定):
    from api_client import AntigravityClient  # 别名, 等价 FreeTourClient
    client = AntigravityClient()
    resp = client.chat_completion(
        messages=[{"role": "user", "content": "你好"}],
        model="glm-5.3-flash",
        file_paths=["video.mp4"],   # 可选: 自动抽帧/转 base64
    )
    # resp 为 requests.Response (stream=True), 按 SSE 解析:
    for line in resp.iter_lines():
        ...

用法 B (命令行, 替代 antigravity-api-skill/scripts/chat.py):
    python api_client.py "帮我写一句短视频文案"
    python api_client.py "分析这个视频" file-analysis --file video.mp4
"""

import base64
import json
import os
import sys
from pathlib import Path

import requests

# ---------------------------------------------------------------- 配置加载

_DEFAULTS = {
    "FREETOUR_BASE_URL": "https://api.freetour.fun/v1",
    "FREETOUR_TEXT_MODEL": "glm-5.3-flash",
    "FREETOUR_VISION_MODEL": "file-analysis",
    "FREETOUR_IMAGE_MODEL": "chatgpt-image2.5",
}

_IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
_VIDEO_EXTS = {".mp4", ".mov", ".avi", ".mkv", ".webm", ".flv", ".m4v"}
_TEXT_EXTS = {".txt", ".md", ".json", ".srt", ".py", ".csv", ".log", ".yaml", ".yml"}


def _load_dotenv() -> None:
    """极简 .env 解析: 从 skill scripts 目录与当前工作目录向上找 .env。"""
    candidates = [
        Path(__file__).resolve().parent / ".env",            # scripts/.env
        Path(__file__).resolve().parent.parent / ".env",     # skill 根/.env
        Path.cwd() / ".env",
    ]
    for env_file in candidates:
        if not env_file.is_file():
            continue
        try:
            for raw in env_file.read_text(encoding="utf-8-sig").splitlines():
                line = raw.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                key, _, val = line.partition("=")
                key, val = key.strip(), val.strip().strip("'\"")
                if key and key not in os.environ:
                    os.environ[key] = val
            return  # 只加载第一个找到的 .env
        except Exception:
            continue


_load_dotenv()


def get_config() -> dict:
    cfg = dict(_DEFAULTS)
    for k in list(cfg.keys()) + ["FREETOUR_API_KEY"]:
        v = os.environ.get(k)
        if v:
            cfg[k] = v
    return cfg


# ---------------------------------------------------------------- 文件编码

def _encode_image(path: str) -> dict:
    """本地图片 -> base64 data URL (OpenAI vision 格式)。"""
    with open(path, "rb") as f:
        b64 = base64.b64encode(f.read()).decode("utf-8")
    ext = Path(path).suffix.lower().lstrip(".")
    if ext == "jpg":
        ext = "jpeg"
    return {
        "type": "image_url",
        "image_url": {"url": f"data:image/{ext};base64,{b64}"},
    }


def _extract_video_frames(path: str, max_frames: int = 6, interval: float = 0.0) -> list:
    """视频 -> 关键帧图片 (OpenAI vision 格式)。

    视频无法直接进 chat/completions, 这里用 OpenCV 均匀抽帧,
    让多模态模型'看'视频内容。max_frames 控制成本。
    """
    import cv2  # requirements.txt 已包含 opencv-python

    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError(f"无法打开视频: {path}")
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    duration = total / fps if fps else 0.0

    n = max_frames
    if interval > 0 and duration > 0:
        n = min(max_frames, max(1, int(duration / interval)))
    indices = [int(total * (i + 0.5) / n) for i in range(n)] if total > 0 else [0]

    frames = []
    for idx in indices:
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        ok, frame = cap.read()
        if not ok:
            continue
        # 压缩到长边 768, 控制 token 成本
        h, w = frame.shape[:2]
        scale = 768 / max(h, w)
        if scale < 1:
            frame = cv2.resize(frame, (int(w * scale), int(h * scale)))
        ok2, buf = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
        if ok2:
            b64 = base64.b64encode(buf.tobytes()).decode("utf-8")
            ts = idx / fps if fps else 0.0
            frames.append({
                "type": "text",
                "text": f"[视频帧 时间点 {ts:.1f}s / 共 {duration:.1f}s]",
            })
            frames.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
            })
    cap.release()
    if not frames:
        raise RuntimeError(f"视频抽帧失败: {path}")
    return frames


def _file_to_content(path: str) -> list:
    """把本地文件转成多模态 content 片段。"""
    ext = Path(path).suffix.lower()
    if ext in _IMAGE_EXTS:
        return [_encode_image(path)]
    if ext in _VIDEO_EXTS:
        return _extract_video_frames(path)
    if ext in _TEXT_EXTS:
        text = Path(path).read_text(encoding="utf-8", errors="replace")[:20000]
        return [{"type": "text", "text": f"--- 文件 {Path(path).name} ---\n{text}"}]
    # 其他类型: 尝试当图片, 失败则报错
    try:
        return [_encode_image(path)]
    except Exception:
        raise ValueError(f"不支持的文件类型: {path} ({ext})")


# ---------------------------------------------------------------- 客户端

class FreeTourClient:
    """OpenAI 兼容协议客户端 (api.freetour.fun)。"""

    def __init__(self, api_key: str = None, base_url: str = None):
        cfg = get_config()
        self.api_key = (api_key or cfg.get("FREETOUR_API_KEY", "")).strip()
        self.base_url = (base_url or cfg.get("FREETOUR_BASE_URL", "")).rstrip("/")
        if not self.api_key:
            raise RuntimeError(
                "缺少 API Key。请设置环境变量 FREETOUR_API_KEY, "
                "或在 scripts/.env 中写入: FREETOUR_API_KEY=你的密钥"
            )
        if not self.api_key.isascii() or not self.api_key.isprintable():
            raise RuntimeError(
                "API Key 含中文或非法字符 (HTTP 头不允许)。"
                "请打开 scripts/.env, 把 FREETOUR_API_KEY= 后面的内容替换为纯英文数字的密钥, "
                "不要使用 .env.example 里的中文占位符。"
            )

    def _headers(self) -> dict:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    def _multimodal_messages(self, messages: list, file_paths: list) -> list:
        """把 file_paths 附加到最后一条 user 消息, 升级为多模态 content。"""
        msgs = json.loads(json.dumps(messages))  # deep copy
        if not file_paths:
            return msgs
        last_user = None
        for i in range(len(msgs) - 1, -1, -1):
            if msgs[i].get("role") == "user":
                last_user = i
                break
        if last_user is None:
            last_user = len(msgs)
            msgs.append({"role": "user", "content": ""})

        content = msgs[last_user].get("content")
        parts = []
        if isinstance(content, str) and content:
            parts.append({"type": "text", "text": content})
        elif isinstance(content, list):
            parts.extend(content)
        for fp in file_paths:
            parts.extend(_file_to_content(fp))
        msgs[last_user]["content"] = parts
        return msgs

    def chat_completion(self, messages: list, model: str = None,
                        file_paths: list = None, stream: bool = True,
                        temperature: float = None, max_tokens: int = None,
                        timeout: int = 300):
        """对话补全。返回 requests.Response (stream=True 时为 SSE 流)。

        兼容 smart_rough_cut.py 的用法:
            resp.status_code == 200
            resp.iter_lines() 逐行解析 "data: {...}" SSE
        """
        cfg = get_config()
        model = model or cfg["FREETOUR_TEXT_MODEL"]
        payload = {
            "model": model,
            "messages": self._multimodal_messages(messages, file_paths or []),
            "stream": stream,
        }
        if temperature is not None:
            payload["temperature"] = temperature
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens

        return requests.post(
            f"{self.base_url}/chat/completions",
            headers=self._headers(),
            json=payload,
            stream=stream,
            timeout=timeout,
        )

    def collect_stream(self, response) -> str:
        """把 SSE 流式响应聚合成完整文本 (便捷方法)。"""
        if response is None or getattr(response, "status_code", 0) != 200:
            err = getattr(response, "text", str(response))
            raise RuntimeError(f"API 调用失败: {err[:500]}")
        full = ""
        for line in response.iter_lines():
            if not line:
                continue
            s = line.decode("utf-8", errors="replace")
            if not s.startswith("data: "):
                continue
            data = s[6:].strip()
            if data == "[DONE]":
                break
            try:
                delta = json.loads(data)["choices"][0].get("delta", {})
                full += delta.get("content", "") or ""
            except Exception:
                continue
        return full

    def chat(self, prompt: str, model: str = None, file_paths: list = None,
             system: str = None) -> str:
        """一句话对话, 直接返回完整文本。"""
        messages = []
        if system:
            messages.append({"role": "system", "content": system})
        messages.append({"role": "user", "content": prompt})
        resp = self.chat_completion(messages, model=model, file_paths=file_paths)
        return self.collect_stream(resp)

    def list_models(self) -> list:
        """列出中转站可用模型。"""
        r = requests.get(f"{self.base_url}/models", headers=self._headers(), timeout=30)
        r.raise_for_status()
        return [m["id"] for m in r.json().get("data", [])]


# 兼容原项目: smart_rough_cut.py 里 `from api_client import AntigravityClient`
AntigravityClient = FreeTourClient

# 模型路由便捷别名
TEXT_MODEL = get_config()["FREETOUR_TEXT_MODEL"]
VISION_MODEL = get_config()["FREETOUR_VISION_MODEL"]
IMAGE_MODEL = get_config()["FREETOUR_IMAGE_MODEL"]


def main():
    """CLI: 替代 antigravity-api-skill/scripts/chat.py
    用法: python api_client.py "提示词" [模型] [--file 路径...]
    """
    args = sys.argv[1:]
    if not args or args[0] in ("-h", "--help"):
        print(__doc__)
        sys.exit(0)

    prompt = args[0]
    model = None
    files = []
    i = 1
    while i < len(args):
        if args[i] == "--file" and i + 1 < len(args):
            files.append(args[i + 1])
            i += 2
        else:
            model = args[i]
            i += 1

    try:
        client = FreeTourClient()
        out = client.chat(prompt, model=model, file_paths=files)
        print(out)
    except Exception as e:
        print(f"[API_ERROR] {e}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
