#!/bin/bash
# 66AI Image Studio for GIMP 3 - macOS one-line installer
# Usage:  curl -fsSL https://ps.66ai.biz/install-macos.sh | bash
# Requires: macOS + GIMP 3.x installed. Account from https://cm.66ai.biz/pay
# (c) 66AI - v1.2.0

set -u
BASE="https://ps.66ai.biz/macos-bundle"
FILES="freetour-ai.py freetour-ai-panel.py"

echo "============================================"
echo "  66AI Image Studio for GIMP 3 (macOS)"
echo "  一键安装 · 全能捆绑 ¥98/月 · 全软件通用"
echo "============================================"
echo ""

# ---- locate GIMP 3 user plug-ins dir ----
GIMP_BASE="$HOME/Library/Application Support/GIMP"
TARGET=""
for d in "$GIMP_BASE"/3.*; do
  if [ -d "$d" ]; then TARGET="$d/plug-ins"; break; fi
done
if [ -z "$TARGET" ]; then
  echo "❌ 未检测到 GIMP 3，请先安装 GIMP 3.x for macOS:"
  echo "   https://www.gimp.org/downloads/"
  echo "   安装完成后重新运行本命令。"
  exit 1
fi
echo "✓ GIMP 插件目录: $TARGET"
mkdir -p "$TARGET/66ai-ai-studio" 2>/dev/null
DEST="$TARGET/66ai-ai-studio"
if [ ! -w "$TARGET" ]; then
  echo "ℹ️  目录需要写入权限，使用 sudo 复制..."
  SUDO="sudo"
else
  SUDO=""
fi

# ---- download plugin files ----
OK=1
for f in $FILES; do
  echo "⬇ 下载 $f ..."
  if ! curl -fsSL --max-time 60 -o "/tmp/66ai-$f" "$BASE/$f"; then
    echo "❌ 下载失败: $BASE/$f （请检查网络后重试）"
    OK=0
    continue
  fi
  if [ -n "$SUDO" ]; then
    $SUDO cp "/tmp/66ai-$f" "$DEST/$f" || OK=0
  else
    cp "/tmp/66ai-$f" "$DEST/$f" || OK=0
  fi
  rm -f "/tmp/66ai-$f"
done
[ "$OK" = "1" ] || { echo "❌ 安装未完成，请重试"; exit 1; }

echo ""
echo "✅ 安装完成！"
echo ""
echo "下一步："
echo "  1. 重启 GIMP（完全退出再打开）"
echo "  2. 菜单栏找到  滤镜 → 66AI"
echo "  3. 首次使用需登录统一账号"
echo "     （还没有账号？到 https://cm.66ai.biz/pay 注册并开通全能捆绑）"
echo ""
echo "卸载：删除 $DEST 目录即可"
