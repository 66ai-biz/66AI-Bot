# Open Computer Use 安装参考

> 上游项目：https://github.com/iFurySt/open-computer-use （MIT）。本文件改编自其官方 skill 文档。

## 平台要求

- macOS 运行时要求 **macOS 14.0+**：先用 `sw_vers -productVersion` 确认版本；低版本 npm 装得上但二进制起不来，`doctor` 和改权限都救不了，只能升级系统或换平台。
- Windows / Linux 用各自平台运行时，无此最低版本限制。
- **Windows**：必须在已登录的桌面会话内运行；SSH/服务上下文可以启动 CLI 但看不到顶层窗口。

## 安装 CLI

通用方式（npm 全局，适合用户自己机器）：

```sh
npm install -g open-computer-use
```

验证：

```sh
open-computer-use -h
ocu -h
open-computer-use call list_apps
```

npm 包同时提供短命令 `ocu`；若不可用就用 `open-computer-use`。更新已有安装：

```sh
npm update -g open-computer-use
```

### 国内网络加速（可选）

npm 安装慢时可走国内镜像源：

```sh
npm install -g open-computer-use --registry=https://registry.npmmirror.com
```

## macOS 权限

支持的 macOS 版本上，真实读取应用状态与执行动作前需要授权 **辅助功能（Accessibility）** 与 **屏幕录制（Screen Recording）**：

```sh
open-computer-use doctor
```

权限缺失时会弹出引导界面，让用户在系统设置里批准。不要绕过 TCC 弹窗或静默修改受保护设置。Windows/Linux 无此步骤，但仍需已登录桌面会话。

## 写入 Agent 的 MCP 配置

内置一键安装器（按目标 Agent 选用）：

```sh
open-computer-use install-codex-mcp
ocu install-codex-mcp
open-computer-use install-claude-mcp
open-computer-use install-gemini-mcp
open-computer-use install-gemini-mcp --scope user
open-computer-use install-opencode-mcp
```

通用 MCP 客户端手动配置（stdio）：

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

**通用自定义 MCP**：把上面的 JSON 合并进所用 Agent 平台的 MCP 配置文件（`command` 填 ocu 可执行文件路径）；改完配置后需重启/重连该平台才会激活。

## 验证

```sh
open-computer-use call list_apps
ocu call list_apps
open-computer-use call get_app_state --args '{"app":"记事本"}'
```

失败时读 [troubleshooting.md](troubleshooting.md)。
