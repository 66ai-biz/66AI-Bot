#!/usr/bin/env python3
"""Probe a video's timebase: streams, frame count, audio, and keyframes.

Writes a JSON report that downstream stages use to lock the timebase before
any extraction or comparison. Always run this first.

Requires ffprobe on PATH.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path


def run(cmd: list[str]) -> str:
    result = subprocess.run(cmd, check=True, text=True, capture_output=True)
    return result.stdout.strip()


def probe(video: Path, count_frames: bool) -> dict:
    entries = "stream=index,codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,start_time,duration,nb_frames,nb_read_frames:format=duration,size,bit_rate"
    cmd = ["ffprobe", "-v", "error", "-show_entries", entries, "-of", "json", str(video)]
    if count_frames:
        # insert after the loglevel value so -v keeps "error" as its value
        cmd.insert(cmd.index("error") + 1, "-count_frames")
    report = json.loads(run(cmd))

    streams = report.get("streams", [])
    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)

    def parse_rate(value: str | None) -> float | None:
        if not value or value in ("0/0", "N/A"):
            return None
        num, _, den = value.partition("/")
        try:
            den_f = float(den or 1)
            return float(num) / den_f if den_f else None
        except ValueError:
            return None

    summary: dict = {}
    if video_stream:
        fps = parse_rate(video_stream.get("avg_frame_rate")) or parse_rate(video_stream.get("r_frame_rate"))
        duration = video_stream.get("duration")
        frame_count = video_stream.get("nb_read_frames") or video_stream.get("nb_frames")
        try:
            duration_f = float(duration) if duration and duration != "N/A" else None
        except ValueError:
            duration_f = None
        summary["video"] = {
            "codec": video_stream.get("codec_name"),
            "width": video_stream.get("width"),
            "height": video_stream.get("height"),
            "pix_fmt": video_stream.get("pix_fmt"),
            "fps": fps,
            "start_time": video_stream.get("start_time"),
            "duration": duration_f,
            "frame_count": int(frame_count) if frame_count and frame_count != "N/A" else None,
            "implied_duration_from_frames": (
                round(int(frame_count) / fps, 3)
                if frame_count and frame_count != "N/A" and fps
                else None
            ),
        }
        if summary["video"]["frame_count"] is None and fps and duration_f:
            summary["video"]["estimated_frame_count"] = int(round(duration_f * fps))
            summary["video"]["note"] = "frame count estimated; pass --count-frames for an exact decode count"
    else:
        summary["video"] = None

    if audio_stream:
        summary["audio"] = {
            "codec": audio_stream.get("codec_name"),
            "sample_rate": audio_stream.get("sample_rate"),
            "channels": audio_stream.get("channels"),
            "duration": audio_stream.get("duration"),
        }
    else:
        summary["audio"] = None

    if summary["video"]:
        fps = summary["video"]["fps"]
        count = summary["video"]["frame_count"]
        if fps and count:
            summary["mapping_rule"] = (
                "frame_number = round(timestamp_seconds * fps); "
                f"inclusive range count = (end_frame - start_frame) + 1"
            )
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="Probe video timebase and streams.")
    parser.add_argument("video", type=Path)
    parser.add_argument("--out", type=Path, default=None, help="Write JSON report to this path")
    parser.add_argument("--count-frames", action="store_true", help="Decode-count every frame (slow but exact)")
    parser.add_argument("--keyframes", action="store_true", help="List keyframe timestamps for seek planning")
    args = parser.parse_args()

    if not args.video.exists():
        raise SystemExit(f"Video not found: {args.video}")

    report = {
        "video_path": str(args.video),
        "probe": probe(args.video, args.count_frames),
    }

    if args.keyframes:
        out = run(
            [
                "ffprobe", "-v", "error", "-select_streams", "v:0",
                "-skip_frame", "nokey", "-show_entries", "frame=pts_time",
                "-of", "csv=p=0", str(args.video),
            ]
        )
        stamps = [line for line in out.splitlines() if line.strip()]
        report["keyframe_times"] = [float(t) for t in stamps if t != "N/A"][:2000]

    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(text, encoding="utf-8")
        print(f"Wrote {args.out}")
    print(text)


if __name__ == "__main__":
    sys.exit(main())
