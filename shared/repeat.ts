import { Cron } from 'croner'
import type { Repeat, RepeatSchedule } from './domain.ts'

/** When repeating tickets run next (see `Repeat`). Free of server code: the UI previews run times with it too. */

const MINUTE_MS = 60_000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS

const UNIT_MS = { minutes: MINUTE_MS, hours: HOUR_MS, days: DAY_MS, weeks: 7 * DAY_MS } as const

/** The time zone this code runs in. */
export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Whether `name` is the IANA name of a time zone known here, e.g. `Europe/Berlin`; offsets such as `+01:00` aren't. */
export function isTimeZone(name: string) {
  if (!/^[a-z]/i.test(name)) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: name })
    return true
  } catch {
    return false
  }
}

const cron = (expression: string, timezone: string) => new Cron(expression, { mode: '5-part', timezone })

/** What is wrong with a cron expression, for people, or null when it can be used. */
export function cronProblem(expression: string): string | null {
  if (expression.trim().split(/\s+/).length !== 5) {
    return 'A cron expression has five fields: minute, hour, day of month, month and day of week, e.g. "0 9 * * 1"'
  }
  try {
    if (cron(expression, 'UTC').nextRun(new Date())) return null
  } catch (error) {
    return `Not a valid cron expression: ${(error as Error).message.replace(/^\w+: /, '')}`
  }
  return `The cron expression "${expression}" never matches a date`
}

/** The date and time `at` is in a time zone, as if it were UTC. */
function wallClock(at: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(at)
  const part = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((other) => other.type === type)!.value)
  const seconds = Date.UTC(part('year'), part('month') - 1, part('day'), part('hour'), part('minute'), part('second'))
  return seconds + (((at % 1000) + 1000) % 1000)
}

/**
 * When a time zone's clocks show `wall` (see `wallClock`): the first time if they show it twice, and as much later as
 * they skip if they never do, around a daylight saving change.
 */
function fromWallClock(wall: number, timeZone: string) {
  const offsetAt = (at: number) => wallClock(at, timeZone) - at
  const before = wall - offsetAt(wall - DAY_MS)
  const after = wall - offsetAt(wall + DAY_MS)
  return [before, after].sort((a, b) => a - b).find((at) => wallClock(at, timeZone) === wall) ?? before
}

/** `months` calendar months after `from` in a time zone, at the same time of day; at most the month's last day. */
function addMonths(from: number, months: number, timeZone: string) {
  const wall = new Date(wallClock(from, timeZone))
  const day = wall.getUTCDate()
  wall.setUTCDate(1)
  wall.setUTCMonth(wall.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(wall.getUTCFullYear(), wall.getUTCMonth() + 1, 0)).getUTCDate()
  wall.setUTCDate(Math.min(day, lastDay))
  return fromWallClock(wall.getTime(), timeZone)
}

/** The first run of a schedule after `from`; null if a cron expression has none. Throws if the schedule is invalid. */
export function nextRun(schedule: RepeatSchedule, timeZone: string, from: Date): Date | null {
  if (schedule.kind === 'cron') return cron(schedule.expression, timeZone).nextRun(from)
  const { every, unit } = schedule
  return new Date(
    unit === 'months' ? addMonths(from.getTime(), every, timeZone) : from.getTime() + every * UNIT_MS[unit],
  )
}

/** The day (YYYY-MM-DD) it is at `at` in a time zone. */
const dayIn = (at: Date, timeZone: string) =>
  new Date(wallClock(at.getTime(), timeZone)).toISOString().slice(0, 'YYYY-MM-DD'.length)

/** The next run of a repeating ticket after `from`; null once its repeat has ended (see `Repeat.end`). */
export function nextRepeat(repeat: Omit<Repeat, 'nextAt'>, from: Date): Date | null {
  const { schedule, timeZone, end, runs } = repeat
  if (end && 'after' in end && runs >= end.after) return null
  const next = nextRun(schedule, timeZone, from)
  return next && end && 'on' in end && dayIn(next, timeZone) > end.on ? null : next
}
