# AI 视频批量生产线

> 整合自 Vanszs/tiktok-viral-factory（多智能体视频工厂，MIT 协议）

## 核心理念：混合素材管线（防 AI 限流）

**纯 AI 生成的视频会被 TikTok 判定为 "AI slop" 而限流。** 正确做法是混合管线，让视频"像人做的"：

| 素材类型 | 占比 | 来源 | 用途 |
|---|---|---|---|
| 库素材 | 60% | Pixabay / Pexels（免费 HD） | 场景铺垫：护肤过程、生活画面、结果展示 |
| AI 产品镜头 | 20% | Kling AI 2.5（经 fal.ai，约 $0.07/秒） | 产品英雄镜头：9:16 电影感慢镜、成分特写 |
| 叠加层 | 20% | FFmpeg 合成 | 大字标题、卡拉OK字幕、音效（whoosh/ding/sparkle） |

## 7-Agent 工作流（营销部门式分工）

```
Supervisor（营销总监：路由任务、质量把关）
├── Research    选品调研：趋势商品、竞品、市场情报
├── Strategy    内容规划：内容日历、钩子库、发布排期
│     ├── Script Writer  脚本：15-60s + 逐词时间戳 + 钩子优化
│     └── SEO Agent      标签、文案、发布时间、算法信号
├── Producer    视频合成：Kling + 库素材 + TTS + FFmpeg
├── Publisher   发布：Content Posting API 或导出手动上传
└── Analytics   数据回流：播放/互动/收入 → 反哺策略
```

## 生产流程（单条视频）

**输入：** TikTok Shop 商品链接
**输出：** 可发布的 15-60s 竖屏视频（1080×1920 mp4）+ SRT 字幕 + 优化后的文案/标签 + 缩略图 + metadata.json

1. **Research**：抓取商品信息、同类爆款、卖点提炼
2. **Strategy**：确定钩子方向与内容支柱（见 content-strategy.md）
3. **Script Writer**：按逐秒骨架写脚本（见 hooks-and-scripts.md），标注逐词时间戳
4. **Producer**：
   - 库素材搜索：优先竖屏 → 智能裁切 → letterbox → pan&scan（兜底任意横竖版）
   - AI 镜头：Kling 生成产品特写；**失败自动降级**为静态产品图 + FFmpeg 缩放 + sparkle
   - TTS：ElevenLabs `eleven_multilingual_v2`（多语言、逐词时间戳做字幕同步）
   - FFmpeg 合成：拼接、字幕、音效、转场
5. **SEO**：标签组合（品牌+垂类+热点+长尾，3-5 个）、文案、发布时间
6. **Publisher**：API 发布或打包导出

## 量产与成本控制（参考：美妆个护垂类，100 条/月）

| 项目 | 成本 | 说明 |
|---|---|---|
| Kling AI | ~$35/月 | 每条 5 秒产品镜头 × 100 条 |
| ElevenLabs | ~$10/月 | 30 秒配音 × 100 条 |
| LLM API | ~$5/月 | OpenAI 兼容接口均可（OpenAI/Groq/Together/本地） |
| 库素材 | 免费 | Pixabay + Pexels |
| **合计** | **~$50/月** | |

**工程要点（viral-factory 内建）：**
- **去重**：hash 跟踪已生成内容，避免跨批次重复
- **成本追踪**：逐条视频实时记账 + 月度预算上限（默认 $50）
- **降级策略**：AI 视频失败 → 静态图动效；素材无竖版 → 智能裁切链
- **合规**：发布走 TikTok Content Posting API 官方通道

## 三种管线模式

1. **faceless（无人出镜）**：商品 URL → 全自动成品视频
2. **batch（批量）**：商品清单 JSON → 批量生产 N 条
3. **clipping（切片改造）**：已有长视频 → 切成短视频

## 落地选择

- **要全套自动化**：克隆 viral-factory（Python 3.11+ / FFmpeg / 各家 API key），`python -m workflows.faceless --product-url "..."` 直接跑
- **只要方法论**：用本技能的逐秒骨架 + 混合素材配比，手动/半自动在剪映或 CapCut 里执行（60% 库素材 + 20% AI 镜头 + 20% 字幕音效）
- **批量扩产前**：先用 5-10 条验证钩子与完播率（见 ads-and-analytics.md 基准），再上 batch 管线，避免量产废片
