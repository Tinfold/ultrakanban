import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { Guardrails, GuardrailValues, UnmanagedSlice } from '@shared/domain'
import {
  draftValues,
  enforcementNote,
  formatLimit,
  GB,
  guardrailChanges,
  hitOutcome,
  hostSummary,
  inEffectWarning,
  initialPerRun,
  limitErrors,
  limitProblem,
  limitScale,
  memoryOverLimit,
  NO_EDITS,
  parseLimitInput,
  resetEdits,
  scalePercent,
  sliceLimits,
  sliceOverCombined,
  usageText,
} from './guardrails.ts'

const defaults: GuardrailValues = {
  memoryMaxBytes: 18.5 * GB,
  swapMaxBytes: 2 * GB,
  cpuCores: 14,
  tasksMax: 8192,
  perRun: null,
  minFreeDiskBytes: 46.4 * GB,
  maxParallelRuns: 4,
}
const NO_SETTINGS = {
  memoryMaxBytes: null,
  swapMaxBytes: null,
  cpuCores: null,
  tasksMax: null,
  perRun: null,
  minFreeDiskBytes: null,
  maxParallelRuns: null,
}
const host: Guardrails['host'] = {
  platform: 'linux',
  kind: 'systemd',
  memoryBytes: Math.round(31.07 * GB),
  swapBytes: 8 * GB,
  cpuCores: 16,
  diskBytes: 930 * GB,
  diskFreeBytes: 412 * GB,
  reportedAt: '2026-12-30T12:00:00.000Z',
}
const state = { host, defaults, effective: defaults, settings: NO_SETTINGS }
const usage = { memoryBytes: 6.2 * GB, swapBytes: 0, cpuCores: 3.4, tasks: 1, runs: 2, at: host.reportedAt }
const inEffect = { ...defaults, memoryHighBytes: null }
const slice: UnmanagedSlice = {
  unit: 'app-ultrakanban-heavy.slice',
  memoryMaxBytes: 24 * GB,
  memoryHighBytes: null,
  swapMaxBytes: 0,
  cpuCores: null,
  tasksMax: null,
  memoryBytes: GB,
}

describe('values', () => {
  test('sizes read in GB with a decimal where there is one, the rest as counts', () => {
    assert.equal(formatLimit('memoryMaxBytes', 18.5 * GB), '18.5 GB')
    assert.equal(formatLimit('minFreeDiskBytes', host.diskBytes), '930 GB')
    assert.equal(formatLimit('cpuCores', 1), '1 CPU')
    assert.equal(formatLimit('tasksMax', 8192), '8192 processes')
    assert.equal(formatLimit('maxParallelRuns', 4), '4 runs')
  })

  test('typed values: decimals for sizes only, nothing for what is no number, the total as it reads', () => {
    assert.equal(parseLimitInput('memoryMaxBytes', ' 18,5 ', host.memoryBytes), 18.5 * GB)
    assert.equal(parseLimitInput('cpuCores', '3.6', 16), 4)
    assert.equal(parseLimitInput('cpuCores', '', 16), null)
    assert.equal(parseLimitInput('cpuCores', 'many', 16), null)
    assert.equal(parseLimitInput('memoryMaxBytes', '31.1', host.memoryBytes), host.memoryBytes)
  })

  test('the machine in a line', () => {
    assert.equal(hostSummary(host), '31.1 GB memory · 8 GB swap · 16 CPUs · 412 GB of 930 GB disk free')
    assert.match(hostSummary({ ...host, swapBytes: 0 }), /no swap/)
  })
})

describe('sliders', () => {
  test('end at the total of the machine, in their steps', () => {
    const memory = limitScale('memoryMaxBytes', state)
    assert.deepEqual([memory.step, memory.max, memory.total], [GB / 2, host.memoryBytes, host.memoryBytes])
    assert.equal(limitScale('swapMaxBytes', state).max, 8 * GB)
    assert.deepEqual(limitScale('cpuCores', state), { floor: 1, step: 1, max: 16, total: 16, ceiling: 16 })
    assert.equal(limitScale('minFreeDiskBytes', state).max, 930 * GB)
  })

  test('without a total, have room for a greater value set before', () => {
    assert.equal(limitScale('tasksMax', state).max, 32_768)
    assert.equal(limitScale('tasksMax', { host, effective: { ...defaults, tasksMax: 50_000 } }).max, 50_000)
    assert.equal(limitScale('maxParallelRuns', state).max, 16)
    assert.equal(limitScale('maxParallelRuns', { host: null, effective: null }).max, 4)
  })

  test('of a single run end at the combined limit', () => {
    assert.equal(limitScale('memoryMaxBytes', state, 8 * GB).max, 8 * GB)
    assert.equal(limitScale('tasksMax', state, 128).floor, 128)
  })

  test('place values between 0 and 100 percent', () => {
    assert.equal(scalePercent(4, 16), 25)
    assert.equal(scalePercent(20, 16), 100)
    assert.equal(scalePercent(1, 0), 0)
  })

  test('refuse values out of range, in readable units', () => {
    const problem = (limit: 'memoryMaxBytes' | 'cpuCores' | 'tasksMax', value: number) =>
      limitProblem(limit, value, limitScale(limit, state))
    assert.equal(problem('memoryMaxBytes', 18 * GB), null)
    assert.equal(problem('memoryMaxBytes', 40 * GB), 'Can’t be above the machine’s 31.1 GB')
    assert.equal(problem('memoryMaxBytes', 0), 'Can’t be below 0.5 GB')
    assert.equal(problem('cpuCores', 0), 'Can’t be below 1 CPU')
    assert.equal(problem('cpuCores', 0.5), null)
    assert.equal(problem('tasksMax', 5_000_000), 'Can’t be above 4194304 processes')
  })
})

describe('changes', () => {
  test('are none without edits, or with edits back to what holds', () => {
    assert.equal(guardrailChanges(state, NO_EDITS), null)
    assert.equal(guardrailChanges(state, { values: { cpuCores: 14 }, perRun: {} }), null)
    assert.equal(guardrailChanges({ ...state, defaults: null, effective: null }, NO_EDITS), null)
  })

  test('save a recommended value as the default', () => {
    const set = { ...state, settings: { ...NO_SETTINGS, cpuCores: 8 }, effective: { ...defaults, cpuCores: 8 } }
    assert.deepEqual(guardrailChanges(set, { values: { cpuCores: 14, tasksMax: 512 }, perRun: {} }), {
      cpuCores: null,
      tasksMax: 512,
    })
  })

  test('of a reset put everything set back, per-run limits too', () => {
    const perRun = { memoryMaxBytes: 4 * GB, swapMaxBytes: null, cpuCores: null, tasksMax: null }
    const set = {
      ...state,
      settings: { ...NO_SETTINGS, cpuCores: 8, perRun },
      effective: { ...defaults, cpuCores: 8, perRun },
    }
    assert.deepEqual(guardrailChanges(set, resetEdits(defaults)), { cpuCores: null, perRun: null })
  })

  test('per-run limits start at half and stay within the combined ones', () => {
    assert.deepEqual(initialPerRun(defaults), {
      memoryMaxBytes: 9 * GB,
      swapMaxBytes: GB,
      cpuCores: 7,
      tasksMax: 4096,
    })
    const edits = { values: { memoryMaxBytes: 6 * GB }, perRunOn: true, perRun: { memoryMaxBytes: 8 * GB } }
    assert.equal(draftValues(defaults, edits).perRun?.memoryMaxBytes, 6 * GB)
    assert.deepEqual(guardrailChanges(state, edits), {
      memoryMaxBytes: 6 * GB,
      perRun: { memoryMaxBytes: 6 * GB, swapMaxBytes: GB, cpuCores: 7, tasksMax: 4096 },
    })
  })

  test('a per-run limit that isn’t set stays so when another changes', () => {
    const perRun = { memoryMaxBytes: 4 * GB, swapMaxBytes: null, cpuCores: null, tasksMax: null }
    const set = { ...state, effective: { ...defaults, perRun } }
    assert.deepEqual(guardrailChanges(set, { values: {}, perRun: { cpuCores: 2 } }), { perRun: { cpuCores: 2 } })
  })

  test('to less memory than agents use are to be confirmed', () => {
    const lower = { ...defaults, memoryMaxBytes: 4 * GB }
    assert.equal(memoryOverLimit({ memoryMaxBytes: 4 * GB }, lower, usage), 6.2 * GB)
    assert.equal(memoryOverLimit({ cpuCores: 2 }, lower, usage), null)
    assert.equal(memoryOverLimit({ memoryMaxBytes: null }, defaults, usage), null)
    assert.equal(memoryOverLimit({ memoryMaxBytes: 4 * GB }, lower, null), null)
  })
})

describe('what the machine reports', () => {
  test('warns when the limit in effect differs by more than rounding', () => {
    const warning = (memoryMaxBytes: number | null) =>
      inEffectWarning('memoryMaxBytes', { effective: defaults, inEffect: { ...inEffect, memoryMaxBytes } })
    assert.equal(warning(18.5 * GB - 4096), null)
    assert.equal(warning(28 * GB), 'In effect: 28 GB, not the 18.5 GB set here')
    assert.equal(warning(null), 'In effect: no limit, not the 18.5 GB set here')
    assert.equal(inEffectWarning('tasksMax', { effective: defaults, inEffect: null }), null)
    assert.equal(inEffectWarning('cpuCores', { effective: defaults, inEffect: { ...inEffect, cpuCores: 13.99 } }), null)
  })

  test('says why a limit isn’t enforced', () => {
    assert.equal(enforcementNote(undefined), null)
    assert.equal(enforcementNote({ level: 'enforced', reason: 'x' }), null)
    assert.equal(enforcementNote({ level: 'none', reason: 'No cpu controller' }), 'No cpu controller')
    assert.equal(enforcementNote({ level: 'partial', reason: null }), 'Only partly enforced here')
    assert.equal(enforcementNote({ level: 'none', reason: null }), 'Not enforced here')
  })

  test('what agents use now', () => {
    assert.equal(usageText('memoryMaxBytes', usage), 'using 6.2 GB in 2 runs')
    assert.equal(usageText('tasksMax', { ...usage, runs: 1 }), 'using 1 process in 1 run')
    assert.equal(usageText('cpuCores', { ...usage, runs: 0 }), 'no runs going')
    assert.equal(usageText('cpuCores', null), 'no runs going')
  })

  test('slices set up outside ultrakanban', () => {
    assert.equal(sliceLimits(slice), 'memory 24 GB, swap 0')
    assert.equal(
      sliceLimits({ ...slice, memoryHighBytes: 20 * GB, cpuCores: 4, tasksMax: 512 }),
      'memory 24 GB, memory slowed down from 20 GB, swap 0, 4 CPUs, 512 processes',
    )
    assert.equal(sliceLimits({ ...slice, memoryMaxBytes: null, swapMaxBytes: null }), null)
    assert.equal(
      sliceOverCombined(slice, inEffect),
      'Its 24 GB is above the combined 18.5 GB, which is the one that holds.',
    )
    assert.equal(sliceOverCombined({ ...slice, memoryMaxBytes: 8 * GB }, inEffect), null)
    assert.equal(sliceOverCombined(slice, null), null)
  })

  test('how a hit ended', () => {
    assert.equal(hitOutcome({ stopped: true, process: 'node' }), 'run stopped')
    assert.equal(hitOutcome({ stopped: false, process: 'node' }), 'node killed, run went on')
    assert.equal(hitOutcome({ stopped: false, process: null }), 'run went on')
  })
})

test('the API’s errors go to their limits, with sizes in GB', () => {
  assert.deepEqual(
    limitErrors([
      { path: 'memoryMaxBytes', message: `Can't be above the machine's memory (${32 * GB})` },
      { path: 'perRun.cpuCores', message: "Can't be above the limit for all runs together (2)" },
    ]),
    {
      memoryMaxBytes: "Can't be above the machine's memory (32 GB)",
      'perRun.cpuCores': "Can't be above the limit for all runs together (2)",
    },
  )
  assert.equal(limitErrors([{ path: 'reset', message: 'no' }]), null)
  assert.equal(limitErrors(undefined), null)
})
