# Open Computer Use 排障参考

> 上游项目：https://github.com/iFurySt/open-computer-use （MIT）。改编自官方 skill 文档。

## macOS 版本不达标

macOS 运行时要求 14.0+。先查版本再排权限：

```sh
sw_vers -productVersion
```

低于 14.0 时二进制起不来（`dyld`/最低版本报错），`doctor`、辅助功能授权、屏幕录制授权**都救不了**——升级 macOS 或改用 Windows/Linux 桌面。

## 首查三件套

```sh
open-computer-use -h
open-computer-use doctor
open-computer-use call list_apps
```

macOS 14+ 上 `doctor` 报告辅助功能与屏幕录制状态，缺失就引导用户批准引导界面。**Windows/Linux 跳过 doctor 权限引导**，能 `list_apps` 就绪。

## 应用找不到

`get_app_state` 找不到应用时：

1. `open-computer-use call list_apps` 拿准确名称。
2. 用返回的应用名或 bundle id。
3. 确认应用在运行且有可见、非最小化窗口。
4. macOS 重跑 `doctor`。

不要在目标应用不可用时悄悄换别的应用。

## 快照为空 / 缺失

常见原因：

- 应用没有可见窗口；窗口最小化/隐藏/在不可用桌面。
- macOS 屏幕录制权限缺失。
- Windows/Linux 命令跑在已登录桌面会话之外（SSH/CI/服务上下文启动成功也看不到顶层窗口）。
- Linux 截图被合成器或桌面 portal 拦截。

请用户把目标窗口带进可见状态。**Windows 特例**：主窗口隐藏/最小化/DWM-cloaked/离屏/过小时，`get_app_state` 会只返回无障碍树不带图——不要合成/放大/补边图片；树够用就用 `element_index` 动作，需要坐标就等下一次带可用图的状态。

## 文本被截断

默认 500 字符截断（`...` 结尾）。看到 `...` 不要断定页面没加载完，显式加大：

```sh
open-computer-use call get_app_state --args '{"app":"TextEdit","text_limit":1000}'
open-computer-use call get_app_state --args '{"app":"TextEdit","text_limit":"max"}'
```

`"max"` 只解除文本限制，不解除 1200 节点 / 64 层 / 截图 / 权限 / 会话保护。

## 长页面不完整

截图明显有更多内容而树返回很少 → 可能撞了默认 1200 节点 / 64 层预算，显式加大：

```sh
open-computer-use call get_app_state --args '{"app":"Google Chrome","max_tree_nodes":3000,"max_tree_depth":96}'
```

加大树预算不影响文本截断、截图限制、权限与会话要求。

## 元素动作失败

1. 重新 `get_app_state`。
2. 确认 `element_index` 还存在且指向目标元素。
3. 可设置文本/值的控件优先 `set_value`。
4. `perform_secondary_action` 只用于状态结果里暴露出来的动作。
5. 语义路由都不可用才用坐标 `click`/`scroll`/`drag`。

## 桌面会话问题

Windows UI Automation 与 Linux AT-SPI 需要活的用户桌面。SSH、CI、launch daemon、服务上下文里 CLI 能启动但拿不到 GUI 会话。让用户在已登录桌面会话里运行命令，或在会话里可见地启动目标应用。

## Linux 无障碍接口报错

报 `Accessible` 没有 `is_text` / `is_editable_text` 属性 → 升级到含 AT-SPI 接口检测修复的版本（现版检查 `Accessible.get_interfaces()` 含 `Text` 与 `EditableText`，兼容 Ubuntu 24.04 的 PyGObject）。

## 权限与安全红线

- 不绕过 macOS TCC 弹窗。
- 不开启全局指针回退，除非用户明确要求低层诊断行为。
- 用户未明确要求时不碰密码管理器或敏感应用。
- 提交、发送、删除、购买、审批等对外可见动作前先暂停询问。
