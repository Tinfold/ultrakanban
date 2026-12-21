import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Repeat } from '@shared/domain'
import { cronProblem, localTimeZone } from '@shared/repeat'
import {
  cronToSetDays,
  formatEnd,
  formatRunTime,
  formatSchedule,
  repeatStatus,
  setDaysToCron,
  upcomingRuns,
} from './repeat.ts'

const cron = (expression: string) => ({ kind: 'cron', expression }) as const
const repeat = (over: Partial<Repeat> = {}): Repeat => ({
  schedule: { kind: 'interval', every: 2, unit: 'weeks' },
  timeZone: localTimeZone(),
  end: null,
  runs: 0,
  nextAt: null,
  ...over,
})

describe('set days as cron', () => {
  test('turns days and a time into an expression', () => {
    assert.equal(setDaysToCron({ days: [1], time: '09:00' }), '0 9 * * 1')
    assert.equal(setDaysToCron({ days: [5, 0, 1], time: '17:05' }), '5 17 * * 0,1,5')
    assert.equal(setDaysToCron({ days: [1, 2, 3, 4, 5, 6, 0], time: '00:30' }), '30 0 * * *')
  })
  test('and back', () => {
    for (const set of [
      { days: [1], time: '09:00' },
      { days: [0, 1, 5], time: '17:05' },
      { days: [0, 1, 2, 3, 4, 5, 6], time: '00:30' },
    ]) {
      assert.equal(cronProblem(setDaysToCron(set)), null)
      assert.deepEqual(cronToSetDays(setDaysToCron(set)), set)
    }
  })
  test('reads ranges, names and 7 for Sunday', () => {
    assert.deepEqual(cronToSetDays(' 0  9 * * 1-5 '), { days: [1, 2, 3, 4, 5], time: '09:00' })
    assert.deepEqual(cronToSetDays('0 9 * * MON,wed'), { days: [1, 3], time: '09:00' })
    assert.deepEqual(cronToSetDays('0 9 * * 5-7'), { days: [0, 5, 6], time: '09:00' })
    assert.deepEqual(cronToSetDays('0 9 * * 0'), { days: [0], time: '09:00' })
  })
  test('is null for anything else', () => {
    for (const expression of [
      '0 * * * 1',
      '*/5 9 * * 1',
      '0 9 1 * *',
      '0 9 * 1 1',
      '0 9 * * 1#2',
      '0 9 * * 5-1',
      '0 9 * * 1-3-5',
      '0 9 * * 8',
      '0 9 * * 1,',
      '60 9 * * 1',
      '0 24 * * 1',
      '',
    ])
      assert.equal(cronToSetDays(expression), null, expression)
  })
})

describe('wording', () => {
  test('of schedules', () => {
    assert.equal(formatSchedule({ kind: 'interval', every: 2, unit: 'weeks' }), 'Every 2 weeks')
    assert.equal(formatSchedule({ kind: 'interval', every: 1, unit: 'days' }), 'Every day')
    assert.equal(formatSchedule(cron('0 9 * * 1')), 'Mon 9:00')
    assert.equal(formatSchedule(cron('30 14 * * 0,3')), 'Wed, Sun 14:30')
    assert.equal(formatSchedule(cron('5 0 * * 1-5')), 'Mon–Fri 0:05')
    assert.equal(formatSchedule(cron('0 9 * * *')), 'Every day 9:00')
    assert.equal(formatSchedule(cron('0 9 1 * *')), '0 9 1 * *')
  })
  test('of ends', () => {
    assert.equal(formatEnd(null), null)
    assert.equal(formatEnd({ after: 1 }), 'once')
    assert.equal(formatEnd({ after: 5 }), '5 times')
    assert.equal(formatEnd({ on: '2027-01-04' }), 'until 4 Jan 2027')
  })
  test('of run times, in the time zone', () => {
    const now = new Date('2026-12-21T12:00:00Z')
    assert.equal(formatRunTime(new Date('2027-01-04T13:00:00Z'), 'Europe/Berlin', now), '4 Jan, 14:00')
    assert.equal(formatRunTime(new Date('2027-01-04T00:05:00Z'), 'UTC', now), '4 Jan, 0:05')
    assert.equal(formatRunTime(new Date('2028-02-29T09:00:00Z'), 'UTC', now), '29 Feb 2028, 9:00')
  })
})

describe('upcomingRuns', () => {
  const from = new Date('2026-12-21T12:00:00Z') // a Monday
  const weekly = { schedule: cron('0 9 * * 1'), timeZone: 'UTC', end: null, runs: 0 }
  const days = (over: object, count = 3) =>
    upcomingRuns({ ...weekly, ...over }, count, from).map((at) => at.toISOString().slice(0, 10))
  test('gives the next few', () => assert.deepEqual(days({}), ['2026-12-28', '2027-01-04', '2027-01-11']))
  test('stops where the repeat ends', () => {
    assert.deepEqual(days({ end: { after: 3 }, runs: 1 }), ['2026-12-28', '2027-01-04'])
    assert.deepEqual(days({ end: { on: '2027-01-04' } }), ['2026-12-28', '2027-01-04'])
    assert.deepEqual(days({ end: { on: '2026-12-22' } }), [])
  })
})

describe('repeatStatus', () => {
  const now = new Date('2026-12-21T12:00:00Z')
  const text = (over: Partial<Repeat>, place: 'done' | 'cancelled' | 'other', options = {}) =>
    repeatStatus(repeat(over), place, { now, ...options })
  const nextAt = '2027-01-04T14:00:00.000Z'

  test('in the done column gives the next run', () => {
    const at = formatRunTime(new Date(nextAt), localTimeZone(), now)
    assert.deepEqual(text({ nextAt }, 'done'), { ended: false, text: `Runs again ${at}` })
    assert.equal(text({ nextAt, end: { after: 5 }, runs: 2 }, 'done').text, `Runs again ${at} · 3 repeats left`)
    const zone = localTimeZone() === 'Asia/Tokyo' ? 'Asia/Seoul' : 'Asia/Tokyo'
    assert.equal(text({ nextAt, timeZone: zone }, 'done').text, `Runs again 4 Jan, 23:00 (${zone})`)
  })
  test('says what an overdue run waits for', () => {
    const past = { nextAt: '2026-12-21T11:59:30.000Z' }
    assert.equal(text(past, 'done').text, 'Runs again within a minute')
    assert.equal(
      text(past, 'done', { pullRequestOpen: true }).text,
      'Runs again once its pull request is merged or closed',
    )
  })
  test('elsewhere says what the schedule counts from', () => {
    assert.equal(text({}, 'other').text, 'Counts from when it is done')
    assert.equal(
      text({ schedule: cron('0 9 * * 1'), end: { after: 1 } }, 'other').text,
      'Runs at the next set time after it is done · 1 repeat left',
    )
    assert.deepEqual(text({}, 'cancelled'), { ended: false, text: "Doesn't repeat in this column" })
  })
  test('says when the repeat has ended, in any column', () => {
    for (const place of ['done', 'cancelled', 'other'] as const) {
      assert.deepEqual(text({ end: { after: 2 }, runs: 2 }, place), {
        ended: true,
        text: 'Repeat has ended (after 2 repeats)',
      })
      assert.deepEqual(text({ end: { on: '2026-12-01' } }, place), {
        ended: true,
        text: 'Repeat has ended (last day 1 Dec 2026)',
      })
    }
  })
})
