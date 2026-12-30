import { Composition } from "remotion";
import { Replica } from "./Replica";
import { PARAMS } from "./params";

/**
 * Compositions:
 * - `Replica`: the full reference segment. fps/size MUST come from the
 *   timebase-locked probe (Stage 1), never guesses.
 * - `Shot_*`: one per shot from the shot list, rendered from frame 0 —
 *   used for independent segment renders during the runtime gate.
 *
 * Populate src/params.ts from the disassembly report before rendering.
 */
export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition
        id="Replica"
        component={Replica}
        durationInFrames={PARAMS.totalFrames}
        fps={PARAMS.fps}
        width={PARAMS.width}
        height={PARAMS.height}
        defaultProps={{}}
      />
      {PARAMS.shots.map((shot) => (
        <Composition
          key={shot.id}
          id={`Shot_${shot.id}`}
          component={Replica}
          durationInFrames={shot.durationInFrames}
          fps={PARAMS.fps}
          width={PARAMS.width}
          height={PARAMS.height}
          defaultProps={{ onlyShot: shot.id }}
        />
      ))}
    </>
  );
};
