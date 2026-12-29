import { CpuIcon, GaugeIcon, MessageCircleQuestionIcon, PowerOffIcon } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { AGENT_DEFAULTS, type AgentEffort, isClaudeModel, QUESTION_TAG, TICKET_TEMPLATES } from '@shared/domain'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'
import { useStoredState } from '@/hooks/use-stored-state'
import { askTitle } from '@/lib/ask'
import { formatModel } from '@/lib/format'
import { todoColumn } from '@/lib/new-ticket'
import { storageKeys } from '@/lib/storage'
import { useBoardContext } from '../board/board-context'
import { EffortPicker, ModelPicker } from './pickers'

interface AskDefaults {
  agentModel: string | null
  agentEffort: AgentEffort | null
}

const questionTemplate = TICKET_TEMPLATES.find((template) => template.id === 'question')!

/** A question about the repository: a `question` ticket, which the board's agent answers without changing code. */
export function CreateAskForm({ onDone, onCreated }: { onDone: () => void; onCreated: (ticketId: string) => void }) {
  const { detail, actions } = useBoardContext()
  const [defaults, setDefaults] = useStoredState<AskDefaults>(storageKeys.askDefaults, {
    agentModel: questionTemplate.agentModel,
    agentEffort: questionTemplate.agentEffort,
  })
  const [question, setQuestion] = useState('')
  const [agentModel, setAgentModel] = useState<string | null>(() => {
    // Claude's models can't run on a board whose agent is on another one (through an endpoint).
    const claudeBoard = isClaudeModel(detail.board.agentModel ?? AGENT_DEFAULTS.model)
    const model = defaults.agentModel
    return !claudeBoard && model && isClaudeModel(model) ? null : model
  })
  const [agentEffort, setAgentEffort] = useState<AgentEffort | null>(defaults.agentEffort)
  const [saving, setSaving] = useState(false)
  const empty = !question.trim()

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (empty || saving) return
    setSaving(true)
    const tag =
      detail.tags.find(({ name }) => name.toLowerCase() === QUESTION_TAG) ??
      (await actions.createTag({ name: QUESTION_TAG }))
    // Without the tag the agent would work the question as a change, so no ticket then.
    const ticket =
      tag &&
      (await actions.createTicket({
        title: askTitle(question),
        description: question.trim(),
        column: todoColumn(detail.columns)?.id,
        priority: 'high',
        tags: [tag.id],
        agentModel,
        agentEffort,
      }))
    setSaving(false)
    if (!ticket) return
    setDefaults({ agentModel, agentEffort })
    onCreated(ticket.id)
  }

  return (
    <form
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit()
      }}
    >
      <DialogHeader className="sr-only">
        <DialogTitle>Ask</DialogTitle>
        <DialogDescription>The agent answers a question about the repository, without changing code.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 px-5 py-3">
        <Textarea
          autoFocus
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask about this repository…"
          aria-label="Question"
          className="max-h-[40dvh] min-h-36 font-sans text-sm"
        />
        <div className="flex flex-wrap items-center gap-1.5">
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
            The board’s agent is off, so the question waits for it. Turn it on in the board’s settings.
          </p>
        )}
      </div>
      <DialogFooter className="m-0 items-center rounded-b-xl px-5 py-3">
        <span className="mr-auto hidden text-xs text-muted-foreground sm:inline">
          <Kbd>⌘</Kbd> <Kbd>↵</Kbd> to ask
        </span>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={empty || saving}>
          <MessageCircleQuestionIcon />
          Ask
        </Button>
      </DialogFooter>
    </form>
  )
}
