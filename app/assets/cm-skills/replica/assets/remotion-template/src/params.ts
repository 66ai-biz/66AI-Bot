/**
 * All tunable values live here. The repair loop edits this file first.
 * Populate from the disassembly report + shot list (Stage 2/3), not from
 * memory of the video.
 */
export const PARAMS = {
  /** from probe.json — exact, do not round */
  fps: 30,
  width: 1920,
  height: 1080,
  /** from shot-list.json: inclusive end frame - start frame + 1 */
  totalFrames: 300,
  /** background treatment observed across shots */
  background: "#05050a",
  /**
   * One entry per shot from the shot list. `kind` selects the starter
   * component; replace or extend in Replica.tsx as the plan requires.
   */
  shots: [
    { id: "s01", from: 0, durationInFrames: 90, kind: "title" },
    { id: "s02", from: 90, durationInFrames: 120, kind: "list" },
    { id: "s03", from: 210, durationInFrames: 90, kind: "card" },
  ] as { id: string; from: number; durationInFrames: number; kind: string }[],
  /** copy extracted verbatim from frames during Stage 2 */
  copy: {
    titleWords: ["REPLACE", "ME"],
    listItems: ["item one", "item two", "item three"],
    cardText: "Card headline",
    subtitles: [] as { text: string; start: number; end: number }[],
  },
  /** timing contracts read from 0.1s dense sampling */
  timing: {
    staggerFrames: 4,
    beatsPerShot: {} as Record<string, number[]>,
  },
  palette: {
    primary: "#7c5cff",
    text: "#ffffff",
    muted: "rgba(255,255,255,0.6)",
  },
};
