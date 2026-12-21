import type { TerminalLine } from '../../kit'
import { beats, interpolate } from '../../stage/motion'
import { motion } from '../../stage/tokens'

/*
 * The terminals of the long cut's first 8 seconds: the only thing in the film that isn't the app. Windows slam in, tilted
 * and overlapping, each printing made-up agent output; from 4 s there are more of them and they jitter (a shake worked
 * out from the frame), and a few lines turn red. Nothing in them is real: no names, paths or keys.
 */

/** What an agent prints while it works. Each window reads the pool from a place of its own. */
const POOL = [
  'Reading src/sync/queue.ts',
  'Running tests',
  'Editing 14 files',
  'Reading src/store/notes.ts',
  'Planning the change',
  'Running lint',
  'Editing src/app/boot.ts',
  'Installing dependencies',
  'Reading src/editor/toolbar.tsx',
  'Running the build',
  'Editing src/sync/ping.ts',
  'Searching for usages',
  'Reading package.json',
  'Writing tests',
  'Editing 3 files',
  'Reading src/app/service-worker.ts',
  'Checking types',
  'Running tests again',
  'Reading e2e/offline.spec.ts',
  'Editing src/store/indexeddb.ts',
  'Thinking…',
  'Reading src/sync/connection.ts',
  'Fixing the failing test',
  'Editing 9 files',
  'Committing changes',
  'Reading docs/offline.md',
  'Editing src/editor/Badge.tsx',
  'Running tests (3 failed)',
  'Pushing the branch',
  'Opening a pull request',
] as const

/** The lines that turn red, made up like the rest. */
const FAILURES = {
  conflict: 'merge conflict in sync.ts',
  branch: 'which branch was this?',
  tokens: 'tokens spent: ?',
  tests: 'tests failing, again',
  who: 'who changed queue.ts?',
} as const

export interface TerminalWindow {
  title: string
  /** The frame it slams in, on a beat. */
  start: number
  x: number
  y: number
  width: number
  height: number
  /** Degrees. */
  tilt: number
  /** Red lines of this window: the frame and the line. */
  failures?: [number, string][]
}

/** Five slam in on the first five beats; from 4 s six more pile up. */
export const WINDOWS: readonly TerminalWindow[] = [
  { title: 'agent 1', start: beats(0), x: 60, y: 90, width: 700, height: 400, tilt: -4 },
  { title: 'agent 2', start: beats(1), x: 560, y: 250, width: 700, height: 400, tilt: 3 },
  { title: 'agent 3', start: beats(2), x: 1040, y: 80, width: 700, height: 400, tilt: -2.5 },
  { title: 'agent 4', start: beats(3), x: 1180, y: 430, width: 700, height: 400, tilt: 4 },
  { title: 'agent 5', start: beats(4), x: 280, y: 470, width: 700, height: 400, tilt: -3 },
  {
    title: 'agent 6',
    start: beats(8),
    x: 700,
    y: 60,
    width: 640,
    height: 360,
    tilt: 2,
    failures: [[beats(11), FAILURES.conflict]],
  },
  {
    title: 'agent 7',
    start: beats(10),
    x: 1240,
    y: 180,
    width: 640,
    height: 360,
    tilt: -5,
    failures: [[beats(12), FAILURES.tests]],
  },
  {
    title: 'agent 8',
    start: beats(11),
    x: 40,
    y: 400,
    width: 640,
    height: 360,
    tilt: 5,
    failures: [[beats(13) - 5, FAILURES.branch]],
  },
  {
    title: 'agent 9',
    start: beats(12),
    x: 760,
    y: 500,
    width: 640,
    height: 360,
    tilt: -2,
    failures: [
      [beats(13) + 4, FAILURES.tokens],
      [beats(15), FAILURES.who],
    ],
  },
  {
    title: 'agent 10',
    start: beats(14),
    x: 50,
    y: 30,
    width: 640,
    height: 360,
    tilt: -4,
    failures: [[beats(15) + 2, FAILURES.conflict]],
  },
  {
    title: 'agent 11',
    start: beats(15),
    x: 1130,
    y: 520,
    width: 640,
    height: 360,
    tilt: 3,
    failures: [[beats(15) + 4, FAILURES.branch]],
  },
]

/** The frame the stack's camera pulls back (it lands at `PULL_BACK + motion.pullBack.frames`), and when it zooms again. */
export const PULL_BACK = beats(8) - motion.pullBack.frames
const RISE = beats(13)

/** The lines of a window: a command, then a line of output every 9 to 13 frames, with its red lines among them. */
export function linesOf(window: TerminalWindow, index: number, end: number): TerminalLine[] {
  const lines: TerminalLine[] = [{ at: window.start + 6, type: `agent run task-${index + 1}` }]
  const red = window.failures ?? []
  for (let k = 0, at = window.start + 26; at < end; k++, at += 9 + ((k * 5 + index * 3) % 5)) {
    // Output makes room for a red line at its frame.
    if (red.some(([frame]) => Math.abs(frame - at) < 6)) continue
    const tone = k % 9 === 4 ? 'muted' : k % 11 === 7 ? 'success' : undefined
    lines.push({ at, print: k % 11 === 7 ? 'Tests: all passed' : POOL[(index * 11 + k * 7) % POOL.length], tone })
  }
  for (const [at, print] of red) lines.push({ at, print, tone: 'failure' })
  return lines.sort((a, b) => a.at - b.at)
}

/** The shake of the stack: nothing at 3 s, a clear jitter by the cut. Pure functions of the frame. */
export function jitter(frame: number, index: number) {
  const amount = interpolate(frame, [beats(6), beats(15)], [0, 1])
  return {
    x: Math.round(amount * 7 * Math.sin(frame * 2.3 + index * 1.9)),
    y: Math.round(amount * 6 * Math.sin(frame * 3.1 + index * 2.7)),
    turn: amount * 0.7 * Math.sin(frame * 1.7 + index * 0.9),
  }
}

/** How big the stack is: a slow push, a pull-back to fit the new windows, and a zoom in on the mess as the riser climbs. */
export function stackScale(frame: number): number {
  const push = interpolate(frame, [0, PULL_BACK], [1, 1.03])
  const pulled = interpolate(frame, [PULL_BACK, beats(8)], [push, 0.88], motion.pullBack)
  if (frame < RISE) return interpolate(frame, [beats(8), RISE], [pulled, 0.9])
  return interpolate(frame, [RISE, beats(16)], [0.9, 1.08], { easing: motion.glide.easing })
}
