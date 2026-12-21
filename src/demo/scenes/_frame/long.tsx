import { useState } from 'react'
import { AppFrame } from '../../frame/AppFrame'
import { PHONE } from '../../frame/sizes'
import { useCamera } from '../../frame/use-camera'
import { useFrameHandle } from '../../frame/use-frame-handle'
import { agentRun, boardDetail } from '../../mock/builders'
import { createWorld, withBoard, type DemoWorld } from '../../mock/world'
import { useAt, useFrame } from '../../stage/clock'
import { beats, interpolate } from '../../stage/motion'
import { accent, color, motion, radius, space } from '../../stage/tokens'

export const seconds = 12

const APPLE_PAY = 12

function makeWorld() {
  const shop = boardDetail({
    board: { name: 'Shop' },
    columns: [
      { name: 'Todo', color: 'blue' },
      { name: 'In Progress', color: 'amber' },
      { name: 'Review', color: 'violet' },
      { name: 'Done', color: 'green' },
    ],
    epics: ['Checkout'],
    tickets: [
      { number: 9, title: 'Show the delivery date in the cart', column: 'Todo', tags: ['feature'] },
      {
        number: APPLE_PAY,
        title: 'Add Apple Pay to the checkout',
        description: 'Offer Apple Pay on devices that have it.\n\n- [x] Add the button\n- [ ] Confirm the payment',
        column: 'Todo',
        tags: ['feature'],
        priority: 'high',
        epic: 'Checkout',
      },
      { number: 13, title: 'Round prices per line, not per order', column: 'Todo', tags: ['bug'], epic: 'Checkout' },
      { number: 8, title: 'Remember the last used address', column: 'In Progress', tags: ['feature'], run: agentRun() },
      { number: 7, title: 'Speed up the product search', column: 'Review', tags: ['performance'] },
    ],
  })
  return createWorld([shop])
}

/** The world after the agent has taken the ticket: the first card of the next column. */
function taken(world: DemoWorld): DemoWorld {
  const [detail] = Object.values(world.boardDetails!)
  const inProgress = detail.columns.find(({ name }) => name === 'In Progress')!
  const ticket = detail.tickets.find(({ number }) => number === APPLE_PAY)!
  const moved = { ...ticket, columnId: inProgress.id, assignee: 'claude/opus/medium' }
  return withBoard(world, boardDetail({ ...detail, tickets: [moved, ...detail.tickets.filter((t) => t !== ticket)] }))
}

const PUNCH_IN = beats(4)
const MOVE = beats(8)
const PULL_BACK = beats(14)
const OPEN = beats(17)

/** Shows that the app's frame, its camera and its actions work together. Open it with ?scene=_frame. */
export default function FrameScene() {
  const frame = useFrame()
  const [world] = useState(makeWorld)
  const card = { ticket: APPLE_PAY }
  const app = useFrameHandle('app')
  const camera = useCamera('app', [
    { at: 0, to: 'wide' },
    { at: PUNCH_IN, to: card },
    { at: PULL_BACK, to: 'wide' },
  ])
  // Flat before the punch-in: the box needs a rectangle without perspective.
  const tilt = interpolate(frame, [beats(2), PUNCH_IN - motion.settle], [1, 0], motion.glide)

  useAt(MOVE, () => app.update(taken))
  // The phone shows one column at a time. The app has drawn the card in its new one by now.
  useAt(MOVE + beats(1), () => app.scrollTo(card))
  useAt(OPEN, () => app.click(card))

  const box = app.rect(card)
  return (
    <div style={{ position: 'absolute', inset: 0, background: color.background.dark }}>
      <AppFrame
        id="app"
        {...PHONE}
        world={world}
        route={`/b/${world.boards[0].id}`}
        camera={camera}
        tilt={{ x: 8 * tilt, y: -18 * tilt }}
      />
      {box && (
        <div
          data-tracking-box
          style={{
            position: 'absolute',
            left: box.x - space(1),
            top: box.y - space(1),
            width: box.width + space(2),
            height: box.height + space(2),
            border: `4px solid ${accent}`,
            borderRadius: radius.lg,
          }}
        />
      )}
    </div>
  )
}
