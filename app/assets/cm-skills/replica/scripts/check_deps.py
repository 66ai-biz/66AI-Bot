#!/usr/bin/env python3
"""Check runtime dependencies for the video-replica-studio skill.

Verifies ffmpeg, ffprobe, Pillow, and (optionally) Playwright availability.
Exits non-zero when a required dependency is missing so an agent can stop and
install it before running the pipeline.

Usage:
    python check_deps.py [--json]

Exit codes:
    0 all required dependencies present
    1 one or more required dependencies missing
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys


def tool_version(name: str, args: list[str]) -> str | None:
    if shutil.which(name) is None:
        return None
    try:
        result = subprocess.run([name, *args], text=True, capture_output=True)
        return (result.stdout or result.stderr).strip().splitlines()[0]
    except Exception:
        return None


def python_module_version(name: str) -> str | None:
    try:
        module = __import__(name)
        return getattr(module, "__version__", "installed")
    except ModuleNotFoundError:
        return None


def main() -> int:
    parser = argparse.ArgumentParser(description="Check skill dependencies.")
    parser.add_argument("--json", action="store_true", help="Emit JSON instead of text")
    args = parser.parse_args()

    checks = {
        "ffmpeg": {"required": True, "version": tool_version("ffmpeg", ["-version"])},
        "ffprobe": {"required": True, "version": tool_version("ffprobe", ["-version"])},
        "pillow": {"required": True, "version": python_module_version("PIL")},
        "playwright": {"required": False, "version": python_module_version("playwright")},
    }

    # Playwright is needed only by verify_timeline_playback.cjs (Node side)
    node_playwright = shutil.which("node") is not None
    checks["node"] = {"required": False, "version": tool_version("node", ["--version"])}
    checks["node_playwright_hint"] = {
        "required": False,
        "version": (
            "installed" if node_playwright else None
        ),
    }

    missing = [name for name, info in checks.items() if info["required"] and not info["version"]]

    if args.json:
        print(json.dumps({"ok": not missing, "missing": missing, "checks": checks}, indent=2))
    else:
        for name, info in checks.items():
            status = info["version"] or "MISSING"
            flag = "REQUIRED" if info["required"] else "optional"
            print(f"{name:<20} [{flag}] {status}")
        if missing:
            print(f"\nMissing required: {', '.join(missing)}")
            print("Install hints:")
            print("  ffmpeg/ffprobe : winget install ffmpeg   (or download a static build and add to PATH)")
            print("  Pillow         : pip install pillow")
            print("  Playwright     : npm install playwright && npx playwright install chromium")

    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
