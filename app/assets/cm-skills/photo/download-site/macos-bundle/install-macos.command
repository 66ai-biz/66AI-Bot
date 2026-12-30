#!/bin/bash
# 66AI 图像工作室 for GIMP 3 — macOS 安装器 v1.2.0
# 用法: 双击 install-macos.command (或终端执行 bash install-macos.command)
# 仅限已开通「全能捆绑 ¥98/月 · 全软件通用」的 66AI 统一账号使用
# 账号注册/开通: https://cm.66ai.biz/pay

AUTH_API="https://cm.66ai.biz/api/gimp/login"
PAY_URL="https://cm.66ai.biz/pay"
DIR="$(cd "$(dirname "$0")" && pwd)"

echo "============================================"
echo "  66AI 图像工作室 for GIMP 3 (macOS 安装器)"
echo "  统一账号登录 · 全能捆绑 ¥98/月 · 全软件通用"
echo "============================================"
echo ""

# ---- 找 GIMP 3 用户插件目录 ----
GIMP_BASE="$HOME/Library/Application Support/GIMP"
TARGET=""
for d in "$GIMP_BASE"/3.*; do
  if [ -d "$d" ]; then TARGET="$d/plug-ins"; break; fi
done
if [ -z "$TARGET" ]; then
  echo "❌ 未检测到 GIMP 3 (需要先安装 GIMP 3.x for macOS: https://www.gimp.org/downloads/)"
  echo "   安装 GIMP 后重新运行本脚本。"
  read -p "按回车键退出..." _
  exit 1
fi
echo "✓ 检测到 GIMP 插件目录: $TARGET"
echo ""

# ---- 登录校验 ----
while true; do
  read -p "统一账号: " USERNAME
  read -s -p "密码: " PASSWORD
  echo ""
  if [ -z "$USERNAME" ] || [ -z "$PASSWORD" ]; then
    echo "❌ 请输入账号和密码"; continue
  fi
  RESP=$(curl -s --max-time 15 -X POST "$AUTH_API" \
    -H "Content-Type: application/json" \
    -d "{\"username\":\"$USERNAME\",\"password\":\"$PASSWORD\",\"hostname\":\"$(hostname -s)\",\"device_id\":\"macos-setup\"}")
  case "$RESP" in
    *'"ok":true'*'"sub_active":true'*)
      echo "✓ 登录成功, 套餐有效"; break ;;
    *'"ok":true'*)
      echo "❌ 该账号未开通「全能捆绑 ¥98/月 · 全软件通用」"
      echo "   请到充值中心开通: $PAY_URL"
      open "$PAY_URL" 2>/dev/null
      read -p "开通后按回车重新登录, 或 Ctrl+C 退出..." _
      continue ;;
    *'"error"'*)
      echo "❌ 登录失败: $(echo "$RESP" | sed -E 's/.*"error":"([^"]*)".*/\1/')"
      echo "   还没有账号? 到 $PAY_URL 注册并开通" ;;
    "")
      echo "❌ 网络错误, 无法连接 cm.66ai.biz, 请检查网络" ;;
    *)
      echo "❌ 登录失败, 请重试" ;;
  esac
done
echo ""

# ---- 复制插件 ----
DEST="$TARGET/freetour-ai"
mkdir -p "$DEST"
for f in freetour-ai.py freetour-ai-panel.py; do
  if [ -f "$DIR/$f" ]; then
    cp "$DIR/$f" "$DEST/" && echo "✓ 已安装 $f"
  else
    echo "❌ 安装包缺少 $f"
  fi
done

# ---- 写账号配置 (插件运行时校验用) ----
CONF="$GIMP_BASE/$(basename "$(dirname "$TARGET")")/freetour-ai.conf"
{
  if [ -f "$CONF" ]; then
    # 去掉旧 [account] 段
    awk 'tolower($0)=="[account]"{skip=1;next} skip&&/^\[/{skip=0} !skip' "$CONF"
  fi
  echo "[account]"
  echo "username=$USERNAME"
  echo "password=$PASSWORD"
} > "$CONF.tmp" && mv "$CONF.tmp" "$CONF"
echo "✓ 账号已保存到 $CONF"

echo ""
echo "🎉 安装完成! 请完全退出并重新打开 GIMP,"
echo "   在菜单「滤镜 → 66AI」中使用 (AI 对话助手/AI 生成图像/AI 局部重绘)。"
echo ""
read -p "按回车键退出..." _
