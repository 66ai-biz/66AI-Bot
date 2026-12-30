# API / Headless Usage

How to invoke video-replica-studio programmatically (API calls, scheduled
runs, CI pipelines, or other agent runtimes).

## Prerequisites On The Executing Machine

- Python 3.10+ with `Pillow` (`pip install pillow`)
- `ffmpeg` + `ffprobe` on PATH (static builds are fine; add to PATH or set
  the usual environment)
- Optional: Node 18+ with `playwright` for HTML runtime capture
- Optional: Remotion CLI (`npm i -g @remotion/cli` or per-project) for
  Stage 5–6

Verify before running: `python <skill-path>/scripts/check_deps.py --json`.

## Input Contract

A single prompt (or task description) carrying:

| Field | Required | Example |
| --- | --- | --- |
| mode | yes | `analysis-only` / `replica-loop` / `component-capture` |
| reference video path or URL | yes | `E:/media/reference.mp4` |
| segment | no (default full) | `2.0s-8.5s` or `frames 60-255` |
| fidelity level | no (default `visual aligned`) | `visual aligned` |
| content replacement | no (default none) | new copy, brand colors, logo |
| output spec | no (default follow reference) | `1080p30 h264` |
| project directory | no (default beside video) | `E:/work/replica-project/` |
| deliverables | no (default full set) | mp4, remotion project, reports |

## Prompt Template

```
Use the video-replica-studio skill in replica-loop mode on
E:/media/reference.mp4 (segment 2.0s-8.5s). Fidelity: visual aligned.
Replace all on-screen copy with the content below; keep timing and motion
identical:
  Shot 1 title: <text>
  Shot 2 list: <items>
Deliver: rendered MP4 + Remotion project + full QC evidence into
E:/work/replica-project/.
```

For analysis-only runs, replace the mode and drop the content replacement
block; the deliverable is `disassembly-report.md` + storyboard + component
plan.

## Output Contract

The executing agent must emit, inside the project directory:

```
replica-project/
├── alignment-report.md      # contract, gate results, final pass/fail
├── patch-log.md             # append-only repair history
├── disassembly-report.md    # shot-by-shot breakdown
├── component-plan.md        # shot → implementation route mapping
├── component-catalog.md     # proven reusable components (if captured)
├── analysis/
│   ├── probe.json           # timebase lock
│   ├── storyboard/          # shot list JSON + thumbnails
│   ├── sample/              # contact sheets
│   └── delivery/            # metrics JSON, worst/boundary frames
├── out/replica.mp4          # rendered candidate
└── remotion/                # buildable Remotion project
```

A run is complete only when `alignment-report.md` states pass/fail per gate
with the fidelity level the evidence proves. Analysis-only runs end after
Stage 4 artifacts.

## Scheduling & Automation Notes

- One automation run should complete the whole loop for one video; keep the
  prompt self-contained (paths, copy, fidelity) because scheduled runs cannot
  see the originating chat.
- Long videos: cap the segment (Stage 0 contract) rather than letting a run
  exceed time budgets; extend later using the join rules in
  `alignment-workflow.md`.
- Human confirmation (Stage 4) is contract-satisfied in headless mode; audit
  `component-plan.md` asynchronously before publishing results.

## Failure Handling

- `check_deps.py` exits non-zero → install the listed dependency and rerun;
  do not improvise alternative tooling mid-pipeline.
- Any gate red → the run may continue the repair loop only within its time
  budget; otherwise emit `not aligned` plus the first failing frame so a human
  can resume.
- Remotion render failure → capture the CLI stderr into `patch-log.md`
  before repairing.
