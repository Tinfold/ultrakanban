import assert from 'node:assert/strict'
import { beforeEach, describe, test } from 'node:test'
import type { ApiErrorBody, Guardrails } from '../shared/domain.ts'
import { defaultGuardrails } from '../shared/guardrails.ts'
import { sql } from './db.ts'
import { subscribeWake } from './events.ts'
import { boardId, call } from './test-app.ts'

const GB = 1024 ** 3

const HOST = {
  platform: 'linux',
  kind: 'systemd',
  memoryBytes: 31 * GB,
  swapBytes: 16 * GB,
  cpuCores: 16,
  diskBytes: 1000 * GB,
  diskFreeBytes: 400 * GB,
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

const DEFAULTS = {
  memoryMaxBytes: 18.5 * GB,
  swapMaxBytes: 2 * GB,
  cpuCores: 14,
  tasksMax: 8192,
  perRun: null,
  minFreeDiskBytes: 50 * GB,
  maxParallelRuns: 4,
}

const read = async () => (await call<Guardrails>('GET', '/system/guardrails')).body
const report = async (body: unknown) => {
  const { status, body: answer } = await call<Guardrails>('POST', '/system/guardrails/status', body)
  assert.equal(status, 200)
  return answer
}
const put = async (body: unknown) => {
  const { status, body: answer } = await call<Guardrails>('PUT', '/system/guardrails', body)
  assert.equal(status, 200, JSON.stringify(answer))
  return answer
}
const refused = async (body: unknown) => {
  const { status, body: answer } = await call<ApiErrorBody>('PUT', '/system/guardrails', body)
  return { status, ...answer.error }
}

describe('defaultGuardrails', () => {
  test('leaves headroom on a desktop', () => {
    assert.deepEqual(defaultGuardrails(HOST as never), DEFAULTS)
  })

  test('still gives a small machine a core and a run', () => {
    const host = { memoryBytes: 4 * GB, swapBytes: 0, cpuCores: 2, diskBytes: 40 * GB }
    assert.deepEqual(defaultGuardrails(host), {
      memoryMaxBytes: 2 * GB,
      swapMaxBytes: 0,
      cpuCores: 1,
      tasksMax: 8192,
      perRun: null,
      minFreeDiskBytes: 10 * GB,
      maxParallelRuns: 1,
    })
  })

  test('has at least 1 GB of memory, and as many runs as cores allow', () => {
    const host = { memoryBytes: GB, swapBytes: 2 * GB, cpuCores: 1, diskBytes: 0 }
    assert.equal(defaultGuardrails(host).memoryMaxBytes, GB)
    assert.equal(defaultGuardrails(host).swapMaxBytes, GB / 2)
    assert.equal(defaultGuardrails({ ...host, memoryBytes: 128 * GB, cpuCores: 5 }).maxParallelRuns, 3)
  })
})

describe('guardrails', () => {
  // The machine as if it never reported.
  beforeEach(async () => {
    sql.run('DELETE FROM guardrails')
    sql.run('INSERT INTO guardrails (id) VALUES (1)')
    await report({ usage: null })
  })

  test('have no defaults until the machine is reported', async () => {
    assert.deepEqual(await read(), {
      settings: NO_SETTINGS,
      defaults: null,
      effective: null,
      host: null,
      supported: false,
      unsupportedReason: 'Currently not supported',
      enforcement: {},
      inEffect: null,
      overrides: [],
      usage: null,
      unmanaged: [],
    })
    assert.equal((await refused({ cpuCores: 2 })).code, 'guardrails_unsupported')

    await report({ host: HOST, supported: true })
    const { host, supported, unsupportedReason, defaults, effective, settings } = await read()
    assert.ok(host && Date.now() - Date.parse(host.reportedAt) < 60_000)
    assert.deepEqual(host, { ...HOST, reportedAt: host.reportedAt })
    assert.deepEqual([supported, unsupportedReason], [true, null])
    assert.deepEqual(settings, NO_SETTINGS)
    assert.deepEqual(defaults, DEFAULTS)
    assert.deepEqual(effective, DEFAULTS)
  })

  test('are changed one by one, and reset one by one or all at once', async () => {
    await report({ host: HOST, supported: true })
    await put({ memoryMaxBytes: 16 * GB, swapMaxBytes: 0 })
    const changed = await put({ maxParallelRuns: 2 })
    const settings = { ...NO_SETTINGS, memoryMaxBytes: 16 * GB, swapMaxBytes: 0, maxParallelRuns: 2 }
    assert.deepEqual(changed.settings, settings)
    assert.deepEqual(changed.defaults, DEFAULTS)
    assert.deepEqual(changed.effective, {
      ...DEFAULTS,
      memoryMaxBytes: 16 * GB,
      swapMaxBytes: 0,
      maxParallelRuns: 2,
    })
    assert.deepEqual(await read(), changed)

    const one = await put({ memoryMaxBytes: null })
    assert.deepEqual(one.settings, { ...settings, memoryMaxBytes: null })
    assert.equal(one.effective?.memoryMaxBytes, DEFAULTS.memoryMaxBytes)

    assert.deepEqual((await put({ reset: true, cpuCores: 3 })).settings, { ...NO_SETTINGS, cpuCores: 3 })
    const all = await put({ reset: true })
    assert.deepEqual(all.settings, NO_SETTINGS)
    assert.deepEqual(all.effective, DEFAULTS)
  })

  test('take per-run limits field by field', async () => {
    await report({ host: HOST, supported: true })
    const none = { memoryMaxBytes: null, swapMaxBytes: null, cpuCores: null, tasksMax: null }
    await put({ perRun: { memoryMaxBytes: 4 * GB } })
    const { settings, effective } = await put({ perRun: { cpuCores: 2 } })
    assert.deepEqual(settings.perRun, { ...none, memoryMaxBytes: 4 * GB, cpuCores: 2 })
    assert.deepEqual(effective?.perRun, settings.perRun)
    assert.equal((await put({ perRun: none })).settings.perRun, null)
    await put({ perRun: { tasksMax: 512 } })
    assert.equal((await put({ perRun: null })).settings.perRun, null)
  })

  test('are refused above what the machine has, and per run above those of all runs', async () => {
    await report({ host: HOST, supported: true })
    const above = await refused({
      memoryMaxBytes: 32 * GB,
      swapMaxBytes: 17 * GB,
      cpuCores: 17,
      minFreeDiskBytes: 1001 * GB,
    })
    assert.deepEqual([above.status, above.code], [400, 'validation_error'])
    assert.deepEqual(
      (above.details as { path: string }[]).map(({ path }) => path),
      ['memoryMaxBytes', 'swapMaxBytes', 'cpuCores', 'minFreeDiskBytes'],
    )

    // Above the default for all runs, then above the one set.
    assert.match((await refused({ perRun: { memoryMaxBytes: 20 * GB } })).message, /^perRun\.memoryMaxBytes: /)
    await put({ perRun: { memoryMaxBytes: 8 * GB } })
    assert.equal((await refused({ memoryMaxBytes: 6 * GB })).status, 400)
    await put({ memoryMaxBytes: 31 * GB, perRun: { memoryMaxBytes: 20 * GB } })
    assert.equal((await refused({ memoryMaxBytes: null })).status, 400)

    for (const body of [
      { memoryMaxBytes: 0 },
      { cpuCores: 0 },
      { tasksMax: 1.5 },
      { maxParallelRuns: 0 },
      { minFreeDiskBytes: -1 },
      { memory: GB },
    ]) {
      assert.equal((await refused(body)).code, 'validation_error', JSON.stringify(body))
    }
    assert.equal((await read()).settings.memoryMaxBytes, 31 * GB)
  })

  test('show the limits in effect, what is enforced and the slices that are not managed', async () => {
    const inEffect = {
      memoryMaxBytes: 28 * GB,
      memoryHighBytes: 26 * GB,
      swapMaxBytes: 2 * GB,
      cpuCores: null,
      tasksMax: 8192,
    }
    const heavy = {
      unit: 'app-ultrakanban-heavy.slice',
      memoryMaxBytes: 24 * GB,
      memoryHighBytes: null,
      swapMaxBytes: 0,
      cpuCores: null,
      tasksMax: null,
      memoryBytes: 3 * GB,
    }
    const status = {
      enforcement: {
        memoryMaxBytes: { level: 'enforced', reason: null },
        cpuCores: { level: 'none', reason: "the cpu controller isn't delegated to user services" },
        perRun: { level: 'partial', reason: 'Not for Docker runs' },
      },
      inEffect,
      overrides: ['/home/me/.config/systemd/user.control/app-ultrakanban.slice.d/50-MemoryMax.conf'],
      unmanaged: [heavy],
    }
    await report({ host: HOST, supported: true, ...status })
    // The frequent report leaves the rest as it is.
    const usage = { memoryBytes: 6 * GB, swapBytes: 0, cpuCores: 2.5, tasks: 120, runs: 2 }
    await report({ usage })
    const answer = await read()
    const { enforcement, overrides, unmanaged } = answer
    assert.deepEqual({ enforcement, inEffect: answer.inEffect, overrides, unmanaged }, status)
    assert.ok(answer.usage && Date.now() - Date.parse(answer.usage.at) < 60_000)
    assert.deepEqual(answer.usage, { ...usage, at: answer.usage.at })

    // A limit left out isn't set; no slice is active any more.
    const later = await report({ inEffect: { memoryMaxBytes: GB }, overrides: [], unmanaged: [] })
    assert.deepEqual(later.inEffect, {
      memoryMaxBytes: GB,
      memoryHighBytes: null,
      swapMaxBytes: null,
      cpuCores: null,
      tasksMax: null,
    })
    assert.deepEqual([later.overrides, later.unmanaged], [[], []])
    assert.deepEqual(later.usage, answer.usage)
  })

  test('are not to be set where the machine cannot enforce them', async () => {
    const reason = 'Currently not supported on macOS'
    await report({ host: { ...HOST, platform: 'darwin', kind: 'none' }, supported: false, unsupportedReason: reason })
    const mac = await read()
    assert.deepEqual([mac.supported, mac.unsupportedReason], [false, reason])
    assert.deepEqual(mac.effective, DEFAULTS)
    const { status, code, message } = await refused({ cpuCores: 2 })
    assert.deepEqual([status, code, message], [409, 'guardrails_unsupported', reason])
    assert.equal((await refused({ reset: true })).status, 409)

    // Only Linux is supported, whatever is reported, and not every Linux machine.
    const claims = await report({ supported: true })
    assert.deepEqual([claims.supported, claims.unsupportedReason], [false, 'Currently not supported'])
    assert.equal((await report({ host: HOST })).supported, true)
    assert.equal((await report({ supported: false })).unsupportedReason, 'Currently not supported')
    assert.equal((await refused({ cpuCores: 2 })).status, 409)
  })

  test('wake the agents when changed', async () => {
    await report({ host: HOST, supported: true })
    await call('PATCH', `/boards/${boardId}`, { githubRepo: 'acme/guardrails', agentEnabled: true })
    const woken: string[] = []
    const unsubscribe = subscribeWake((event) => void woken.push(event.boardId))
    await refused({ cpuCores: 99 })
    assert.equal(woken.length, 0)
    await put({ cpuCores: 4 })
    unsubscribe()
    assert.ok(woken.includes(boardId))
  })
})
