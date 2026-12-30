# Motion → Remotion Mapping Guide

Recipes for translating observed reference motion into Remotion 4
implementations. Read alongside `component-plan.md` decisions. All patterns
assume functional components inside a `<Sequence>` with
`const frame = useCurrentFrame()`.

## Core Primitives

| Observed motion | Remotion implementation |
| --- | --- |
| Shot boundaries | `<Sequence from={startFrame} durationInFrames={len}>` per shot; durations come from the shot list, never guessed |
| Discrete state switch at frame N | `frame < N ? stateA : stateB` inside the sequence, or `<Sequence from={N}>` overlay |
| Smooth entry/exit | `interpolate(frame, [0, d], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' })` |
| Physical/springy motion (pop, overshoot, settle) | `spring({ frame, fps, config: { damping, stiffness } })` |
| Hold-then-move (typical beat rhythm) | `delay = beats * framesPerBeat; interpolate(frame - delay, ...)` |
| Looping motion (orbit, pulse, wave) | `Math.sin(frame / period * Math.PI * 2)`; keep amplitude from the reference |
| Continuous camera drift | wrap scene in `<AbsoluteFill style={{ transform: scale(...) translate(...) }}>` driven by `interpolate` |

## Common Component Recipes

### KineticTitle (text reveal)

Observed as: big words entering word-by-word or character-by-character, often
with blur/weight/position change.

- Per-word delay: `delay = i * staggerFrames` (read stagger from 0.1s dense
  sampling).
- Combine opacity + translateY + `filter: blur()` in one `interpolate`.
- For weight or color transitions, interpolate the CSS property directly.
- Timing contract inputs: `text`, `startFrame`, `staggerFrames`,
  `direction` (up/down/fade), `fontSize`, `color`.

### ListSwitcher (model/item lists)

Observed as: a stack of items where the active item highlights or the list
advances on a beat.

- Drive active index from frame: `index = Math.floor(frame / framesPerItem)`.
- Animate the swap: previous item fades/slides out, current slides in — two
  `interpolate`s keyed on `frame % framesPerItem`.
- Keep item content as a prop array so the component is reusable.
- Timing contract inputs: `items[]`, `framesPerItem`, `enterStyle`,
  `exitStyle`.

### CardReveal (cards, panels, screenshots)

Observed as: cards flipping, sliding up with perspective, or scaling in with
a glow.

- 3D flip: `rotateY = interpolate(frame, [0, d], [90, 0])` with
  `perspective` on the parent and `transformStyle: 'preserve-3d'`.
- Slide-up with spring: `spring()` mapped to `translateY(40px → 0)` plus
  opacity.
- Glow accent: a blurred colored `<div>` behind the card whose opacity
  follows the same spring.

### ProgressRails / LineTracks

Observed as: thin lines that draw along a path, progress bars, orbit rails.

- Horizontal draw: `width: \`${progress * 100}%\`` from `interpolate`.
- SVG path draw: set `strokeDasharray = pathLength` and animate
  `strokeDashoffset` from `pathLength → 0`.
- Dot travelling a rail: position from the same progress value.

### Mask / Wipe Transitions

Observed as: content revealed by an expanding rectangle, circle, or diagonal
wipe.

- Use `clipPath: inset(0% 0% ${100 - p}% 0%)` (or `circle(${p * 100}% at x y)`)
  driven by one `interpolate`.
- Keep wipe direction and easing identical to the reference (linear wipes are
  common; ease-out wipes look different frame-by-frame).

### BackgroundAmbience (gradients, particles, glow)

Observed as: slow gradient shifts, floating dots, bottom glow.

- Gradient shift: interpolate `background` stop positions or rotate a larger
  gradient layer.
- Particles: deterministic pseudo-random positions
  (`random(\`seed-${i}\`)` from `remotion`) + `Math.sin(frame/period + i)` so
  renders are reproducible. Never use `Math.random()` during render.
- Bottom glow: radial-gradient div with slowly breathing opacity.

### SubtitleTrack (captions)

Observed as: captions appearing in sync with speech.

- Input: `cues: { text: string; start: number; end: number }[]` in frames.
- Render only the active cue: `cues.find(c => frame >= c.start && frame < c.end)`.
- Source cue times from the disassembly report (transcribed verbatim), then
  confirm against the audio waveform (`ffprobe`/listen check) before render.

### AudioSync

Observed as: motion landing on music beats or SFX.

- Attach audio with `<Audio src={staticFile('music.mp3')} />`; extract the
  track only with rights or use licensed replacements.
- Convert detected beat times (seconds) to frames: `Math.round(t * fps)`; put
  beat times in `params.ts`, not inline.
- Keep loudness changes (e.g. beat drop) aligned with visual state changes.

## Parameters Discipline

- All tunable values (colors, sizes, delays, easings, copy) live in
  `src/params.ts`. The repair loop edits parameters first, structure second.
- Every component takes its timing contract as props with defaults from
  `params.ts`, so catalogued components stay reusable across videos.
- Deterministic only: no `Math.random()`, no `Date.now()`, no network fetch
  during render — Remotion captures frames non-linearly.

## Geometry Verification

When a shot fails the visual gate:

1. Screenshot the Remotion frame at the failing index
   (`npx remotion still <Composition> out.png --frame=N`).
2. Crop the active component region in both reference and candidate frames.
3. Patch one variable at a time: timing → geometry → asset → easing.
4. Re-render the failing window (`--frames=N-M`) before re-running the full
   delivery gate.
