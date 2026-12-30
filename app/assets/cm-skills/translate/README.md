# Gemini 实时直播同传系统

用 **Gemini Live API** 做的实时直播同声传译：

- 你（主播）说**中文** → 直播间外国人听到你**设置的目标语言**（英语/日语/韩语/西语等，可随时切换）
- 对方说**外语** → 实时翻译成**中文**回给你（听 + 字幕）
- 双向实时字幕：原声 + 译文都带语言代码，全程可见
- 支持**打断（barge-in）**：随时开口即可打断当前译文

基于官方 [gemini-live-api-examples](https://github.com/google-gemini/gemini-live-api-examples) 的翻译模式实现：专用翻译模型 `gemini-3.5-live-translate-preview` + `TranslationConfig`，双向实时转录。

## 架构

```
主播浏览器 ──WS /ws/host───▶ server.py ──▶ Gemini Live 会话A（中文 → 目标语言）
观众浏览器 ──WS /ws/viewer──▶ server.py ──▶ Gemini Live 会话B（任意语言 → 中文）

音频/字幕桥接（server.py 完成）：
  · 主播译文语音 → 主播浏览器播放（OBS 可采集）+ 转发观众页（连麦模式）
  · 观众的中文翻译语音 → 主播浏览器播放
  · 所有转录 → 主播页 + 观众页 双向可见
```

- **主播浏览器只负责**：采集麦克风（16kHz PCM）、播放译文（24kHz PCM）、显示字幕
- **后端 server.py 负责**：Gemini 会话管理、音频转发、字幕广播、断线重连提示

## 快速开始

### 1. 配置 API Key（管理后台）

浏览器打开**管理后台** `http://localhost:8000/admin`，用管理员账号登录，粘贴 API Key 后点「保存」——写入 `.env` 并**立即生效**，无需重启服务。

- 管理员账号：`admin / admin`
- 获取 Key：https://aistudio.google.com/apikey

也可以手动创建 `.env` 文件（参考 `.env.example`）填入 `GEMINI_API_KEY=你的密钥`，效果相同。

### 2. 启动服务

双击 `start.bat`（首次运行会自动创建虚拟环境 `.venv` 并安装依赖，需要 Python 3.11+），或手动运行：

```bash
cd /d 项目目录
python -m venv .venv
.venv\Scripts\python.exe server.py
```

启动后会打印主播控制台、管理后台和观众端地址（含局域网 IP 和 HTTPS 端口）。

### 3. 登录并开始使用

1. 主播控制台 `http://localhost:8000`：用前端账号登录（`zb / 888168`）
2. 选择目标语言 → 点「开始直播同传」→ 允许麦克风权限（**用系统浏览器 Chrome/Edge 打开，不要在内置预览面板里打开**，预览面板拿不到麦克风）
3. 对中文说话，几秒内会听到目标语言译文 + 双语字幕
4. 对方在观众端点「开始」说外语，你会听到中文翻译 + 字幕

## 登录账号

| 角色 | 页面 | 账号 | 密码 |
| --- | --- | --- | --- |
| 前端用户 | 主播控制台 / 观众端 | `zb` | `888168` |
| 管理员 | 管理后台 `/admin` | `admin` | `admin` |

- 登录有效期 7 天，过期后自动弹出登录框
- 账号可在 `.env` 中修改：`APP_USER / APP_PASS`（前端）、`ADMIN_USER / ADMIN_PASS`（管理员），改完**重启服务**生效
- 观众端默认需要登录；要让外国观众免登录直接打开，在 `.env` 设 `VIEWER_NEED_LOGIN=false` 后重启

## 打开页面

- **主播控制台**：浏览器打开 `http://localhost:8000`（登录前端账号）
- **管理后台**：`http://localhost:8000/admin`（登录管理员，填写 API Key）
- **观众端（手机/另一台电脑）**：`https://你的局域网IP:8443/viewer`
  - 服务自带自签名 HTTPS 证书（`cert.pem`/`key.pem`，首次启动自动生成）——手机浏览器首次打开会提示不安全，点「高级 → 继续前往」信任一次即可；之后麦克风权限正常可用
  - 直接用 `http://IP:8000/viewer` 也可以打开页面，但 http 属于非安全上下文，手机浏览器会**禁止麦克风**，所以手机观众端请务必用 https 链接

## 接入直播（OBS）

译文语音从**主播浏览器**直接播放，把它混入直播流即可：

1. **推荐（Windows 10 1903+ / OBS 28+）**：OBS → 来源 → 添加「**应用程序音频采集**」→ 选择主播浏览器（Chrome/Edge）。这样只采集浏览器的译文语音，不采集你其他软件的声音。
2. **备选（虚拟声卡）**：安装 [VB-Audio Cable](https://vb-audio.com/Cable/)，把浏览器输出设备设为 CABLE Input，OBS 添加「音频输入采集」选 CABLE Output；直播平台的麦克风选择同样指向虚拟声卡（此时你的麦克风也需要经过声卡路由，配置较复杂，优先用方案 1）。
3. 建议主播**戴耳机**：避免译文从外放被麦克风再次拾取造成循环翻译。

> 没接 OBS 时也可以直接用：两人连麦场景下，观众端会直接播放主播译文，本身就是一个完整的双向同传工具。

## 语言代码表（目标语言）

| 语言 | 代码 | 语言 | 代码 |
| --- | --- | --- | --- |
| 英语（美式） | `en-US` | 俄语 | `ru-RU` |
| 日语 | `ja-JP` | 葡萄牙语（巴西） | `pt-BR` |
| 韩语 | `ko-KR` | 意大利语 | `it-IT` |
| 西班牙语 | `es-ES` | 阿拉伯语 | `ar-EG` |
| 法语 | `fr-FR` | 泰语 | `th-TH` |
| 德语 | `de-DE` | 越南语 | `vi-VN` |
| 印地语 | `hi-IN` | 印尼语 | `id-ID` |

主播语言固定为中文普通话 `cmn-CN`（观众说什么语言自动识别，翻译成中文）。要改主播语言可在 `.env` 中设 `HOST_LANG`。

## 文件说明

```
E:\translate\
├── server.py            # FastAPI 后端：双向 Gemini 会话 + WebSocket 桥接 + 登录鉴权
├── requirements.txt     # Python 依赖
├── .env.example         # 配置模板（Key / 登录账号 / 端口）
├── start.bat            # 一键启动
├── cert.pem / key.pem   # 自签名 HTTPS 证书(首次启动自动生成, 手机观众端用)
└── static\
    ├── index.html       # 主播控制台
    ├── host.js          # 主播端逻辑
    ├── viewer.html      # 观众端
    ├── viewer.js        # 观众端逻辑
    ├── admin.html       # 管理后台(填写 API Key)
    ├── admin.js         # 管理后台逻辑
    ├── auth.js          # 登录鉴权共享模块
    ├── pcm-worklet.js   # AudioWorklet：16kHz 采集 / 24kHz 播放（带积压上限和打断清空）
    └── style.css        # 样式（浅色主题）
```

## 常见问题

- **在虚拟机还是主系统上运行？**
  - 虚拟机里已能识别到麦克风（系统声音输入有电平）→ 直接在虚拟机里跑即可，**不需要复制**，OBS 也装在同一个系统里
  - 如果 OBS 在主系统 → 建议把项目复制到主系统：直接拷贝整个项目文件夹，主系统上先运行 `install.bat` 装依赖（需要 Python 3.11+），再双击 `start.bat` 启动；Key 在管理后台重新填一次即可
  - 虚拟机音频普遍延迟略高、回声消除较弱，正式直播建议戴耳机、在主系统上跑

- **提示未配置 API Key**：管理员打开 `http://localhost:8000/admin`（账号 admin / admin）填写 Key，保存立即生效；如果 Key 无效，页面会显示具体错误。
- **无法访问麦克风 / Permission denied**：
  - 如果在内置预览面板中打开 → 预览面板拿不到麦克风，**用系统浏览器（Chrome/Edge）直接打开页面地址**
  - 浏览器拒绝了权限 → 点地址栏左侧图标 → 「网站设置」→ 麦克风设为「允许」→ 刷新重试；或在 `chrome://settings/content/microphone` 里移除被屏蔽的站点
  - 手机观众端必须用 **https** 链接（`https://IP:8443/viewer`），http 链接下浏览器会直接禁用麦克风
- **没有声音**：检查浏览器标签页是否被静音；检查系统输出设备；建议戴耳机。
- **访问不了观众端**：手机和电脑必须在同一局域网；Windows 防火墙首次启动时会询问是否放行 Python，选「允许」。
- **直播有回声/循环翻译**：主播戴耳机；不要用外放。
- **会话定期中断**：Gemini Live 单个会话有时长上限，前端已自动重连续接（字幕历史保留在页面上）。
- **需要更专业的多语言广播方案**：官方还有 LiveKit 版广播翻译应用 [gemini-live-translate-livekit](https://github.com/google-gemini/gemini-live-translate-livekit)（Next.js + LiveKit，多语言并行翻译），适合规模化生产环境。
