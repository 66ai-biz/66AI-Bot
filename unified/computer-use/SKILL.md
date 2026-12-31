---
name: open-computer-use
display_name: 电脑操作助手
display_name_en: Open Computer Use
description: 通过 Open Computer Use（ocu）在本机 Windows / macOS / Linux 桌面执行 Computer Use 自动化：列出应用、读取无障碍树与截图、点击/滚动/拖拽/输入/按键/设值。当用户要求「操作我的电脑」「帮我在 XX 软件里点/填/发」「自动操作桌面软件」「GUI 自动化」时使用本技能。
category: 开发工具
version: 1.0.0
author: 66AI
license: MIT
---

# Open Computer Use（ocu）

## 概述

基于开源项目 open-computer-use（MIT），把桌面 GUI 自动化封装为 9 个统一工具：`list_apps`、`get_app_state`、`click`、`perform_secondary_action`、`scroll`、`drag`、`type_text`、`press_key`、`set_value`。

- Windows：UI Automation + Win32 回退，无需额外授权，但必须在已登录桌面会话内运行。
- macOS 14+：需授权辅助功能与屏幕录制。
- Linux：基于 AT-SPI2，需要图形会话。
- 手机端：无法直接操控 PC 桌面，改为远程/云电脑入口。

## 就绪检查

安装：`npm install -g open-computer-use`，或用 `OCU_BIN` 指向 `ocu.cmd`。验证：`ocu call list_apps` 能列出应用即就绪。

## 调用方式（Node 22+）

脚本位置：`resources/unified/computer-use/client.mjs`（开发环境 `unified/computer-use/client.mjs`）。

```js
import { listApps, getAppState, click, typeText, pressKey, batch } from './client.mjs';
const apps = await listApps();
const state = await getAppState({ app: '记事本' });
await batch([
  { tool: 'type_text', args: { app: '记事本', text: 'Hello' } },
  { tool: 'press_key', args: { app: '记事本', key: 'Return' } },
]);
```

优先用 `get_app_state` 返回的 `element_index` 定位元素；界面变化或动作失败后重新 `get_app_state` 再操作，不要跨会话猜索引。
