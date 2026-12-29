import { BugIcon, CpuIcon, GaugeIcon, LayersIcon, LoaderCircleIcon, PowerOffIcon, SearchCheckIcon } from 'lucide-react'
import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { toast } from 'sonner'
import { bugDescription, bugTitle } from '@shared/bugs'
import { AGENT_DEFAULTS, type AgentEffort, type Priority, TICKET_TEMPLATES } from '@shared/domain'
import { EpicChip } from '@/components/common/EpicChip'
import { PriorityIcon } from '@/components/common/PriorityIcon'
import { ColorDot } from '@/components/common/TagChip'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Kbd } from '@/components/ui/kbd'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { readActor } from '@/lib/actor'
import { formatModel, plural, ticketRef } from '@/lib/format'
import { createTicketWithFiles, tagIdsFor, templateModel, todoColumn } from '@/lib/new-ticket'
import { PRIORITY_LABELS } from '@/lib/priority'
import { useBoardContext } from '../board/board-context'
import { FilePicker } from './FilePicker'
import { ColumnPicker, EffortPicker, EpicPicker, ModelPicker, PriorityPicker } from './pickers'
import { useFilePicker } from './use-file-picker'

const bugTemplate = TICKET_TEMPLATES.find((template) => template.id === 'bug')!

function Field({
  label,
  optional,
  ...props
}: { label: string; optional?: boolean } & React.ComponentProps<typeof Textarea>) {
  const id = useId()
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
        {optional && <span className="font-normal">(optional)</span>}
      </Label>
      <Textarea id={id} className="max-h-[30dvh] font-sans text-sm" {...props} />
    </div>
  )
}

interface CreateBugFormProps {
  initialEpicId: string | null
  onDone: () => void
  onCreated: (ticketId: string) => void
}

/** A bug report: a `bug` ticket the board's agent reproduces before it fixes it. */
export function CreateBugForm({ initialEpicId, onDone, onCreated }: CreateBugFormProps) {
  const { detail, actions, columnsById, epicsById } = useBoardContext()
  const [title, setTitle] = useState('')
  const [happened, setHappened] = useState('')
  const [expected, setExpected] = useState('')
  const [steps, setSteps] = useState('')
  const [columnId, setColumnId] = useState(() => todoColumn(detail.columns)?.id ?? '')
  const [priority, setPriority] = useState<Priority>('none')
  const [epicId, setEpicId] = useState<string | null>(initialEpicId)
  const [agentModel, setAgentModel] = useState<string | null>(() => templateModel(bugTemplate, detail.board.agentModel))
  const [agentEffort, setAgentEffort] = useState<AgentEffort | null>(bugTemplate.agentEffort)
  const [saving, setSaving] = useState(false)
  const picker = useFilePicker({ disabled: saving })
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => void (mounted.current = false)
  }, [])
  const column = columnsById.get(columnId)
  const epic = epicId ? epicsById.get(epicId) : undefined
  const empty = !happened.trim()

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (empty || saving) return
    setSaving(true)
    const tags = await tagIdsFor(bugTemplate.tags, detail.tags, actions.createTag)
    // Without its tag it isn't filed: the failure has been shown, and the form keeps the text to try again.
    const filed =
      tags.length === bugTemplate.tags.length
        ? await createTicketWithFiles(
            actions,
            {
              title: bugTitle(title, happened),
              description: bugDescription({ happened, expected, steps }),
              column: columnId,
              priority,
              tags,
              epic: epicId,
              agentModel,
              agentEffort,
            },
            picker.files.map(({ file }) => file),
            readActor(),
          )
        : undefined
    if (filed?.held) {
      const ref = ticketRef(filed.ticket.number)
      const names = filed.failed.map(({ name }) => name).join(', ')
      toast.error(names ? `${ref}: couldn’t upload ${names}` : `${ref} is still assigned to you`, {
        description: `${names ? `Add ${filed.failed.length === 1 ? 'the file' : 'them'} again, then unassign the ticket` : 'Unassign the ticket'} to let the agent start.`,
        // It says what is left to do, so it stays until it is closed.
        duration: Infinity,
        closeButton: true,
      })
    }
    // Closed meanwhile: the dialog may be open again for something else by now, so leave it alone.
    if (!mounted.current) return
    setSaving(false)
    if (filed) onCreated(filed.ticket.id)
  }

  return (
    <form
      {...picker.targetProps}
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit()
      }}
    >
      <DialogHeader className="sr-only">
        <DialogTitle>New bug report</DialogTitle>
        <DialogDescription>Say what went wrong; the agent reproduces the bug before fixing it.</DialogDescription>
      </DialogHeader>
      <div className="grid max-h-[70dvh] gap-3 overflow-y-auto px-5 py-3">
        <div className="flex items-start gap-3 rounded-lg border bg-muted/40 px-3 py-2.5 text-xs text-muted-foreground">
          <SearchCheckIcon className="mt-0.5 size-4 shrink-0" />
          <p>The agent reproduces the bug before fixing it, and asks if it can’t.</p>
        </div>
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="Title (optional)"
          aria-label="Title"
          className="h-auto border-0 bg-transparent! px-0 text-lg font-semibold shadow-none focus-visible:ring-0"
        />
        <Field
          label="What happened"
          autoFocus
          required
          value={happened}
          onChange={(event) => setHappened(event.target.value)}
          placeholder="What went wrong. Error messages and logs help; markdown works."
        />
        <Field
          label="What you expected"
          optional
          value={expected}
          onChange={(event) => setExpected(event.target.value)}
        />
        <Field label="Steps to reproduce" optional value={steps} onChange={(event) => setSteps(event.target.value)} />
        <FilePicker picker={picker} />
        <div className="flex flex-wrap gap-1.5">
          <ColumnPicker value={columnId} onChange={setColumnId}>
            <Button type="button" variant="outline" size="sm">
              {column && <ColorDot color={column.color} />}
              {column?.name}
            </Button>
          </ColumnPicker>
          <PriorityPicker value={priority} onChange={setPriority}>
            <Button type="button" variant="outline" size="sm">
              <PriorityIcon priority={priority} />
              {PRIORITY_LABELS[priority]}
            </Button>
          </PriorityPicker>
          <EpicPicker value={epicId} onChange={setEpicId}>
            <Button type="button" variant="outline" size="sm">
              {epic ? (
                <EpicChip epic={epic} className="-mx-1" />
              ) : (
                <>
                  <LayersIcon />
                  Epic
                </>
              )}
            </Button>
          </EpicPicker>
          <ModelPicker value={agentModel} onChange={setAgentModel}>
            <Button type="button" variant="outline" size="sm">
              <CpuIcon />
              {formatModel(agentModel ?? detail.board.agentModel ?? AGENT_DEFAULTS.model)}
            </Button>
          </ModelPicker>
          <EffortPicker value={agentEffort} onChange={setAgentEffort}>
            <Button type="button" variant="outline" size="sm">
              <GaugeIcon />
              {agentEffort ?? `Board default (${detail.board.agentEffort ?? AGENT_DEFAULTS.effort})`}
            </Button>
          </EffortPicker>
        </div>
        {!detail.board.agentEnabled && (
          <p className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <PowerOffIcon className="mt-0.5 size-3.5 shrink-0" />
            The board’s agent is off, so the bug waits for it. Turn it on in the board’s settings.
          </p>
        )}
      </div>
      <DialogFooter className="m-0 items-center rounded-b-xl px-5 py-3">
        {saving && picker.files.length > 0 ? (
          <span role="status" className="mr-auto text-xs text-muted-foreground">
            Uploading {plural(picker.files.length, 'file')}. You can close this; it goes on.
          </span>
        ) : (
          <span className="mr-auto hidden text-xs text-muted-foreground sm:inline">
            <Kbd>⌘</Kbd> <Kbd>↵</Kbd> to report
          </span>
        )}
        <Button type="button" variant="ghost" onClick={onDone}>
          {saving ? 'Close' : 'Cancel'}
        </Button>
        <Button type="submit" disabled={empty || saving}>
          {saving ? <LoaderCircleIcon className="animate-spin" /> : <BugIcon />}
          {saving ? 'Reporting…' : 'Report bug'}
        </Button>
      </DialogFooter>
    </form>
  )
}
