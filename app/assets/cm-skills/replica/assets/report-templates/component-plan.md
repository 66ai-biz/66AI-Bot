# Component Plan — <project name>

> Stage 3 output. One entry per shot. This file doubles as the Stage 4
> confirmation artifact in headless runs.

## Routing Summary

| Shot | Route | Component (existing/new) | Why |
| --- | --- | --- | --- |
| s01 | parametric | KineticTitle | text replaced, timing copied |
| s02 | parametric | ListSwitcher | items replaced |
| s03 | exact-replay | `<sprite layer>` | fixed pixels, rights held |

## Per-Shot Contracts

### Shot s01 — KineticTitle

- **Source range**: frames `<a>-<b>` (`analysis/storyboard/shot-list.json`)
- **Inputs/slots**: `text: [...]`, `startFrame: <n>`, `staggerFrames: <n>`
- **Timing contract**: word delay `<n>` frames (from 0.1s sampling), reveal `<fade/up>`, blur `<n>px→0`
- **Stack**: Remotion + CSS transform/filter
- **Known limits**: `<e.g. assumes single-line>`

### Shot s02 — ListSwitcher

- `items`: `<verbatim list>`; `framesPerItem`: `<n>`
- Enter/exit: `<interpolate ranges from dense sampling>`

### Shot s03 — exact-replay

- Frames extracted: `analysis/range/` (`<n>` frames, count verified)
- Sprite rows: `assets/sprites/` verified zero-error round-trip
- Two-buffer swap at row boundaries — see references/replica-failures.md
- **Never present this layer as a parametric component**

## Confirmation Record (Stage 4)

- Interactive: `<user, date, decisions>`
- Headless: contract-satisfied; audit pending `<reviewer>` — do not publish before audit
