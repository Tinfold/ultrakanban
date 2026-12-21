import { parseISO } from 'date-fns'
import {
  CalendarIcon,
  CheckIcon,
  CircleOffIcon,
  FileTextIcon,
  LayersIcon,
  PlusIcon,
  UserRoundXIcon,
} from 'lucide-react'
import { type ReactNode, useRef, useState } from 'react'
import {
  AGENT_DEFAULTS,
  AGENT_EFFORTS,
  AGENT_MODEL_HINTS,
  AGENT_MODELS,
  type AgentEffort,
  type Priority,
  TICKET_TEMPLATES,
} from '@shared/domain'
import { ColorDot } from '@/components/common/TagChip'
import { PriorityIcon } from '@/components/common/PriorityIcon'
import { UserAvatar } from '@/components/common/UserAvatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Calendar } from '@/components/ui/calendar'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useActor } from '@/hooks/use-actor'
import { swatch } from '@/lib/colors'
import { autoMergeLabel, boardDockerLabel, dockerLabel, toISODate, ultracodeLabel } from '@/lib/format'
import { PRIORITIES_DESC, PRIORITY_LABELS } from '@/lib/priority'
import { cn } from '@/lib/utils'
import { isRepeatingTag } from '@/lib/workflow'
import { useBoardContext } from '../board/board-context'

/** Every picker takes its trigger element as `children`, so callers control how the value is displayed. */
interface PickerProps<T> {
  value: T
  onChange: (value: T) => void
  children: ReactNode
}

export function ColumnPicker({ value, onChange, children }: PickerProps<string>) {
  const { detail } = useBoardContext()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {detail.columns.map((column) => (
            <DropdownMenuRadioItem key={column.id} value={column.id}>
              <ColorDot color={column.color} />
              <span className="truncate">{column.name}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PriorityPicker({ value, onChange, children }: PickerProps<Priority>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-44">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(next as Priority)}>
          {PRIORITIES_DESC.map((priority) => (
            <DropdownMenuRadioItem key={priority} value={priority}>
              <PriorityIcon priority={priority} />
              {PRIORITY_LABELS[priority]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const BOARD_EFFORT = '__board'

/** The effort level the board's agent works a ticket at; `null` follows the board's setting. */
export function EffortPicker({ value, onChange, children }: PickerProps<AgentEffort | null>) {
  const { detail } = useBoardContext()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        <DropdownMenuRadioGroup
          value={value ?? BOARD_EFFORT}
          onValueChange={(next) => onChange(next === BOARD_EFFORT ? null : (next as AgentEffort))}
        >
          <DropdownMenuRadioItem value={BOARD_EFFORT}>
            Board default ({detail.board.agentEffort ?? AGENT_DEFAULTS.effort})
          </DropdownMenuRadioItem>
          {AGENT_EFFORTS.map((effort) => (
            <DropdownMenuRadioItem key={effort} value={effort}>
              {effort}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const BOARD_MODEL = '__board'

/** The last model in the menu `element` is in, just above the model name field. */
const lastModel = (element: Element) =>
  [...(element.closest('[role="menu"]')?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ?? [])].at(-1)

/** The model the board's agent works a ticket with; `null` follows the board's setting. */
export function ModelPicker({ value, onChange, children }: PickerProps<string | null>) {
  const { detail } = useBoardContext()
  const [typed, setTyped] = useState('')
  const field = useRef<HTMLInputElement>(null)
  const isClaude = (detail.board.agentName ?? AGENT_DEFAULTS.name) === 'claude'
  const models = [...new Set([...(isClaude ? AGENT_MODELS : []), ...(value ? [value] : [])])]
  const submit = () => {
    const name = typed.trim()
    if (!name) return
    onChange(name)
    setTyped('')
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-80"
        onKeyDown={(event) => {
          // Menus keep Tab and the arrow keys on their items: Tab, or ArrowDown on the last model, goes to the name field.
          if (event.key === 'Tab' || (event.key === 'ArrowDown' && event.target === lastModel(event.currentTarget))) {
            event.preventDefault()
            field.current?.focus()
          }
        }}
      >
        <DropdownMenuRadioGroup
          value={value ?? BOARD_MODEL}
          onValueChange={(next) => onChange(next === BOARD_MODEL ? null : next)}
        >
          <DropdownMenuRadioItem value={BOARD_MODEL}>
            Board default ({detail.board.agentModel ?? AGENT_DEFAULTS.model})
          </DropdownMenuRadioItem>
          {models.map((model) => (
            <DropdownMenuRadioItem key={model} value={model}>
              {model}
              {model in AGENT_MODEL_HINTS && (
                <span className="ml-2 text-xs text-muted-foreground">
                  {AGENT_MODEL_HINTS[model as keyof typeof AGENT_MODEL_HINTS]}
                </span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <div className="border-t p-1.5">
          <Input
            ref={field}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              // Keep the menu's typeahead and arrow keys from stealing the typing.
              event.stopPropagation()
              if (event.key === 'Enter') {
                event.preventDefault()
                submit()
              } else if (event.key === 'Tab' || event.key === 'ArrowUp') {
                // Back to the models.
                event.preventDefault()
                lastModel(event.currentTarget)?.focus()
              }
            }}
            placeholder="Type a model name, then Enter"
            aria-label="Model name"
            className="h-8"
          />
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const BOARD_DOCKER = '__board'

/** Whether the board's agent works a ticket in a Docker container; `null` follows the board's setting. */
export function DockerPicker({ value, onChange, children }: PickerProps<boolean | null>) {
  const { detail } = useBoardContext()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuRadioGroup
          value={value === null ? BOARD_DOCKER : String(value)}
          onValueChange={(next) => onChange(next === BOARD_DOCKER ? null : next === 'true')}
        >
          <DropdownMenuRadioItem value={BOARD_DOCKER}>
            {boardDockerLabel(detail.board.agentDocker)}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="true">{dockerLabel(true)}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="false">{dockerLabel(false)}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Whether the board's auto-merge merges the ticket's pull request, or leaves it for a person to merge. */
export function AutoMergePicker({ value, onChange, children }: PickerProps<boolean>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuRadioGroup value={String(value)} onValueChange={(next) => onChange(next === 'true')}>
          <DropdownMenuRadioItem value="false">{autoMergeLabel(false)}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="true">{autoMergeLabel(true)}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Whether the board's agent works a ticket with ultracode on: its runs orchestrate multi-agent workflows. */
export function UltracodePicker({ value, onChange, children }: PickerProps<boolean>) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuRadioGroup value={String(value)} onValueChange={(next) => onChange(next === 'true')}>
          <DropdownMenuRadioItem value="false">{ultracodeLabel(false)}</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="true">{ultracodeLabel(true)}</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          Runs orchestrate multi-agent workflows to plan, build and check the work: more thorough, but many times the
          tokens.
        </p>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Applies a template's description, tags, effort and model; only offered on the new-ticket form. */
export function TemplatePicker({
  onApply,
  children,
}: {
  onApply: (template: (typeof TICKET_TEMPLATES)[number]) => void
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        {TICKET_TEMPLATES.map((template) => (
          <DropdownMenuItem key={template.id} onSelect={() => onApply(template)}>
            <FileTextIcon />
            {template.name}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AssigneePicker({ value, onChange, children }: PickerProps<string | null>) {
  const { assignees } = useBoardContext()
  const [actor] = useActor()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const people = [...new Set([actor, ...assignees])]
  const typed = search.trim()
  const canAssignTyped = typed && !people.some((name) => name.toLowerCase() === typed.toLowerCase())

  const select = (next: string | null) => {
    onChange(next)
    setOpen(false)
    setSearch('')
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-60 p-0">
        <Command>
          <CommandInput placeholder="Assign to…" value={search} onValueChange={setSearch} />
          <CommandList>
            <CommandEmpty>No people found.</CommandEmpty>
            <CommandGroup>
              <CommandItem value="__unassigned" onSelect={() => select(null)}>
                <UserRoundXIcon className="text-muted-foreground" />
                Unassigned
                {value === null && <CheckIcon className="ml-auto" />}
              </CommandItem>
              {people.map((name) => (
                <CommandItem key={name} value={name} onSelect={() => select(name)}>
                  <UserAvatar name={name} size="xs" />
                  <span className="truncate">{name}</span>
                  {name === actor && <span className="text-xs text-muted-foreground">you</span>}
                  {value === name && <CheckIcon className="ml-auto" />}
                </CommandItem>
              ))}
              {canAssignTyped && (
                <CommandItem value={typed} onSelect={() => select(typed)}>
                  <PlusIcon />
                  Assign to “{typed}”
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

export function DueDatePicker({ value, onChange, children }: PickerProps<string | null>) {
  const [open, setOpen] = useState(false)
  const select = (next: string | null) => {
    onChange(next)
    setOpen(false)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-auto p-0">
        <Calendar
          mode="single"
          selected={value ? parseISO(value) : undefined}
          defaultMonth={value ? parseISO(value) : undefined}
          onSelect={(date) => select(date ? toISODate(date) : null)}
        />
        <div className="flex gap-1 border-t p-2">
          <Button size="sm" variant="ghost" onClick={() => select(toISODate(new Date()))}>
            <CalendarIcon />
            Today
          </Button>
          {value && (
            <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" onClick={() => select(null)}>
              Clear
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  )
}

interface TagPickerProps extends PickerProps<string[]> {
  /** Whether the ticket repeats, which is what gives it the `repeating` tag. */
  repeats: boolean
}

export function TagPicker({ value, onChange, repeats, children }: TagPickerProps) {
  const { detail, actions } = useBoardContext()
  const [search, setSearch] = useState('')
  const typed = search.trim()
  const typedRepeating = isRepeatingTag({ name: typed })
  const canCreate =
    typed && !typedRepeating && !detail.tags.some((tag) => tag.name.toLowerCase() === typed.toLowerCase())

  const toggle = (tagId: string) =>
    onChange(value.includes(tagId) ? value.filter((id) => id !== tagId) : [...value, tagId])

  const create = async () => {
    const tag = await actions.createTag({ name: typed })
    if (tag) onChange([...value, tag.id])
    setSearch('')
  }

  return (
    <Popover onOpenChange={() => setSearch('')}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-68 p-0">
        <Command>
          <CommandInput placeholder="Search or create tag…" value={search} onValueChange={setSearch} />
          <CommandList>
            {!canCreate && (
              <CommandEmpty>
                {typedRepeating ? 'Set by Repeat, on tickets that repeat.' : 'No tags yet. Type to create one.'}
              </CommandEmpty>
            )}
            <CommandGroup>
              {detail.tags.map((tag) => {
                const automatic = isRepeatingTag(tag)
                const checked = automatic ? repeats : value.includes(tag.id)
                return (
                  <CommandItem key={tag.id} value={tag.name} disabled={automatic} onSelect={() => toggle(tag.id)}>
                    <ColorDot color={tag.color} />
                    <span className="truncate">{tag.name}</span>
                    {automatic && <span className="shrink-0 text-xs text-muted-foreground">set by Repeat</span>}
                    <CheckIcon className={cn('ml-auto', !checked && 'invisible')} />
                  </CommandItem>
                )
              })}
              {canCreate && (
                <CommandItem value={`__create ${typed}`} onSelect={create}>
                  <PlusIcon />
                  Create tag “{typed}”
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

/** Picks the epic a ticket belongs to, or none; typing a new title creates the epic. */
export function EpicPicker({ value, onChange, children }: PickerProps<string | null>) {
  const { detail, actions } = useBoardContext()
  const [open, setOpen] = useState(false)
  const [search, setSearch] = useState('')
  const typed = search.trim()
  const canCreate = typed && !detail.epics.some((epic) => epic.title.toLowerCase() === typed.toLowerCase())

  const select = (next: string | null) => {
    onChange(next)
    setOpen(false)
    setSearch('')
  }

  const create = async () => {
    const epic = await actions.createEpic({ title: typed })
    if (epic) select(epic.id)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="start" className="w-64 p-0">
        <Command>
          <CommandInput placeholder="Search or create epic…" value={search} onValueChange={setSearch} />
          <CommandList>
            {!canCreate && <CommandEmpty>No epics found. Type to create one.</CommandEmpty>}
            <CommandGroup>
              <CommandItem value="__none" onSelect={() => select(null)}>
                <CircleOffIcon className="text-muted-foreground" />
                No epic
                {value === null && <CheckIcon className="ml-auto" />}
              </CommandItem>
              {detail.epics.map((epic) => (
                <CommandItem key={epic.id} value={epic.title} onSelect={() => select(epic.id)}>
                  <LayersIcon style={swatch(epic.color)} className="text-(--swatch)" />
                  <span className={cn('truncate', epic.done && 'text-muted-foreground line-through')}>
                    {epic.title}
                  </span>
                  {value === epic.id && <CheckIcon className="ml-auto" />}
                </CommandItem>
              ))}
              {canCreate && (
                <CommandItem value={`__create ${typed}`} onSelect={create}>
                  <PlusIcon />
                  Create epic “{typed}”
                </CommandItem>
              )}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
