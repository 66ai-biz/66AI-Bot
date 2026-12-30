---
name: 66ai-tiktok运营
description: TikTok 全能运营技能。覆盖：爆款内容策略与算法优化、钩子与脚本模板、AI 视频批量生产、TikTok Shop 开店与 listing 优化、达人分销与网红营销、直播带货、付费广告投放、数据复盘、选品分析、官方 Open API/CLI 操作。当用户需要做 TikTok 内容、涨粉、带货、投放、达人合作、视频生成、店铺运营或数据分析时使用。
---

# TikTok Mastery — 全能运营技能

整合自 5 个成熟开源 TikTok skill 的统一技能，覆盖「内容 → 店铺 → 达人 → 直播 → 广告 → 数据 → 自动化」全链路。

**来源致谢（整合基础）：**
1. `chriscarterux/tiktok-content-strategy` — 内容策略与算法方法论
2. `nexscope-ai/eCommerce-Skills`（28 个 TikTok Shop 子技能）— 店铺运营全指南
3. `kangise/ecommerce-ai-skills` — 平台硬约束与诊断式思维
4. `mvanhorn/printing-press-library` pp-tiktok-shop — 官方 Open API 安全操作
5. `Vanszs/tiktok-viral-factory` — AI 视频多智能体生产线

## 核心公式（一切内容的地基）

**TikTok 成功 = 3 秒钩子 + 价值 + CTA**，为 For You Page 算法优化。

- 完播率 > 50% 是及格线；前 3 秒决定一切
- 80% 的创意精力应该花在钩子上
- 视频规格：9:16 竖屏、15-60 秒（30 秒最佳）、1080×1920、30fps

## 能力地图与路由表

根据用户问题定位，读取对应 references/ 模块（按需加载，不要一次全读）：

| 用户需求 | 读取模块 | 核心能力 |
|---|---|---|
| 内容策略、算法优化、涨粉、爆款方法论 | `content-strategy.md` | 钩子/结构/标签/发布时间/内容支柱/算法权重/CTA |
| 写脚本、钩子文案、口播稿、开头怎么写 | `hooks-and-scripts.md` | 5 类钩子模式、3 套脚本模板、逐秒结构 |
| 批量做视频、AI 生成视频、无人出镜、剪辑管线 | `video-production.md` | 7-Agent 工作流、混合素材管线、成本控制、防限流 |
| 开店、上架、listing、标题、详情页、物流、客服、合规 | `shop-operations.md` | 开店流程、9 图规范、标题 ≤80 字符、定价/促销/退货/合规 |
| 达人合作、分销、佣金、KOC、寄样、外联 | `affiliate-influencer.md` | 佣金阶梯、达人筛选、寄样流程、ROI 归因 |
| 直播、直播带货、GPM、直播间话术 | `live-selling.md` | 排品/脚本/憋单/互动/GPM 基准 |
| 投广告、ROAS、出价、放量、数据分析、复盘 | `ads-and-analytics.md` | 3 类购物广告、出价阶梯、KPI 基准、诊断路径 |
| 选品、什么好卖、趋势产品、竞品分析 | `product-research.md` | 爆款潜力 6 维评分、达人需求分析、季节性 |
| API 对接、订单/商品/库存查询、CLI、自动化运营 | `seller-api.md` | 官方端点清单、CLI 命令、鉴权、安全规则 |

## 典型工作流

**新品从 0 到 1 上线：**
1. `product-research.md` 选品与潜力评分 →
2. `shop-operations.md` 开店 + listing 优化 →
3. `hooks-and-scripts.md` 写前 5 条视频脚本 →
4. `content-strategy.md` 排内容日历（每周 3-5 条起步）→
5. `affiliate-influencer.md` 同步开达人分销 →
6. 有起色后 `ads-and-analytics.md` 放量 + 每周复盘 →
7. 稳定后 `video-production.md` 用 AI 管线扩产到日更

**店铺有流量但不转化：** 按 `ads-and-analytics.md` 诊断路径排查（钩子 → 详情页 → 价格 → 评价 → 物流），配合 `shop-operations.md` 修 listing。

## 使用原则

- **先诊断后开方**：用户带着问题时，先确认阶段（冷启动/增长/放量/稳定），再给对应模块的策略
- **数据说话**：所有建议给出可量化的 KPI 目标值（见 ads-and-analytics.md 基准表）
- **合规红线**：不碰限售商品、不刷单、不用未授权音乐做商业内容、广告内容遵守平台准则
- **诚实边界**：本技能提供方法论与框架；实时趋势、竞品价格、账号数据需要用户提供或联网查询，无法凭空预测
