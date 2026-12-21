import { Counter } from '../../kit'
import { useCut } from '../../stage/clock'
import { space, type } from '../../stage/tokens'

/** The size of the count: the biggest step but one, over a caption's 72. */
const SIZE = 112
/** The caption's line (a first caption, 72) and the count's own. */
const CAPTION_LINE = type[72].fontSize * type[72].lineHeight
const LINE = type[SIZE].fontSize * type[SIZE].lineHeight

/**
 * The cost, rolling up to `value` in dollars and cents, in the band at the bottom of the short cut that the caption
 * stands in and the scene's scrim keeps clear of the app: just above the caption, which stays up. It goes in the
 * shell's `caption` slot, which is drawn over the scrim. The count's last frame is `from + frames`.
 */
export function CostCount({ value, from, frames }: { value: number; from: number; frames: number }) {
  const cut = useCut()
  const bottom = cut.safe.bottom + space(2) + CAPTION_LINE + space(6)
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
      {/* Its ticks are the kit's, one every 3 frames: the scene plays a single one where the count lands instead. */}
      <Counter value={value} from={from} frames={frames} size={SIZE} sound={false} format={(n) => `$${n.toFixed(2)}`} />
    </div>
  )
}
