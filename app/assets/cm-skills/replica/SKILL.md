---
name: video-replica-studio
description: "Analyze, disassemble, replicate, and verify a reference video as a Remotion (React) project. Use when the user provides a video and asks to recreate, copy, match, or replicate it; to break a video into shots, timeline, motion components, or subtitles; to turn reference motion into reusable Remotion components; or to compare a candidate video against the reference with frame-level QC evidence (MAE, boundary frames, PSNR/SSIM, hashes). Supports analysis-only, replica-loop, and component-capture operating modes."
---

# Video Replica Studio

## Role

Turn one reference video into a reproducible pipeline: disassembly report →
Remotion replica project → rendered candidate → frame-level QC evidence →
reusable motion components. Every fidelity claim must be backed by evidence
from three gates (asset, runtime, delivery). Replicate the *form of
expression*; never reuse protected content (footage, music, scripts) from the
reference without rights.

## Dependencies

Run first in every session:

```bash
python scripts/check_deps.py
```

Required: `ffmpeg` + `ffprobe` on PATH, Python with `Pillow`. Optional:
Node with `playwright` (only for HTML timeline runtime capture),
Remotion CLI (for render). If ffmpeg is missing, install it (e.g.
`winget install ffmpeg`) or point scripts to a static build on PATH before
continuing.

Environment notes (learned from real runs):

- ffmpeg 9 removed `-vsync`; the bundled scripts try `-fps_mode passthrough`
  first and fall back automatically. jpeg sampling of yuv420p sources can hit
  mjpeg full-range errors on strict builds — if so, add
  `-strict unofficial` or sample PNG instead.
- On Git Bash (Windows), prepend ffmpeg to PATH using POSIX-style paths
  (`/c/...`). Windows-style `C:/...` entries corrupt the exported PATH and
  Python subprocesses lose sight of ffmpeg.

## Operating Modes

Pick one and state it in the report:

- **Analysis-only**: produce the disassembly report and component plan; touch
  no implementation.
- **Replica-loop** (default): disassemble, build the Remotion replica, and
  repair until the declared evidence gate passes.
- **Component-capture**: register proven motion patterns as reusable
  components with inputs, timing contract, and limits.

## The Closed Loop

Follow the stages in order. Never skip Stage 4 (human confirmation) in
interactive sessions.

### Stage 0 — Declare The Contract

Create a project directory `replica-project/` beside the reference video and
write `alignment-report.md` (running) and `patch-log.md` (append-only). Record:

- reference path and exact segment (or full video)
- fidelity level promised (see `references/replica-levels.md`): hand-authored
  Remotion remakes normally target **visual aligned**; frame-aligned levels
  1–3 require evidence defined there
- renderer (Remotion 4), output spec (resolution, fps, codec), deliverables
- evidence gates required for approval

**Complete when:** every acceptance claim can be tested without chat memory.

### Stage 1 — Lock The Timebase

```bash
python scripts/probe_video.py reference.mp4 --count-frames --keyframes \
  --out replica-project/analysis/probe.json
```

Record resolution, fps, duration, exact decoded frame count, pixel format,
audio presence. Map timestamps to frame numbers: `frame = round(t * fps)`;
inclusive range count is `(end_frame - start_frame) + 1`. Timestamp seeking can
land on a neighboring decoded frame — extract by frame index for exact work
with `extract_frame_range.py`.

**Complete when:** frame 1, final frame, count, and PTS mapping are explicit.

### Stage 2 — Disassemble

Build the shot breakdown and sampling evidence:

```bash
# scene-cut detection -> shot list + storyboard thumbnails
python scripts/analyze_scenes.py reference.mp4 \
  --out replica-project/analysis/storyboard --probe replica-project/analysis/probe.json

# 0.5s contact sheet for whole-piece understanding
python scripts/extract_halfsec_frames.py reference.mp4 \
  --out replica-project/analysis/sample --contact
```

Write `disassembly-report.md` (copy the skeleton from
`assets/report-templates/disassembly-report.md`) covering per shot: time
range, frame range, on-screen text (read from frames; transcribe subtitles
verbatim), subject geometry, background, transition type, audio events (music
beats, SFX, speech content), and motion description (what enters/exits,
direction, easing feel). For fast windows (typography, cursors, list
switching, cuts), re-sample at `0.1s` with `--interval 0.1` or explicit frame
ranges.

For subtitle/speech extraction:

```bash
python scripts/extract_audio.py reference.mp4 --out replica-project/analysis/audio --language zh
```

Extracts a 16 kHz mono WAV; if `faster-whisper` or `whisper` is installed it
also emits `subtitle-cues.json` with frame-mapped cues for the SubtitleTrack
component. Without ASR, transcribe manually from the WAV plus sampled frames.

**Complete when:** every second of the reference is accounted for in the
report.

### Stage 3 — Map Motion To Components

For each shot, choose an implementation route and record it in
`component-plan.md`:

- **parametric-motion**: rebuild with Remotion/React/CSS/SVG — required when
  text, logos, counts, or timing must be replaced with new content. See
  `references/motion-to-remotion.md` for pattern recipes.
- **exact-replay**: only when fixed pixels must be preserved verbatim (rare;
  requires rights). Build lossless frame/sprite layers via
  `build_frame_sprite_rows.py` + `verify_frame_sprite_rows.py`.
- **hybrid**: exact replay for fidelity proof plus a separate parametric
  implementation for reuse. Never present an exact-replay texture layer as a
  parameterized component.

Each planned component needs: type, source range, content pattern, inputs and
slots, timing contract (frames, easing, states), and known limits.

### Stage 4 — Human Confirmation Gate (interactive sessions)

Present the storyboard contact sheet, `disassembly-report.md`, and
`component-plan.md`. Ask the user to confirm scope (full video or subset),
fidelity level, and any content replacement before building. In API/headless
runs, record the plan as confirmed-by-contract instead and proceed.

### Stage 5 — Build The Remotion Project

Copy `assets/remotion-template/` to `replica-project/remotion/` and implement
the component plan:

```bash
cp -r <skill-path>/assets/remotion-template replica-project/remotion
cd replica-project/remotion && npm install && npx remotion studio
```

Implement one `<Sequence>` per shot with frame-exact durations from the shot
list (`from` = shot start frame, `durationInFrames` = shot length). Use the
starter components (`KineticTitle`, `ListSwitcher`, `CardReveal`,
`SubtitleTrack`) as wiring references; replace placeholder content with the
user's content or visually equivalent recreations. Keep every visual parameter
(colors, sizes, easings) in a single `src/params.ts` so the repair loop edits
one place.

### Stage 6 — Render

```bash
npx remotion render Replica out/replica.mp4 --codec h264
```

Run `npx remotion versions` / studio checks first; a green render log proves
encoding finished, not that the right pixels were encoded.

### Stage 7 — Three Evidence Gates

Shortcut for the whole chain (stages 1–7 evidence in one command, writes
`analysis/qc-summary.md`):

```bash
python scripts/run_qc.py reference.mp4 replica-project/out/replica.mp4 \
  --project replica-project --start-frame <start> --frame-count <n>
```

Run gates individually when a stage needs focused repair:

1. **Asset gate**: extracted reference count equals the declared range; any
   sprite/lossless intermediate round-trips with zero error
   (`verify_frame_sprite_rows.py`).
2. **Runtime gate**: capture the real rendered timeline at source frame
   identities and compare full-frame sequences (`verify_frame_sequence.py`).
   For Remotion projects use `capture_remotion_stills.cjs` (`npx remotion
   still` per frame — no Playwright needed; the composition render path IS
   the production timeline). For HTML/GSAP timelines use
   `verify_timeline_playback.cjs` with Playwright.
3. **Delivery gate**: decode the delivered MP4 and compare every frame against
   the reference range, including boundary frames and temporal candidates:

```bash
python scripts/compare_videos.py reference.mp4 replica-project/out/replica.mp4 \
  --out replica-project/analysis/delivery \
  --reference-start-frame <start> --candidate-start-frame 0 --frame-count <n>
```

Report per-frame MAE, worst frames, boundary maxima, temporal mismatches,
media probes, and SHA-256 of working and archive copies. For lossy delivery,
encode a control (reference frames with identical codec settings) or declare
fallback thresholds: max frame MAE 2.5, max boundary MAE 2.5, temporal lead
0.1.

**Complete when:** all gates green and the report states which layer each
metric proves. If red: say `not aligned`, name the first failing frame, and
continue the repair loop — patch one visible cause at a time (see
`references/alignment-workflow.md`), regenerate the same window plus adjacent
frames, and rerun the full range before re-approval.

### Stage 8 — Capture Components And Decide

Register proven components in `component-catalog.md` (skeleton in
`assets/report-templates/component-catalog.md`) with type
(`exact-replay` / `parametric-motion`), source range, inputs, timing contract,
stack, evidence files, acceptance level, and limits. Approve only the fidelity
label the evidence proves. Final deliverables: rendered MP4, Remotion project,
alignment report, patch log, contact sheets, side-by-side compare sheet,
metrics JSON, `qc-summary.md`, pass/fail summary.
Archive final videos in `成片/` and compact QC evidence in sibling `质检/`.

## Script Reference

| Script | Purpose |
| --- | --- |
| `check_deps.py` | Verify ffmpeg/ffprobe/Pillow/Playwright availability |
| `probe_video.py` | Lock timebase: streams, exact frame count, keyframes |
| `analyze_scenes.py` | Scene-cut shot list + storyboard thumbnails |
| `extract_halfsec_frames.py` | Fixed-interval sampling + contact sheets |
| `extract_frame_range.py` | Exact inclusive frame-range extraction |
| `extract_audio.py` | Audio WAV + optional whisper ASR subtitle cues |
| `build_frame_sprite_rows.py` | Lossless sprite rows for exact-replay layers |
| `verify_frame_sprite_rows.py` | Sprite round-trip zero-error proof |
| `capture_remotion_stills.cjs` | Runtime-gate stills via `npx remotion still` (no Playwright) |
| `verify_frame_sequence.py` | Full-frame sequence metrics (MAE, temporal, boundaries) |
| `verify_timeline_playback.cjs` | Drive a real HTML timeline via Playwright and capture frames |
| `compare_videos.py` | Delivery gate: decode MP4, per-frame metrics, PSNR/SSIM, hashes |
| `make_compare_sheet.py` | Side-by-side reference/candidate contact sheet with MAE labels |
| `run_qc.py` | One-command chain: probe→scenes→extract→delivery→`qc-summary.md` |

Report skeletons live in `assets/report-templates/` (`alignment-report`,
`disassembly-report`, `component-plan`, `component-catalog`) — copy them into
the project and fill, never restructure per run.

## API / Headless Usage

The skill folder is self-contained; any agent runtime that can read this
directory and run Python/Node can execute the loop. For programmatic
invocation, send a prompt of the form:

```
Use video-replica-studio in <mode> on <reference-video-path>.
Target segment: <start-end or full>. Fidelity: <level>.
Content replacement: <new copy/branding or none>.
Deliverables: <list>. Project directory: <path>.
```

In headless runs Stage 4 is satisfied by the contract; still emit
`disassembly-report.md`, `component-plan.md`, and gate evidence so a human can
audit the result asynchronously. See `references/api-usage.md` for the full
input/output contract and example calls.

## Hard Rules

- Sampling locates problems; only full-frame comparison approves delivery.
- Never claim pixel/frame alignment beyond the proved fidelity level.
- Test the production time path, never a test-only state setter.
- Treat dynamic-asset decode timing as part of the animation contract.
- Keep exact replay and parametric components as separate catalog entries.
- Replicate form of expression only; do not copy protected footage, music,
  or scripts without rights.
