import {
  ArchiveIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  GaugeIcon,
  ListRestartIcon,
  GitMergeConflictIcon,
  GitMergeIcon,
  MoreHorizontalIcon,
  PaletteIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from 'lucide-react'
import { type HTMLAttributes, useState } from 'react'
import type { Column } from '@shared/domain'
import { ColorPicker } from '@/components/common/ColorPicker'
import { ColorDot } from '@/components/common/TagChip'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { useIdleTickets } from '@/hooks/queries'
import { cn } from '@/lib/utils'
import { ArchiveColumnDialog } from './ArchiveColumnDialog'
import { useBoardContext } from './board-context'
import { DeleteColumnDialog } from './DeleteColumnDialog'
import { MergeAllDialog } from './MergeAllDialog'
import { ReleaseIdleDialog } from './ReleaseIdleDialog'

const WIP_LIMITS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20]

/** Columns agents work tickets in, whose idle tickets can be moved back to the todo column. */
const WORKING_COLUMN = /progress|doing/i
const TODO_COLUMN = /^to ?do$/i

interface ColumnHeaderProps {
  column: Column
  /** All of the column's tickets, archived ones too. */
  ticketCount: number
  /** Those of them that are archived: the count shown and the WIP limit leave them out. */
  archivedCount: number
  onAddTicket: () => void
  /** Drag handle props from the sortable column. */
  handleProps: HTMLAttributes<HTMLElement>
}

export function ColumnHeader({ column, ticketCount, archivedCount, onAddTicket, handleProps }: ColumnHeaderProps) {
  const { detail, actions } = useBoardContext()
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [merging, setMerging] = useState(false)
  const [releasing, setReleasing] = useState(false)
  const [archiving, setArchiving] = useState(false)
  const shownCount = ticketCount - archivedCount
  const index = detail.columns.findIndex((other) => other.id === column.id)
  const overLimit = column.wipLimit !== null && shownCount > column.wipLimit
  const canMergeAll =
    column.id === detail.board.reviewColumnId &&
    detail.tickets.some(
      (ticket) =>
        ticket.columnId === column.id &&
        (ticket.pullRequest?.state === 'open' || ticket.pullRequest?.state === 'unknown'),
    )
  const conflicts =
    column.id === detail.board.reviewColumnId
      ? detail.tickets.filter(
          (ticket) =>
            ticket.columnId === column.id && ticket.pullRequest?.state === 'open' && ticket.pullRequest.conflicts,
        ).length
      : 0

  // Idle tickets go back to the todo column, or else the column before this one.
  const idleTarget = WORKING_COLUMN.test(column.name)
    ? (detail.columns.find((other) => TODO_COLUMN.test(other.name)) ?? detail.columns[index - 1])
    : undefined
  const { data: idleTickets = [] } = useIdleTickets(column.id, !!idleTarget && ticketCount > 0)
  const canRelease = !!idleTarget && ticketCount > 0 && idleTickets.length > 0

  const rename = (name: string) => {
    setRenaming(false)
    if (name.trim() && name.trim() !== column.name) void actions.updateColumn(column.id, { name: name.trim() })
  }

  return (
    <header className="flex h-11 shrink-0 items-center gap-1 pr-1.5 pl-3">
      {/* Only this part is the drag handle, so events from menus and dialogs never start a drag. */}
      <div
        className="flex min-w-0 flex-1 cursor-grab items-center gap-2 self-stretch active:cursor-grabbing"
        {...handleProps}
      >
        <ColorDot color={column.color} />
        {renaming ? (
          <Input
            autoFocus
            defaultValue={column.name}
            className="h-7 px-1.5 text-[13px] font-semibold"
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              event.stopPropagation()
              if (event.key === 'Enter') rename(event.currentTarget.value)
              if (event.key === 'Escape') setRenaming(false)
            }}
            onBlur={(event) => rename(event.currentTarget.value)}
          />
        ) : (
          <h2 className="truncate text-[13px] font-semibold" onDoubleClick={() => setRenaming(true)}>
            {column.name}
          </h2>
        )}
        <span
          className={cn(
            'text-xs text-muted-foreground tabular-nums',
            overLimit && 'font-medium text-red-600 dark:text-red-400',
          )}
          title={column.wipLimit ? `WIP limit: ${column.wipLimit}` : undefined}
        >
          {shownCount}
          {column.wipLimit !== null && ` / ${column.wipLimit}`}
        </span>
      </div>

      {canMergeAll && (
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Merge all pull requests"
          title="Merge all pull requests"
          onClick={() => setMerging(true)}
        >
          <GitMergeIcon />
        </Button>
      )}
      {conflicts > 0 && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1 px-1.5 text-amber-600 hover:text-amber-700 dark:text-amber-400 dark:hover:text-amber-300"
          aria-label={`Ask the agent to fix the merge conflicts of ${conflicts} ticket${conflicts === 1 ? '' : 's'}`}
          title="Fix conflicts: ask the agent to fix these merge conflicts now"
          onClick={() => void actions.fixConflicts()}
        >
          <GitMergeConflictIcon />
          Fix <span className="tabular-nums">{conflicts}</span>
        </Button>
      )}
      {canRelease && (
        <Button
          size="xs"
          variant="ghost"
          className="gap-1 px-1.5 text-muted-foreground"
          aria-label={`Move ${idleTickets.length} idle ticket${idleTickets.length === 1 ? '' : 's'} back to ${idleTarget.name}`}
          title={`Move idle tickets back to ${idleTarget.name}`}
          onClick={() => setReleasing(true)}
        >
          <ListRestartIcon />
          <span className="tabular-nums">{idleTickets.length}</span>
        </Button>
      )}
      <Button size="icon-xs" variant="ghost" aria-label={`Add ticket to ${column.name}`} onClick={onAddTicket}>
        <PlusIcon />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" aria-label="Column actions">
            <MoreHorizontalIcon />
          </Button>
        </DropdownMenuTrigger>
        {/* Don't restore focus to the trigger: it would immediately blur the rename input. */}
        <DropdownMenuContent align="end" className="w-48" onCloseAutoFocus={(event) => event.preventDefault()}>
          <DropdownMenuItem onSelect={() => setRenaming(true)}>
            <PencilIcon />
            Rename
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <PaletteIcon />
              Color
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <ColorPicker value={column.color} onChange={(color) => actions.updateColumn(column.id, { color })} />
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <GaugeIcon />
              WIP limit
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup
                value={String(column.wipLimit)}
                onValueChange={(value) =>
                  actions.updateColumn(column.id, { wipLimit: value === 'null' ? null : Number(value) })
                }
              >
                <DropdownMenuRadioItem value="null">No limit</DropdownMenuRadioItem>
                {WIP_LIMITS.map((limit) => (
                  <DropdownMenuRadioItem key={limit} value={String(limit)}>
                    {limit}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={index === 0} onSelect={() => actions.moveColumn(column.id, index - 1)}>
            <ArrowLeftIcon />
            Move left
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={index === detail.columns.length - 1}
            onSelect={() => actions.moveColumn(column.id, index + 1)}
          >
            <ArrowRightIcon />
            Move right
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={shownCount === 0} onSelect={() => setArchiving(true)}>
            <ArchiveIcon />
            Archive all tickets
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
            <Trash2Icon />
            Delete column
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DeleteColumnDialog column={column} ticketCount={ticketCount} open={deleting} onOpenChange={setDeleting} />
      <ArchiveColumnDialog column={column} count={shownCount} open={archiving} onOpenChange={setArchiving} />
      {/* Stays open after the last pull request merged and left the column, to show how it went. */}
      {(canMergeAll || merging) && <MergeAllDialog open={merging} onOpenChange={setMerging} />}
      {idleTarget && (
        <ReleaseIdleDialog
          column={column}
          target={idleTarget}
          tickets={idleTickets}
          open={releasing}
          onOpenChange={setReleasing}
        />
      )}
    </header>
  )
}
