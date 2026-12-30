# Remotion Replica Template

Skeleton for the replica project (Stage 5). Copy the whole folder to
`replica-project/remotion/`, then `npm install`.

```
src/
├── index.ts            # registerRoot
├── Root.tsx            # Replica + per-shot compositions
├── params.ts           # ALL tunable values — edit this first
├── Replica.tsx         # one <Sequence> per shot
└── components/
    ├── KineticTitle.tsx    # word-by-word text reveal
    ├── ListSwitcher.tsx    # beat-driven list switching
    ├── CardReveal.tsx      # slide-up card with glow
    └── SubtitleTrack.tsx   # frame-indexed captions
```

## Fill Order

1. `params.ts` ← `probe.json` (fps/size/totalFrames) and `shot-list.json`
   (shots array; `from` = absolute start frame).
2. `copy` ← verbatim transcription from the disassembly report.
3. Swap starter components for the routes chosen in `component-plan.md`
   (recipes in `references/motion-to-remotion.md`).
4. `npm run studio` to inspect; `npm run render` for delivery.

## Rules

- `useCurrentFrame()` inside a `<Sequence>` is sequence-relative; keep
  components frame-local so per-shot compositions render identically.
- No `Math.random()` / `Date.now()` / network during render — frames must be
  deterministic for the QC gates.
- Timing parameters come from dense sampling (0.1s windows), not eyeballing.
