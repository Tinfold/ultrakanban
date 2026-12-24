import { ArchiveIcon, CircleOffIcon, LayersIcon, ListFilterIcon, RepeatIcon, UserRoundXIcon, XIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { PriorityIcon } from '@/components/common/PriorityIcon'
import { ColorDot } from '@/components/common/TagChip'
import { UserAvatar } from '@/components/common/UserAvatar'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { AGENT_EFFORTS, TICKET_SIZES } from '@shared/domain'
import { activeFilterCount, modelsOf, NO_FILTER, type TicketFilter } from '@/lib/board-view'
import { swatch } from '@/lib/colors'
import { PRIORITIES_DESC, PRIORITY_LABELS } from '@/lib/priority'
import { useBoardContext } from './board-context'

const toggle = <T,>(values: T[], value: T) =>
  values.includes(value) ? values.filter((other) => other !== value) : [...values, value]

/** Keeps the menu open so several values can be toggled in a row. */
const keepOpen = (event: Event) => event.preventDefault()

interface FilterSubProps<T> {
  label: string
  className: string
  values: readonly T[]
  itemKey: (value: T) => string
  checked: (value: T) => boolean
  onToggle: (value: T) => void
  /** Shown above the values, for a list that has none. */
  empty?: ReactNode
  children: (value: T) => ReactNode
}

/** A submenu of values to filter by, each one a checkbox. */
function FilterSub<T>({ label, className, values, itemKey, checked, onToggle, empty, children }: FilterSubProps<T>) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>{label}</DropdownMenuSubTrigger>
      <DropdownMenuSubContent className={className}>
        {empty}
        {values.map((value) => (
          <DropdownMenuCheckboxItem
            key={itemKey(value)}
            checked={checked(value)}
            onSelect={keepOpen}
            onCheckedChange={() => onToggle(value)}
          >
            {children(value)}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

interface FilterMenuProps {
  filter: TicketFilter
  onChange: (filter: TicketFilter) => void
  /** Tickets archived for having been done a while; the menu only offers to show them when there are some. */
  archivedCount: number
  showArchived: boolean
  onShowArchivedChange: (showArchived: boolean) => void
}

export function FilterMenu({ filter, onChange, archivedCount, showArchived, onShowArchivedChange }: FilterMenuProps) {
  const { detail, assignees } = useBoardContext()
  const models = modelsOf(detail.tickets)
  const count = activeFilterCount(filter)
  const epicIds = filter.epicIds ?? []
  const modelFilter = filter.models ?? []
  const effortFilter = filter.efforts ?? []
  const estimateFilter = filter.estimates ?? []

  return (
    <div className="flex items-center">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" className={count ? 'rounded-r-none border-r-0' : ''}>
            <ListFilterIcon />
            <span className="hidden sm:inline">Filter</span>
            {count > 0 && (
              <span className="rounded bg-primary px-1 text-[10px] leading-4 text-primary-foreground tabular-nums">
                {count}
              </span>
            )}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          <FilterSub
            label="Priority"
            className="w-44"
            values={PRIORITIES_DESC}
            itemKey={(priority) => priority}
            checked={(priority) => filter.priorities.includes(priority)}
            onToggle={(priority) => onChange({ ...filter, priorities: toggle(filter.priorities, priority) })}
          >
            {(priority) => (
              <>
                <PriorityIcon priority={priority} />
                {PRIORITY_LABELS[priority]}
              </>
            )}
          </FilterSub>
          <FilterSub
            label="Tags"
            className="max-h-80 w-48 overflow-y-auto"
            empty={detail.tags.length === 0 && <div className="px-2 py-1.5 text-sm text-muted-foreground">No tags</div>}
            values={detail.tags}
            itemKey={(tag) => tag.id}
            checked={(tag) => filter.tagIds.includes(tag.id)}
            onToggle={(tag) => onChange({ ...filter, tagIds: toggle(filter.tagIds, tag.id) })}
          >
            {(tag) => (
              <>
                <ColorDot color={tag.color} />
                <span className="truncate">{tag.name}</span>
              </>
            )}
          </FilterSub>
          <FilterSub
            label="Epic"
            className="max-h-80 w-52 overflow-y-auto"
            values={[null, ...detail.epics]}
            itemKey={(epic) => epic?.id ?? ''}
            checked={(epic) => epicIds.includes(epic?.id ?? null)}
            onToggle={(epic) => onChange({ ...filter, epicIds: toggle(epicIds, epic?.id ?? null) })}
          >
            {(epic) =>
              epic ? (
                <>
                  <LayersIcon style={swatch(epic.color)} className="text-(--swatch)" />
                  <span className="truncate">{epic.title}</span>
                </>
              ) : (
                <>
                  <CircleOffIcon className="text-muted-foreground" />
                  No epic
                </>
              )
            }
          </FilterSub>
          <FilterSub
            label="Assignee"
            className="max-h-80 w-48 overflow-y-auto"
            values={[null, ...assignees]}
            itemKey={(name) => name ?? ''}
            checked={(name) => filter.assignees.includes(name)}
            onToggle={(name) => onChange({ ...filter, assignees: toggle(filter.assignees, name) })}
          >
            {(name) =>
              name === null ? (
                <>
                  <UserRoundXIcon className="text-muted-foreground" />
                  Unassigned
                </>
              ) : (
                <>
                  <UserAvatar name={name} size="xs" />
                  <span className="truncate">{name}</span>
                </>
              )
            }
          </FilterSub>
          <FilterSub
            label="Model"
            className="max-h-80 w-48 overflow-y-auto"
            values={[null, ...models]}
            itemKey={(model) => model ?? 'default'}
            checked={(model) => modelFilter.includes(model)}
            onToggle={(model) => onChange({ ...filter, models: toggle(modelFilter, model) })}
          >
            {(model) => <span className="truncate">{model ?? 'Board default'}</span>}
          </FilterSub>
          <FilterSub
            label="Effort"
            className="w-44"
            values={[null, ...AGENT_EFFORTS]}
            itemKey={(effort) => effort ?? 'default'}
            checked={(effort) => effortFilter.includes(effort)}
            onToggle={(effort) => onChange({ ...filter, efforts: toggle(effortFilter, effort) })}
          >
            {(effort) => effort ?? 'Board default'}
          </FilterSub>
          <FilterSub
            label="Estimate"
            className="w-44"
            values={[null, ...TICKET_SIZES]}
            itemKey={(size) => size ?? 'none'}
            checked={(size) => estimateFilter.includes(size)}
            onToggle={(size) => onChange({ ...filter, estimates: toggle(estimateFilter, size) })}
          >
            {(size) => size ?? 'No estimate'}
          </FilterSub>
          <DropdownMenuCheckboxItem
            checked={!!filter.repeating}
            onSelect={keepOpen}
            onCheckedChange={(checked) => onChange({ ...filter, repeating: checked === true })}
          >
            <RepeatIcon className="text-muted-foreground" />
            Repeating
          </DropdownMenuCheckboxItem>
          {archivedCount > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={showArchived}
                onSelect={keepOpen}
                onCheckedChange={(checked) => onShowArchivedChange(checked === true)}
              >
                <ArchiveIcon className="text-muted-foreground" />
                Show archived
                <span className="ml-auto text-xs text-muted-foreground tabular-nums">{archivedCount}</span>
              </DropdownMenuCheckboxItem>
            </>
          )}
          {count > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onChange(NO_FILTER)}>
                <XIcon />
                Clear filters
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {count > 0 && (
        <Button
          variant="outline"
          size="icon-sm"
          className="rounded-l-none"
          aria-label="Clear filters"
          onClick={() => onChange(NO_FILTER)}
        >
          <XIcon />
        </Button>
      )}
    </div>
  )
}
