# Open Computer Use 用法参考

> 上游项目：https://github.com/iFurySt/open-computer-use （MIT）。改编自官方 skill 文档。

## MCP 服务

stdio MCP 配置（TOML 形态，Codex/Gemini 等）：

```toml
[mcp_servers.open_computer_use]
command = "open-computer-use"
args = ["mcp"]
```

JSON 形态（Claude / 各类 Agent 等）：

```json
{
  "mcpServers": {
    "open-computer-use": {
      "command": "open-computer-use",
      "args": ["mcp"]
    }
  }
}
```

MCP 暴露的工具：

```text
list_apps
get_app_state
click
perform_secondary_action
scroll
drag
type_text
press_key
set_value
select_text   (仅 macOS)
```

macOS 另有 `query` 做定向无障碍查找。九个核心工具是跨平台兼容面。npm CLI 还提供代码优先通道（无需 MCP 宿主）：

```sh
ocu capabilities
ocu js 'var apps = await cua.listApps({ emit: false }); nodeRepl.write(apps)'
ocu js --file ./automation.mjs
ocu repl
```

`ocu js` 每次一个短命会话；`ocu repl` 保持会话与顶层绑定直到 `.exit`/Ctrl-D；`.reset` 丢弃 JS 绑定。显式输出用 `nodeRepl.write(value)`。用 `ocu capabilities --json` 查看组件可用性，不要靠猜。

## 直接 CLI 调用

单次检查用 `call`：

```sh
open-computer-use call list_apps
open-computer-use call get_app_state --args '{"app":"TextEdit"}'
open-computer-use call set_value --args '{"app":"TextEdit","element_index":"1","value":"Draft"}'
```

短序列合并进一个进程（复用元素索引映射）：

```sh
open-computer-use call --calls '[
  {"tool":"get_app_state","args":{"app":"TextEdit"}},
  {"tool":"click","args":{"app":"TextEdit","element_index":"1"}},
  {"tool":"type_text","args":{"app":"TextEdit","text":"Hello"}}
]'
```

序列太大时用文件：

```sh
open-computer-use call --calls-file examples/textedit-overlay-seq.json --sleep 0.5
```

## 文本截断

快照文本默认截断 500 字符（以 `...` 结尾）。任务依赖长文本（聊天记录/邮件正文/文档）时显式加大：

```sh
open-computer-use call get_app_state --args '{"app":"TextEdit","text_limit":1000}'
open-computer-use call get_app_state --args '{"app":"TextEdit","text_limit":"max"}'
```

`text_limit` 三平台通用；`"max"` 只解除文本限制，不解除节点数/深度/截图/权限/会话保护。动作工具返回的刷新状态同样默认 500 字符。

## 树预算

无障碍树默认 1200 节点 / 64 层。长页面、长列表、表格、Web 应用显示不全时显式加大：

```sh
open-computer-use call get_app_state --args '{"app":"Google Chrome","max_tree_nodes":3000,"max_tree_depth":96}'
```

只影响显式 `get_app_state` / `snapshot`；动作工具返回的刷新状态仍用默认预算。

## 选择目标

- 优先用 `list_apps` 返回的应用名或 bundle id。
- 元素动作前**立即** `get_app_state`；导航/弹窗/刷新/失败后重新获取。
- 树里没有目标元素时才用坐标动作。
- macOS 可用 `app.query` 按文本/角色定位控件（不渲染树、不截图）；query 索引在同会话存活 120 秒，用持久 MCP 或 `ocu repl` 保持；动作会重新校验，失败就重新 query。

## 选择点击方式（click_method，可选）

省略 = `auto`（语义优先）。显式指定绝不回退：

- `accessibility`：仅元素无障碍动作，需要 `element_index`。
- `app_post`：绕过无障碍，直接向目标窗口投递鼠标事件，不移动系统指针（macOS/Windows）。适合必须命中的空白区/覆盖层点击：
  ```sh
  open-computer-use call click --args '{"app":"Google Chrome","x":875,"y":375,"click_method":"app_post"}'
  ```
- `sky_click`：macOS 专用 SkyLight 后台窗口路径（被遮挡的 Chromium 窗口等），不支持时直接报错不回退。
- `global`：走桌面全局指针，**会移动真实指针/改变前台焦点**，需要 `OPEN_COMPUTER_USE_ALLOW_GLOBAL_POINTER_FALLBACKS=1`。

Windows 不支持 `sky_click`；Linux 不支持 `app_post`/`sky_click`。显式方式失败不回退 `auto`。

## 选择键盘方式（key_method，可选）

- `sky_key`：macOS 后台键盘路径，适合被遮挡/异 Space 的 Chromium/Electron 窗口；先 click 或 AX 聚焦输入框。
- `global`：仅 Windows `press_key`，需要安全开关，发送物理按键到已验证的前台目标；`type_text` 不适用。

## 拖拽

`drag` 无 method 参数，由全局指针开关决定路径：默认投递到目标进程（不移动真实指针，但**无法驱动窗口服务器拖拽会话**——窗口移动、拖选文本、Finder 拖放会无效果但有返回）；开 `OPEN_COMPUTER_USE_ALLOW_GLOBAL_POINTER_FALLBACKS=1` 后走全局指针（会动真实指针）。每个 drag 结果都会标注 `Drag delivered via app_post` 或 `global pointer path`。默认路径下改用命令行复制文件、`set_value` 代替拖选、用窗口控件代替拖标题栏。

## 选择性观察（opt-in）

`get_app_state` 支持 `include_ax` / `include_screenshot`（默认都 true，至少留一个 true）：

```js
var editor = await cua.getApp("gedit", { initialState: false });
await editor.getScreenshot({ includeAX: false }); // 只截图，不走无障碍树
await editor.click([100, 100]);                   // 窗口相对坐标
```

只截图会让该应用此前的元素索引与缓存失效，结果里会明确提示；坐标动作用新观察的窗口边界，元素动作需要重新 AX 观察。

## 平台注意

- **macOS**：Accessibility + ScreenCaptureKit + app_posted 事件；默认不移动用户真实指针。软件光标跟随目标窗口移动；私有 SkyLight 符号非稳定 API，系统升级后需重新验证 `sky_click`。
- **Windows**：UI Automation + Win32 消息回退；必须在已登录桌面会话内。`get_app_state` 在主窗口隐藏/最小化/DWM-cloaked/过小时可能只返回树不返回图——不要伪造/放大图片，树够用就做元素动作，需要坐标就再取一次带图状态。
- **Linux**：AT-SPI2 + 图形会话；Wayland 截图与坐标输入依赖合成器，尽力而为。

## 截图持久配置

`ocu config` 查看生效值；`ocu config set image.format jpg`、`ocu config set image.maxLongEdgePixels 1024` 持久化（macOS 截图偏好）；`ocu config reset KEY` 清除。Windows/Linux 截图行为不变。

## 安全

发送消息、提交表单、删除文件、购买、审批、上传、碰密码管理器等影响外部系统或敏感状态的动作——**先暂停询问用户**。
