---
name: open-computer-use
display_name: 电脑操作助手
display_name_en: Open Computer Use
description: 通过 Open Computer Use（ocu）在本机 macOS / Windows / Linux 桌面上执行 Computer Use 自动化：列出应用、读取任意应用的无障碍树与截图、点击/滚动/拖拽/输入/按键/设值。当用户要求"操作我的电脑"、"帮我在 XX 软件里点/填/发"、"看看 XX 应用当前界面"、"自动操作桌面软件"、"GUI 自动化"或需要像人一样操作本机 GUI 时使用本技能。也用于安装、验证、排障与配置 ocu CLI / MCP。
description_zh: 在本机 Windows / macOS / Linux 桌面上执行 AI Computer Use 自动化：列出应用、读取任意软件的界面树与截图、点击/滚动/拖拽/输入/按键/设值，像人一样操作本机 GUI 软件（如自动填表、自动发消息、批量处理桌面任务），基于开源项目 open-computer-use。
description_en: Perform AI Computer Use automation on the local Windows/macOS/Linux desktop via the open-source ocu CLI: list apps, read any app's accessibility tree and screenshot, click/scroll/drag/type/press keys/set values to operate desktop GUI software like a human.
category: 开发工具
version: 1.0.0
author: 66AI
license: MIT
agent_created: true
---

# Open Computer Use（ocu）

## 概述

Open Computer Use 是开源的 Computer Use 服务（上游：https://github.com/iFurySt/open-computer-use ，MIT 协议），把桌面 GUI 自动化封装为本地 CLI + stdio MCP。跨平台统一工具面共 9 个核心工具：

`list_apps`、`get_app_state`、`click`、`perform_secondary_action`、`scroll`、`drag`、`type_text`、`press_key`、`set_value`

- **macOS**（需 14.0+）额外提供 `select_text` 与 `query`，并要求授权辅助功能（Accessibility）与屏幕录制（Screen Recording）权限。
- **Windows**（本机环境）使用 UI Automation + Win32 消息回退，无需特殊授权，但必须在**已登录的桌面会话**内运行（SSH/服务上下文看不到顶层窗口）。
- **Linux** 基于 AT-SPI2，需要图形会话。

## 安装与就绪速查

1. 安装（需 Node.js 18+）：`npm install -g open-computer-use`，或免安装直接 `npx open-computer-use <子命令>`。
2. 验证：`ocu -h` 有帮助输出；`ocu call list_apps` 能列出当前应用即就绪。
3. Windows 必须在已登录的桌面会话内运行（服务/SSH 上下文看不到窗口）；macOS 14+ 先跑 `ocu doctor` 完成辅助功能与屏幕录制授权。
4. 可选 MCP 接入：把 `{"open-computer-use": {"command": "ocu", "args": ["mcp"]}}` 合并进所用 Agent 平台的 MCP 配置即可暴露 9 个工具；日常任务优先用 CLI。

详细安装/更新步骤见 [references/installation.md](references/installation.md)。
详细安装/更新步骤见 [references/installation.md](references/installation.md)。

## 核心工作流

1. `ocu call list_apps` — 先看有哪些应用可操作。
2. `ocu call get_app_state --args '{"app":"应用名"}'` — 取当前 UI 状态（无障碍树 + 截图），默认文本截断 500 字符。
3. 需要读长文本（聊天记录/邮件/文档）时加大限制：`"text_limit":1000` 或 `"max"`；长页面树不完整时用 `"max_tree_nodes":3000,"max_tree_depth":96`。
4. **优先用 `element_index` 定位元素**执行 `click` / `type_text` / `set_value` / `press_key`——索引来自最近一次 `get_app_state`，不要跨会话猜索引。
5. 界面变化（导航/弹窗/刷新）或动作失败后，**重新 `get_app_state` 再操作**。
6. 多步连续动作合并进一个进程复用元素映射：
   ```sh
   ocu call --calls '[
     {"tool":"get_app_state","args":{"app":"记事本"}},
     {"tool":"type_text","args":{"app":"记事本","text":"Hello"}},
     {"tool":"press_key","args":{"app":"记事本","key":"Return"}}
   ]'
   ```
7. 失败排查读 [references/troubleshooting.md](references/troubleshooting.md)；工具参数细节、click_method/key_method 选择、平台差异读 [references/usage.md](references/usage.md)。

## 常用命令

```sh
ocu -h                                  # 帮助
ocu capabilities --json                 # 查看当前平台能力
ocu call list_apps                      # 列出可见应用
ocu call get_app_state --args '{"app":"Google Chrome"}'
ocu call click --args '{"app":"Google Chrome","element_index":"12"}'
ocu call type_text --args '{"app":"记事本","text":"你好"}'
ocu call set_value --args '{"app":"记事本","element_index":"1","value":"草稿"}'
ocu doctor                              # macOS 权限体检（Windows/Linux 可跳过）
```

## 操作红线（必须遵守）

- 目标桌面是用户的**真实会话**：未经用户明确要求，不查看密码管理器、无关私人内容或敏感应用。
- 对外可见的操作（发送、删除、购买、审批、上传、提交表单）**先询问再执行**。
- Windows 下确认命令运行在已登录桌面会话内，否则 GUI 自动化会静默失败。
- 优先语义动作与 `set_value`；坐标 `click`/`scroll`/`drag` 仅在元素树没有更安全目标时使用。
- `OPEN_COMPUTER_USE_ALLOW_GLOBAL_POINTER_FALLBACKS=1` 会移动真实指针/改变前台焦点，仅在用户明确要求 `global` 模式时启用。

## 资源

- [references/installation.md](references/installation.md)：CLI 安装/更新、MCP 配置、macOS 权限引导。
- [references/usage.md](references/usage.md)：MCP/CLI 完整用法、文本与树预算、click/key 方法选择、平台注意事项。
- [references/troubleshooting.md](references/troubleshooting.md)：应用找不到、快照为空、元素动作失败、桌面会话问题。
