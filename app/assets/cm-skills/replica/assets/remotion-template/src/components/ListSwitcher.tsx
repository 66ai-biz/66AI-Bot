import { AbsoluteFill, interpolate, useCurrentFrame } from "remotion";
import { PARAMS } from "../params";

type Props = {
  items?: string[];
  framesPerItem?: number;
  fontSize?: number;
};

/**
 * Beat-driven list switcher. Active index derives from the frame so renders
 * stay deterministic. Enter/exit easing reads from dense-sampled windows.
 */
export const ListSwitcher: React.FC<Props> = ({
  items = [...PARAMS.copy.listItems],
  framesPerItem = 30,
  fontSize = 72,
}) => {
  const frame = useCurrentFrame();
  const active = Math.min(Math.floor(frame / framesPerItem), items.length - 1);
  const local = frame % framesPerItem;

  return (
    <AbsoluteFill
      style={{
        justifyContent: "center",
        alignItems: "flex-start",
        paddingLeft: "10%",
        background: PARAMS.background,
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
        {items.map((item, i) => {
          const isActive = i === active;
          const enter = interpolate(local, [0, 8], [0, 1], {
            extrapolateLeft: "clamp",
            extrapolateRight: "clamp",
          });
          return (
            <div
              key={item}
              style={{
                fontSize: isActive ? fontSize : fontSize * 0.72,
                fontWeight: isActive ? 800 : 500,
                color: isActive ? PARAMS.palette.text : PARAMS.palette.muted,
                opacity: isActive ? enter : 1,
                transform: isActive ? `translateX(${(1 - enter) * 40}px)` : "none",
                transition: "none",
              }}
            >
              {item}
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
};
