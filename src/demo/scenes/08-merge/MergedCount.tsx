import { Counter } from '../../kit'
import { useCut } from '../../stage/clock'
import { space, type } from '../../stage/tokens'
import { MERGE_ORDER } from './shared'

/** The size of the count: that of a first caption. */
const SIZE = 72
const LINE = type[SIZE].fontSize * type[SIZE].lineHeight

/**
 * "3 merged", rolling up as the last cards go, in the band at the bottom that the captions stand in and the scene's
 * scrim keeps clear of the app: on the line of a caption, or just above one (`overCaption`) that stays up. It goes in
 * the shell's `caption` slot, which is drawn over the scrim.
 */
export function MergedCount({
  from,
  frames,
  overCaption = false,
}: {
  from: number
  frames?: number
  overCaption?: boolean
}) {
  const cut = useCut()
  const bottom = cut.safe.bottom + space(2) + (overCaption ? LINE + space(6) : 0)
  return (
    <div
      style={{
        position: 'absolute',
        left: cut.safe.left,
        width: cut.width - cut.safe.left - cut.safe.right,
        top: Math.round(cut.height - bottom - LINE),
        textAlign: 'center',
      }}
    >
      <Counter
        value={MERGE_ORDER.length}
        from={from}
        frames={frames}
        size={SIZE}
        sound={false}
        format={(n) => `${n} merged`}
      />
    </div>
  )
}
