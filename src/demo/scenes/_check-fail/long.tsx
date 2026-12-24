import { Callout, Caption, SceneShell } from '../../kit'
import { SoundAt } from '../../kit/SoundAt'
import { useCut, useFrame, useSceneFrames } from '../../stage/clock'
import { accent, motion, space } from '../../stage/tokens'

/*
 * What `npm run demo:check -- --scene _check-fail` has to find: one of each fault, in both cuts. Every other rule passes,
 * so a finding that isn't one of these is a fault of the check.
 */

export const seconds = 8

/** The frames the stage stands still: 60, more than either cut allows. */
const PARK = 120
const PARKED = 60
const CUES = [180, 186, 192, 198]

export default function CheckFailScene() {
  const frame = useFrame()
  const frames = useSceneFrames()
  const cut = useCut()
  const wide = cut.width > cut.height
  const box = { x: cut.width / 2 - space(10), y: cut.height / 2 - space(5), width: space(20), height: space(10) }
  // 3. Moves on every frame but those of the parked stretch.
  const x = frame < PARK ? frame : frame < PARK + PARKED ? PARK : frame - PARKED + 1

  return (
    <SceneShell
      caption={
        <>
          {/* 1. A caption outside the safe area. */}
          <div style={{ position: 'absolute', inset: 0, transform: `translateY(${-cut.safe.top}px)` }}>
            <Caption text="Out of the safe area" position="top" until={75} sound={false} />
          </div>
          {/* 6. Six words for 10 frames: a warning that it can't be read. */}
          <Caption text="Six words cannot be read here" index={1} from={195} until={205} sound={false} />
        </>
      }
    >
      {/* 4. Four sounds within a second. */}
      {CUES.map((at) => (
        <SoundAt key={at} frame={at} sound="tick" />
      ))}
      <div
        style={{
          position: 'absolute',
          left: space(2) + x * 2,
          bottom: space(2),
          width: space(2),
          height: space(2),
          borderRadius: space(1),
          background: accent,
        }}
      />
      <div
        style={{
          position: 'absolute',
          inset: 0,
          // 2. A callout in 14 px type.
          transform: `scale(${14 / (wide ? 28 : 36)})`,
          transformOrigin: `${box.x + box.width / 2}px ${box.y + box.height / 2}px`,
        }}
      >
        <Callout text="Fourteen pixel type" rect={box} from={66} until={PARK} sound={false} />
      </div>
      {/* 5. Half-way in on the last frame: its label is one frame into its arrival. */}
      <Callout text="Half-way in" rect={box} from={frames - 1 - motion.draw.frames - 1} sound={false} />
    </SceneShell>
  )
}
