import type {
  GuardrailHost,
  GuardrailLimits,
  Guardrails,
  GuardrailSettings,
  GuardrailsInEffect,
  GuardrailUsage,
  GuardrailValues,
  UnmanagedSlice,
} from '../../shared/domain.ts'
import { defaultGuardrails } from '../../shared/guardrails.ts'
import type { ReportGuardrails, SetGuardrails } from '../../shared/schemas.ts'
import { now, sql, wakeAgent } from '../db.ts'
import { conflict, HttpError } from '../errors.ts'

interface GuardrailsRow {
  settings: string
  host: string | null
  supported: number
  unsupported_reason: string | null
  enforcement: string
  in_effect: string | null
  overrides: string
  unmanaged: string
}

const NO_LIMITS = { memoryMaxBytes: null, swapMaxBytes: null, cpuCores: null, tasksMax: null }
const NO_SETTINGS: GuardrailSettings = { ...NO_LIMITS, perRun: null, minFreeDiskBytes: null, maxParallelRuns: null }
const LIMITS = Object.keys(NO_LIMITS) as (keyof GuardrailLimits)[]

/** Reported every few seconds, and worthless once it is old, so it isn't written to the database. */
let usage: GuardrailUsage | null = null

const parse = <T>(json: string | null) => (json === null ? null : (JSON.parse(json) as T))

/** The fields of `input` that were given, over `base`. */
const merge = <T extends object>(base: T, input: Partial<T>): T => ({
  ...base,
  ...Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined)),
})

const withDefaults = (settings: GuardrailSettings, defaults: GuardrailValues): GuardrailValues =>
  merge(
    defaults,
    Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== null)) as Partial<GuardrailValues>,
  )

export function getGuardrails(): Guardrails {
  const row = sql.get<GuardrailsRow>('SELECT * FROM guardrails WHERE id = 1')!
  const settings = merge(NO_SETTINGS, JSON.parse(row.settings) as Partial<GuardrailSettings>)
  const host = parse<GuardrailHost>(row.host)
  const defaults = host && defaultGuardrails(host)
  const supported = host?.platform === 'linux' && row.supported === 1
  return {
    settings,
    defaults,
    effective: defaults && withDefaults(settings, defaults),
    host,
    supported,
    unsupportedReason: supported ? null : (row.unsupported_reason ?? 'Currently not supported'),
    enforcement: JSON.parse(row.enforcement) as Guardrails['enforcement'],
    inEffect: parse<GuardrailsInEffect>(row.in_effect),
    overrides: JSON.parse(row.overrides) as string[],
    usage,
    unmanaged: JSON.parse(row.unmanaged) as UnmanagedSlice[],
  }
}

/** Refuses settings above what the machine has, and a run's limits above those of all runs together. */
function checkSettings(settings: GuardrailSettings, host: GuardrailHost) {
  const issues: { path: string; message: string }[] = []
  const check = (path: string, value: number | null, max: number, what: string) => {
    if (value !== null && value > max) issues.push({ path, message: `Can't be above ${what} (${max})` })
  }
  check('memoryMaxBytes', settings.memoryMaxBytes, host.memoryBytes, "the machine's memory")
  check('swapMaxBytes', settings.swapMaxBytes, host.swapBytes, "the machine's swap")
  check('cpuCores', settings.cpuCores, host.cpuCores, "the machine's cores")
  check('minFreeDiskBytes', settings.minFreeDiskBytes, host.diskBytes, "the size of the agents' disk")
  const combined = withDefaults(settings, defaultGuardrails(host))
  for (const limit of LIMITS) {
    check(`perRun.${limit}`, settings.perRun?.[limit] ?? null, combined[limit], 'the limit for all runs together')
  }
  if (issues.length) {
    const message = issues.map((issue) => `${issue.path}: ${issue.message}`).join('; ')
    throw new HttpError(400, 'validation_error', message, issues)
  }
}

/** Changes the given settings (null: back to the default), after going back to all defaults with `reset`. */
export function setGuardrails({ reset, perRun, ...input }: SetGuardrails): Guardrails {
  const { settings: current, host, supported, unsupportedReason } = getGuardrails()
  if (!host || !supported) throw conflict('guardrails_unsupported', unsupportedReason!)

  const settings = merge(reset ? NO_SETTINGS : current, input)
  if (perRun === null) settings.perRun = null
  else if (perRun) {
    const limits = merge(settings.perRun ?? NO_LIMITS, perRun)
    settings.perRun = LIMITS.some((limit) => limits[limit] !== null) ? limits : null
  }
  checkSettings(settings, host)

  sql.run('UPDATE guardrails SET settings = ? WHERE id = 1', JSON.stringify(settings))
  // Idle loops wait for work: with more parallel runs or less free disk needed, there can be some to start now.
  const boards = sql.all<{ id: string }>('SELECT id FROM boards WHERE agent_enabled = 1')
  for (const { id } of boards) wakeAgent(id)
  return getGuardrails()
}

/** The supervisor reporting its machine; what it leaves out stays as last reported. */
export function reportGuardrails(input: ReportGuardrails): Guardrails {
  const { host, supported, unsupportedReason, enforcement, inEffect, overrides, unmanaged } = input
  const set = (column: keyof GuardrailsRow, value: string | number | null) =>
    sql.run(`UPDATE guardrails SET ${column} = ? WHERE id = 1`, value)
  if (host) set('host', JSON.stringify({ ...host, reportedAt: now() }))
  if (supported !== undefined) set('supported', Number(supported))
  // A new verdict comes with its own reason, or none.
  if (supported !== undefined || unsupportedReason !== undefined) set('unsupported_reason', unsupportedReason ?? null)
  if (enforcement) set('enforcement', JSON.stringify(enforcement))
  if (inEffect !== undefined) set('in_effect', inEffect && JSON.stringify(inEffect))
  if (overrides) set('overrides', JSON.stringify(overrides))
  if (unmanaged) set('unmanaged', JSON.stringify(unmanaged))
  if (input.usage !== undefined) usage = input.usage && { ...input.usage, at: now() }
  return getGuardrails()
}
