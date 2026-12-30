import type { GuardrailHost, GuardrailValues, LimitHit } from './domain.ts'

const GB = 1024 ** 3

/**
 * The recommended limits for agent runs on a machine, which always leave headroom for its desktop: 60% of the memory
 * (rounded down to half a GB), all cores but two, and a little swap. Runs have no limits of their own.
 */
export function defaultGuardrails(
  host: Pick<GuardrailHost, 'memoryBytes' | 'swapBytes' | 'cpuCores' | 'diskBytes'>,
): GuardrailValues {
  const memoryMaxBytes = Math.max(GB, Math.floor((host.memoryBytes * 6) / 10 / (GB / 2)) * (GB / 2))
  const cpuCores = Math.max(1, Math.floor(host.cpuCores) - 2)
  return {
    memoryMaxBytes,
    swapMaxBytes: Math.min(2 * GB, Math.floor(host.swapBytes / 4)),
    cpuCores,
    tasksMax: 8192,
    perRun: null,
    minFreeDiskBytes: Math.max(10 * GB, Math.floor(host.diskBytes / 20)),
    maxParallelRuns: Math.max(1, Math.min(cpuCores, Math.floor(memoryMaxBytes / (4 * GB)))),
  }
}

/** Where a person changes the limits. */
export const GUARDRAILS_URL = '/settings/resources'

const formatLimitBytes = (bytes: number) =>
  bytes < GB ? `${Math.round(bytes / 1024 ** 2)} MB` : `${Math.round((bytes / GB) * 10) / 10} GB`

/** A limit that was hit, with its value: `memory limit (8 GB)`, `process limit (512)`, `disk limit (10 GB free)`. */
export function limitLabel({ limit, value }: Pick<LimitHit, 'limit' | 'value'>) {
  if (limit === 'memory') return `memory limit (${formatLimitBytes(value)})`
  return limit === 'tasks' ? `process limit (${value})` : `disk limit (${formatLimitBytes(value)} free)`
}
