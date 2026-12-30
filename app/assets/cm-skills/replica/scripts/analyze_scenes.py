#!/usr/bin/env python3
"""Split a reference video into storyboard shots and extract shot thumbnails.

Uses ffmpeg scene-cut detection to find shot boundaries, then extracts the
first frame of every shot as a storyboard image. The shot list (with seconds
and frame numbers) feeds the disassembly report; thumbnails feed the manual
confirmation step.

Requires ffmpeg/ffprobe on PATH.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path


def run(cmd: list[str]) -> str:
    result = subprocess.run(cmd, check=True, text=True, capture_output=True)
    return result.stdout.strip()


def detect_cuts(video: Path, threshold: float, fps: float | None) -> tuple[list[float], str]:
    """Return scene-cut timestamps using the select or scdet filter."""
    if fps and fps > 0:
        # showinfo prints each passing frame's pts_time to stderr
        select = f"select='gt(scene,{threshold:.3f})',showinfo"
        cmd = [
            "ffmpeg", "-hide_banner", "-nostats", "-i", str(video),
            "-vf", select, "-an", "-f", "null", "-",
        ]
        proc = subprocess.run(cmd, text=True, capture_output=True)
        stamps = sorted(
            {float(m.group(1)) for m in re.finditer(r"pts_time:([0-9.]+)", proc.stderr)}
        )
        return stamps, "select=scene"

    # scdet path: metadata=mode=print emits lavfi.scd.* lines
    cmd = [
        "ffmpeg", "-hide_banner", "-nostats", "-i", str(video),
        "-vf", f"scdet=threshold={int(threshold * 100)},metadata=mode=print",
        "-an", "-f", "null", "-",
    ]
    proc = subprocess.run(cmd, text=True, capture_output=True)
    stamps = []
    for line in proc.stderr.splitlines():
        m = re.search(r"lavfi\.scd\.pts_time:([0-9.]+)", line)
        score = re.search(r"lavfi\.scd\.score:([0-9.]+)", line)
        if m and score and float(score.group(1)) >= threshold:
            stamps.append(float(m.group(1)))
    return sorted(set(stamps)), "scdet"


def frame_at(seconds: float, fps: float) -> int:
    return int(round(seconds * fps))


def main() -> None:
    parser = argparse.ArgumentParser(description="Detect shots and build a storyboard.")
    parser.add_argument("video", type=Path)
    parser.add_argument("--out", type=Path, required=True, help="Output directory for storyboard frames")
    parser.add_argument("--threshold", type=float, default=0.3, help="Scene-cut sensitivity, 0.2-0.4 typical (default 0.3)")
    parser.add_argument("--fps", type=float, default=None, help="Override fps (else read from probe)")
    parser.add_argument("--min-shot", type=float, default=0.4, help="Merge cuts closer than this many seconds")
    parser.add_argument("--probe", type=Path, default=None, help="Reuse a probe_video.py JSON report")
    parser.add_argument("--report", type=Path, default=None, help="Write shot-list JSON here (default <out>/shot-list.json)")
    args = parser.parse_args()

    if not args.video.exists():
        raise SystemExit(f"Video not found: {args.video}")

    fps = args.fps
    duration = None
    if args.probe and args.probe.exists():
        data = json.loads(args.probe.read_text(encoding="utf-8"))
        v = (data.get("probe") or {}).get("video") or {}
        fps = fps or v.get("fps")
        duration = v.get("duration")
    if fps is None:
        out = run([
            "ffprobe", "-v", "error", "-select_streams", "v:0",
            "-show_entries", "stream=avg_frame_rate:format=duration",
            "-of", "json", str(args.video),
        ])
        info = json.loads(out)
        stream = (info.get("streams") or [{}])[0]
        rate = stream.get("avg_frame_rate", "0/0")
        num, _, den = rate.partition("/")
        fps = float(num) / float(den or 1) if float(den or 0) else 30.0
        duration = float(info.get("format", {}).get("duration", 0)) or None

    cuts, method = detect_cuts(args.video, args.threshold, fps)

    # merge cuts that land inside the minimum shot length
    merged: list[float] = []
    for t in cuts:
        if not merged or t - merged[-1] >= args.min_shot:
            merged.append(t)

    boundaries = [0.0] + merged + ([duration] if duration else [])
    shots = []
    for i in range(len(boundaries) - 1):
        start, end = boundaries[i], boundaries[i + 1]
        if end - start < 0.05:
            continue
        shots.append({
            "shot": i + 1,
            "start": round(start, 3),
            "end": round(end, 3),
            "duration": round(end - start, 3),
            "start_frame": frame_at(start, fps),
            "end_frame_inclusive": frame_at(end, fps) - 1,
        })

    args.out.mkdir(parents=True, exist_ok=True)
    report_path = args.report or (args.out / "shot-list.json")
    report = {
        "video_path": str(args.video),
        "fps": fps,
        "duration": duration,
        "detection_method": method,
        "threshold": args.threshold,
        "shot_count": len(shots),
        "shots": shots,
    }
    report_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Wrote {report_path}")

    # first frame of every shot as storyboard thumbnail
    for shot in shots:
        thumb = args.out / f"shot-{shot['shot']:03d}.png"
        subprocess.run(
            [
                "ffmpeg", "-y", "-v", "error",
                "-ss", f"{shot['start']:.3f}", "-i", str(args.video),
                "-frames:v", "1", str(thumb),
            ],
            check=True,
        )

    print(f"Shots: {len(shots)} | fps: {fps} | method: {method}")
    for shot in shots:
        print(f"  shot {shot['shot']:>3}: {shot['start']:>7.2f}s - {shot['end']:>7.2f}s  (frames {shot['start_frame']}-{shot['end_frame_inclusive']})")


if __name__ == "__main__":
    sys.exit(main())
