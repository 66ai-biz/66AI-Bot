# Alignment Report — <project name>

> Running document. Update per stage; final section decides approval.
> Contract first: every acceptance claim below must be testable without chat memory.

## Contract (Stage 0)

- **Reference**: `<path or URL>`
- **Segment**: `<full video | start-end seconds | frames A-B>` — inclusive count `N = (end-start)+1`
- **Fidelity target**: `<visual aligned | encoded frame aligned | render-frame exact | source bit exact | style aligned>`
- **Renderer**: `Remotion 4` (`replica-project/remotion/`)
- **Output spec**: `<width>x<height> @ <fps>, h264 yuv420p`
- **Content replacement**: `<none | mapping table of new copy>`
- **Evidence gates required**: asset / runtime / delivery (all three for levels 1-3)
- **Timebase lock (Stage 1)**: fps `<from probe.json>`, decoded frames `<n>`, duration `<s>`, pixel format `<…>`, audio `<yes/no>`

## Disassembly Summary (Stage 2)

- Shots detected: `<n>` (`analysis/storyboard/shot-list.json`)
- Contact sheet: `analysis/sample/contact/contact_01.jpg`
- Subtitles/transcription: `analysis/audio/subtitle-cues.json` `<or manual note>`

## Component Plan (Stage 3)

See `component-plan.md`. Shots routed: `<n parametric, m exact-replay, k hybrid>`.

## Confirmation (Stage 4)

- Interactive: user confirmed scope/fidelity/replacement on `<date>`.
- Headless: contract-satisfied; plan audited asynchronously by `<reviewer/date>`.

## Gate Results (Stage 7)

| Gate | Evidence file | Result | Notes |
| --- | --- | --- | --- |
| Asset | `analysis/range/manifest.json`, sprite verification | `<PASS/FAIL>` | `<counts, zero-error claims>` |
| Runtime | `analysis/runtime-metrics.json` (or stills manifest) | `<PASS/FAIL>` | `<what the production timeline proved>` |
| Delivery | `analysis/delivery/comparison.json`, `qc-summary.md` | `<PASS/FAIL>` | `<avg/max MAE, boundary max, temporal mismatches, PSNR/SSIM>` |

## Layer Attribution

State which layer each metric proves:

- Lossless stills: `<render-frame exact claims here>`
- Decoded MP4: `<encoded frame aligned claims here>`
- Remaining codec error: `<declared threshold or control-encode margin>`

## Final Decision (Stage 8)

- **Verdict**: `<APPROVED at <level> | NOT ALIGNED — first failing frame <n/t>>`
- Repairs applied: see `patch-log.md`
- Regression of previous segments: `<ranges rerun, results>`
- Join frames checked (if segmented): `<before/at/after each join>`
- Archives: `成片/` (final MP4), `质检/` (compact evidence)
