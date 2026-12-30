# Disassembly Report — <reference name>

> Complete when every second of the segment is accounted for.
> Transcribe on-screen text VERBATIM from frames — never infer or normalize.

## Source

- File: `<path>`, `<width>x<height> @ <fps>`, `<n>` decoded frames, audio `<yes/no>`
- Probe: `analysis/probe.json`
- Shot list: `analysis/storyboard/shot-list.json`

## Shot Table

| Shot | Start s | End s | Frames (incl.) | Duration | Scene summary |
| --- | --- | --- | --- | --- | --- |
| 1 | 0.00 | 6.00 | 0-179 | 6.00s | `<what happens, one line>` |

## Per-Shot Detail

### Shot <id> — frames <a>-<b>

- **On-screen text** (verbatim): `<exact words, including intermediate states>`
- **Subject geometry**: `<position, size, what enters/exits, direction>`
- **Background**: `<color, gradient, particles, glow>`
- **Motion**: `<reveal type, easing feel, hold points>`
- **Transition**: `<cut | wipe | fade | mask — direction and duration>`
- **Audio events**: `<music beat at t, SFX, speech content>`
- **Dense-sampling windows**: `<0.1s windows around: fast typography / cursor / list switch / cut>` → `analysis/sample/` (use `--interval 0.1` or `--times`)
- **Frame identities for exact work**: first `<n>`, last `<n>`, boundary frames at every state change

## Timeline Notes

- Beats: `<t1, t2, ...>` in seconds → frames `<round(t*fps)>`
- State changes: `<frame: description>` list
- Anything unexplained by shots: `<gaps, overlapping elements>`

## Open Questions for Confirmation (Stage 4)

1. `<scope / content replacement / fidelity clarifications>`
