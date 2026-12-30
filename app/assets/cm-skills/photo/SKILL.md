---
name: photo
display_name: "GIMP 图像工作室"
description: "66AI 图像工作室 for GIMP 3.x：把 AI 生图与选区局部重绘接入 GIMP 3，生成结果直接作为新图层进入工作区；包含插件安装、API Key 配置与故障排查说明。"
---

# 66AI 图像工作室 for GIMP 3.x

把 [api2.66ai.biz](https://api2.66ai.biz) 的 AI 生图能力接入 GIMP 3（开源版 Photoshop），生成的图像直接作为图层进入你的工作区。

## 功能

| 菜单入口 | 说明 | 对接接口 |
|---|---|---|
| 滤镜 → 66AI → **AI 生成图像...** | 输入提示词，文生图，结果作为新图层插入画布（可选画质/尺寸/格式/张数） | `POST /v1/images/generations` |
| 滤镜 → 66AI → **AI 局部重绘(选区)...** | 框选画面区域 → 输入提示词 → AI 重绘选区并贴回原位；无选区时整图作为参考图做图生图 | `POST /v1/images/edits` |

## 安装

1. 找到你的 GIMP 3 用户插件目录（Windows 默认）：

   ```
   %APPDATA%\GIMP\3.0\plug-ins\
   ```

   > 版本目录号可能与 GIMP 版本对应（如 `3.1`、`3.3`）。不确定就打开 GIMP 的
   > 「编辑 → 首选项 → 文件夹 → 插件」，或用 GIMP 自带的 Python 控制台执行 `Gimp.directory()` 查看。

2. 新建子文件夹 `freetour-ai`，把 `freetour-ai.py` 复制进去：

   ```
   %APPDATA%\GIMP\3.0\plug-ins\freetour-ai\freetour-ai.py
   ```

3. 重启 GIMP（或在「滤镜 → 脚本 → 刷新脚本」后重开插件菜单）。

无需编译，不改动 GIMP 安装文件。Linux 路径为 `~/.config/GIMP/3.0/plug-ins/`，macOS 为 `~/Library/Application Support/GIMP/3.0/plug-ins/`。

## API Key

1. 到 <https://api2.66ai.biz/register> 注册并领取 API Key
2. 首次使用任一功能时，在对话框 **API Key** 一栏粘贴，确认后自动保存到
   `<GIMP用户目录>/freetour-ai.conf`，之后不用再填
3. 想更换 Key：清空输入框填新的即可覆盖

## 使用建议

- **文生图**：画质档位价格 = low ¥0.03 / medium ¥0.05 / high ¥0.08 / xhigh ¥0.12 每张；失败不扣积分
- **局部重绘**：先在画布上框选要修改的区域，提示词写"这块要变成什么"；勾选"贴回时适配选区大小"结果会自动缩放对齐选区
- 生成大图（xhigh / 大尺寸）通常需要 30~90 秒，插件等待期间 GIMP 主界面不会卡死
- 生成结果始终是**新图层**，原始图层不受影响，可随时隐藏对比、加蒙版精修

## 故障排查

| 现象 | 处理 |
|---|---|
| 提示网络请求失败 | 检查代理/防火墙；在公司代理环境下给 GIMP 设置 `HTTPS_PROXY` 环境变量；或在 `freetour-ai.conf` 的 `[api]` 段加 `insecure=1` 跳过 SSL 校验（仅调试用） |
| 提示 HTTP 401 | Key 无效或余额不足，去控制台检查 |
| 提示 HTTP 4xx 带信息 | 看信息内容，常见是参数/审核不通过（上游自带内容审核 moderation） |
| 菜单里没有 66AI | 确认 GIMP 是 3.x（2.10 不兼容本插件）；确认 `.py` 文件在 `plug-ins` 下的目录里且重启过 GIMP |

`freetour-ai.conf` 手动配置示例（一般不需要）：

```ini
[api]
api_key=sk-xxxx
base_url=https://api2.66ai.biz
model=chatgpt-image2.5
timeout=300
```

## 路线图

- [x] V1：文生图 + 选区局部重绘（当前版本）
- [ ] V2：生成历史面板、蒙版笔刷细修、参考图多选
- [ ] V3：源码级内置（改 GIMP 源码 `plug-ins/python/` 并重新编译，发布定制发行版）

## 许可

GNU GPL v3 或更高版本。
