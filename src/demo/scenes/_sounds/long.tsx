import { useSound } from '../../audio/cues'
import { SOUND_IDS, type SoundId } from '../../audio/ids'
import { SceneShell } from '../../kit'
import { fitSize } from '../../kit/text'
import { useCut, useFrame } from '../../stage/clock'
import { bars, interpolate } from '../../stage/motion'
import { color, font, motion, space, type } from '../../stage/tokens'

/** The sounds with a second candidate in audio/sfx/alternates. A cue can't name one, so their bars are silent. */
const ALTERNATES: SoundId[] = ['slide-stone', 'slide-metal', 'slam', 'hit']

const items = [
  ...SOUND_IDS.map((id) => ({ id, alternate: false })),
  ...ALTERNATES.map((id) => ({ id, alternate: true })),
]

/** A bar of 2 s each. */
export const seconds = items.length * 2

/** Every sound effect by name, its cue on the bar line, then the alternates. Open it with ?scene=_sounds. */
export default function SoundsScene() {
  const frame = useFrame()
  const { width, safe } = useCut()
  const index = Math.min(items.length - 1, Math.floor(frame / bars(1)))
  const { id, alternate } = items[index]
  const rise = interpolate(frame - bars(index), [0, motion.snap.frames], [space(4), 0], motion.snap)

  return (
    <SceneShell>
      <div
        style={{
          position: 'absolute',
          inset: `${safe.top}px ${safe.right}px ${safe.bottom}px ${safe.left}px`,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space(3),
          whiteSpace: 'nowrap',
          transform: `translateY(${Math.round(rise)}px)`,
        }}
      >
        <div style={{ ...type[fitSize(id, width - safe.left - safe.right)], fontWeight: font.weight.display }}>
          {id}
        </div>
        <div style={{ ...type[36], fontWeight: font.weight.label, color: color.muted.dark }}>
          {alternate ? 'alternate, not in the film' : `${index + 1} of ${SOUND_IDS.length}`}
        </div>
      </div>
      {SOUND_IDS.map((sound, i) => (
        <Cue key={sound} frame={bars(i)} id={sound} />
      ))}
    </SceneShell>
  )
}

function Cue({ frame, id }: { frame: number; id: SoundId }) {
  useSound(frame, id)
  return null
}
