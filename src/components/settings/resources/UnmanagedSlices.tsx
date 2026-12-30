import type { Guardrails } from '@shared/domain'
import { formatLimit, sliceLimits, sliceOverCombined } from '@/lib/guardrails'

/** The slices inside the agents' slice that someone else set up, while they are active; read-only. */
export function UnmanagedSlices({ guardrails: { unmanaged, inEffect } }: { guardrails: Guardrails }) {
  if (!unmanaged.length) return null
  return (
    <div className="grid grid-cols-1 gap-2 border-t pt-4">
      <h4 className="text-sm font-medium">Not managed by ultrakanban</h4>
      <ul className="grid grid-cols-1 gap-2">
        {unmanaged.map((slice) => (
          <li key={slice.unit} className="grid gap-0.5 rounded-md border bg-muted/50 px-3 py-2 text-xs">
            <span className="font-mono break-all">{slice.unit}</span>
            <span className="text-muted-foreground tabular-nums">
              {sliceLimits(slice) ?? 'no limits of its own'} · using {formatLimit('memoryMaxBytes', slice.memoryBytes)}{' '}
              of memory now
            </span>
            {sliceOverCombined(slice, inEffect) && <span>{sliceOverCombined(slice, inEffect)}</span>}
          </li>
        ))}
      </ul>
      <p className="text-xs text-muted-foreground">
        Set outside ultrakanban; not changed from here. The combined limit above still applies to{' '}
        {unmanaged.length === 1 ? 'it' : 'them'}.
      </p>
    </div>
  )
}
