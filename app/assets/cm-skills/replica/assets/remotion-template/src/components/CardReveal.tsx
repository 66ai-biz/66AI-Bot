import { AbsoluteFill, interpolate, spring, useCurrentFrame, useVideoConfig } from "remotion";
import { PARAMS } from "../params";

type Props = {
  text?: string;
  delay?: number;
};

/**
 * Card slide-up reveal with glow accent. Geometry (size, radius, position)
 * must match the reference crop, not defaults.
 */
export const CardReveal: React.FC<Props> = ({
  text = PARAMS.copy.cardText,
  delay = 0,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - delay, fps, config: { damping: 18, stiffness: 120 } });

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "center",
        background: PARAMS.background,
      }}
    >
      <div
        style={{
          position: "relative",
          width: 720,
          padding: "48px 56px",
          borderRadius: 24,
          background: "rgba(255,255,255,0.06)",
          border: `1px solid rgba(255,255,255,0.12)`,
          opacity: interpolate(s, [0, 1], [0, 1]),
          transform: `translateY(${(1 - s) * 48}px) scale(${interpolate(s, [0, 1], [0.94, 1])})`,
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: -60,
            borderRadius: 40,
            background: `radial-gradient(closest-side, ${PARAMS.palette.primary}44, transparent)`,
            filter: "blur(40px)",
            opacity: s * 0.9,
            zIndex: -1,
          }}
        />
        <div style={{ fontSize: 56, fontWeight: 800, color: PARAMS.palette.text }}>{text}</div>
      </div>
    </AbsoluteFill>
  );
};
