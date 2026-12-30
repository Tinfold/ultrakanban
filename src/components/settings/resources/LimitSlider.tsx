import { type ReactNode, useId, useState } from 'react'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { Slider } from '@/components/ui/slider'
import {
  formatLimit,
  isBytes,
  LIMIT_LABELS,
  type LimitScale,
  limitInput,
  limitProblem,
  parseLimitInput,
  scalePercent,
  type ValueLimit,
} from '@/lib/guardrails'
import { cn } from '@/lib/utils'

interface LimitSliderProps {
  limit: ValueLimit
  /** Null while there is nothing to show yet, or for a run's limit that isn't set. */
  value: number | null
  scale: LimitScale
  /** Which of the limits with this name it is, for screen readers: "Memory, all agent runs". */
  group: string
  recommended?: number
  /** What is used (or free) now, as a bar on the slider's scale and in words. */
  now?: { value: number; text: ReactNode; over?: boolean }
  /** What stands in the field while `value` is null. */
  placeholder?: string
  /** An error of the server about this limit. */
  error?: string
  disabled?: boolean
  onChange: (value: number) => void
  /** Notes and warnings about this limit. */
  children?: ReactNode
}

export function LimitSlider({
  limit,
  value,
  scale,
  group,
  recommended,
  now,
  placeholder,
  error,
  disabled,
  onChange,
  children,
}: LimitSliderProps) {
  const id = useId()
  // What is being typed, as typed; the value follows it as long as it is a number.
  const [text, setText] = useState<string | null>(null)
  const label = LIMIT_LABELS[limit]
  const problem = error ?? (value !== null && !disabled ? limitProblem(limit, value, scale) : null)
  const off = disabled || scale.max === 0

  return (
    <div className="grid grid-cols-1 gap-1.5">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <InputGroup className="w-24">
            <InputGroupInput
              id={id}
              inputMode="decimal"
              autoComplete="off"
              aria-label={`${label}, ${group}`}
              aria-invalid={!!problem}
              aria-describedby={problem ? `${id}-problem` : undefined}
              className="text-right text-foreground tabular-nums"
              disabled={off}
              placeholder={placeholder}
              value={text ?? (value === null ? '' : limitInput(limit, value))}
              onChange={(event) => {
                setText(event.target.value)
                const typed = parseLimitInput(limit, event.target.value, scale.ceiling)
                if (typed !== null) onChange(typed)
              }}
              onBlur={() => setText(null)}
            />
            {isBytes(limit) && <InputGroupAddon align="inline-end">GB</InputGroupAddon>}
          </InputGroup>
          {scale.total !== null && value !== null && (
            <span className="whitespace-nowrap tabular-nums">
              of {isBytes(limit) ? formatLimit(limit, scale.total) : limitInput(limit, scale.total)}
            </span>
          )}
        </div>
      </div>

      <div className="relative">
        <Slider
          className="py-1.5"
          min={0}
          max={scale.max || 1}
          step={scale.step}
          value={[Math.min(value ?? (disabled ? 0 : scale.max), scale.max)]}
          disabled={off}
          onValueChange={([next]) => {
            setText(null)
            onChange(Math.max(scale.floor, next))
          }}
          thumbProps={{
            'aria-label': `${label}, ${group}`,
            'aria-valuetext': value === null ? (placeholder ?? 'Not set') : formatLimit(limit, value),
          }}
        />
        {/* Inset by half the thumb, so the mark and the bar line up with the middle of the thumb at the same value. */}
        <div className="pointer-events-none relative mx-2 h-2">
          {recommended !== undefined && (
            <span
              className="absolute -top-0.5 h-2 w-0.5 -translate-x-1/2 rounded-full bg-muted-foreground"
              style={{ left: `${scalePercent(recommended, scale.max)}%` }}
            />
          )}
        </div>
        {now && (
          <div className="mx-2 h-1 overflow-hidden rounded-full bg-muted dark:bg-input">
            <div
              className={cn('h-full rounded-full', now.over ? 'bg-amber-500' : 'bg-emerald-600 dark:bg-emerald-500')}
              style={{ width: `${scalePercent(now.value, scale.max)}%` }}
            />
          </div>
        )}
      </div>

      {(now || recommended !== undefined) && (
        <div className="flex flex-wrap justify-between gap-x-4 text-xs text-muted-foreground tabular-nums">
          <span className={cn(now?.over && 'text-amber-600 dark:text-amber-400')}>{now?.text}</span>
          {recommended !== undefined && <span>Recommended: {formatLimit(limit, recommended)}</span>}
        </div>
      )}
      {problem && (
        <p id={`${id}-problem`} role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      {children}
    </div>
  )
}
