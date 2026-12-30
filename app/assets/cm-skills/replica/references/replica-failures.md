# Replica Failure Modes

Regression cases distilled from real replica projects. Treat each as a check,
not as a universal visual template.

## Planning Failures

- Work began before a strict source timeline existed. Always lock the
  timebase (Stage 1) before building anything.
- Generic type animation replaced the actual intermediate text states.
  Transcribe every intermediate state from frames; do not infer.
- Decorative elements were invented (persistent neon line where the reference
  had sparse stars and a weak bottom glow). Copy what the frames show.
- Hero subjects too small or distant relative to the reference.
- Unreferenced flash frames appeared from over-eager effects.
- First "pixel-level" claim was actually source-stream reuse, not a
  hand-authored reconstruction. Never confuse the two fidelity levels.

## Runtime Failures

### Test Path Was Not Production Playback

A Playwright helper directly updated the animation layer, so sampled tests
passed while normal playback still showed the rough DOM scene. The production
timeline update path (Remotion `useCurrentFrame`, GSAP `onUpdate`, or
`hf-seek`) must reach the same render state as the test harness, and the test
must drive the registered production timeline — never a private test-only
setter.

### Dynamic Asset Swap Raced Capture

A background buffer changed sprite rows at each N-frame boundary and capture
sometimes happened before the new image decoded. The average video looked
correct but boundary frames spiked. Fix: two alternating buffers — play one
row while preloading the next into a hidden buffer, swap opacity at the
boundary. Changing `background-image` on the frame being captured is a decode
race even when the render command succeeds.

### Render Success Was Too Weak

The renderer completed and its selected self-check frames passed, but those
points did not include every dynamic-asset boundary. Decoding the delivered
MP4 and comparing all frames exposed stale captures. Never accept renderer
logs as delivery evidence.

### Zero Error Needed A Layer Name

Lossless timeline screenshots were exactly equal to reference PNGs, but H.264
`yuv420p` delivery carried small codec error. Reports must name the layer:
`render-frame exact` for the lossless layer, `encoded frame aligned` for the
decoded MP4. Never say "pixel perfect" without a level.

## Proven Pattern (checklist)

1. Map the segment to exact inclusive source frame numbers.
2. Extract every reference frame in the range.
3. For exact-replay layers: build sprite rows below the browser
   texture-width limit; round-trip every cell with zero error.
4. Drive the real production timeline through every frame.
5. Use two buffers and preload the next dynamic asset.
6. Render an independent segment composition when possible.
7. Decode every delivered frame; inspect worst, boundary, and temporal
   candidates.
8. Rerun the previous segment after integration.
9. Skip duplicate boundary frames when extending; inspect three frames
   around every join.

## Durable Rules

- Start from the fidelity claim and its evidence, not from the renderer.
- Sample to understand; compare every frame to approve exact work.
- Separate exact replay from parameterized components.
- Name the evidence layer whenever saying `zero error` or `aligned`.
