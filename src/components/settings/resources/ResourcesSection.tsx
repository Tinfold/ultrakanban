import { useQueryClient } from '@tanstack/react-query'
import { InfoIcon, TriangleAlertIcon } from 'lucide-react'
import { type ReactNode, useEffect, useState } from 'react'
import { toast } from 'sonner'
import type { Guardrails } from '@shared/domain'
import { ConfirmDialog } from '@/components/common/ConfirmDialog'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { queryKeys, useGuardrails } from '@/hooks/queries'
import { api, ApiError, errorMessage } from '@/lib/api'
import {
  COMBINED_LIMITS,
  type CombinedLimit,
  draftValues,
  enforcementNote,
  formatLimit,
  type GuardrailEdits,
  guardrailChanges,
  hostSummary,
  inEffectWarning,
  type LimitPath,
  limitErrors,
  limitProblem,
  limitScale,
  memoryOverLimit,
  NO_EDITS,
  resetEdits,
  START_LIMITS,
  usageText,
  usedOf,
  type ValueLimit,
} from '@/lib/guardrails'
import { LimitHits } from './LimitHits'
import { LimitSlider } from './LimitSlider'
import { UnmanagedSlices } from './UnmanagedSlices'

/** How long the supervisor has to apply a change before a limit that isn't in effect yet is worth a warning. */
const APPLY_MS = 20_000

function Group({
  title,
  note,
  action,
  children,
}: {
  title: string
  note: string
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <section aria-label={title} className="grid grid-cols-1 gap-5 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="grid gap-0.5">
          <h3 className="text-sm font-medium">{title}</h3>
          <p className="text-xs text-muted-foreground">{note}</p>
        </div>
        {action}
      </div>
      {children}
    </section>
  )
}

const Note = ({ children }: { children: ReactNode }) => <p className="text-xs text-muted-foreground">{children}</p>

function Warning({ children }: { children: ReactNode }) {
  return (
    <div className="flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
      <TriangleAlertIcon className="mt-0.5 size-3 shrink-0" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

/** Why the limits can't be set: nothing was reported yet, or the machine can't enforce them. */
function Notice({ host, unsupportedReason }: Guardrails) {
  return (
    <div role="status" className="flex gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
      <InfoIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      {host ? (
        <div className="grid min-w-0 gap-0.5">
          <p className="font-medium">{unsupportedReason}</p>
          <p className="text-muted-foreground">Agent runs work without limits there.</p>
        </div>
      ) : (
        <p>Waiting for the agents to report this machine</p>
      )}
    </div>
  )
}

function Limits({ guardrails }: { guardrails: Guardrails }) {
  const queryClient = useQueryClient()
  const [edits, setEdits] = useState<GuardrailEdits>(NO_EDITS)
  const [errors, setErrors] = useState<Partial<Record<LimitPath, string>>>({})
  const [saving, setSaving] = useState(false)
  const [confirming, setConfirming] = useState(false)
  // When the limits were last saved here, until the machine had the time to apply them.
  const [savedAt, setSavedAt] = useState<number | null>(null)
  useEffect(() => {
    if (savedAt === null) return
    const timer = setTimeout(() => setSavedAt(null), APPLY_MS)
    return () => clearTimeout(timer)
  }, [savedAt])

  const { host, supported, defaults, effective, usage, enforcement, overrides } = guardrails
  const disabled = !supported || saving
  const draft = effective && draftValues(effective, edits)
  const changes = guardrailChanges(guardrails, edits)
  const atDefaults =
    !defaults ||
    !draft ||
    (!draft.perRun && [...COMBINED_LIMITS, ...START_LIMITS].every((l) => draft[l] === defaults[l]))
  const invalid =
    !!draft &&
    [...COMBINED_LIMITS, ...START_LIMITS].some((limit) =>
      limitProblem(limit, draft[limit], limitScale(limit, guardrails)),
    )
  const killing = changes && draft && memoryOverLimit(changes, draft, usage)

  const edit = (next: GuardrailEdits) => {
    setEdits(next)
    setErrors({})
  }
  const setValue = (limit: ValueLimit) => (value: number) =>
    edit({ ...edits, values: { ...edits.values, [limit]: value } })
  const setPerRun = (limit: CombinedLimit) => (value: number) =>
    edit({ ...edits, perRun: { ...edits.perRun, [limit]: value } })

  const save = async () => {
    if (!changes) return
    setSaving(true)
    try {
      const saved = await api.setGuardrails(changes)
      // A refresh that is still on its way has the limits from before.
      await queryClient.cancelQueries({ queryKey: queryKeys.guardrails, exact: true })
      queryClient.setQueryData(queryKeys.guardrails, saved)
      edit(NO_EDITS)
      setSavedAt(Date.now())
      toast.success('Limits saved')
    } catch (error) {
      const byLimit = error instanceof ApiError ? limitErrors(error.details) : null
      if (byLimit) setErrors(byLimit)
      else toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const notes = (limit: ValueLimit) => {
    const note = supported && enforcementNote(enforcement[limit])
    return note && <Note>{note}</Note>
  }
  const effectWarning = (limit: CombinedLimit) => {
    const warning = supported && savedAt === null && inEffectWarning(limit, guardrails)
    return (
      warning && (
        <Warning>
          <p>{warning}.</p>
          {overrides.length > 0 && (
            <p>
              Also set in{' '}
              {overrides.map((path, index) => (
                <span key={path}>
                  {index > 0 && ', '}
                  <code className="font-mono break-all">{path}</code>
                </span>
              ))}
            </p>
          )}
        </Warning>
      )
    )
  }
  const freeDisk = host && {
    value: host.diskFreeBytes,
    over: supported && !!draft && host.diskFreeBytes < draft.minFreeDiskBytes,
    text: `${formatLimit('minFreeDiskBytes', host.diskFreeBytes)} free now${
      supported && draft && host.diskFreeBytes < draft.minFreeDiskBytes ? ', so no run starts with this limit' : ''
    }`,
  }

  return (
    <>
      {!supported && <Notice {...guardrails} />}
      {host && <p className="text-xs text-muted-foreground tabular-nums">The agents’ machine: {hostSummary(host)}</p>}

      <Group title="All agent runs together" note="Changes apply within seconds, to runs already going too.">
        {COMBINED_LIMITS.map((limit) => (
          <LimitSlider
            key={limit}
            limit={limit}
            group="all agent runs"
            value={draft && draft[limit]}
            scale={limitScale(limit, guardrails)}
            recommended={defaults?.[limit]}
            now={
              supported
                ? {
                    value: usage ? usedOf(limit, usage) : 0,
                    text: usageText(limit, usage),
                    over: !!usage && !!draft && usedOf(limit, usage) > draft[limit],
                  }
                : undefined
            }
            error={errors[limit]}
            disabled={disabled}
            onChange={setValue(limit)}
          >
            {effectWarning(limit)}
            {notes(limit)}
          </LimitSlider>
        ))}
        {supported && (
          <Note>Agents run at lower CPU and IO priority than the desktop, which goes first when both are busy.</Note>
        )}
        {supported && <UnmanagedSlices guardrails={guardrails} />}
      </Group>

      <Group title="Limits for agents starting runs" note="Changes apply to runs started from now on.">
        {START_LIMITS.map((limit) => (
          <LimitSlider
            key={limit}
            limit={limit}
            group="all boards"
            value={draft && draft[limit]}
            scale={limitScale(limit, guardrails)}
            recommended={defaults?.[limit]}
            now={(limit === 'minFreeDiskBytes' && freeDisk) || undefined}
            error={errors[limit]}
            disabled={disabled}
            onChange={setValue(limit)}
          >
            {notes(limit)}
          </LimitSlider>
        ))}
      </Group>

      <Group
        title="Each run"
        note="Optional limits for every single run, within the combined ones. Changes apply to runs started from now on."
        action={
          <Switch
            aria-label="Limit each run"
            checked={!!draft?.perRun}
            disabled={disabled}
            onCheckedChange={(perRunOn) => edit({ ...edits, perRunOn })}
          />
        }
      >
        {supported && enforcementNote(enforcement.perRun) && <Note>{enforcementNote(enforcement.perRun)}</Note>}
        {draft?.perRun &&
          COMBINED_LIMITS.map((limit) => (
            <LimitSlider
              key={limit}
              limit={limit}
              group="each run"
              value={draft.perRun![limit]}
              scale={limitScale(limit, guardrails, draft[limit])}
              placeholder="No limit"
              error={errors[`perRun.${limit}`]}
              disabled={disabled}
              onChange={setPerRun(limit)}
            />
          ))}
      </Group>

      <div className="sticky bottom-0 -my-2 flex flex-wrap items-center gap-2 bg-background py-3">
        <Button disabled={disabled || !changes || invalid} onClick={() => (killing ? setConfirming(true) : save())}>
          Apply
        </Button>
        <Button
          variant="outline"
          disabled={disabled || atDefaults}
          onClick={() => defaults && edit(resetEdits(defaults))}
        >
          Reset to defaults
        </Button>
        {changes && !saving && <span className="text-xs text-muted-foreground">Not saved yet</span>}
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Lower the memory limit?"
        description={
          draft &&
          usage &&
          `Agents use ${formatLimit('memoryMaxBytes', usage.memoryBytes)} now. Lowering the limit to ${formatLimit('memoryMaxBytes', draft.memoryMaxBytes)} will kill processes in running runs.`
        }
        confirmLabel="Lower the limit"
        onConfirm={() => void save()}
      />
    </>
  )
}

export function ResourcesSection() {
  const { data: guardrails, error } = useGuardrails()
  return (
    <div className="grid grid-cols-1 gap-4">
      <div className="grid gap-1">
        <h2 className="text-base font-semibold tracking-tight">Resources</h2>
        <p className="text-sm text-muted-foreground">
          How much of the machine agent runs may use, so they can’t freeze it.
        </p>
      </div>
      {guardrails ? (
        <Limits guardrails={guardrails} />
      ) : (
        error && <p className="text-sm text-muted-foreground">Couldn’t load the limits: {error.message}</p>
      )}
      <LimitHits />
    </div>
  )
}
