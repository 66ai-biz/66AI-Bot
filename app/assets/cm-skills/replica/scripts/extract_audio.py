#!/usr/bin/env python3
"""Extract the audio track for subtitle/beat analysis, optionally transcribe.

Extracts a mono 16 kHz WAV from the reference. If a whisper CLI is installed
(`whisper`, `faster-whisper`, or `mlx_whisper`), transcription runs
automatically and cue times (in seconds and frames) are written for the
SubtitleTrack component. Without ASR, the WAV is still produced for manual
transcription or beat analysis.

Usage:
    python extract_audio.py reference.mp4 --out analysis/audio
    python extract_audio.py reference.mp4 --out analysis/audio --language zh
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path


def run(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(cmd, text=True, capture_output=True)
    if check and result.returncode != 0:
        raise SystemExit(f"Command failed: {' '.join(cmd)}\n{result.stderr}")
    return result


def extract_wav(video: Path, wav: Path) -> None:
    run([
        "ffmpeg", "-y", "-v", "error",
        "-i", str(video),
        "-vn", "-ac", "1", "-ar", "16000",
        str(wav),
    ])


def probe_fps(video: Path) -> float:
    out = run([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=avg_frame_rate",
        "-of", "default=noprint_wrappers=1:nokey=1", str(video),
    ])
    num, _, den = out.stdout.strip().partition("/")
    try:
        den_f = float(den or 1)
        return float(num) / den_f if den_f else 30.0
    except ValueError:
        return 30.0


def transcribe(wav: Path, language: str | None) -> list[dict] | None:
    """Try whisper CLIs in order; return segments [{start, end, text}] or None."""
    if shutil.which("faster-whisper") is not None:
        cmd = ["faster-whisper", str(wav), "--output_format", "json",
               "--output_dir", str(wav.parent)]
        if language:
            cmd += ["--language", language]
        result = run(cmd, check=False)
        return parse_whisper_json(wav.parent, result)

    if shutil.which("whisper") is not None:
        cmd = ["whisper", str(wav), "--output_format", "json",
               "--output_dir", str(wav.parent)]
        if language:
            cmd += ["--language", language]
        result = run(cmd, check=False)
        return parse_whisper_json(wav.parent, result)

    # try python API fallbacks without CLI entrypoints
    try:
        from faster_whisper import WhisperModel  # type: ignore

        model = WhisperModel("base", device="cpu", compute_type="int8")
        segments, _info = model.transcribe(str(wav), language=language)
        return [
            {"start": float(s.start), "end": float(s.end), "text": s.text.strip()}
            for s in segments
        ]
    except Exception:
        return None


def parse_whisper_json(out_dir: Path, result: subprocess.CompletedProcess[str]) -> list[dict] | None:
    if result.returncode != 0:
        return None
    candidates = sorted(out_dir.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    for path in candidates:
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        segments = data.get("segments")
        if isinstance(segments, list) and segments:
            return [
                {"start": float(s.get("start", 0)), "end": float(s.get("end", 0)),
                 "text": str(s.get("text", "")).strip()}
                for s in segments
            ]
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description="Extract audio and optional ASR cues.")
    parser.add_argument("video", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--language", default=None, help="ASR language hint (e.g. zh, en)")
    parser.add_argument("--fps", type=float, default=None, help="Video fps for cue frame mapping")
    args = parser.parse_args()

    if shutil.which("ffmpeg") is None:
        raise SystemExit("ffmpeg is required")
    if not args.video.exists():
        raise SystemExit(f"Video not found: {args.video}")

    args.out.mkdir(parents=True, exist_ok=True)
    wav = args.out / "audio.wav"
    extract_wav(args.video, wav)
    print(f"Wrote {wav}")

    fps = args.fps or probe_fps(args.video)
    report = {
        "video": str(args.video),
        "wav": str(wav),
        "fps": fps,
        "asr_available": False,
        "cues": [],
    }

    segments = transcribe(wav, args.language)
    if segments:
        report["asr_available"] = True
        cues = []
        for seg in segments:
            start_f = int(round(seg["start"] * fps))
            end_f = max(start_f + 1, int(round(seg["end"] * fps)))
            cues.append({
                "text": seg["text"],
                "start_seconds": round(seg["start"], 3),
                "end_seconds": round(seg["end"], 3),
                "start_frame": start_f,
                "end_frame": end_f,
            })
        report["cues"] = cues
        (args.out / "subtitle-cues.json").write_text(
            json.dumps({"fps": fps, "cues": cues}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        print(f"Transcribed {len(cues)} cues -> {args.out / 'subtitle-cues.json'}")
    else:
        print("No ASR backend found (install faster-whisper or openai-whisper).")
        print("WAV is ready for manual transcription; cue frame mapping = round(t * fps).")

    (args.out / "audio-report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )


if __name__ == "__main__":
    sys.exit(main())
