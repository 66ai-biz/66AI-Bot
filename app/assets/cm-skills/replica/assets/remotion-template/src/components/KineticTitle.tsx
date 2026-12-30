import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { PARAMS } from "../params";

type Props = {
  words?: string[];
  startFrame?: number;
  staggerFrames?: number;
  fontSize?: number;
  color?: string;
  direction?: "up" | "down" | "fade";
};

/**
 * Word-by-word kinetic title reveal.
 * Copy + stagger come from the disassembly report, not memory.
 */
export const KineticTitle: React.FC<Props> = ({
  words = [...PARAMS.copy.titleWords],
  startFrame = 0,
  staggerFrames = PARAMS.timing.staggerFrames,
  fontSize = 160,
  color = PARAMS.palette.text,
  direction = "up",
}) => {
  const frame = useCurrentFrame();

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        background: PARAMS.background,
      }}
    >
      <div style={{ display: "flex", gap: "0.35em", flexWrap: "wrap" }}>
        {words.map((word, i) => {
          const local = frame - startFrame - i * staggerFrames;
          const p = interpolate(local, [0, 10], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          const offset = direction === "fade" ? 0 : direction === "up" ? 40 : -40;
          return (
            <span
              key={`${word}-${i}`}
              style={{
                fontSize,
                fontWeight: 800,
                color,
                letterSpacing: "-0.02em",
                opacity: p,
                transform: `translateY(${(1 - p) * offset}px)`,
                filter: `blur(${(1 - p) * 8}px)`,
              }}
            >
              {word}
            </span>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
