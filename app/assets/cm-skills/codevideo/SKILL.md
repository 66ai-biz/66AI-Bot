---
name: code-video-studio
description: Use this skill when the user wants to create a video by writing code (HTML/Canvas/WebGL animation rendered frame-by-frame into MP4), e.g. animated explainers, data story videos, product UI demo clips, kinetic typography, code-generated motion graphics. Trigger words include 生成视频/做视频/动画短片/逐帧动画/图解动画/代码生成视频/explainer video/frame-by-frame video.
description_zh: "用代码逐帧生成视频：AI 编写 HTML/Canvas/WebGL 动画，Playwright 截帧、FFmpeg 合成 MP4。适合图解动画、数据视频、产品演示、动态字幕等"
display_name: "代码视频工坊"
version: 1.0.0
---

# 代码视频工坊（Code Video Studio）

不调用视频生成模型，而是**让 AI 写动画代码**：一个自包含的 HTML 文件里，画面是时间的纯函数；逐帧截图后用 FFmpeg 合成 MP4。字幕、镜头、转场、节奏全部是代码，可精确修改重渲。

## 核心契约（必须遵守）

生成的 `video.html` 必须满足：

1. **画面 = f(t) 纯函数**。全局暴露：
   - `window.DURATION`（数字，秒）
   - `window.renderFrame(t)`（函数，t 为秒；调用后画面必须**同步**呈现该时刻的状态）
2. **禁止** `requestAnimationFrame` 驱动状态累积、禁止 `setInterval`/CSS animation 作为画面主驱动（CSS/JS 过渡只能作为 renderFrame 内部插值的实现细节，不能依赖真实时间流逝）。**任何时刻调用 renderFrame(t) 都要重现同一画面**，与调用顺序、调用次数无关。
3. 所有随机性必须用**可播种的伪随机**（如 mulberry32(seed)），禁止 Math.random。
4. **首帧规范（硬性）——首帧即封面**：`renderFrame(0)` 必须是一张完整的**封面卡**，像视频平台的海报/封面一样：项目名 + 一句话介绍 + 关键信息（URL / CTA / 价格），让人**一眼识别这是什么项目**。禁止用空白帧、纯背景、或与主题无关的开场动画充当第一帧。两个必查点：
   - **场景调度层**：首场景（start=0）不得做入场淡入包裹（`eOut((t-start)/0.35)` 在 t=0 时为 0，会把整个首场景透明化——这是首帧空白的最常见根源）；
   - **元素层**：封面的标题/介绍/URL 等信息元素在 t=0 即以不透明度 ≥0.9 的"完成态"呈现；按钮、装饰线、图标等辅助元素才允许 stagger 淡入（0.6s 内到位）。
5. 字体只用系统安全字体或已内嵌的字体；中文字幕默认 `system-ui, "Microsoft YaHei", sans-serif`。
6. 单文件自包含：不引用外部网络资源（图片可内嵌 base64，或由脚本目录相对路径提供）。

## 流水线（四步）

### 第 1 步：分镜
把用户需求转成分镜表（可以直接在回复里给）：
`# | 时间段 | 场景内容 | 字幕/旁白 | 镜头运动 | 转场`
**第一场默认为 3~5s 的封面卡**（项目名 + 一句话介绍 + URL/CTA，见首帧规范）；收尾一场为 CTA/结语卡。
总时长建议：图解动画 ≤60s；更长就分多个 HTML 分段渲染后用 ffmpeg concat。

### 第 2 步：写 video.html
以 `templates/explainer.html` 为骨架（场景数组 + 字幕系统 + 缓动函数 + renderFrame 分发）。三类常用形态：
- 图解动画：Canvas 2D，画线、图形、文字逐段出现
- 数据视频：图表随时间生长（柱/线/环形/排名条）
- UI 演示：用 DOM+CSS 摆界面，renderFrame 里用 transform/opacity 插值

### 第 3 步：关键帧自检（不要跳过）
全量渲染很贵，先自检再出片。按模型能力三选一（可叠加）：

**A. 程序化自检（默认，任何模型都能跑）**：
```bash
node scripts/render.mjs --html video.html --out frames --mode keyframes --check
```
页面可定义 `window.selfCheck(t)` 返回 `[{level, msg}]` 断言（t 为当前帧秒数；模板已示例：字幕溢出、时间轴空洞、**首帧主体像素占比**），脚本会在关键帧上运行并输出文本报告。有 error/warn 就改 HTML 重跑。

**B. 视觉自检（仅当模型支持读图时）**：
截出的 5 张关键帧（t≈8%/25%/50%/75%/95% 及末帧）用 Read 工具看图，检查文字溢出/重叠、留白、对比度、元素越界。不支持读图的模型（如 glm-5.3-flash）跳过此档，也可调用 66AI 视觉分析类技能代看。

**C. 用户确认**：拿不准时把关键帧 PNG 交给用户过目再全量渲染。

### 第 4 步：全量渲染 + 合成

```bash
node scripts/render.mjs --html video.html --out frames --mode full --fps 30
ffmpeg -y -framerate 30 -i frames/f_%05d.png -c:v libx264 -pix_fmt yuv420p -crf 18 output.mp4
```

30fps：`帧数 = DURATION × 30`。60s 视频 1800 帧，约 3~6 分钟。可先 `--fps 15` 出低清预览版确认节奏，再 30fps 出成片。

## render.mjs 用法

```
node scripts/render.mjs --html <path> [--out <dir>] [--fps 30] [--mode keyframes|full|range]
                        [--start 0.2] [--end 0.8]  # mode=range 时按比例截取
                        [--width 1280] [--height 720] [--scale 2]
```

- 浏览器自动探测顺序：系统 Chrome → Edge → playwright 缓存 chromium；也可 `--browser "<exe路径>"`
- `--mode keyframes` 只截 5 帧用于自检；`--mode full` 截全部帧
- 输出命名 `f_00001.png`，与上面 ffmpeg 命令的 pattern 一致
- 页面里可读取 `window.__RENDER__`（值为 true）以关闭不必要的交互层

## 配音工作流（要有声音时）

1. **旁白**：用 `scripts/make_audio.py` 模板——改 SEGS 表（文本 + 进入/截止时刻），edge-tts 生成（`pip install edge-tts`）。中文男声 `zh-CN-YunyangNeural`（专业）/ 女声 `zh-CN-XiaoxiaoNeural`（温暖）。脚本自动用 ffprobe 校验"说完不超场景"（超时自动提速 +14% 重试），并合成 60s 氛围 BGM（numpy pad，音量很低）。
2. **混音合成**（旁白按进入时刻 adelay 对齐，BGM 垫底，amix 记得 `normalize=0`）：

```bash
ffmpeg -y -framerate 30 -i frames/f_%05d.png \
  -i audio/v1.mp3 ... -i audio/v9.mp3 -i bgm.wav \
  -filter_complex "[1:a]adelay=900|900[a1];...[9:a]adelay=55600|55600[a9];[10:a]volume=0.5[bg];[a1]...[a9][bg]amix=inputs=10:duration=longest:normalize=0,apad,atrim=0:60[aout]" \
  -map 0:v -map "[aout]" -c:v libx264 -pix_fmt yuv420p -crf 18 -c:a aac -b:a 192k -shortest out.mp4
```

3. 旁白文案节奏：每段 ≤22 字，语速约 4 字/秒；场景切换后 0.4s 进入；字幕文本可与旁白一致。URL 等长串不进旁白，放画面+字幕。

## FFmpeg 合成备忘

```bash
# 基础合成（PNG 序列 → MP4）
ffmpeg -y -framerate 30 -i frames/f_%05d.png -c:v libx264 -pix_fmt yuv420p -crf 18 out.mp4

# 分段拼接
ffmpeg -y -f concat -safe 0 -i list.txt -c copy out.mp4

# 加配音/配乐（音轨短于画面则补齐）
ffmpeg -y -framerate 30 -i frames/f_%05d.png -i bgm.mp3 -c:v libx264 -pix_fmt yuv420p -crf 18 -c:a aac -shortest out.mp4
```

## GLM 模型适配要点

1. **必须走关键帧自检循环**。当前 GLM 模型多不支持读图（如 glm-5.3-flash），默认走程序化自检（--check + selfCheck 断言）；支持读图的模型可加视觉检查。
2. 单个 video.html 控制在 600 行以内；复杂片子拆场景分文件，最后 concat。
3. 优先用模板骨架改，不要从零自由发挥。
4. 动效曲线少而精：easeOutCubic（出现）、easeInOutCubic（移动）、spring 手写阻尼即可。
5. 文字动画用"逐字/逐行 reveal"（按 t 裁剪绘制），不要用打字机 setInterval。

## 参考资源

见 `references/prompts.md`：本 skill 灵感来源（业界 Opus 5.5 视频工作流）与开源提示词合集，可借鉴其分镜与镜头语言写法。
