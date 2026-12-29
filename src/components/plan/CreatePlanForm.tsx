import { ClipboardListIcon, CpuIcon, GaugeIcon, PowerOffIcon, SparklesIcon } from 'lucide-react'
import { type FormEvent, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  AGENT_DEFAULTS,
  type AgentEffort,
  PLAN_DEFAULT_EFFORT,
  PLAN_GRANULARITIES,
  PLAN_GRANULARITY_LABELS,
  type Plan,
  type PlanGranularity,
} from '@shared/domain'
import { isBareStarterTitle, PLAN_STARTERS, planTitle } from '@shared/plans'
import { ColorDot } from '@/components/common/TagChip'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useStoredState } from '@/hooks/use-stored-state'
import { api, errorMessage } from '@/lib/api'
import type { CreatePrefill } from '@/lib/create-prefill'
import { formatModel } from '@/lib/format'
import { storageKeys } from '@/lib/storage'
import { useBoardContext } from '../board/board-context'
import { ColumnPicker, EffortPicker, ModelPicker } from '../ticket/pickers'

interface PlanDefaults {
  granularity: PlanGranularity
  agentModel: string | null
  agentEffort: AgentEffort | null
}

interface CreatePlanFormProps {
  prefill?: CreatePrefill['plan']
  onDone: () => void
  onCreated: (plan: Plan) => void
}

/**
 * A new plan: a goal for the board's agent to turn into epics, tickets, tags and blockers. Nothing goes on the board
 * until someone approves the plan.
 */
export function CreatePlanForm({ prefill, onDone, onCreated }: CreatePlanFormProps) {
  const { detail, columnsById } = useBoardContext()
  const [defaults, setDefaults] = useStoredState<PlanDefaults>(storageKeys.planDefaults, {
    granularity: 'balanced',
    agentModel: null,
    agentEffort: null,
  })
  const titleInput = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState(prefill?.title ?? '')
  const [goal, setGoal] = useState(prefill?.goal ?? '')
  const [granularity, setGranularity] = useState<PlanGranularity>(defaults.granularity)
  const [columnId, setColumnId] = useState(detail.columns[0]?.id ?? '')
  const [agentModel, setAgentModel] = useState<string | null>(defaults.agentModel)
  const [agentEffort, setAgentEffort] = useState<AgentEffort | null>(defaults.agentEffort)
  const [saving, setSaving] = useState(false)
  const column = columnsById.get(columnId)
  // No title, or a starter's bare one, takes the goal's first line; until there is one, the plan has no title.
  const finalTitle = planTitle(title.trim(), goal).trim()
  const unfinishedTitle = isBareStarterTitle(finalTitle)
  const untitled = !finalTitle || unfinishedTitle
  const agentOff = !detail.board.agentEnabled

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (untitled || saving) return
    setSaving(true)
    try {
      const plan = await api.createPlan(detail.board.id, {
        title: finalTitle,
        goal,
        granularity,
        targetColumn: columnId || null,
        agentModel,
        agentEffort,
      })
      setDefaults({ granularity, agentModel, agentEffort })
      onCreated(plan)
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit()
      }}
    >
      <DialogHeader className="sr-only">
        <DialogTitle>New plan</DialogTitle>
        <DialogDescription>
          Describe a goal; the agent drafts epics, tickets, tags and blockers for you to review and approve.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 px-5 py-3">
        <div className="flex items-start gap-3 rounded-lg border border-violet-500/30 bg-violet-500/5 px-3 py-2.5 text-xs text-muted-foreground">
          <SparklesIcon className="mt-0.5 size-4 shrink-0 text-violet-600 dark:text-violet-400" />
          <p>
            The agent reads the repository and drafts a plan: epics, tickets with checklists, tags, sub-tickets and what
            blocks what. You comment on any part of it and it revises until you approve.{' '}
            <span className="font-medium text-foreground">Nothing is created on the board until you approve.</span>
          </p>
        </div>
        <Input
          ref={titleInput}
          autoFocus
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Title (optional: taken from the goal)"
          aria-label="Title"
          className="h-auto border-0 bg-transparent! px-0 text-lg font-semibold shadow-none focus-visible:ring-0"
        />
        {unfinishedTitle && (
          <p className="text-xs text-muted-foreground">Finish the title, or fill in the goal to take it from there.</p>
        )}
        <Textarea
          value={goal}
          onChange={(event) => setGoal(event.target.value)}
          placeholder="The goal, in as much detail as you have: a feature request, a spec, notes, links. Markdown works."
          aria-label="Goal"
          className="max-h-[40dvh] min-h-36 font-sans text-sm"
        />
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Start from</span>
          {PLAN_STARTERS.map((starter) => (
            <Button
              key={starter.label}
              type="button"
              variant="ghost"
              size="xs"
              className="text-xs"
              onClick={() => {
                if (!title.trim() || isBareStarterTitle(title)) setTitle(starter.title)
                setGoal((current) => (current.trim() ? `${current.trimEnd()}\n\n${starter.goal}` : starter.goal))
                // The starter's title is only a beginning: go on typing it.
                titleInput.current?.focus()
              }}
            >
              {starter.label}
            </Button>
          ))}
        </div>
        <div className="grid gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">How finely to split the work</span>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            value={granularity}
            onValueChange={(value) => value && setGranularity(value as PlanGranularity)}
            className="w-full"
          >
            {PLAN_GRANULARITIES.map((value) => (
              <ToggleGroupItem
                key={value}
                value={value}
                title={PLAN_GRANULARITY_LABELS[value].hint}
                className="flex-1 text-xs data-[state=on]:bg-violet-500/10 data-[state=on]:text-violet-700 dark:data-[state=on]:text-violet-300"
              >
                {PLAN_GRANULARITY_LABELS[value].label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <span className="text-[11px] text-muted-foreground">{PLAN_GRANULARITY_LABELS[granularity].hint}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Tickets go to</span>
          <ColumnPicker value={columnId} onChange={setColumnId}>
            <Button type="button" variant="outline" size="sm">
              {column && <ColorDot color={column.color} />}
              {column?.name}
            </Button>
          </ColumnPicker>
          <span className="ml-2 text-xs text-muted-foreground">Planned with</span>
          <ModelPicker value={agentModel} onChange={setAgentModel}>
            <Button type="button" variant="outline" size="sm">
              <CpuIcon />
              {formatModel(agentModel ?? detail.board.agentModel ?? AGENT_DEFAULTS.model)}
            </Button>
          </ModelPicker>
          <EffortPicker value={agentEffort} onChange={setAgentEffort}>
            <Button type="button" variant="outline" size="sm">
              <GaugeIcon />
              {agentEffort ?? `${PLAN_DEFAULT_EFFORT} (plan default)`}
            </Button>
          </EffortPicker>
        </div>
        {agentOff && (
          <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <PowerOffIcon className="mt-0.5 size-3.5 shrink-0" />
            The board’s agent is off, so the plan waits for it. Turn it on in the board’s settings, or copy a prompt
            from the plan’s page to draft it with Claude yourself.
          </p>
        )}
      </div>
      <DialogFooter className="m-0 items-center rounded-b-xl px-5 py-3">
        <span className="mr-auto hidden text-xs text-muted-foreground sm:inline">
          <Kbd>⌘</Kbd> <Kbd>↵</Kbd> to start planning
        </span>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={untitled || saving} className="bg-violet-600 text-white hover:bg-violet-600/90">
          <ClipboardListIcon />
          Start planning
        </Button>
      </DialogFooter>
    </form>
  )
}
