# 参考资源：代码生成视频的业界实践

本 skill 的灵感来源（2026-10 微信公众号《用 Claude Opus 5.5 做视频堪称一绝》）与开源项目。

## 核心思路（业界通行做法）

1. Agent 编写单个 HTML 文件，用**时间参数**计算每一帧的元素位置与形状 —— 任何时刻的画面都能准确重现。
2. Playwright / 无头浏览器**逐帧截屏**。
3. FFmpeg **合成视频**（PNG 序列 → H.264 MP4）。
4. 字幕、镜头路径、转场全部在代码里，可精确修改后重渲。

## 成品形态参考（来自文章案例）

- 手绘风格短片（Canvas 逐帧画，~28s）
- UI 演示片：一个按钮伸展成播放器 → 图表 → 命令面板，点击驱动转场
- Three.js 3D 穿梭镜头：数据中心 → 服务器 → 芯片 → 原子尺度（~49s）
- 参考图驱动的调制动画：静态图扩展成完整过程（~30s）
- 沙画历史叙事（~2min，含代码生成配乐）
- 剪纸风科普：相对论双生子佯谬（~46s，音乐音效均由代码生成）
- 五分钟历史电影：WebGL 按叙事时间线渲染 + 离线旁白合成

## 开源项目

| 项目 | 内容 |
|---|---|
| https://github.com/lemomo-ai/lemo-opuscar | 39 种影片画面风格 + 配套 Skill |
| https://github.com/yihui-dev/awesome-opus5-5-videos | 301 个视频的全套 Prompt 与工作流 |
| https://github.com/joeseosun/opus-video-prompts | 提示词大合集（按成片找写法） |
| https://github.com/feitangyuan/onetake | 一镜到底产品视频的动作拆解 + 可复用 Skill |
| https://github.com/heygen-com/hyperframes | HTML 动画渲染成视频 |
| https://github.com/remotion-dev/skills | Remotion 官方 Agent Skills |

## 可借鉴的镜头语言 / Prompt 技巧

- **镜头即插值**：把镜头运动写成 easeInOutCubic(camX, camY, zoom, t)，全片一条时间线。
- **节奏三段式**：钩子(0-3s) → 主体(分段 reveal) → 收束卡；每段信息量恒定。
- **参考图**：给模型一张风格参考图，要求 HTML 复刻其配色/构图，再按时间展开。
- **音画分离**：画面代码化，旁白/音乐用外部工具（TTS/曲库）后混。
