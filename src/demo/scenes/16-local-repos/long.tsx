import { useState, type ReactNode } from 'react'
import { playSound } from '../../audio/cues'
import { AppFrame } from '../../frame/AppFrame'
import { around, type Rect } from '../../frame/camera'
import { DESKTOP } from '../../frame/sizes'
import { useCamera, useSafeArea } from '../../frame/use-camera'
import { APP_LAG, useFrameHandle } from '../../frame/use-frame-handle'
import { Callout, Caption, Cursor, SceneShell, Stamp } from '../../kit'
import { useFrame, useTimeline } from '../../stage/clock'
import { beats } from '../../stage/motion'
import { motion } from '../../stage/tokens'
import { PERSON } from '../../story/ids'
import {
  BOARD,
  CAMERA_ROOM,
  commentShot,
  diffShot,
  handlers,
  mergeBar,
  openingWorld,
  paths,
  pageShot,
  columnsShot,
  merge,
  targets,
  useSettingsOpened,
} from './shared'

/*
 * The long cut, 10 seconds: the board's settings on its local repository (the path, and "Git repository found on
 * main"); the board with the card in Review; its local pull request's page, the diff and then the conversation with
 * a comment; the cursor presses Merge on the bar line at 8 s, and the card is in Done.
 *
 * The scene has three frames of the app, one for each place the film cuts between: the board (its settings are opened
 * while the scene loads, so that it starts on them), the pull request's Files changed tab and its Conversation tab,
 * each loaded before frame 0. A cut shows another frame instead of navigating one: the app takes a few frames to change
 * its page, and a hard cut has to show the next picture on its own frame. The merge is made in the conversation's frame
 * and shown to the board's, which is updated with it.
 */

// 1. 0–3 s, the settings: a punch-in onto the path and its status lands at 1 s; the dialog closes on the beat at 3 s,
// as the pull-back lands.
const PATH_IN = beats(2) - motion.punchIn.frames
const CLOSE = beats(6)
// 2. 3–7.5 s, the board and the pull request: the board whole from 3 s, the card's punch-in lands at 4 s; a cut to the
// page's diff at 5 s (its punch-in lands at 5.5 s), a cut to the conversation at 6.5 s, and the bar's pull-back lands
// at 7.5 s.
const BOARD_IN = CLOSE - motion.pullBack.frames
const CARD_IN = beats(8) - motion.punchIn.frames
const FILES = beats(10)
const DIFF_IN = beats(11) - motion.punchIn.frames
const CONVERSATION = beats(13)
const BAR_IN = beats(15) - motion.pullBack.frames
// 3. 7.5–10 s, Merge on the bar line at 8 s, the board with the card in Done at 9 s, the stamp on the beat at 9.5 s.
const MERGE = beats(16)
const BOARD_AGAIN = beats(18)
const STAMP = beats(19)

/**
 * A frame of the app is painted a frame after the layer that holds it is shown, and stays a frame after it is hidden,
 * and a cut has to land on its own frame. So a layer is shown a frame early, under the one on show, and the one on top
 * goes off a frame early, over the one that is already on: the files and the conversation come on a frame before their
 * cut (each above the layer before), and the board, which is the lowest, comes back on two frames before its cut, as
 * the conversation goes off one frame before.
 */
const LEAD = 1

/** A frame of the app that the stage shows only while `show`; the others stay loaded behind it. */
function Layer({ show, children }: { show: boolean; children: ReactNode }) {
  return <div style={{ position: 'absolute', inset: 0, visibility: show ? 'visible' : 'hidden' }}>{children}</div>
}

export default function LocalReposLong() {
  const frame = useFrame()
  const [world] = useState(openingWorld)
  const board = useFrameHandle('board')
  const files = useFrameHandle('files')
  const convo = useFrameHandle('convo')
  useSettingsOpened(board)
  const safe = useSafeArea()
  const above = { ...safe, height: safe.height - CAMERA_ROOM.long }
  const [mergeAt, setMergeAt] = useState<Rect | null>(null)

  const label = board.rectInFrame({ text: 'Local repository path' })
  const status = board.rectInFrame(targets.status)
  const boardCamera = useCamera('board', [
    { at: 0, to: targets.dialog, area: above },
    // The path and the line under it that says what is there.
    { at: PATH_IN, to: (label && status && around([label, status])) || targets.path, area: above, maxScale: 2.4 },
    // The settings go, and the board is behind them: all of it, then the card in Review.
    { at: BOARD_IN, to: 'wide', area: above },
    { at: CARD_IN, to: targets.card, area: above, maxScale: 2.4 },
    // The board again after the merge: Review, empty now, and Done with the card on top.
    // The shot is moved right, so that the board's right edge is past the stage's.
    {
      at: BOARD_AGAIN,
      to: columnsShot(board) ?? 'wide',
      area: { ...above, x: above.x + 160 },
      maxScale: 2.4,
      move: 'cut',
    },
  ])
  const filesCamera = useCamera('files', [
    // The page: its title, its tabs and the diff, then the diff's text.
    { at: 0, to: pageShot(files) ?? targets.title, area: above },
    { at: DIFF_IN, to: diffShot(files) ?? targets.diff, area: above },
  ])
  const convoCamera = useCamera('convo', [
    // The description and the comment, from the left of the page, then the bar with Merge in it, whole.
    { at: 0, to: commentShot(convo) ?? targets.comment, area: above },
    { at: BAR_IN, to: mergeBar(convo) ?? targets.merge, area: above },
  ])

  useTimeline([
    { at: PATH_IN, run: () => playSound('whoosh') },
    { at: CLOSE - APP_LAG, run: () => board.press('Escape') },
    { at: BOARD_IN, run: () => playSound('whoosh') },
    { at: CARD_IN, run: () => playSound('whoosh') },
    { at: FILES, run: () => playSound('hit') },
    { at: DIFF_IN, run: () => playSound('whoosh') },
    { at: CONVERSATION, run: () => playSound('hit') },
    { at: BAR_IN, run: () => playSound('whoosh') },
    { at: MERGE - beats(1), run: () => setMergeAt(convo.rect(targets.merge)) },
    { at: MERGE - APP_LAG, run: () => convo.click(targets.merge) },
    // The board's frame gets the merge too, behind the conversation: the card is in Done when it is shown again.
    { at: MERGE, run: () => board.update(merge) },
    { at: MERGE + motion.land, run: () => playSound('success') },
    { at: BOARD_AGAIN, run: () => playSound('hit') },
  ])

  const path = board.rect(targets.path)
  const review = board.rect(targets.review)
  const frames = { world, handlers, actor: PERSON, ...DESKTOP }
  return (
    <SceneShell
      scrim="bottom"
      caption={
        <>
          <Caption index={0} until={beats(8)} />
          <Caption index={1} from={beats(8)} />
        </>
      }
    >
      <Layer show={frame <= FILES || frame >= BOARD_AGAIN - 2 * LEAD}>
        <AppFrame id="board" {...frames} route={`/b/${BOARD}`} camera={boardCamera} />
      </Layer>
      <Layer show={frame >= FILES - LEAD && frame <= CONVERSATION}>
        <AppFrame id="files" {...frames} route={paths.files} camera={filesCamera} />
      </Layer>
      <Layer show={frame >= CONVERSATION - LEAD && frame < BOARD_AGAIN - LEAD}>
        <AppFrame id="convo" {...frames} route={paths.conversation} camera={convoCamera} />
      </Layer>
      {path && <Callout text="a folder on your machine is enough" rect={path} side="top" from={0} until={CLOSE + 1} />}
      {mergeAt && <Cursor path={[{ at: MERGE, to: mergeAt, click: true }]} until={MERGE + beats(1)} />}
      <Stamp text="Merged" at={STAMP} center={review ?? undefined} />
    </SceneShell>
  )
}
