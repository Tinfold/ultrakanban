import type {
  GuardrailEnforcement,
  GuardrailLimits,
  Guardrails,
  GuardrailValues,
  LimitHit,
  UnmanagedSlice,
} from '@shared/domain'
import type { SetGuardrails } from '@shared/schemas'
import { plural } from './format.ts'

export const GB = 1024 ** 3

export type CombinedLimit = keyof GuardrailLimits
export type StartLimit = 'maxParallelRuns' | 'minFreeDiskBytes'
/** A limit with a value of its own; `perRun` has the combined ones once more, for each run. */
export type ValueLimit = CombinedLimit | StartLimit
/** Where a limit is in the settings, as the API names it in its errors. */
export type LimitPath = ValueLimit | `perRun.${CombinedLimit}`

export const COMBINED_LIMITS: readonly CombinedLimit[] = ['memoryMaxBytes', 'swapMaxBytes', 'cpuCores', 'tasksMax']
export const START_LIMITS: readonly StartLimit[] = ['maxParallelRuns', 'minFreeDiskBytes']

export const LIMIT_LABELS: Record<ValueLimit, string> = {
  memoryMaxBytes: 'Memory',
  swapMaxBytes: 'Swap',
  cpuCores: 'CPUs',
  tasksMax: 'Processes',
  maxParallelRuns: 'Parallel runs',
  minFreeDiskBytes: 'Minimum free disk',
}

/** Whether a limit is a size; the others are counts. */
export const isBytes = (limit: ValueLimit) => limit.endsWith('Bytes')

/** At most one decimal, without grouping, so it can be typed back: `18.5`, `31`, `8192`. */
const oneDecimal = (value: number) => String(Math.round(value * 10) / 10)

/** A limit's value as its field shows it, in GB for sizes: `18.5`. */
export const limitInput = (limit: ValueLimit, value: number) => oneDecimal(isBytes(limit) ? value / GB : value)

/** What was typed in a limit's field as its value; null for what isn't a number. */
export function parseLimitInput(limit: ValueLimit, text: string, max: number): number | null {
  const typed = Number(text.trim().replace(',', '.'))
  if (!text.trim() || !Number.isFinite(typed)) return null
  const value = isBytes(limit) ? Math.round(typed * GB) : Math.round(typed)
  // The machine's total reads rounded, e.g. 31.1 for 31.07 GB; typing that means all of it.
  return limitInput(limit, value) === limitInput(limit, max) ? max : value
}

const UNITS: Record<ValueLimit, string | null> = {
  memoryMaxBytes: 'GB',
  swapMaxBytes: 'GB',
  cpuCores: 'CPU',
  tasksMax: 'process',
  maxParallelRuns: 'run',
  minFreeDiskBytes: 'GB',
}

/** The unit after a limit's value: `GB`, `CPUs`, `process`. */
function limitUnit(limit: ValueLimit, value: number) {
  const unit = UNITS[limit]!
  if (unit === 'GB' || limitInput(limit, value) === '1') return unit
  return unit === 'process' ? 'processes' : `${unit}s`
}

/** `18.5 GB`, `14 CPUs`, `8192 processes`, `1 run`. */
export const formatLimit = (limit: ValueLimit, value: number) =>
  `${limitInput(limit, value)} ${limitUnit(limit, value)}`

export interface LimitScale {
  /** The least that can be set. The slider still starts at 0, so what is used now fits on the same scale. */
  floor: number
  step: number
  /** The end of the slider's range. */
  max: number
  /** The machine's total, where the limit has one; more can't be set. */
  total: number | null
  /** The most that can be typed. */
  ceiling: number
}

/** The slider of a limit, for the machine and the limits saved for it. A run's own ends at the combined limit. */
export function limitScale(
  limit: ValueLimit,
  { host, effective }: Pick<Guardrails, 'host' | 'effective'>,
  combined?: number,
): LimitScale {
  const scale = (floor: number, step: number, total: number): LimitScale => {
    const max = combined ?? total
    return { floor: Math.min(floor, max), step, max, total: max, ceiling: max }
  }
  switch (limit) {
    case 'memoryMaxBytes':
      return scale(GB / 2, GB / 2, host?.memoryBytes ?? GB)
    case 'swapMaxBytes':
      return scale(0, GB / 2, host?.swapBytes ?? GB)
    case 'cpuCores':
      return scale(1, 1, host?.cpuCores ?? 1)
    case 'minFreeDiskBytes':
      return scale(0, GB / 2, host?.diskBytes ?? GB)
    // These two have no total on the machine: the range has room for sensible values, and for a greater one set before.
    case 'tasksMax': {
      const max = combined ?? Math.max(32_768, effective?.tasksMax ?? 0)
      return { floor: Math.min(256, max), step: 256, max, total: combined ?? null, ceiling: combined ?? 4_194_304 }
    }
    case 'maxParallelRuns': {
      const max = Math.max(4, Math.floor(host?.cpuCores ?? 0), effective?.maxParallelRuns ?? 0)
      return { floor: 1, step: 1, max, total: null, ceiling: 1000 }
    }
  }
}

/** Where a value is on a scale, from 0 to 100. */
export const scalePercent = (value: number, max: number) =>
  max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0

/** What is wrong with a value, before the server is asked; null when nothing is. */
export function limitProblem(limit: ValueLimit, value: number, scale: LimitScale): string | null {
  // The API takes less than the slider's floor for these two, so a value set there isn't wrong here.
  const least = limit === 'cpuCores' ? 0.1 : limit === 'tasksMax' ? 64 : scale.floor
  if (value < Math.min(least, scale.floor)) return `Can’t be below ${formatLimit(limit, scale.floor)}`
  if (value <= scale.ceiling) return null
  const ceiling = formatLimit(limit, scale.ceiling)
  return scale.total === null ? `Can’t be above ${ceiling}` : `Can’t be above the machine’s ${ceiling}`
}

/** What was changed on the page and not saved yet. */
export interface GuardrailEdits {
  values: Partial<Record<ValueLimit, number>>
  /** The switch for per-run limits. */
  perRunOn?: boolean
  perRun: Partial<GuardrailLimits>
}

export const NO_EDITS: GuardrailEdits = { values: {}, perRun: {} }

/** The per-run limits to start from when they are switched on: half of the combined ones, in the sliders' steps. */
export function initialPerRun(combined: GuardrailLimits): GuardrailLimits {
  const half = (value: number, step: number) => Math.min(value, Math.max(step, Math.floor(value / 2 / step) * step))
  return {
    memoryMaxBytes: half(combined.memoryMaxBytes, GB / 2),
    swapMaxBytes: half(combined.swapMaxBytes, GB / 2),
    cpuCores: half(combined.cpuCores, 1),
    tasksMax: half(combined.tasksMax, 256),
  }
}

/** The limits as the page shows them: those that hold, with the edits over them. A run's never exceed the combined. */
export function draftValues(effective: GuardrailValues, edits: GuardrailEdits): GuardrailValues {
  const draft: GuardrailValues = { ...effective, ...edits.values }
  if (!(edits.perRunOn ?? effective.perRun !== null)) return { ...draft, perRun: null }
  const base = effective.perRun ?? initialPerRun(draft)
  const perRun = { ...base }
  for (const limit of COMBINED_LIMITS) {
    const value = edits.perRun[limit] ?? base[limit]
    perRun[limit] = value === null ? null : Math.min(value, draft[limit])
  }
  return { ...draft, perRun }
}

/** Every slider at its recommended value. */
export const resetEdits = (defaults: GuardrailValues): GuardrailEdits => ({
  values: Object.fromEntries([...COMBINED_LIMITS, ...START_LIMITS].map((limit) => [limit, defaults[limit]])),
  perRunOn: false,
  perRun: {},
})

/** What to save of the edits; null when they change nothing. A recommended value is saved as "use the default". */
export function guardrailChanges(
  { settings, defaults, effective }: Pick<Guardrails, 'settings' | 'defaults' | 'effective'>,
  edits: GuardrailEdits,
): SetGuardrails | null {
  if (!defaults || !effective) return null
  const changes: SetGuardrails = {}
  for (const [limit, value] of Object.entries(edits.values) as [ValueLimit, number][]) {
    if (value === defaults[limit]) {
      if (settings[limit] !== null) changes[limit] = null
    } else if (value !== effective[limit]) changes[limit] = value
  }
  const { perRun } = draftValues(effective, edits)
  if (!perRun) {
    if (effective.perRun) changes.perRun = null
  } else {
    const changed = COMBINED_LIMITS.filter((limit) => perRun[limit] !== (effective.perRun?.[limit] ?? null))
    if (changed.length) changes.perRun = Object.fromEntries(changed.map((limit) => [limit, perRun[limit]]))
  }
  return Object.keys(changes).length ? changes : null
}

/** The memory agents use now when the new combined limit is below it, so saving it kills processes; else null. */
export function memoryOverLimit(changes: SetGuardrails, draft: GuardrailValues, usage: Guardrails['usage']) {
  if (changes.memoryMaxBytes === undefined || !usage) return null
  return usage.memoryBytes > draft.memoryMaxBytes ? usage.memoryBytes : null
}

/** The warning when the machine holds runs to another limit than the one set here, by more than rounding; else null. */
export function inEffectWarning(
  limit: CombinedLimit,
  { inEffect, effective }: Pick<Guardrails, 'inEffect' | 'effective'>,
): string | null {
  if (!inEffect || !effective) return null
  const actual = inEffect[limit]
  const wanted = effective[limit]
  // The kernel rounds sizes to pages, and systemd CPU time to a share of its period.
  const rounding = isBytes(limit) ? GB / 20 : limit === 'cpuCores' ? 0.05 : 0
  if (actual !== null && Math.abs(actual - wanted) <= rounding) return null
  return `In effect: ${actual === null ? 'no limit' : formatLimit(limit, actual)}, not the ${formatLimit(limit, wanted)} set here`
}

/** Why a limit isn't fully enforced on the machine; null when it is, or nothing was reported about it. */
export function enforcementNote(enforcement: GuardrailEnforcement | undefined): string | null {
  if (!enforcement || enforcement.level === 'enforced') return null
  return enforcement.reason ?? (enforcement.level === 'partial' ? 'Only partly enforced here' : 'Not enforced here')
}

/** What agents use of a combined limit now: `using 6.2 GB in 2 runs`. */
export function usageText(limit: CombinedLimit, usage: Guardrails['usage']) {
  if (!usage?.runs) return 'no runs going'
  return `using ${formatLimit(limit, usedOf(limit, usage))} in ${plural(usage.runs, 'run')}`
}

export const usedOf = (limit: CombinedLimit, usage: NonNullable<Guardrails['usage']>) =>
  ({
    memoryMaxBytes: usage.memoryBytes,
    swapMaxBytes: usage.swapBytes,
    cpuCores: usage.cpuCores,
    tasksMax: usage.tasks,
  })[limit]

/** The limits a slice sets for itself: `memory 24 GB, swap 0`; null when it sets none. */
export function sliceLimits(slice: UnmanagedSlice): string | null {
  const size = (bytes: number) => (bytes ? formatLimit('memoryMaxBytes', bytes) : '0')
  const parts = [
    slice.memoryMaxBytes !== null && `memory ${size(slice.memoryMaxBytes)}`,
    slice.memoryHighBytes !== null && `memory slowed down from ${size(slice.memoryHighBytes)}`,
    slice.swapMaxBytes !== null && `swap ${size(slice.swapMaxBytes)}`,
    slice.cpuCores !== null && formatLimit('cpuCores', slice.cpuCores),
    slice.tasksMax !== null && formatLimit('tasksMax', slice.tasksMax),
  ].filter(Boolean)
  return parts.length ? parts.join(', ') : null
}

/** Says which memory limit counts when a slice's own is above the combined one in effect; else null. */
export function sliceOverCombined(slice: UnmanagedSlice, inEffect: Guardrails['inEffect']): string | null {
  const own = slice.memoryMaxBytes
  const combined = inEffect?.memoryMaxBytes ?? null
  if (own === null || combined === null || own <= combined) return null
  return `Its ${formatLimit('memoryMaxBytes', own)} is above the combined ${formatLimit('memoryMaxBytes', combined)}, which is the one that holds.`
}

/** The machine's totals in a line: `31 GB memory · 8 GB swap · 16 CPUs · 412 GB of 930 GB disk free`. */
export function hostSummary(host: NonNullable<Guardrails['host']>) {
  const size = (bytes: number) => formatLimit('memoryMaxBytes', bytes)
  return [
    `${size(host.memoryBytes)} memory`,
    host.swapBytes ? `${size(host.swapBytes)} swap` : 'no swap',
    formatLimit('cpuCores', host.cpuCores),
    `${size(host.diskFreeBytes)} of ${size(host.diskBytes)} disk free`,
  ].join(' · ')
}

/** The API's validation errors by the limit they are about; null when the error isn't one of those. */
export function limitErrors(details: unknown): Partial<Record<LimitPath, string>> | null {
  if (!Array.isArray(details)) return null
  const known = [...COMBINED_LIMITS, ...START_LIMITS, ...COMBINED_LIMITS.map((limit) => `perRun.${limit}`)]
  const errors: Partial<Record<LimitPath, string>> = {}
  for (const { path, message } of details as { path: string; message: string }[]) {
    if (!known.includes(path)) return null
    // The server gives sizes in bytes.
    errors[path as LimitPath] = path.endsWith('Bytes')
      ? message.replace(/\d{6,}/g, (bytes) => formatLimit('memoryMaxBytes', Number(bytes)))
      : message
  }
  return Object.keys(errors).length ? errors : null
}

/** How a hit ended for the run. */
export const hitOutcome = (hit: Pick<LimitHit, 'stopped' | 'process'>) =>
  hit.stopped ? 'run stopped' : hit.process ? `${hit.process} killed, run went on` : 'run went on'
