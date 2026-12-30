#!/usr/bin/env python3
"""Build side-by-side contact sheets from two frame directories.

Produces one JPEG grid: reference frames on top (or left), candidate frames
below (or right), each cell labeled. With --annotate, per-frame MAE from a
metrics JSON is printed under candidate cells so worst frames are obvious at
a glance.

Usage:
    python make_compare_sheet.py analysis/range analysis/candidate-frames \
        --out analysis/delivery/compare-sheet.jpg --annotate frame-metrics.json
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except ModuleNotFoundError:
    raise SystemExit("Pillow is required; use the workspace Python runtime")


def frame_number(path: Path) -> int:
    match = re.search(r"(\d+)$", path.stem)
    return int(match.group(1)) if match else -1


def numbered_frames(directory: Path) -> list[Path]:
    return sorted(
        [p for p in directory.glob("*.png") if frame_number(p) >= 0],
        key=frame_number,
    )


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for candidate in (
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\arial.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
    ):
        if Path(candidate).exists():
            return ImageFont.truetype(candidate, size)
    return ImageFont.load_default()


def main() -> None:
    parser = argparse.ArgumentParser(description="Side-by-side frame comparison sheet.")
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--cols", type=int, default=4)
    parser.add_argument("--cell-width", type=int, default=384)
    parser.add_argument("--limit", type=int, default=24, help="Max frame pairs per sheet")
    parser.add_argument("--annotate", type=Path, default=None,
                        help="frame-metrics.json for per-frame MAE labels")
    parser.add_argument("--start", type=int, default=0, help="Skip first N pairs")
    args = parser.parse_args()

    ref_frames = numbered_frames(args.reference)
    cand_frames = numbered_frames(args.candidate)
    if not ref_frames or not cand_frames:
        raise SystemExit("Both directories must contain numbered frame-*.png files")

    pairs = list(zip(ref_frames, cand_frames))
    if args.start:
        pairs = pairs[args.start:]
    pairs = pairs[: args.limit]

    mae_by_frame: dict[int, float] = {}
    if args.annotate and args.annotate.exists():
        data = json.loads(args.annotate.read_text(encoding="utf-8"))
        for entry in data.get("per_frame", data.get("frames", [])):
            if isinstance(entry, dict) and "frame" in entry and "mae" in entry:
                mae_by_frame[int(entry["frame"])] = float(entry["mae"])

    first_ref = Image.open(ref_frames[0])
    ratio = first_ref.height / first_ref.width
    cell_w, cell_h = args.cell_width, int(args.cell_width * ratio)
    label_h = 26
    cols = max(1, args.cols)
    rows = (len(pairs) + cols - 1) // cols
    sheet_w = cols * cell_w
    sheet_h = rows * (cell_h + label_h) * 2  # reference row + candidate row per pair-band
    sheet = Image.new("RGB", (sheet_w, sheet_h), (16, 16, 20))
    draw = ImageDraw.Draw(sheet)
    font = load_font(15)

    for index, (ref_path, cand_path) in enumerate(pairs):
        col = index % cols
        band = index // cols
        x0 = col * cell_w
        y0 = band * (cell_h + label_h) * 2

        ref_img = Image.open(ref_path).convert("RGB").resize((cell_w, cell_h))
        cand_img = Image.open(cand_path).convert("RGB").resize((cell_w, cell_h))
        sheet.paste(ref_img, (x0, y0))
        sheet.paste(cand_img, (x0, y0 + cell_h + label_h))

        frame_no = frame_number(ref_path)
        mae = mae_by_frame.get(frame_no)
        mae_text = f" | MAE {mae:.2f}" if mae is not None else ""
        draw.text((x0 + 6, y0 + cell_h + 4),
                  f"frame {frame_no} ref / cand{mae_text}", fill=(240, 240, 240), font=font)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(args.out, quality=88)
    print(f"Wrote {args.out} ({len(pairs)} pairs, {sheet_w}x{sheet_h})")


if __name__ == "__main__":
    sys.exit(main())
