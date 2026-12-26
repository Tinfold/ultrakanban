/** How repeat settings read, and turning set days and a time into a cron expression and back. */
import type { Repeat, RepeatEnd, RepeatSchedule } from '@shared/domain'
import { localTimeZone, nextRepeat } from '@shared/repeat'

/** What people set of a ticket's `Repeat`; the server counts its runs and works out the next one. */
export type RepeatSetting = Pick<Repeat, 'schedule' | 'timeZone' | 'end'>

/** Days of the week as cron numbers them, in the order they are shown. */
export const WEEKDAYS = [
  { day: 1, short: 'Mon', name: 'Monday' },
  { day: 2, short: 'Tue', name: 'Tuesday' },
  { day: 3, short: 'Wed', name: 'Wednesday' },
  { day: 4, short: 'Thu', name: 'Thursday' },
  { day: 5, short: 'Fri', name: 'Friday' },
  { day: 6, short: 'Sat', name: 'Saturday' },
  { day: 0, short: 'Sun', name: 'Sunday' },
] as const

export interface SetDays {
  /** 0 (Sunday) to 6, in ascending order. */
  days: number[]
  /** `HH:mm`, as time fields have it. */
  time: string
}

/** E.g. `0 9 * * 1` for Mondays at 09:00. */
export function setDaysToCron({ days, time }: SetDays) {
  const [hour, minute] = time.split(':').map(Number)
  const unique = [...new Set(days)].sort((a, b) => a - b)
  return `${minute} ${hour} * * ${unique.length === 7 ? '*' : unique.join(',')}`
}

/** A day of the week in a cron expression: 0 to 7 (0 and 7 are Sunday) or a name. NaN when it is neither. */
function cronDay(value: string) {
  const named = WEEKDAYS.find(({ short }) => short.toLowerCase() === value.toLowerCase())
  return named ? named.day : /^[0-7]$/.test(value) ? Number(value) : NaN
}

/** The set days and time a cron expression stands for, or null when it is more than that, e.g. every hour. */
export function cronToSetDays(expression: string): SetDays | null {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\S+)$/.exec(expression.trim().replace(/\s+/g, ' '))
  if (!match) return null
  const [minute, hour] = [Number(match[1]), Number(match[2])]
  if (minute > 59 || hour > 23) return null
  const days = new Set<number>()
  for (const part of match[3] === '*' ? ['0-6'] : match[3].split(',')) {
    const bounds = part.split('-')
    const from = cronDay(bounds[0])
    // `FRI-SUN` ends on the Sunday after, not the one before.
    const to = bounds.length > 1 && cronDay(bounds[1]) === 0 ? 7 : cronDay(bounds.at(-1)!)
    if (bounds.length > 2 || !(from <= to)) return null
    for (let day = from; day <= to; day++) days.add(day % 7)
  }
  return {
    days: [...days].sort((a, b) => a - b),
    time: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  }
}

/** A schedule in a few words: `Every 2 weeks`, `Mon 9:00`, or the cron expression when it isn't set days. */
export function formatSchedule(schedule: RepeatSchedule) {
  if (schedule.kind === 'interval') {
    const { every, unit } = schedule
    return every === 1 ? `Every ${unit.slice(0, -1)}` : `Every ${every} ${unit}`
  }
  const set = cronToSetDays(schedule.expression)
  if (!set) return schedule.expression
  const days =
    set.days.length === 7
      ? 'Every day'
      : set.days.join() === '1,2,3,4,5'
        ? 'Mon–Fri'
        : WEEKDAYS.filter(({ day }) => set.days.includes(day))
            .map(({ short }) => short)
            .join(', ')
  return `${days} ${set.time.replace(/^0/, '')}`
}

const YEAR_SHOWN_AFTER_MS = 300 * 24 * 60 * 60_000

/** A run's date and time in a time zone, e.g. `4 Jan, 14:00`; with its year when it is most of a year away. */
export function formatRunTime(at: Date, timeZone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(at)
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((other) => other.type === type)?.value ?? ''
  const year = Math.abs(at.getTime() - now.getTime()) > YEAR_SHOWN_AFTER_MS ? ` ${part('year')}` : ''
  return `${part('day')} ${part('month')}${year}, ${Number(part('hour'))}:${part('minute').padStart(2, '0')}`
}

/** A day (YYYY-MM-DD) as `4 Jan 2027`. */
function formatDay(day: string) {
  const [date] = formatRunTime(new Date(`${day}T00:00:00Z`), 'UTC', new Date(0)).split(',')
  return date
}

/** When a repeat ends, to go after its schedule: `5 times` or `until 4 Jan 2027`; null when it never does. */
export function formatEnd(end: RepeatEnd | null) {
  if (!end) return null
  if ('after' in end) return end.after === 1 ? 'once' : `${end.after} times`
  return `until ${formatDay(end.on)}`
}

/** The next run after `from`; null when there is none, or it can't be told (e.g. a time zone unknown to this browser). */
export function nextRunOf(repeat: Omit<Repeat, 'nextAt'>, from: Date) {
  try {
    return nextRepeat(repeat, from)
  } catch {
    return null
  }
}

/** The next `count` runs after `from`, fewer when the repeat ends before. Only for schedules that don't wait for done. */
export function upcomingRuns(repeat: Omit<Repeat, 'nextAt'>, count: number, from = new Date()) {
  const runs: Date[] = []
  while (runs.length < count) {
    const next = nextRunOf({ ...repeat, runs: repeat.runs + runs.length }, runs.at(-1) ?? from)
    if (!next) break
    runs.push(next)
  }
  return runs
}

/** Which of the columns that matter to a repeat its ticket is in. */
export type RepeatPlace = 'done' | 'cancelled' | 'other'

/** Whether a repeat has ended, and one line on when it runs next. */
export function repeatStatus(
  repeat: Repeat,
  place: RepeatPlace,
  { pullRequestOpen = false, now = new Date() } = {},
): { ended: boolean; text: string } {
  const { schedule, timeZone, end, runs } = repeat
  const next = place === 'done' ? repeat.nextAt && new Date(repeat.nextAt) : nextRunOf(repeat, now)
  if (!next) {
    const why = !end
      ? 'no next run time'
      : 'after' in end
        ? `after ${end.after} ${end.after === 1 ? 'repeat' : 'repeats'}`
        : `last day ${formatDay(end.on)}`
    return { ended: true, text: `Repeat has ended (${why})` }
  }
  if (place === 'cancelled') return { ended: false, text: "Doesn't repeat in this column" }

  const left = end && 'after' in end ? end.after - runs : null
  const suffix = left === null ? '' : ` · ${left} ${left === 1 ? 'repeat' : 'repeats'} left`
  const zone = timeZone === localTimeZone() ? '' : ` (${timeZone})`
  const text =
    place === 'other'
      ? schedule.kind === 'interval'
        ? 'Counts from when it is done'
        : `Runs at the next set time after it is done${zone}`
      : next > now
        ? `Runs again ${formatRunTime(next, timeZone, now)}${zone}`
        : pullRequestOpen
          ? 'Runs again once its pull request is merged or closed'
          : 'Runs again within a minute'
  return { ended: false, text: text + suffix }
}
