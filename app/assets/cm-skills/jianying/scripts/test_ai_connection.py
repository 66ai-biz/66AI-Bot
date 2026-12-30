# -*- coding: utf-8 -*-
"""
test_ai_connection.py - api.freetour.fun 接入一键自检

用法:
    python test_ai_connection.py            # 完整自检 (文本对话 + 模型列表)
    python test_ai_connection.py --vision 图片.jpg   # 额外测试视觉模型
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from api_client import FreeTourClient, get_config  # noqa: E402


def main():
    cfg = get_config()
    print("=" * 50)
    print("AI 接入自检 (OpenAI 兼容 -> api.freetour.fun)")
    print("=" * 50)

    key = cfg.get("FREETOUR_API_KEY", "")
    if not key:
        print("\n[FAIL] 未配置 API Key!")
        print("  方法1: 设置环境变量  set FREETOUR_API_KEY=你的密钥")
        print("  方法2: 编辑 scripts\\.env, 填入 FREETOUR_API_KEY=你的密钥")
        sys.exit(1)
    if not key.isascii() or not key.isprintable():
        print("\n[FAIL] API Key 含中文/非法字符!")
        print("  请编辑 scripts\\.env, 把 FREETOUR_API_KEY= 后面换成 api.freetour.fun")
        print("  后台生成的纯英文数字密钥 (不要保留中文占位符)。")
        sys.exit(1)

    print(f"\n[配置] BASE_URL  = {cfg['FREETOUR_BASE_URL']}")
    print(f"[配置] 文本模型  = {cfg['FREETOUR_TEXT_MODEL']}")
    print(f"[配置] 视觉模型  = {cfg['FREETOUR_VISION_MODEL']}")

    client = FreeTourClient()

    # 1. 模型列表
    print("\n[1/3] 获取模型列表 ...")
    try:
        models = client.list_models()
        print(f"  OK, {len(models)} 个模型: {', '.join(models[:10])}")
    except Exception as e:
        print(f"  FAIL: {e}")
        sys.exit(1)

    # 2. 文本对话
    print("\n[2/3] 文本对话测试 ...")
    try:
        out = client.chat("请只回复两个字: 正常", model=cfg["FREETOUR_TEXT_MODEL"])
        print(f"  模型回复: {out.strip()[:50]}")
    except Exception as e:
        print(f"  FAIL: {e}")
        sys.exit(1)

    # 3. 视觉测试 (可选)
    vision_file = None
    if "--vision" in sys.argv:
        idx = sys.argv.index("--vision")
        if idx + 1 < len(sys.argv):
            vision_file = sys.argv[idx + 1]
    if vision_file:
        print(f"\n[3/3] 视觉模型测试 ({vision_file}) ...")
        try:
            out = client.chat("用一句话描述这张图/这段视频",
                              model=cfg["FREETOUR_VISION_MODEL"],
                              file_paths=[vision_file])
            print(f"  模型回复: {out.strip()[:80]}")
        except Exception as e:
            print(f"  FAIL: {e}")
            sys.exit(1)
    else:
        print("\n[3/3] 视觉模型测试: 跳过 (可用 --vision 图片路径 启用)")

    print("\n" + "=" * 50)
    print("全部通过! AI 已接入, 可以开始自动剪辑了。")
    print("=" * 50)


if __name__ == "__main__":
    main()
