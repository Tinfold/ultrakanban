import { ClipboardListIcon, KeyboardIcon, ListChecksIcon, PlusIcon, SearchIcon, XIcon } from 'lucide-react'
import { useRef } from 'react'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group'
import { Kbd, KbdGroup } from '@/components/ui/kbd'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useHotkey } from '@/hooks/use-hotkey'
import type { ViewPrefs } from '@/lib/board-view'
import { useBoardContext } from './board-context'
import { FilterMenu } from './FilterMenu'
import { NewEpicButton } from './NewEpicButton'
import { SortMenu } from './SortMenu'

const SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ['/'], label: 'Search' },
  { keys: ['C'], label: 'New ticket' },
  { keys: ['P'], label: 'New plan (the agent drafts tickets for you to approve)' },
  { keys: ['X'], label: 'Select tickets' },
  { keys: ['↑', '↓', '←', '→'], label: 'Move focus between cards' },
  { keys: ['↵'], label: 'Open the focused card' },
  { keys: ['⇧', '←', '/', '→'], label: 'Move the focused card a column' },
]

function ShortcutsHelp() {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label="Keyboard shortcuts">
          <KeyboardIcon />
        </Button>
      </TooltipTrigger>
      <TooltipContent className="flex-col items-start gap-1.5 py-2" side="bottom" align="end">
        {SHORTCUTS.map(({ keys, label }) => (
          <div key={label} className="flex items-center gap-2">
            <KbdGroup>
              {keys.map((key, index) => (
                <Kbd key={index}>{key}</Kbd>
              ))}
            </KbdGroup>
            <span>{label}</span>
          </div>
        ))}
      </TooltipContent>
    </Tooltip>
  )
}

interface BoardToolbarProps {
  query: string
  onQueryChange: (query: string) => void
  prefs: ViewPrefs
  onPrefsChange: (prefs: ViewPrefs) => void
  visibleCount: number
  totalCount: number
  archivedCount: number
  onNewTicket: () => void
  onNewPlan: () => void
  /** Whether clicks select tickets, for bulk actions. */
  selecting: boolean
  onSelectingChange: (selecting: boolean) => void
}

export function BoardToolbar({
  query,
  onQueryChange,
  prefs,
  onPrefsChange,
  visibleCount,
  totalCount,
  archivedCount,
  onNewTicket,
  onNewPlan,
  selecting,
  onSelectingChange,
}: BoardToolbarProps) {
  const { detail } = useBoardContext()
  const searchRef = useRef<HTMLInputElement>(null)
  useHotkey('/', () => searchRef.current?.focus())
  useHotkey('c', onNewTicket)
  useHotkey('p', onNewPlan)
  useHotkey('x', () => onSelectingChange(!selecting))

  return (
    <div className="flex items-center gap-2 border-b px-4 py-2">
      <InputGroup className="h-7 max-w-64 min-w-0 flex-1">
        <InputGroupAddon>
          <SearchIcon />
        </InputGroupAddon>
        <InputGroupInput
          ref={searchRef}
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return
            onQueryChange('')
            event.currentTarget.blur()
          }}
          placeholder="Search tickets"
          aria-label="Search tickets"
        />
        <InputGroupAddon align="inline-end">
          {query ? (
            <InputGroupButton size="icon-xs" aria-label="Clear search" onClick={() => onQueryChange('')}>
              <XIcon />
            </InputGroupButton>
          ) : (
            <Kbd className="hidden sm:inline-flex">/</Kbd>
          )}
        </InputGroupAddon>
      </InputGroup>
      <FilterMenu
        filter={prefs.filter}
        onChange={(filter) => onPrefsChange({ ...prefs, filter })}
        archivedCount={archivedCount}
        showArchived={!!prefs.showArchived}
        onShowArchivedChange={(showArchived) => onPrefsChange({ ...prefs, showArchived })}
      />
      <SortMenu value={prefs.sort} onChange={(sort) => onPrefsChange({ ...prefs, sort })} />
      <ShortcutsHelp />
      <Button
        variant={selecting ? 'secondary' : 'outline'}
        size="sm"
        aria-pressed={selecting}
        aria-label="Select tickets"
        title="Select several tickets to change them together (X). Ctrl/⌘-click or shift-click also selects."
        onClick={() => onSelectingChange(!selecting)}
      >
        <ListChecksIcon />
        <span className="hidden sm:inline">Select</span>
      </Button>
      {detail.epics.length === 0 && <NewEpicButton />}
      <span className="ml-auto hidden text-xs text-muted-foreground tabular-nums md:inline">
        {visibleCount === totalCount ? `${totalCount} tickets` : `${visibleCount} of ${totalCount} tickets`}
      </span>
      <Button
        variant="outline"
        size="sm"
        className="ml-auto border-violet-500/40 text-violet-700 hover:bg-violet-500/10 hover:text-violet-800 md:ml-0 dark:text-violet-300 dark:hover:text-violet-200"
        onClick={onNewPlan}
        aria-label="New plan"
        title="New plan: describe a goal and the agent drafts epics, tickets and blockers for you to approve (P)"
      >
        <ClipboardListIcon />
        <span className="hidden sm:inline">Plan</span>
      </Button>
      <Button size="sm" onClick={onNewTicket} aria-label="New ticket">
        <PlusIcon />
        <span className="hidden sm:inline">New ticket</span>
        <Kbd className="hidden bg-primary-foreground/15 text-primary-foreground sm:inline-flex">C</Kbd>
      </Button>
    </div>
  )
}
