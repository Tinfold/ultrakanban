import { useSafeArea } from '../../frame/use-camera'
import { Chips } from '../../kit'
import { useCut } from '../../stage/clock'
import { space } from '../../stage/tokens'

/** The beat's label, at the top of the safe area, six frames after the cut. */
export function BeatChip({
  text,
  at,
  until,
  sound,
  x,
}: {
  text: string
  at: number
  until?: number
  sound?: false
  /** The middle of the label across the stage; the middle of the stage by default. */
  x?: number
}) {
  const cut = useCut()
  const safe = useSafeArea()
  return (
    <Chips
      items={[text]}
      from={at + 6}
      until={until}
      sound={sound}
      center={{ x: x ?? cut.width / 2, y: safe.y + space(5) }}
    />
  )
}
