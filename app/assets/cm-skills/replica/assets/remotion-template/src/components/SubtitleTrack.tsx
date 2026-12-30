import { AbsoluteFill, useCurrentFrame } from "remotion";
import { PARAMS } from "../params";

type Cue = { text: string; start: number; end: number };

type Props = {
  cues?: Cue[];
  fontSize?: number;
};

/**
 * Caption overlay. Cue times are frame numbers sourced from the
 * disassembly report, verified against the audio before render.
 */
export const SubtitleTrack: React.FC<Props> = ({
  cues = PARAMS.copy.subtitles as unknown as Cue[],
  fontSize = 42,
}) => {
  const frame = useCurrentFrame();
  const active = cues.find((c) => frame >= c.start && frame < c.end);
  if (!active) return null;

  return (
    <AbsoluteFill style={{ justifyContent: "flex-end", alignItems: "center", paddingBottom: "8%" }}>
      <div
        style={{
          fontSize,
          color: PARAMS.palette.text,
          background: "rgba(0,0,0,0.55)",
          padding: "10px 24px",
          borderRadius: 10,
          maxWidth: "80%",
          textAlign: "center",
        }}
      >
        {active.text}
      </div>
    </AbsoluteFill>
  );
};
