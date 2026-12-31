---
name: 66ai-chat
display_name: 66AI Chat 对话与账号
description: 66AI Chat 统一对话与账号能力：基于 cm.66ai.biz 官方账号登录、官方模型列表下发、AI 连续对话、好友与动态社区。当用户需要登录 66AI 账号、使用 Chat 对话、查看官方模型或套餐余额时使用本技能。
category: 沟通
version: 1.0.0
author: 66AI
license: MIT
---

# 66AI Chat 统一能力

## 组成

- `public/`：中英双语 Web 前端（AI 对话、好友、动态、管理），桌面 Electron 与手机 APK 共用同一套。
- `server.js`：Node HTTP 服务，默认监听 `127.0.0.1:3000`（`PORT` / `HOST` 可配），提供 `/api/config`、`/api/auth/cm/login`、`/api/ai/chat`、`/api/models` 等开放接口。
- `cm66ai.js`：cm.66ai.biz 官方账号与 api2.66ai.biz 模型接入模块，不含私有协议。

## 启动

```sh
node unified/66ai-chat/server.js
```

可选环境变量：`PORT`、`HOST`、`CM_BASE`（默认 https://cm.66ai.biz）、`AI_BASE`（默认 https://api2.66ai.biz）、`AI_KEY`（访客试用兜底 Key，不设则不启用）。

## 手机端说明

APK 内嵌同一套 Web 前端；通过应用内「服务器地址」连接云端部署的 `server.js`，默认优先使用云端服务地址，本地地址作为局域网调试选项。
