import { type KeyboardEvent, type ReactNode, useId, useState } from 'react'
import { REPEAT_MAX, REPEAT_UNITS, type RepeatEnd, type RepeatSchedule, type RepeatUnit } from '@shared/domain'
import { cronProblem, localTimeZone } from '@shared/repeat'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Toggle } from '@/components/ui/toggle'
import { toISODate } from '@/lib/format'
import {
  cronToSetDays,
  formatRunTime,
  nextRunOf,
  type RepeatSetting,
  setDaysToCron,
  upcomingRuns,
  WEEKDAYS,
} from '@/lib/repeat'

type Mode = 'none' | 'interval' | 'days' | 'cron'
type EndMode = 'never' | 'after' | 'on'

/** What the form holds while it is edited: every option's fields, so that switching between them loses nothing. */
interface Draft {
  mode: Mode
  every: string
  unit: RepeatUnit
  days: number[]
  time: string
  expression: string
  endMode: EndMode
  after: string
  on: string
}

function draftOf(value: RepeatSetting | null): Draft {
  const schedule = value?.schedule
  const expression = schedule?.kind === 'cron' ? schedule.expression : null
  const set = expression === null ? null : cronToSetDays(expression)
  const interval = schedule?.kind === 'interval' ? schedule : null
  const end = value?.end ?? null
  const inAMonth = new Date()
  inAMonth.setDate(inAMonth.getDate() + 30)
  return {
    mode: interval ? 'interval' : set ? 'days' : schedule ? 'cron' : 'none',
    every: String(interval?.every ?? 1),
    unit: interval?.unit ?? 'weeks',
    days: set?.days ?? [1],
    time: set?.time ?? '09:00',
    expression: expression ?? '0 9 * * 1',
    endMode: !end ? 'never' : 'after' in end ? 'after' : 'on',
    after: String(end && 'after' in end ? end.after : 5),
    on: end && 'on' in end ? end.on : toISODate(inAMonth),
  }
}

/** A whole number from 1 to `REPEAT_MAX`, or null. */
function countOf(text: string) {
  const count = Number(text)
  return Number.isInteger(count) && count >= 1 && count <= REPEAT_MAX ? count : null
}

const COUNT_PROBLEM = `Enter a whole number from 1 to ${REPEAT_MAX}`

function scheduleOf(draft: Draft): { schedule: RepeatSchedule } | { problem: string } {
  if (draft.mode === 'interval') {
    const every = countOf(draft.every)
    return every ? { schedule: { kind: 'interval', every, unit: draft.unit } } : { problem: COUNT_PROBLEM }
  }
  if (draft.mode === 'days') {
    if (!draft.days.length) return { problem: 'Pick at least one day' }
    if (!draft.time) return { problem: 'Enter a time' }
    return { schedule: { kind: 'cron', expression: setDaysToCron(draft) } }
  }
  const expression = draft.expression.trim().replace(/\s+/g, ' ')
  const problem = cronProblem(expression)
  return problem ? { problem } : { schedule: { kind: 'cron', expression } }
}

function endOf(draft: Draft): { end: RepeatEnd | null } | { problem: string } {
  if (draft.endMode === 'never') return { end: null }
  if (draft.endMode === 'on') return draft.on ? { end: { on: draft.on } } : { problem: 'Enter a date' }
  const after = countOf(draft.after)
  return after ? { end: { after } } : { problem: COUNT_PROBLEM }
}

function Problem({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="text-xs text-destructive">
      {children}
    </p>
  )
}

interface OptionProps {
  name: string
  label: string
  checked: boolean
  onSelect: () => void
  /** Its fields, shown while it is selected. */
  children?: ReactNode
}

function Option({ name, label, checked, onSelect, children }: OptionProps) {
  return (
    <div className="grid gap-2">
      <label className="flex items-center gap-2">
        <input type="radio" name={name} checked={checked} onChange={onSelect} className="size-3.5 accent-primary" />
        {label}
      </label>
      {checked && children && <div className="grid gap-2 pb-1 pl-5.5">{children}</div>}
    </div>
  )
}

interface RepeatFormProps {
  value: RepeatSetting | null
  /** How many times it has repeated so far, which count towards its end. */
  runs: number
  onSave: (value: RepeatSetting | null) => void
  onCancel: () => void
}

function RepeatForm({ value, runs, onSave, onCancel }: RepeatFormProps) {
  const id = useId()
  const [draft, setDraft] = useState(() => draftOf(value))
  const [now] = useState(() => new Date())
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }))
  const timeZone = value?.timeZone ?? localTimeZone()

  const repeats = draft.mode !== 'none'
  const schedule = scheduleOf(draft)
  const end = endOf(draft)
  const scheduleProblem = 'problem' in schedule ? schedule.problem : null
  const endProblem = 'problem' in end ? end.problem : null
  const setting =
    repeats && 'schedule' in schedule && 'end' in end ? { schedule: schedule.schedule, timeZone, end: end.end } : null
  const valid = !repeats || setting !== null
  const upcoming = setting?.schedule.kind === 'cron' ? upcomingRuns({ ...setting, runs }, 3) : null
  const neverRuns = setting !== null && !nextRunOf({ ...setting, runs }, now)

  const save = () => {
    if (valid) onSave(setting)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return
    // The new ticket form is around this one in React's tree, and creates its ticket on ctrl/cmd-Enter.
    event.stopPropagation()
    if (event.target instanceof HTMLInputElement) {
      event.preventDefault()
      save()
    }
  }

  const everyDay = draft.days.length === WEEKDAYS.length
  const scheduleField = { 'aria-invalid': scheduleProblem !== null, 'aria-describedby': `${id}-schedule` }
  const endField = { 'aria-invalid': endProblem !== null, 'aria-describedby': `${id}-end` }
  const problem = scheduleProblem && <Problem id={`${id}-schedule`}>{scheduleProblem}</Problem>

  return (
    <div className="grid gap-3" onKeyDown={onKeyDown}>
      <div role="radiogroup" aria-label="Repeat" className="grid gap-2">
        <Option
          name={`${id}-mode`}
          label="Don't repeat"
          checked={draft.mode === 'none'}
          onSelect={() => set({ mode: 'none' })}
        />
        <Option
          name={`${id}-mode`}
          label="Repeat every"
          checked={draft.mode === 'interval'}
          onSelect={() => set({ mode: 'interval' })}
        >
          <div className="flex gap-2">
            <Input
              type="number"
              min={1}
              max={REPEAT_MAX}
              value={draft.every}
              onChange={(event) => set({ every: event.target.value })}
              aria-label="Number of units"
              className="h-7 w-20"
              {...scheduleField}
            />
            <Select value={draft.unit} onValueChange={(unit) => set({ unit: unit as RepeatUnit })}>
              <SelectTrigger size="sm" className="flex-1" aria-label="Unit">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REPEAT_UNITS.map((unit) => (
                  <SelectItem key={unit} value={unit}>
                    {unit}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {problem}
        </Option>
        <Option
          name={`${id}-mode`}
          label="On set days"
          checked={draft.mode === 'days'}
          onSelect={() => set({ mode: 'days' })}
        >
          <div className="flex justify-between gap-1" role="group" aria-label="Days">
            {WEEKDAYS.map(({ day, short, name }) => (
              <Toggle
                key={day}
                variant="outline"
                size="sm"
                aria-label={name}
                pressed={draft.days.includes(day)}
                onPressedChange={(pressed) =>
                  set({ days: pressed ? [...draft.days, day] : draft.days.filter((other) => other !== day) })
                }
                className="min-w-0 flex-1 px-0 text-xs data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
              >
                {short.slice(0, 2)}
              </Toggle>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Toggle
              variant="outline"
              size="sm"
              pressed={everyDay}
              onPressedChange={(pressed) => set({ days: pressed ? WEEKDAYS.map(({ day }) => day) : [] })}
              className="data-[state=on]:border-primary data-[state=on]:bg-primary data-[state=on]:text-primary-foreground"
            >
              Every day
            </Toggle>
            <label htmlFor={`${id}-time`} className="ml-auto">
              at
            </label>
            <Input
              id={`${id}-time`}
              type="time"
              value={draft.time}
              onChange={(event) => set({ time: event.target.value })}
              className="h-7 w-32"
              {...scheduleField}
            />
          </div>
          {problem}
        </Option>
        <Option
          name={`${id}-mode`}
          label="Cron expression"
          checked={draft.mode === 'cron'}
          onSelect={() => set({ mode: 'cron' })}
        >
          <Input
            value={draft.expression}
            onChange={(event) => set({ expression: event.target.value })}
            maxLength={200}
            spellCheck={false}
            autoComplete="off"
            aria-label="Cron expression"
            className="h-7 font-mono"
            {...scheduleField}
          />
          {problem}
        </Option>
      </div>

      {repeats && (
        <div className="grid gap-2 border-t pt-3">
          <div className="flex items-center gap-2">
            <span id={`${id}-ends`}>Ends</span>
            <Select value={draft.endMode} onValueChange={(endMode) => set({ endMode: endMode as EndMode })}>
              <SelectTrigger size="sm" className="flex-1" aria-labelledby={`${id}-ends`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="never">Never</SelectItem>
                <SelectItem value="after">After</SelectItem>
                <SelectItem value="on">On a date</SelectItem>
              </SelectContent>
            </Select>
            {draft.endMode === 'after' && (
              <>
                <Input
                  type="number"
                  min={1}
                  max={REPEAT_MAX}
                  value={draft.after}
                  onChange={(event) => set({ after: event.target.value })}
                  aria-label="Number of repeats"
                  className="h-7 w-16"
                  {...endField}
                />
                repeats
              </>
            )}
            {draft.endMode === 'on' && (
              <Input
                type="date"
                value={draft.on}
                onChange={(event) => set({ on: event.target.value })}
                aria-label="Last day"
                className="h-7 w-34"
                {...endField}
              />
            )}
          </div>
          {endProblem && <Problem id={`${id}-end`}>{endProblem}</Problem>}
          {neverRuns && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              {draft.endMode === 'after' && runs > 0
                ? `It won't run again: it has repeated ${runs} ${runs === 1 ? 'time' : 'times'} already`
                : "It won't run: it ends before its next run"}
            </p>
          )}
        </div>
      )}

      {repeats && (
        <div className="grid gap-0.5 text-xs text-muted-foreground">
          {upcoming && upcoming.length > 0 && (
            <>
              <p>Next set times</p>
              <ul className="text-foreground tabular-nums">
                {upcoming.map((at) => (
                  <li key={at.getTime()}>
                    {at.toLocaleDateString('en', { weekday: 'short', timeZone })} {formatRunTime(at, timeZone)}
                  </li>
                ))}
              </ul>
            </>
          )}
          <p>Time zone: {timeZone}</p>
        </div>
      )}

      <div className="flex justify-end gap-1 border-t pt-2.5">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="button" size="sm" disabled={!valid} onClick={save}>
          Save
        </Button>
      </div>
    </div>
  )
}

interface RepeatPickerProps {
  value: RepeatSetting | null
  runs?: number
  onChange: (value: RepeatSetting | null) => void
  /** The trigger element, as for the other pickers. */
  children: ReactNode
}

/** When a ticket is sent back from the done column to be worked again, saved as a whole. */
export function RepeatPicker({ value, runs = 0, onChange, children }: RepeatPickerProps) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-80 overflow-y-auto p-3"
        aria-label="Repeat"
      >
        <RepeatForm
          value={value}
          runs={runs}
          onSave={(next) => {
            setOpen(false)
            if (next || value) onChange(next)
          }}
          onCancel={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  )
}
