import { BugIcon, ClipboardListIcon, type LucideIcon, MessageCircleQuestionIcon, SquareKanbanIcon } from 'lucide-react'
import { type KeyboardEvent, type ReactNode, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Plan } from '@shared/domain'
import { Dialog, DialogContent } from '@/components/ui/dialog'
import type { CreatePrefill } from '@/lib/create-prefill'
import { cn } from '@/lib/utils'
import { CreatePlanForm } from '../plan/CreatePlanForm'
import { CreateAskForm } from './CreateAskForm'
import { CreateBugForm } from './CreateBugForm'
import { CreateTicketForm } from './CreateTicketForm'

/** What a tab's form gets from the dialog. */
interface CreateFormContext {
  /** Closes the dialog. */
  onDone: () => void
  /** Closes the dialog, then runs `open` to show what was created, once the dialog is gone. */
  onCreated: (open: () => void) => void
  /** The epic a new item starts in. */
  initialEpicId: string | null
  /** What the form starts filled in with, if the dialog was opened on its tab with something. */
  prefill?: CreatePrefill
  /** The dialog's callers' ways to open what a tab created. */
  openTicket: (ticketId: string) => void
  openPlan: (plan: Plan) => void
}

interface CreateTab {
  value: string
  label: string
  icon: LucideIcon
  title?: string
  /** The tab's look while it is selected. */
  activeClassName: string
  dialogClassName?: string
  render: (context: CreateFormContext) => ReactNode
}

/** The dialog's tabs, in the order of the switch. `render` is used as a component. */
const CREATE_TABS = [
  {
    value: 'ticket',
    label: 'Ticket',
    icon: SquareKanbanIcon,
    activeClassName: 'bg-background text-foreground shadow-xs',
    render: ({ initialEpicId, prefill, onDone, onCreated, openTicket }) => (
      <CreateTicketForm
        prefill={prefill?.ticket}
        initialEpicId={initialEpicId}
        onDone={onDone}
        onCreated={(ticketId) => onCreated(() => openTicket(ticketId))}
      />
    ),
  },
  {
    value: 'bug',
    label: 'Bug',
    icon: BugIcon,
    title: 'Say what went wrong; the agent reproduces it before fixing it',
    activeClassName: 'bg-background text-foreground shadow-xs',
    render: ({ initialEpicId, onDone, onCreated, openTicket }) => (
      <CreateBugForm
        initialEpicId={initialEpicId}
        onDone={onDone}
        onCreated={(ticketId) => onCreated(() => openTicket(ticketId))}
      />
    ),
  },
  {
    value: 'plan',
    label: 'Plan',
    icon: ClipboardListIcon,
    title: 'The agent drafts epics, tickets, tags and blockers for you to approve',
    activeClassName: 'bg-violet-600 text-white shadow-xs hover:text-white',
    dialogClassName: 'border-violet-500/40',
    render: ({ prefill, onDone, onCreated, openPlan }) => (
      <CreatePlanForm prefill={prefill?.plan} onDone={onDone} onCreated={(plan) => onCreated(() => openPlan(plan))} />
    ),
  },
  {
    value: 'ask',
    label: 'Ask',
    icon: MessageCircleQuestionIcon,
    title: 'The agent answers a question about the repository, without changing code',
    activeClassName: 'bg-background text-foreground shadow-xs',
    render: ({ onDone, onCreated, openTicket }) => (
      <CreateAskForm onDone={onDone} onCreated={(ticketId) => onCreated(() => openTicket(ticketId))} />
    ),
  },
] as const satisfies readonly CreateTab[]

export type CreateMode = (typeof CREATE_TABS)[number]['value']

const tabs: readonly (CreateTab & { value: CreateMode })[] = CREATE_TABS

/** What the dialog is opened as: the tab it starts on, and what that tab starts filled in with. */
export interface CreateRequest {
  mode: CreateMode
  prefill?: CreatePrefill
}

interface CreateTicketDialogProps {
  /** What the dialog creates, while it is open. */
  open: CreateRequest | null
  onClose: () => void
  onCreated: (ticketId: string) => void
  onPlanCreated: (plan: Plan) => void
  /** The epic the new ticket starts in, e.g. the one the board is filtered to. */
  epicId?: string | null
}

/** Switches what the dialog creates. Arrow keys, Home and End move between the tabs. */
function ModeSwitch({ mode, onChange }: { mode: CreateMode; onChange: (mode: CreateMode) => void }) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([])

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = {
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key]
    if (next === undefined) return
    event.preventDefault()
    // The new tab's form focuses its own title as it mounts; take the focus back, so the arrows keep working.
    flushSync(() => onChange(tabs[next].value))
    buttons.current[next]?.focus()
  }

  return (
    <div role="tablist" aria-label="Create" className="inline-flex rounded-lg bg-muted p-0.5">
      {tabs.map(({ value, label, icon: Icon, title, activeClassName }, index) => (
        <button
          key={value}
          ref={(element) => {
            buttons.current[index] = element
          }}
          type="button"
          role="tab"
          aria-selected={mode === value}
          tabIndex={mode === value ? 0 : -1}
          title={title}
          onClick={() => onChange(value)}
          onKeyDown={(event) => onKeyDown(event, index)}
          className={cn(
            'flex h-6 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground',
            mode === value && activeClassName,
          )}
        >
          <Icon className="size-3.5" />
          {label}
        </button>
      ))}
    </div>
  )
}

export function CreateTicketDialog({
  open,
  onClose,
  onCreated,
  onPlanCreated,
  epicId = null,
}: CreateTicketDialogProps) {
  /** Opens what was just created. */
  const openCreated = useRef<(() => void) | null>(null)
  const [mode, setMode] = useState<CreateMode>(open?.mode ?? tabs[0].value)
  // Each time it opens, it starts as what it was opened for.
  const [openedAs, setOpenedAs] = useState(open)
  if (open !== openedAs) {
    setOpenedAs(open)
    if (open) setMode(open.mode)
  }
  const tab = tabs.find(({ value }) => value === mode)!
  // A module-level component per tab, so switching tabs starts its form fresh.
  const Form = tab.render

  return (
    <Dialog open={!!open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className={cn('gap-0 p-0 sm:max-w-2xl', tab.dialogClassName)}
        onCloseAutoFocus={(event) => {
          // Open what was created only once this dialog is gone; returning focus first would dismiss it.
          const show = openCreated.current
          if (!show) return
          event.preventDefault()
          openCreated.current = null
          show()
        }}
      >
        <div className="px-5 pt-4">
          <ModeSwitch mode={mode} onChange={setMode} />
        </div>
        {open && (
          <Form
            initialEpicId={epicId}
            prefill={open.prefill}
            onDone={onClose}
            onCreated={(show) => {
              openCreated.current = show
              onClose()
            }}
            openTicket={onCreated}
            openPlan={onPlanCreated}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
