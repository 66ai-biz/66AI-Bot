---
name: 66ai-seedance2-video
display_name: "66AI 生视频 · Seedance"
description: "66AI 平台文生视频与百秒动画直连技能，覆盖 生视频、做视频、AI视频、视频进度、生成一段视频、百秒动画 等请求。直连 66AI 平台 HTTP API（api2.66ai.biz，seedance2.5 引擎），不经过大模型对话。参数：1080P(280分)/4K(450分) · 10 秒 · 横屏/竖屏；失败自动退分。同时支持文生图。"
category: 创作
version: 1.0.0
author: 66AI
license: MIT
---

# 66AI 生视频 · Seedance

## 约定

1. 用户提出生视频、生图、百秒动画需求时，直接用本技能提供的 `client.mjs` 调用官方 HTTP API，不要另写协议代码。
2. 视频与动画是异步任务：提交后返回任务 ID，用户问「进度 / 好了没」时用对应 get 方法查询。
3. 完成后把媒体 URL 或本地保存路径告知用户。
4. 用户未配置 Key 时，先引导其在 cm.66ai.biz 登录或在 api2.66ai.biz 领取 Key（`sk-66ai-` 开头）。

## 提示词推荐格式

客户提生视频需求时，先按四段式整理并在对话中展示，确认后再提交：

- **风格**：如 电影感写实 / 国风水墨 / 3D 动画
- **画面场景**：主体 + 环境 + 光线
- **镜头运动**：推镜 / 航拍 / 慢动作 / 环绕
- **氛围**：情绪与色调

例如：「电影感写实 · 海边日落的咖啡馆露台，金色逆光 · 缓慢航拍推进 · 温暖治愈，浅景深」。

## 调用方式（Node 22+）

脚本位置：`resources/unified/seedance/client.mjs`（开发环境为 `unified/seedance/client.mjs`）。

```js
import { submitVideo, getVideo, waitTask, submitAnimation, submitImage, usage } from './client.mjs';

const opts = { apiKey: process.env.AI66_API_KEY };
const task = await submitVideo({ prompt: '海边日落航拍', orientation: '横屏', quality: '1080p', ...opts });
const result = await waitTask('video', task.id || task.task_id, opts);
// result.url 为成片地址
```

- `submitVideo` / `getVideo`：`POST /v1/videos`、`GET /v1/videos/:id`
- `submitAnimation` / `getAnimation`：`POST /v1/animations`、`GET /v1/animations/:id`（百秒动画）
- `submitImage` / `getImageStatus`：`POST /v1/images/generations`（或 `/v1/images/edits`）、`GET /v1/images/status?task_id=`
- `usage`：`GET /v1/usage`，查询五类积分余额

失败提示原样告知用户，并引导按四段式泛化角色称谓、避免真实人名与品牌词后重新提交。
