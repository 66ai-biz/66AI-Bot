# AI 操控剪映自动剪辑 — 部署与改造说明

基于开源项目 [jianying-editor-skill](https://github.com/luoluoluo22/jianying-editor-skill)，
已改造为调用你自己的 AI API（**api.freetour.fun**，OpenAI 兼容协议）。

---

## 一、这个项目是什么

让 AI Agent（WorkBuddy / Claude Code / Cursor 等）用自然语言指挥**剪映专业版（Windows 桌面版）**自动剪辑：

```
你说: "把 D:\素材 文件夹剪成 Vlog，配轻快音乐+字幕"
   ↓
AI (api.freetour.fun) 写文案 → 分镜决策 → 素材匹配
   ↓
Python 脚本生成剪映草稿 (draft_info.json)
   ↓
打开剪映 → 草稿已在时间轴上 → 一键导出 (Windows UI 自动化)
```

能力清单：素材导入 / AI 配音(edge-tts+剪映音色) / 字幕对齐 / 云端配乐 /
特效转场滤镜 / 录屏+智能变焦 / 网页动效转视频 / 影视解说 / 关键帧运镜 / 自动导出。

## 二、已完成的部署（本机 E:\jianji）

| 项目 | 状态 |
|---|---|
| 克隆项目到 `E:\jianji\jianying-editor-skill` | ✅ |
| Python 虚拟环境 `envs\jianji`（Python 3.13.12）| ✅ 全部依赖已装 |
| **补全缺失的 AI 客户端** `scripts/api_client.py` | ✅ 新写，指向 api.freetour.fun |
| 改造 `examples/video_transcribe_and_match.py` | ✅ 不再依赖作者私有 antigravity-api-skill |
| AI 连通性自检脚本 `scripts/test_ai_connection.py` | ✅ 新写 |
| FFmpeg (ffmpeg+ffprobe) | ✅ 见下文 PATH 配置 |
| 剪映专业版 | ⚠️ **未安装，需要你手动装** |

> 关键说明：原项目 `smart_rough_cut.py` 引用的 `api_client.AntigravityClient`
> 在开源仓库里**不存在**（依赖作者私有项目）。本次新写的 `api_client.py`
> 保留了 `AntigravityClient` 别名，原有脚本零修改即可运行。

### Python 环境路径

```
解释器: C:\Users\seedance2\.workbuddy\binaries\python\envs\jianji\Scripts\python.exe
pip:    C:\Users\seedance2\.workbuddy\binaries\python\envs\jianji\Scripts\pip.exe
```

## 三、你还需要做的 3 件事

### 1. 填入 API Key（必做）

```powershell
# 复制模板
copy E:\jianji\jianying-editor-skill\scripts\.env.example E:\jianji\jianying-editor-skill\scripts\.env
# 编辑 scripts\.env, 填入:
FREETOUR_API_KEY=你的api.freetour.fun密钥
```

然后验证（应显示"全部通过"）：

```powershell
C:\Users\seedance2\.workbuddy\binaries\python\envs\jianji\Scripts\python.exe E:\jianji\jianying-editor-skill\scripts\test_ai_connection.py
# 测试视觉模型(视频/图片分析):
#   ... python.exe test_ai_connection.py --vision 你的视频.mp4
```

`.env` 已被 .gitignore 排除，不会随 git 泄露。

### 2. 安装剪映专业版（必做）

- 官网下载 **剪映专业版**（Windows 桌面版），不要用国际版 CapCut，不要用手机版。
- 装好后随便新建一个草稿，让目录生成：
  `C:\Users\seedance2\AppData\Local\JianyingPro\User Data\Projects\com.lveditor.draft`
- **若想用"无人值守自动导出"**：建议剪映 **5.9 或更低版本**（新版本弹窗可能干扰 UI 自动化）。
  只生成草稿、手动点导出则任意版本均可。
- 生成草稿后如果剪映里看不到 → 重启剪映，或随便点进一个旧草稿再退出。

### 3. FFmpeg（✅ 已完成）

`ffmpeg.exe` + `ffprobe.exe` 已解压到 `E:\jianji\tools\ffmpeg\bin` 并写入**当前用户 PATH**
（新开的终端/软件生效）。当前会话可手动设置：

```powershell
$env:PATH = "E:\jianji\tools\ffmpeg\bin;$env:PATH"
```

## 四、常用命令速查

```powershell
# 变量（PowerShell）
$PY = "C:\Users\seedance2\.workbuddy\binaries\python\envs\jianji\Scripts\python.exe"
$S  = "E:\jianji\jianying-editor-skill"

# AI 自检
& $PY "$S\scripts\test_ai_connection.py"

# AI 智能粗剪: AI 分析视频找精彩片段 → 自动生成剪映草稿
& $PY "$S\scripts\smart_rough_cut.py" "D:\你的视频.mp4"

# 影视解说: 需先让 AI 生成分镜 storyboard.json（提示词模板在 prompts\movie_commentary.md）
& $PY "$S\scripts\movie_commentary_builder.py" --video "视频.mp4" --json "storyboard.json"

# SRT 字幕 + 素材库 → AI 语义匹配 B-roll 自动成片
& $PY "$S\examples\video_transcribe_and_match.py" --srt "字幕.srt" --materials "D:\素材文件夹"

# 草稿查看
& $PY "$S\scripts\draft_inspector.py" list --limit 20

# 环境诊断
& $PY "$S\scripts\api_validator.py"

# 直接跟 AI 对话（OpenAI 兼容 CLI）
& $PY "$S\scripts\api_client.py" "帮我写一句奶茶店短视频文案"
```

### 模型路由（api.freetour.fun 可用模型）

| 用途 | 模型 | 配置项 |
|---|---|---|
| 文案/分镜/字幕拆句 | `glm-5.3-flash`（或 `glm5.3`） | `FREETOUR_TEXT_MODEL` |
| 视频/图片画面分析 | `file-analysis` | `FREETOUR_VISION_MODEL` |
| 图像生成 | `chatgpt-image2.5` | `FREETOUR_IMAGE_MODEL` |
| 视频生成 | `seedance2.5` | — |

视频不能直接喂给 chat 接口，`api_client.py` 会**自动抽帧**（均匀 6 帧、压缩到 768px）
转成图片序列发给视觉模型，通用且省 token。

## 五、AI 工作流（Agent 侧约定）

- Skill 说明书: `SKILL.md`；Agent 执行手册: `docs/agent-playbook.md`
- **业务剪辑脚本不要写进 skill 目录**，放项目根目录（skill 升级不被覆盖）。
- 初始化模板（探测 skill 路径的写法）见 `SKILL.md` 的"快速开始示例"。

## 六、故障排查

| 症状 | 处理 |
|---|---|
| `缺少 API Key` | `.env` 没建或没填 `FREETOUR_API_KEY` |
| API 返回 401 | key 错误/过期，去 api.freetour.fun 后台核对 |
| 模型回复空 | 该中转可能不支持 stream，在 `chat_completion` 里传 `stream=False` 再试 |
| 生成的草稿在剪映看不到 | 重启剪映 / 进出任意旧草稿刷新列表 |
| "检测到媒体丢失" | 剪映 5.9+ 已修复此问题（v1.7）；若出现请确认 skill 版本并重启剪映 |
| 自动导出失败 | 运行期间不要动鼠标键盘；仅支持 Windows；剪映 5.9- 最稳 |
| ffprobe 报错 | 确认 `E:\jianji\tools\ffmpeg\bin` 在 PATH 里，重开终端 |
| 网页转视频首次使用 | `& $PY -m playwright install chromium` |
