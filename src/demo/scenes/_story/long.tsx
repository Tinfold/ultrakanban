import { useState } from 'react'
import { AppFrame } from '../../frame/AppFrame'
import { DESKTOP } from '../../frame/sizes'
import { useCamera } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { useAt } from '../../stage/clock'
import { bars } from '../../stage/motion'
import { color } from '../../stage/tokens'
import { BOARD, PERSON, PLAN, TICKETS } from '../../story/ids'
import { type Moment, storyWorld } from '../../story/world'

export const seconds = 48

const MOMENTS: Moment[] = ['planned', 'working', 'review', 'shipped']

/** The pages after the board, two bars each, from bar 10 on. */
const PAGES = [
  `/b/${BOARD}/plans/${PLAN}`,
  `/b/${BOARD}/plans/${PLAN}?revision=1`,
  `/b/${BOARD}?ticket=${TICKETS.syncEngine}`,
  '/overview',
  '/overview/usage',
  '/overview/costs',
  '/settings/setup',
]

/**
 * The story's data in the app, for checking it: the board at its five moments, two bars each, then the plan, a ticket,
 * the overview and the setup. Open it with ?scene=_story.
 */
export default function StoryScene() {
  const [world] = useState(() => storyWorld('empty'))
  const app = useFrameHandle('app')
  const camera = useCamera('app', [{ at: 0, to: 'wide' }])

  const moment = (i: number) => () => app.update(() => storyWorld(MOMENTS[i]))
  useAt(bars(2), moment(0))
  useAt(bars(4), moment(1))
  useAt(bars(6), moment(2))
  useAt(bars(8), moment(3))
  const page = (i: number) => () => app.navigate(PAGES[i])
  useAt(bars(10), page(0))
  useAt(bars(12), page(1))
  useAt(bars(14), page(2))
  useAt(bars(16), page(3))
  useAt(bars(18), page(4))
  useAt(bars(20), page(5))
  useAt(bars(22), page(6))

  return (
    <div style={{ position: 'absolute', inset: 0, background: color.background.dark }}>
      <AppFrame id="app" {...DESKTOP} world={world} route={`/b/${BOARD}`} camera={camera} actor={PERSON} />
    </div>
  )
}
