"""
Gemini 实时直播同传系统 - 后端服务
====================================
架构:
  主播浏览器 ──WS /ws/host───▶ 本服务 ──▶ Gemini Live 翻译会话 A (中文 → 目标语言)
  观众浏览器 ──WS /ws/viewer──▶ 本服务 ──▶ Gemini Live 翻译会话 B (任意语言 → 中文)

  翻译后的音频与实时字幕由本服务在主播与观众之间桥接:
    - 主播译文语音 → 主播自己播放(OBS 可采集进直播) + 转发给所有观众页(连麦模式)
    - 观众的中文翻译语音 → 转发给主播播放
    - 所有转录(原声/译文) → 主播页 + 观众页 双向可见

运行: python server.py  (需先在 .env 中配置 GEMINI_API_KEY)
"""
import asyncio
import base64
import json
import logging
import os
import secrets
import socket
import sys
import time
import uuid

from dotenv import load_dotenv
from fastapi import FastAPI, Header, Query, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from google import genai
from google.genai import types

load_dotenv()

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("live-translate")

# ---------------- 配置 ----------------
DEFAULT_TRANSLATE_MODEL = "gemini-3.5-live-translate-preview"
DEFAULT_FALLBACK_MODEL = "gemini-3.8-live"
DEFAULT_HOST_LANG = "cmn-CN"  # 主播语言: 中文(普通话)
PORT = int(os.getenv("PORT", "8000"))

# ---------------- 登录账号 ----------------
APP_USER = os.getenv("APP_USER", "zb")          # 前端登录账号
APP_PASS = os.getenv("APP_PASS", "888168")
ADMIN_USER = os.getenv("ADMIN_USER", "admin")     # 管理员后台账号
ADMIN_PASS = os.getenv("ADMIN_PASS", "admin")
VIEWER_NEED_LOGIN = os.getenv("VIEWER_NEED_LOGIN", "true").lower() in ("1", "true", "yes")
TOKEN_TTL = 7 * 24 * 3600  # 登录有效期: 7 天

# SDK 是否有专用翻译配置(没有则用 常规模型+系统指令 兜底)
HAS_TRANSLATION_CONFIG = hasattr(types, "TranslationConfig")

SEND_RATE = 16000   # 发给 Gemini 的音频: 16kHz PCM16 单声道
RECEIVE_RATE = 24000  # Gemini 返回的音频: 24kHz PCM16


def get_model():
    """动态读取模型名(.env 修改后下次连接即生效)"""
    if HAS_TRANSLATION_CONFIG:
        return os.getenv("MODEL", DEFAULT_TRANSLATE_MODEL)
    return os.getenv("FALLBACK_MODEL", DEFAULT_FALLBACK_MODEL)


def get_host_lang():
    """主播语言(观众说话会被翻译成这个语言)"""
    return os.getenv("HOST_LANG", DEFAULT_HOST_LANG)


def read_env_line(name: str) -> str:
    """直接从 .env 文件读取某个键的值 (文件增删/修改即时感知)"""
    env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    if not os.path.exists(env_path):
        return ""
    try:
        with open(env_path, "r", encoding="utf-8") as f:
            for line in f.read().splitlines():
                line = line.strip()
                if line.startswith(name):
                    return line.split("=", 1)[1].strip().strip('"').strip("'")
    except Exception:
        pass
    return ""


def read_env_file_key() -> str:
    return read_env_line("GEMINI_API_KEY")


# httpx(REST) 和 websockets(实时会话) 都会读取这些环境变量
PROXY_VARS = ("HTTP_PROXY", "http_proxy", "HTTPS_PROXY", "https_proxy",
              "WSS_PROXY", "wss_proxy", "ALL_PROXY", "all_proxy")


def apply_proxy_env() -> str:
    """把 .env 中的 PROXY 应用到环境变量, 返回当前代理"""
    proxy = read_env_line("PROXY")
    if proxy:
        for var in PROXY_VARS:
            os.environ[var] = proxy
    else:
        for var in PROXY_VARS:
            os.environ.pop(var, None)
    return proxy


def ensure_client():
    """热加载 .env: Key/代理 首次配置/变更/清除均立即生效, 无需重启"""
    global client, _current_key, _current_proxy
    key = read_env_file_key()
    proxy = apply_proxy_env()
    if not key:
        if _current_key:
            client = None
            _current_key = None
            logger.info("API Key 已清除")
        return False
    if client is None or key != _current_key or proxy != _current_proxy:
        client = genai.Client(api_key=key)
        _current_key = key
        _current_proxy = proxy
        logger.info(f"API Key 已加载, 客户端就绪 (网络: {'代理 ' + proxy if proxy else '直连'})")
    return True


# 兜底模式用的语言名称表
LANG_NAMES = {
    "cmn-CN": "普通话(简体中文)", "en-US": "美式英语", "en-GB": "英式英语",
    "ja-JP": "日语", "ko-KR": "韩语", "es-ES": "西班牙语", "es-US": "西班牙语",
    "fr-FR": "法语", "de-DE": "德语", "ru-RU": "俄语", "pt-BR": "巴西葡萄牙语",
    "it-IT": "意大利语", "ar-EG": "阿拉伯语", "th-TH": "泰语", "vi-VN": "越南语",
    "id-ID": "印尼语", "hi-IN": "印地语",
}

# ---------------- 登录鉴权 ----------------
tokens = {}  # token -> {"user", "role", "exp"}


def create_token(username: str, role: str) -> str:
    t = secrets.token_urlsafe(32)
    tokens[t] = {"user": username, "role": role, "exp": time.time() + TOKEN_TTL}
    return t


def check_token(token: str):
    info = tokens.get(token or "")
    if not info:
        return None
    if time.time() > info["exp"]:
        tokens.pop(token, None)
        return None
    return info


def auth_from_header(authorization):
    if not authorization or not authorization.startswith("Bearer "):
        return None
    return check_token(authorization[7:])


def mask_key(key: str) -> str:
    if len(key) > 12:
        return key[:7] + "......" + key[-4:]
    return (key[:2] + "......") if key else "未配置"

# ---------------- FastAPI ----------------
app = FastAPI(title="Gemini 实时直播同传")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.mount("/static", StaticFiles(directory="static"), name="static")

client = None       # Gemini 客户端, 在 ensure_client() 中按需创建
_current_key = None  # 当前已加载的 API Key (用于检测 Key 变更)
_current_proxy = None  # 当前已应用的代理 (用于检测代理变更)


# ---------------- 共享状态 ----------------
class State:
    def __init__(self):
        self.host_ws = None            # 当前主播 WebSocket
        self.host_target = "en-US"     # 当前目标语言
        self.viewers = {}              # viewer_id -> WebSocket
        self.lock = asyncio.Lock()


state = State()


async def broadcast_to_viewers(message: dict):
    """向所有在线观众页广播 JSON 消息"""
    for vid, ws in list(state.viewers.items()):
        try:
            await ws.send_json(message)
        except Exception:
            state.viewers.pop(vid, None)


async def send_to_host(message: dict):
    """向主播页发送 JSON 消息"""
    ws = state.host_ws
    if ws is not None:
        try:
            await ws.send_json(message)
        except Exception:
            pass


# ---------------- Gemini 翻译会话 ----------------
def to_translate_lang_code(code: str) -> str:
    """翻译模型只接受短语言代码 (如 es/fr/zh)。
    BCP-47 区域码 (如 en-US/es-US) 会让服务端在音频到达时报
    1007 'Request contains an invalid argument' 并断开连接。
    """
    short = (code or "").split("-", 1)[0].strip()
    if short == "cmn":  # ISO 639-3 中文 → 标准代码 zh
        short = "zh"
    return short or "zh"


# 支持的预置人声 (与前端下拉保持一致)
SUPPORTED_VOICES = {
    "Puck", "Charon", "Kore", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr",
    "Enceladus", "Iapetus", "Umbriel", "Algieba", "Laomedeia", "Achernar",
    "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Sadaltager", "Sulafat",
    "Vindemiatrix",
}


def sanitize_voice(voice: str) -> str:
    """校验 voice 名, 只放行白名单 (防止任意字符串注入到 API 请求)"""
    v = (voice or "").strip()
    return v if v in SUPPORTED_VOICES else ""


def build_config(target_lang: str, voice: str = ""):
    """构建 Live 连接配置, 返回 (model, config)。voice 为空则用模型默认声音"""
    model = get_model()
    speech = None
    if sanitize_voice(voice):
        speech = types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(
                    voice_name=sanitize_voice(voice)
                )
            )
        )
    if HAS_TRANSLATION_CONFIG:
        config = types.LiveConnectConfig(
            response_modalities=[types.Modality.AUDIO],
            translation_config=types.TranslationConfig(
                echo_target_language=True,
                target_language_code=to_translate_lang_code(target_lang),
            ),
            speech_config=speech,
            input_audio_transcription=types.AudioTranscriptionConfig(),
            output_audio_transcription=types.AudioTranscriptionConfig(),
        )
        return model, config
    # 兜底: 常规 Live 模型 + 系统指令
    lang_name = LANG_NAMES.get(target_lang, target_lang)
    config = types.LiveConnectConfig(
        response_modalities=[types.Modality.AUDIO],
        speech_config=speech,
        system_instruction=types.Content(
            parts=[types.Part(text=(
                "你是实时同声传译员。把用户说的话立即翻译成 " + lang_name +
                " 并直接说出来。只输出翻译结果本身, 不要解释, 不要重复原句, "
                "保持口语化、简洁, 语气与原话一致。"
            ))]
        ),
        input_audio_transcription=types.AudioTranscriptionConfig(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
    )
    return model, config


async def route_transcript(ws, is_host: bool, kind: str, t):
    """把一条转录按方向路由到主播页/观众页"""
    lang = getattr(t, "language_code", None)
    if is_host:
        # 主播会话: input=主播说的中文, output=译文(目标语言)
        stream = "host_original" if kind == "input" else "host_translated"
        msg = {"type": "transcript", "stream": stream, "text": t.text}
        if lang:
            msg["lang"] = lang
        try:
            await ws.send_json(msg)
        except Exception:
            pass
        await broadcast_to_viewers(msg)
    else:
        # 观众会话: input=观众原声(外语), output=中文翻译
        stream = "guest_original" if kind == "input" else "guest_chinese"
        msg = {"type": "transcript", "stream": stream, "text": t.text}
        if lang:
            msg["lang"] = lang
        await send_to_host(msg)
        # 观众自己页面的回显
        try:
            echo = dict(msg)
            echo["stream"] = "self_original" if kind == "input" else "self_chinese"
            await ws.send_json(echo)
        except Exception:
            pass


async def gemini_translate_session(ws, audio_queue: asyncio.Queue, target_lang: str, is_host: bool, voice: str = ""):
    """运行一个 Gemini Live 翻译会话, 直到出错或被取消"""
    model, config = build_config(target_lang, voice)
    role = "主播" if is_host else "观众"
    logger.info(f"[{role}] 连接 Gemini Live ({model}), 目标语言: {target_lang}"
                + (f", 人声: {voice}" if voice else ""))

    async with client.aio.live.connect(model=model, config=config) as session:

        async def send_realtime():
            """队列中的 PCM → Gemini"""
            try:
                while True:
                    chunk = await audio_queue.get()
                    await session.send_realtime_input(
                        audio=types.Blob(
                            data=chunk,
                            mime_type=f"audio/pcm;rate={SEND_RATE}",
                        )
                    )
                    audio_queue.task_done()
            except asyncio.CancelledError:
                pass

        async def receive_responses():
            """Gemini → 音频/转录事件"""
            try:
                async for response in session.receive():
                    sc = getattr(response, "server_content", None)
                    if not sc:
                        continue

                    # 1) 模型输出的音频
                    model_turn = getattr(sc, "model_turn", None)
                    if model_turn:
                        for part in model_turn.parts:
                            inline = getattr(part, "inline_data", None)
                            if inline and isinstance(inline.data, (bytes, bytearray)):
                                pcm = bytes(inline.data)
                                if is_host:
                                    # 主播译文语音: 主播自己播放(可被 OBS 采集) + 转发观众页
                                    try:
                                        await ws.send_bytes(pcm)
                                    except Exception:
                                        pass
                                    await broadcast_to_viewers({
                                        "type": "host_audio",
                                        "data": base64.b64encode(pcm).decode("ascii"),
                                    })
                                else:
                                    # 观众话语的中文翻译 → 发给主播 + 回发观众页自己(可收听)
                                    audio_msg = {
                                        "type": "guest_audio",
                                        "data": base64.b64encode(pcm).decode("ascii"),
                                    }
                                    await send_to_host(audio_msg)
                                    try:
                                        await ws.send_json(audio_msg)
                                    except Exception:
                                        pass

                    # 2) 打断事件(barge-in)
                    if getattr(sc, "interrupted", False):
                        if is_host:
                            try:
                                await ws.send_json({"type": "interrupted"})
                            except Exception:
                                pass
                            await broadcast_to_viewers({"type": "interrupted"})
                        else:
                            await send_to_host({"type": "guest_interrupted"})

                    # 3) 实时转录(原声 + 译文)
                    it = getattr(sc, "input_transcription", None)
                    if it and getattr(it, "text", ""):
                        await route_transcript(ws, is_host, "input", it)
                    ot = getattr(sc, "output_transcription", None)
                    if ot and getattr(ot, "text", ""):
                        await route_transcript(ws, is_host, "output", ot)

                    # 4) 会话即将到期提示
                    if getattr(response, "going_away", None):
                        try:
                            await ws.send_json({"type": "session_renewing"})
                        except Exception:
                            pass
            except asyncio.CancelledError:
                pass
            except Exception as e:
                logger.error(f"[{role}] 接收循环错误: {type(e).__name__}: {e}")
                raise

        send_task = asyncio.create_task(send_realtime())
        recv_task = asyncio.create_task(receive_responses())
        try:
            await asyncio.gather(send_task, recv_task)
        finally:
            send_task.cancel()
            recv_task.cancel()
            for task in (send_task, recv_task):
                try:
                    await task
                except BaseException:
                    pass


async def receive_from_browser(websocket: WebSocket, audio_queue: asyncio.Queue, is_host: bool = False):
    """浏览器二进制 PCM → 队列; 文本消息按控制指令处理。
    主播的原始中文语音同时转发给观众页 (观众可选择收听原声)。"""
    try:
        while True:
            msg = await websocket.receive()
            if msg.get("bytes"):
                chunk = msg["bytes"]
                # 队列满时丢弃最旧的, 保证低延迟
                if audio_queue.full():
                    try:
                        audio_queue.get_nowait()
                    except asyncio.QueueEmpty:
                        pass
                audio_queue.put_nowait(chunk)
                # 主播原声 (16kHz) → 观众页
                if is_host:
                    await broadcast_to_viewers({
                        "type": "host_raw",
                        "data": base64.b64encode(chunk).decode("ascii"),
                    })
            elif msg.get("text"):
                try:
                    payload = json.loads(msg["text"])
                except (json.JSONDecodeError, UnicodeDecodeError):
                    continue
                if payload.get("type") == "ping":
                    try:
                        await websocket.send_json({"type": "pong"})
                    except Exception:
                        pass
    except WebSocketDisconnect:
        pass


# ---------------- WebSocket 端点 ----------------
@app.websocket("/ws/host")
async def ws_host(websocket: WebSocket, target: str = Query("en-US"), voice: str = Query(""), token: str = Query("")):
    """主播端: 说中文 → 实时输出目标语言语音 + 双语字幕"""
    await websocket.accept()
    if not check_token(token):
        await websocket.send_json({"type": "unauthorized", "message": "登录已过期, 请重新登录"})
        await websocket.close()
        return
    if not ensure_client():
        await websocket.send_json({"type": "error", "message": "未配置 API Key: 请在项目目录创建 .env 文件并填入 Key (参考 .env.example), 保存后直接点开始即可, 无需重启"})
        await websocket.close()
        return

    voice = sanitize_voice(voice)
    async with state.lock:
        state.host_ws = websocket
        state.host_target = target
    await broadcast_to_viewers({"type": "host_online", "target": target})
    logger.info(f"主播已连接, 目标语言: {target}" + (f", 人声: {voice}" if voice else ""))

    audio_queue = asyncio.Queue(maxsize=30)
    browser_task = asyncio.create_task(receive_from_browser(websocket, audio_queue, is_host=True))
    session_task = asyncio.create_task(
        gemini_translate_session(websocket, audio_queue, target, is_host=True, voice=voice)
    )
    try:
        done, pending = await asyncio.wait(
            {browser_task, session_task}, return_when=asyncio.FIRST_COMPLETED
        )
        # 会话异常(如 API Key 无效) → 把错误发给浏览器, 避免盲目重连
        if session_task in done and not session_task.cancelled():
            exc = session_task.exception()
            if exc:
                try:
                    await websocket.send_json({"type": "error", "message": f"同传会话错误: {type(exc).__name__}: {exc}"})
                except Exception:
                    pass
    finally:
        browser_task.cancel()
        session_task.cancel()
        for task in (browser_task, session_task):
            try:
                await task
            except BaseException:
                pass
        async with state.lock:
            if state.host_ws is websocket:
                state.host_ws = None
        await broadcast_to_viewers({"type": "host_offline"})
        try:
            await websocket.close()
        except Exception:
            pass
        logger.info("主播连接已关闭")


@app.websocket("/ws/viewer")
async def ws_viewer(websocket: WebSocket, voice: str = Query(""), token: str = Query("")):
    """观众端: 说外语 → 实时翻成中文回给主播; 同时收听主播的译文语音(连麦模式)"""
    await websocket.accept()
    if VIEWER_NEED_LOGIN and not check_token(token):
        await websocket.send_json({"type": "unauthorized", "message": "登录已过期, 请重新登录"})
        await websocket.close()
        return
    if not ensure_client():
        await websocket.send_json({"type": "error", "message": "未配置 API Key: 请在项目目录创建 .env 文件并填入 Key (参考 .env.example), 保存后直接点开始即可, 无需重启"})
        await websocket.close()
        return

    voice = sanitize_voice(voice)
    vid = uuid.uuid4().hex[:8]
    async with state.lock:
        state.viewers[vid] = websocket
    count = len(state.viewers)
    await send_to_host({"type": "viewers", "count": count})
    try:
        await websocket.send_json({
            "type": "hello", "id": vid,
            "host_online": state.host_ws is not None,
        })
    except Exception:
        pass
    logger.info(f"观众 {vid} 已连接 (当前共 {count} 人)")

    audio_queue = asyncio.Queue(maxsize=30)
    browser_task = asyncio.create_task(receive_from_browser(websocket, audio_queue))
    session_task = asyncio.create_task(
        gemini_translate_session(websocket, audio_queue, get_host_lang(), is_host=False, voice=voice)
    )
    try:
        done, pending = await asyncio.wait(
            {browser_task, session_task}, return_when=asyncio.FIRST_COMPLETED
        )
        # 会话异常 → 发给浏览器
        if session_task in done and not session_task.cancelled():
            exc = session_task.exception()
            if exc:
                try:
                    await websocket.send_json({"type": "error", "message": f"同传会话错误: {type(exc).__name__}: {exc}"})
                except Exception:
                    pass
    finally:
        browser_task.cancel()
        session_task.cancel()
        for task in (browser_task, session_task):
            try:
                await task
            except BaseException:
                pass
        async with state.lock:
            state.viewers.pop(vid, None)
        await send_to_host({"type": "viewers", "count": len(state.viewers)})
        try:
            await websocket.close()
        except Exception:
            pass
        logger.info(f"观众 {vid} 已断开")


# ---------------- 页面与信息接口 ----------------
@app.get("/")
async def root():
    return FileResponse("static/index.html")


@app.get("/viewer")
async def viewer_page():
    return FileResponse("static/viewer.html")


@app.get("/admin")
async def admin_page():
    return FileResponse("static/admin.html")


# ---------------- 登录 / 管理接口 ----------------
@app.post("/api/login")
async def api_login(payload: dict):
    """登录: 前端账号 → app 角色; 管理员账号 → admin 角色"""
    username = (payload.get("username") or "").strip()
    password = payload.get("password") or ""
    role = None
    if username == ADMIN_USER and password == ADMIN_PASS:
        role = "admin"
    elif username == APP_USER and password == APP_PASS:
        role = "app"
    if role is None:
        await asyncio.sleep(0.6)  # 拖慢暴力尝试
        return {"ok": False, "error": "账号或密码错误"}
    return {
        "ok": True,
        "token": create_token(username, role),
        "role": role,
        "username": username,
    }


@app.get("/api/check")
async def api_check(authorization: str | None = Header(None)):
    """校验登录态"""
    info = auth_from_header(authorization)
    if not info:
        return {"valid": False}
    return {"valid": True, "role": info["role"], "username": info["user"]}


@app.get("/api/admin/status")
async def api_admin_status(authorization: str | None = Header(None)):
    """管理员: 查看服务状态与 Key 配置情况"""
    info = auth_from_header(authorization)
    if not info or info["role"] != "admin":
        return {"ok": False, "error": "需要管理员权限"}
    has_key = ensure_client()
    return {
        "ok": True,
        "has_key": has_key,
        "masked": mask_key(read_env_file_key()),
        "proxy": read_env_line("PROXY"),
        "model": get_model(),
        "host_lang": get_host_lang(),
        "host_online": state.host_ws is not None,
        "viewers": len(state.viewers),
    }


@app.post("/api/admin/key")
async def api_admin_key(payload: dict, authorization: str | None = Header(None)):
    """管理员: 填写 API Key → 写入 .env → 立即生效"""
    info = auth_from_header(authorization)
    if not info or info["role"] != "admin":
        return {"ok": False, "error": "需要管理员权限"}
    api_key = (payload.get("api_key") or "").strip()
    if not api_key:
        return {"ok": False, "error": "请输入 API Key"}
    if not write_env_line("GEMINI_API_KEY", api_key):
        return {"ok": False, "error": "写入 .env 失败, 请检查文件权限"}
    ensure_client()
    logger.info(f"管理员已更新 API Key ({mask_key(api_key)})")
    return {"ok": True, "masked": mask_key(api_key)}


@app.post("/api/admin/proxy")
async def api_admin_proxy(payload: dict, authorization: str | None = Header(None)):
    """管理员: 设置网络代理(访问 Google API 用) → 写入 .env → 立即生效"""
    info = auth_from_header(authorization)
    if not info or info["role"] != "admin":
        return {"ok": False, "error": "需要管理员权限"}
    proxy = (payload.get("proxy") or "").strip()
    if proxy and not proxy.startswith(("http://", "https://", "socks5://", "socks5h://")):
        return {"ok": False, "error": "代理地址需以 http:// 或 socks5:// 开头"}
    if not write_env_line("PROXY", proxy):
        return {"ok": False, "error": "写入 .env 失败, 请检查文件权限"}
    ensure_client()  # 代理变更 → 客户端立即重建
    logger.info(f"管理员已更新网络代理: {proxy or '(直连)'}")
    return {"ok": True, "proxy": proxy}


@app.post("/api/admin/netcheck")
async def api_admin_netcheck(authorization: str | None = Header(None)):
    """管理员: 网络诊断 (直连/代理 到 Google API 的完整连通性)"""
    info = auth_from_header(authorization)
    if not info or info["role"] != "admin":
        return {"ok": False, "error": "需要管理员权限"}
    import time as _time

    import httpx

    results = {"proxy": read_env_line("PROXY") or "(直连)"}

    # 直连测试 (不走代理)
    try:
        t0 = _time.time()
        async with httpx.AsyncClient(timeout=6) as hc:
            r = await hc.get("https://www.googleapis.com")
        results["direct"] = f"通 (HTTP {r.status_code}, {_time.time()-t0:.1f}s)"
    except Exception as e:
        results["direct"] = f"不通 ({type(e).__name__})"

    # 代理测试 (完整链路: 本机 → 代理 → Google)
    proxy = read_env_line("PROXY")
    if proxy:
        try:
            t0 = _time.time()
            async with httpx.AsyncClient(proxy=proxy, timeout=8) as hc:
                r = await hc.get("https://www.googleapis.com")
            results["via_proxy"] = f"通 (HTTP {r.status_code}, {_time.time()-t0:.1f}s)"
        except Exception as e:
            results["via_proxy"] = f"不通 ({type(e).__name__})"
    else:
        results["via_proxy"] = "未配置代理"
    return {"ok": True, **results}


def write_env_line(name: str, value: str) -> bool:
    """把某个键写入 .env (存在则替换, 不存在则创建)"""
    env_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    lines = []
    if os.path.exists(env_path):
        try:
            with open(env_path, "r", encoding="utf-8") as f:
                lines = f.read().splitlines()
        except Exception:
            pass
    replaced = False
    for i, line in enumerate(lines):
        if line.strip().startswith(name):
            lines[i] = f"{name}={value}"
            replaced = True
            break
    if not replaced:
        lines.insert(0, f"{name}={value}")
    try:
        with open(env_path, "w", encoding="utf-8") as f:
            f.write("\n".join(lines) + "\n")
        return True
    except Exception:
        return False


def write_env_key(api_key: str) -> bool:
    return write_env_line("GEMINI_API_KEY", api_key)


def get_lan_ips():
    """获取本机局域网 IP, 便于手机访问观众端"""
    ips = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ips.append(s.getsockname()[0])
        s.close()
    except Exception:
        pass
    try:
        hostname = socket.gethostname()
        for info in socket.getaddrinfo(hostname, None, socket.AF_INET):
            ip = info[4][0]
            if ip not in ips and not ip.startswith("127."):
                ips.append(ip)
    except Exception:
        pass
    return ips


def ensure_ssl_cert():
    """生成自签名证书(若无): 手机观众端走 HTTPS 才能用麦克风(浏览器属安全上下文)"""
    base_dir = os.path.dirname(os.path.abspath(__file__))
    cert_file = os.path.join(base_dir, "cert.pem")
    key_file = os.path.join(base_dir, "key.pem")
    if os.path.exists(cert_file) and os.path.exists(key_file):
        return cert_file, key_file
    try:
        import datetime
        import ipaddress
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        from cryptography.x509.oid import NameOID

        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "live-translate")])
        san = [x509.DNSName("localhost"), x509.IPAddress(ipaddress.ip_address("127.0.0.1"))]
        for ip in get_lan_ips():
            try:
                san.append(x509.IPAddress(ipaddress.ip_address(ip)))
            except Exception:
                pass
        now = datetime.datetime.now(datetime.timezone.utc)
        cert = (
            x509.CertificateBuilder()
            .subject_name(name)
            .issuer_name(name)
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now - datetime.timedelta(days=1))
            .not_valid_after(now + datetime.timedelta(days=3650))
            .add_extension(x509.SubjectAlternativeName(san), critical=False)
            .sign(key, hashes.SHA256())
        )
        with open(key_file, "wb") as f:
            f.write(key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.TraditionalOpenSSL,
                serialization.NoEncryption(),
            ))
        with open(cert_file, "wb") as f:
            f.write(cert.public_bytes(serialization.Encoding.PEM))
        logger.info("已生成自签名 HTTPS 证书 (cert.pem / key.pem)")
        return cert_file, key_file
    except Exception as e:
        logger.warning(f"生成 HTTPS 证书失败, 将只提供 HTTP: {e}")
        return None, None


@app.get("/api/info")
async def api_info():
    # 只返回前端需要的信息, 不暴露模型/引擎细节
    base_dir = os.path.dirname(os.path.abspath(__file__))
    has_ssl = os.path.exists(os.path.join(base_dir, "cert.pem")) and os.path.exists(os.path.join(base_dir, "key.pem"))
    return {
        "has_key": ensure_client(),
        "lan_ips": get_lan_ips(),
        "port": PORT,
        "port_ssl": int(os.getenv("PORT_SSL", "8443")) if has_ssl else None,
        "viewer_need_login": VIEWER_NEED_LOGIN,
    }


if __name__ == "__main__":
    import uvicorn

    load_dotenv()
    print("=" * 60)
    print("  实时直播同传系统")
    print(f"  API Key: {'已配置' if os.getenv('GEMINI_API_KEY', '') else '未配置! 在管理后台 /admin 填写即可, 无需重启'}")
    print("  登录账号: 已配置 (可在 .env 中修改)")
    print("-" * 60)
    print("  主播控制台:  http://localhost:%d" % PORT)
    print("  管理后台:    http://localhost:%d/admin" % PORT)
    cert_file, key_file = ensure_ssl_cert()
    port_ssl = int(os.getenv("PORT_SSL", "8443")) if cert_file else None
    if port_ssl:
        for ip in get_lan_ips():
            print(f"  观众端(手机): https://{ip}:{port_ssl}/viewer  (首次打开需信任证书)")
    else:
        for ip in get_lan_ips():
            print(f"  观众端(手机): http://{ip}:{PORT}/viewer  (注意: http 下手机浏览器可能禁用麦克风)")
    print("=" * 60)

    # 端口占用检查: 避免第二个实例启动时出现大量绑定错误
    busy = []
    for port in [PORT] + ([port_ssl] if port_ssl else []):
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            s.bind(("0.0.0.0", port))
            s.close()
        except OSError:
            busy.append(port)
    if busy:
        print(f"  [错误] 端口 {', '.join(map(str, busy))} 已被占用!")
        print("  很可能已有一个同传服务在运行 (浏览器应该还能直接访问 http://localhost:%d)" % PORT)
        print("  如需重启: 先在任务管理器结束旧的 python 进程, 再重新运行本程序")
        print("=" * 60)
        try:
            input("按回车键退出...")
        except EOFError:
            pass
        sys.exit(1)

    if cert_file:
        # 同时提供 HTTP(本机) + HTTPS(手机观众端)
        config_http = uvicorn.Config(app, host="0.0.0.0", port=PORT, log_level="info")
        config_https = uvicorn.Config(
            app, host="0.0.0.0", port=port_ssl, log_level="info",
            ssl_certfile=cert_file, ssl_keyfile=key_file,
        )
        async def serve_all():
            await asyncio.gather(
                uvicorn.Server(config_http).serve(),
                uvicorn.Server(config_https).serve(),
            )
        asyncio.run(serve_all())
    else:
        uvicorn.run(app, host="0.0.0.0", port=PORT)
