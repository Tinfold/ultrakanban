import { useQueryClient } from '@tanstack/react-query'
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ArrowLeftIcon,
  ChartColumnIcon,
  ChevronsUpDownIcon,
  EyeIcon,
  InboxIcon,
  type LucideIcon,
  MessageCircleQuestionIcon,
  PlusIcon,
  UploadIcon,
} from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { ARCHIVE_BOARD_DAYS, type BoardSummary } from '@shared/domain'
import { useLocation } from 'wouter'
import { Button } from '@/components/ui/button'
import { Command, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { queryKeys, useBoards } from '@/hooks/queries'
import { useBoardTransfer } from '@/hooks/use-board-transfer'
import { api, errorMessage } from '@/lib/api'
import { formatRelative, plural } from '@/lib/format'
import { cn } from '@/lib/utils'
import { CreateBoardDialog } from './CreateBoardDialog'

function Count({
  icon: Icon,
  count,
  label,
  className,
}: {
  icon: LucideIcon
  count: number
  label: string
  className?: string
}) {
  // An empty slot when there are none, so the counts of every board stay in the same columns.
  if (!count) return <span aria-hidden />
  return (
    <span
      className={cn(
        'flex items-center justify-self-end gap-0.5 rounded-full px-1.5 py-px text-xs font-medium tabular-nums',
        className,
      )}
      title={label}
    >
      <Icon className="size-3!" aria-hidden />
      {count}
      <span className="sr-only">{label}</span>
    </span>
  )
}

/** What on a board needs a person: tickets waiting on them, ready for review, and in the backlog. */
function BoardCounts({ board }: { board: BoardSummary }) {
  return (
    <span className="grid shrink-0 grid-cols-[repeat(3,2.75rem)_2rem] items-center gap-1">
      <Count
        icon={MessageCircleQuestionIcon}
        count={board.waitingCount}
        label={`${plural(board.waitingCount, 'ticket')} waiting on you: an agent asks a question or waits for approval of its plan`}
        className="bg-sky-500/15 text-sky-700 dark:text-sky-300"
      />
      <Count
        icon={EyeIcon}
        count={board.reviewCount}
        label={`${plural(board.reviewCount, 'ticket')} ready for review`}
        className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
      />
      <Count
        icon={InboxIcon}
        count={board.backlogCount}
        label={`${plural(board.backlogCount, 'ticket')} in the backlog`}
        className="bg-muted text-muted-foreground"
      />
      <span
        className="justify-self-end text-xs text-muted-foreground tabular-nums"
        title={plural(board.ticketCount, 'open ticket')}
      >
        {board.ticketCount}
      </span>
    </span>
  )
}

/** An archived board: when an agent last ran on it, and a button that unarchives it. */
function ArchivedInfo({ board }: { board: BoardSummary }) {
  const queryClient = useQueryClient()
  const unarchive = async () => {
    try {
      await api.updateBoard(board.id, { archived: false })
      void queryClient.invalidateQueries({ queryKey: queryKeys.board(board.id) })
      await queryClient.invalidateQueries({ queryKey: queryKeys.boards })
    } catch (error) {
      toast.error(errorMessage(error))
    }
  }
  return (
    <>
      {board.waitingCount > 0 && <WaitingDot count={board.waitingCount} />}
      <span className="shrink-0 text-xs text-muted-foreground">
        {board.lastAgentRunAt ? `Last run ${formatRelative(board.lastAgentRunAt)}` : 'No runs'}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="-my-1 size-6"
        aria-label={`Unarchive ${board.name}`}
        title="Unarchive"
        // The list takes Enter for the highlighted item otherwise.
        onKeyDown={(event) => event.key === 'Enter' && event.stopPropagation()}
        onClick={(event) => {
          // Not the item's own click, which opens the board.
          event.stopPropagation()
          void unarchive()
        }}
      >
        <ArchiveRestoreIcon />
      </Button>
    </>
  )
}

function WaitingDot({ count, where = '' }: { count: number; where?: string }) {
  return (
    <span
      className="size-2 shrink-0 rounded-full bg-sky-500"
      title={`${plural(count, 'ticket')} ${where}waiting on you`}
    />
  )
}

/**
 * The boards, to search and switch between. Only they scroll: the entries below them (the overview, a new board, the
 * archived ones, importing) always show.
 */
export function BoardSwitcher({ currentBoardId }: { currentBoardId?: string }) {
  const { data: boards = [] } = useBoards()
  const { importBoard } = useBoardTransfer()
  const [, navigate] = useLocation()
  const [open, setOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [search, setSearch] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const current = boards.find((board) => board.id === currentBoardId)
  // Tickets waiting on a person on the other boards: this one's show on its cards.
  const waitingElsewhere = boards.reduce(
    (sum, board) => (board.id === currentBoardId ? sum : sum + board.waitingCount),
    0,
  )

  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  const found = boards.filter((board) => words.every((word) => board.name.toLowerCase().includes(word)))
  const shown = showArchived ? [] : found.filter((board) => !board.archived)
  // A search finds archived boards too.
  const archived = showArchived || words.length ? found.filter((board) => board.archived) : []
  const allArchived = boards.filter((board) => board.archived)
  const archivedWaiting = allArchived.reduce((sum, board) => sum + board.waitingCount, 0)

  const openChange = (next: boolean) => {
    setOpen(next)
    if (!next) return
    setSearch('')
    setShowArchived(false)
  }
  const run = (action: () => void) => {
    setOpen(false)
    action()
  }

  return (
    <>
      <Popover open={open} onOpenChange={openChange}>
        <PopoverTrigger asChild>
          <Button
            variant="ghost"
            className="min-w-0 shrink gap-1.5 px-2 font-semibold"
            aria-label={
              waitingElsewhere
                ? `Switch board (${plural(waitingElsewhere, 'ticket')} on other boards waiting on you)`
                : 'Switch board'
            }
          >
            <span className="truncate">{current?.name ?? 'Boards'}</span>
            {waitingElsewhere > 0 && <WaitingDot count={waitingElsewhere} where="on other boards " />}
            <ChevronsUpDownIcon className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-96 max-w-[calc(100vw-1rem)] p-0">
          {/* Filtered here rather than by cmdk, which would hide and reorder the entries below the boards too. */}
          <Command shouldFilter={false}>
            <CommandInput
              placeholder={showArchived ? 'Find archived board…' : 'Find board…'}
              value={search}
              onValueChange={setSearch}
            />
            {/* The padding keeps a board picked with the arrow keys clear of the entries stuck to the bottom. */}
            <CommandList className="max-h-[min(34rem,70vh)] scroll-pb-38">
              {shown.length > 0 && (
                <CommandGroup heading="Boards">
                  {shown.map((board) => (
                    <CommandItem
                      key={board.id}
                      value={board.id}
                      data-checked={board.id === currentBoardId}
                      onSelect={() => run(() => navigate(`/b/${board.id}`))}
                    >
                      <span className="min-w-0 flex-1 truncate">{board.name}</span>
                      <BoardCounts board={board} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {archived.length > 0 && (
                <CommandGroup
                  heading={
                    showArchived ? `Archived by hand, or after ${ARCHIVE_BOARD_DAYS} days without a run` : 'Archived'
                  }
                >
                  {archived.map((board) => (
                    <CommandItem
                      key={board.id}
                      value={board.id}
                      data-checked={board.id === currentBoardId}
                      onSelect={() => run(() => navigate(`/b/${board.id}`))}
                    >
                      <span className="min-w-0 flex-1 truncate">{board.name}</span>
                      <ArchivedInfo board={board} />
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {!shown.length &&
                !archived.length &&
                (words.length ? (
                  // An entry that does nothing, for Enter to land on rather than on the first of those below.
                  <CommandItem
                    value="none"
                    className="justify-center py-6 text-muted-foreground data-selected:bg-transparent data-selected:text-muted-foreground"
                  >
                    No boards found.
                  </CommandItem>
                ) : (
                  <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                    {showArchived
                      ? `No archived boards. A board moves here after ${ARCHIVE_BOARD_DAYS} days without an agent run, or from its menu.`
                      : 'No boards here. Archived ones are below.'}
                  </p>
                ))}
              <CommandGroup className="sticky bottom-0 z-10 border-t bg-popover">
                {showArchived ? (
                  <CommandItem
                    value="back"
                    onSelect={() => {
                      setSearch('')
                      setShowArchived(false)
                    }}
                  >
                    <ArrowLeftIcon />
                    Back to boards
                  </CommandItem>
                ) : (
                  <>
                    <CommandItem value="overview" onSelect={() => run(() => navigate('/overview'))}>
                      <ChartColumnIcon />
                      Overview
                    </CommandItem>
                    <CommandItem value="new" onSelect={() => run(() => setCreating(true))}>
                      <PlusIcon />
                      New board
                    </CommandItem>
                    <CommandItem
                      value="archived"
                      onSelect={() => {
                        setSearch('')
                        setShowArchived(true)
                      }}
                    >
                      <ArchiveIcon />
                      <span className="flex-1">Archived</span>
                      {archivedWaiting > 0 && <WaitingDot count={archivedWaiting} where="on archived boards " />}
                      <span className="text-xs text-muted-foreground tabular-nums">{allArchived.length}</span>
                    </CommandItem>
                    <CommandItem value="import" onSelect={() => run(importBoard)}>
                      <UploadIcon />
                      Import from file…
                    </CommandItem>
                  </>
                )}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      <CreateBoardDialog open={creating} onOpenChange={setCreating} />
    </>
  )
}
