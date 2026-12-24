import { useFrameHandle } from '../../frame/use-frame-handle'
import { Ring } from '../../kit'
import { space } from '../../stage/tokens'
import { targets } from './shared'

/** A ring around the card's checklist count once it says `done`: drawn on a step of the checklist, until the next. */
export function StepRing({ done, from, until }: { done: number; from: number; until?: number }) {
  const app = useFrameHandle('app')
  const rect = app.rect(targets.checklist(done))
  return rect && <Ring rect={rect} from={from} until={until} padding={space(0.5)} corner={4} />
}
