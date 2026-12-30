#!/usr/bin/env python3
"""One-command QC chain for the video-replica-studio loop.

Runs the full evidence pipeline in one call:

    probe -> scene detection (reference) -> sample contact sheet
          -> decode reference range + candidate -> full-frame sequence metrics
          -> delivery compare (PSNR/SSIM/hashes/probes) -> qc-summary.md

Intended for replica-loop and API/headless runs where manual step chaining
invites skipped gates.

Usage:
    python run_qc.py reference.mp4 candidate.mp4 --project replica-project
    python run_qc.py reference.mp4 candidate.mp4 --start-frame 90 --frame-count 90

Exit code 0 when the delivery gate passes, 1 otherwise.
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
PY = sys.executable


def run(cmd: list[str], check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(cmd, text=True, capture_output=True)
    if check and result.returncode != 0:
        raise SystemExit(
            f"Step failed: {' '.join(cmd)}\n{result.stderr or result.stdout}"
        )
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Run the full QC chain.")
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path, help="Rendered replica (MP4 or frame dir parent)")
    parser.add_argument("--project", type=Path, default=Path("replica-project"), help="Project directory")
    parser.add_argument("--start-frame", type=int, default=0, help="First reference frame of the segment")
    parser.add_argument("--frame-count", type=int, default=None, help="Frames to compare (default: to end)")
    parser.add_argument("--candidate-start-frame", type=int, default=0)
    parser.add_argument("--boundary-every", type=int, default=7)
    parser.add_argument("--max-mae", type=float, default=2.5)
    parser.add_argument("--skip-scenes", action="store_true", help="Skip scene/storyboard step")
    parser.add_argument("--skip-samples", action="store_true", help="Skip half-second sampling step")
    args = parser.parse_args()

    if not args.reference.exists():
        raise SystemExit(f"Reference not found: {args.reference}")
    if not args.candidate.exists():
        raise SystemExit(f"Candidate not found: {args.candidate}")

    analysis = args.project / "analysis"
    analysis.mkdir(parents=True, exist_ok=True)
    steps: list[dict] = []
    errors: list[str] = []

    def record(name: str, result: subprocess.CompletedProcess[str] | None, ok: bool) -> None:
        steps.append({"step": name, "ok": ok})
        print(f"[{'ok' if ok else 'FAIL'}] {name}")
        if not ok and result is not None:
            tail = (result.stderr or result.stdout or "").strip().splitlines()[-5:]
            if tail:
                errors.append(f"{name}: " + " | ".join(tail))

    # Stage 1: probe
    r = run([PY, str(SCRIPT_DIR / "probe_video.py"), str(args.reference),
             "--count-frames", "--out", str(analysis / "probe.json")], check=False)
    record("probe", r, r.returncode == 0)

    # Stage 2: scene detection
    if not args.skip_scenes:
        r = run([PY, str(SCRIPT_DIR / "analyze_scenes.py"), str(args.reference),
                 "--out", str(analysis / "storyboard"), "--probe", str(analysis / "probe.json")],
                check=False)
        record("scenes", r, r.returncode == 0)

    # Stage 2: contact sheet
    if not args.skip_samples:
        r = run([PY, str(SCRIPT_DIR / "extract_halfsec_frames.py"), str(args.reference),
                 "--out", str(analysis / "sample"), "--contact"], check=False)
        record("samples", r, r.returncode == 0)

    # Reference range extraction
    probe_data = {}
    probe_path = analysis / "probe.json"
    if probe_path.exists():
        probe_data = (json.loads(probe_path.read_text(encoding="utf-8")).get("probe") or {}).get("video") or {}
    total = probe_data.get("frame_count")
    count = args.frame_count
    if count is None:
        count = (total - args.start_frame) if total else None
    ref_dir = analysis / "reference-frames"
    if count:
        r = run([PY, str(SCRIPT_DIR / "extract_frame_range.py"), str(args.reference),
                 "--start-frame", str(args.start_frame),
                 "--end-frame", str(args.start_frame + count - 1),
                 "--out", str(ref_dir)], check=False)
        record("reference-extract", r, r.returncode == 0)

    # Candidate decode + delivery compare
    r = run([PY, str(SCRIPT_DIR / "compare_videos.py"), str(args.reference), str(args.candidate),
             "--out", str(analysis / "delivery"),
             "--reference-start-frame", str(args.start_frame),
             "--candidate-start-frame", str(args.candidate_start_frame),
             *(["--frame-count", str(count)] if count else []),
             "--boundary-every", str(args.boundary_every),
             "--max-mae", str(args.max_mae)], check=False)
    record("delivery-gate", r, r.returncode == 0)

    metrics = {}
    metrics_path = analysis / "delivery" / "frame-metrics.json"
    if metrics_path.exists():
        metrics = json.loads(metrics_path.read_text(encoding="utf-8"))
    comparison = {}
    comparison_path = analysis / "delivery" / "comparison.json"
    if comparison_path.exists():
        comparison = json.loads(comparison_path.read_text(encoding="utf-8"))
    m = metrics.get("summary") or {}

    def clean_metric(value: str) -> str:
        # strip ffmpeg log prefix: "[Parsed_psnr_0 @ 0x...] PSNR ..." -> "PSNR ..."
        if isinstance(value, str) and "] " in value:
            return value.split("] ", 1)[1]
        return value

    # Side-by-side sheet
    cand_dir = analysis / "delivery" / "decoded" / "candidate"
    if ref_dir.exists() and cand_dir.exists() and metrics_path.exists():
        r = run([PY, str(SCRIPT_DIR / "make_compare_sheet.py"), str(ref_dir), str(cand_dir),
                 "--out", str(analysis / "delivery" / "compare-sheet.jpg"),
                 "--annotate", str(metrics_path)], check=False)
        record("compare-sheet", r, r.returncode == 0)

    delivery_ok = bool(metrics.get("ok"))
    passed = all(s["ok"] for s in steps) and delivery_ok

    summary = [
        "# QC Summary",
        "",
        f"- generated: {datetime.now(timezone.utc).isoformat(timespec='seconds')}",
        f"- reference: `{args.reference}`",
        f"- candidate: `{args.candidate}`",
        f"- segment: frames {args.start_frame}..{args.start_frame + (count or 0) - 1} ({count or '?'} frames)",
        "",
        "## Steps",
        "",
        *[f"- [{'x' if s['ok'] else ' '}] {s['step']}" for s in steps],
        *([f"- error: `{e}`" for e in errors]),
        "",
        "## Delivery Gate",
        "",
        f"- ok: `{delivery_ok}`",
        f"- average MAE: `{m.get('average_mae', 'n/a')}`",
        f"- maximum MAE: `{m.get('max_mae', 'n/a')}`",
        f"- max boundary MAE: `{m.get('max_boundary_mae', 'n/a')}`",
        f"- temporal mismatches: `{len(m.get('temporal_mismatch_frames') or [])}`",
        f"- worst frames: `{[w.get('frame') for w in (m.get('worst_frames') or [])[:3]]}`",
        f"- PSNR: `{clean_metric(comparison.get('psnr', 'n/a'))}`",
        f"- SSIM: `{clean_metric(comparison.get('ssim', 'n/a'))}`",
        f"- bit exact: `{comparison.get('bit_exact', 'n/a')}`",
        "",
        f"## Verdict: {'PASS' if passed else 'NOT ALIGNED'}",
        "",
        "Fidelity level provable with this evidence: see references/replica-levels.md —",
        "name only the level these metrics support.",
    ]
    summary_path = analysis / "qc-summary.md"
    summary_path.write_text("\n".join(summary), encoding="utf-8")
    print(f"\nWrote {summary_path}")
    print(f"Verdict: {'PASS' if passed else 'NOT ALIGNED'}")
    return 0 if passed else 1


if __name__ == "__main__":
    sys.exit(main())
