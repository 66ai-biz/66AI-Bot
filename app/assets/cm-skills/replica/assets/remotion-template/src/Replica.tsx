import { AbsoluteFill, Sequence } from "remotion";
import { KineticTitle } from "./components/KineticTitle";
import { ListSwitcher } from "./components/ListSwitcher";
import { CardReveal } from "./components/CardReveal";
import { SubtitleTrack } from "./components/SubtitleTrack";
import { PARAMS } from "./params";

type Shot = (typeof PARAMS.shots)[number];

function ShotContent({ kind }: { kind: Shot["kind"] }) {
  if (kind === "title") return <KineticTitle />;
  if (kind === "list") return <ListSwitcher />;
  if (kind === "card") return <CardReveal />;
  return null;
}

/**
 * Top-level replica composition.
 *
 * One <Sequence> per shot from shot-list.json. `useCurrentFrame()` inside a
 * Sequence is sequence-relative — components must stay frame-local so the
 * same markup renders correctly in both the full `Replica` and per-shot
 * `Shot_*` compositions. Do NOT bypass Sequence with manual frame offsets;
 * that breaks the production time path the runtime gate tests.
 */
export const Replica: React.FC<{ onlyShot?: string }> = ({ onlyShot }) => {
  const shots = onlyShot
    ? PARAMS.shots.filter((s) => s.id === onlyShot)
    : PARAMS.shots;

  return (
    <AbsoluteFill style={{ background: PARAMS.background }}>
      {shots.map((shot) => (
        <Sequence
          key={shot.id}
          from={onlyShot ? 0 : shot.from}
          durationInFrames={shot.durationInFrames}
          name={shot.id}
        >
          <ShotContent kind={shot.kind} />
        </Sequence>
      ))}
      {!onlyShot && <SubtitleTrack />}
    </AbsoluteFill>
  );
};
