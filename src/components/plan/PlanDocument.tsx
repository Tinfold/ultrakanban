import { MessageSquarePlusIcon, PlusIcon } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import type { PlanAnchor, PlanDetail, PlanRevision } from '@shared/domain'
import { Markdown } from '@/components/common/Markdown'
import { Button } from '@/components/ui/button'
import { anchoredText, blockFor, type DocBlock, splitBlocks, type Thread } from '@/lib/plan-doc'
import { cn } from '@/lib/utils'
import { CommentComposer, PlanThreadView } from './PlanThreads'
import { threadElementId } from './plan-utils'

/** Where a selection of the document's text can be commented on: its lines and text, and where to show the button. */
interface SelectionTarget {
  anchor: PlanAnchor
  top: number
  left: number
}

const blockOf = (node: Node | null) =>
  (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-block-start]') ?? null

/**
 * A revision's markdown, block by block, with comments where they were made, like a pull request's diff: the + beside
 * a block (shift-click another to take in the blocks between) or selecting text comments on those lines.
 */
export function PlanDocument({
  plan,
  revision,
  threads,
  canComment,
}: {
  plan: PlanDetail
  revision: PlanRevision
  /** The revision's threads on lines of it. */
  threads: Thread[]
  canComment: boolean
}) {
  const blocks = useMemo(() => splitBlocks(revision.body), [revision.body])
  const threadsByBlock = useMemo(() => {
    const byBlock = new Map<number, Thread[]>()
    for (const thread of threads) {
      const block = thread.root.anchor && blockFor(blocks, thread.root.anchor)
      if (!block) continue
      byBlock.set(block.startLine, [...(byBlock.get(block.startLine) ?? []), thread])
    }
    return byBlock
  }, [threads, blocks])
  const [composing, setComposing] = useState<PlanAnchor | null>(null)
  const [selection, setSelection] = useState<SelectionTarget | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const anchorFor = (start: number, end: number, quote?: string): PlanAnchor => ({
    startLine: start,
    endLine: end,
    quote: (quote ?? anchoredText(revision.body, { startLine: start, endLine: end })).slice(0, 2000),
  })

  const clickPlus = (block: DocBlock, extend: boolean) => {
    setSelection(null)
    if (extend && composing) {
      const start = Math.min(composing.startLine, block.startLine)
      const end = Math.max(composing.endLine, block.endLine)
      setComposing(anchorFor(start, end))
    } else {
      setComposing(anchorFor(block.startLine, block.endLine))
    }
  }

  // Selecting text in the document offers to comment on the lines it spans, quoting it.
  const onMouseUp = () => {
    if (!canComment) return
    const current = window.getSelection()
    const container = containerRef.current
    if (!current || current.isCollapsed || !container) return setSelection(null)
    const from = blockOf(current.anchorNode)
    const to = blockOf(current.focusNode)
    if (!from || !to || !container.contains(from) || !container.contains(to)) return setSelection(null)
    const text = current.toString().trim()
    if (!text) return setSelection(null)
    const start = Math.min(Number(from.dataset.blockStart), Number(to.dataset.blockStart))
    const end = Math.max(Number(from.dataset.blockEnd), Number(to.dataset.blockEnd))
    const rect = current.getRangeAt(0).getBoundingClientRect()
    const box = container.getBoundingClientRect()
    setSelection({
      anchor: anchorFor(start, end, text),
      top: rect.bottom - box.top + 6,
      left: Math.min(Math.max(rect.left - box.left + rect.width / 2 - 60, 0), box.width - 140),
    })
  }

  const inRange = (block: DocBlock) =>
    composing !== null && block.startLine >= composing.startLine && block.endLine <= composing.endLine

  if (!revision.body.trim()) {
    return <p className="px-4 py-8 text-center text-sm text-muted-foreground">This revision has no write-up.</p>
  }

  return (
    <div ref={containerRef} className="relative" onMouseUp={onMouseUp}>
      {blocks.map((block) => {
        const blockThreads = threadsByBlock.get(block.startLine) ?? []
        const composerHere =
          composing !== null && composing.endLine >= block.startLine && composing.endLine <= block.endLine
        return (
          <div key={`${block.startLine}-${block.endLine}`}>
            <div
              data-block-start={block.startLine}
              data-block-end={block.endLine}
              className={cn(
                'group/block relative grid grid-cols-[2.25rem_minmax(0,1fr)] rounded-md transition-colors',
                block.kind === 'heading' && 'mt-3 first:mt-0',
                inRange(block) && 'bg-violet-500/10',
                !inRange(block) && blockThreads.some((t) => !t.root.resolved) && 'bg-amber-500/[0.04]',
                canComment && 'hover:bg-muted/50',
              )}
            >
              <div className="flex justify-end pt-1 pr-1.5 select-none">
                <span
                  className={cn(
                    'font-mono text-[10px] leading-6 text-muted-foreground/60 tabular-nums',
                    canComment && 'group-hover/block:hidden',
                  )}
                >
                  {block.startLine}
                </span>
                {canComment && (
                  <button
                    type="button"
                    aria-label={`Comment on line ${block.startLine}${block.endLine > block.startLine ? `–${block.endLine}` : ''}`}
                    title="Comment on this (shift-click another to take in the lines between)"
                    onClick={(event) => clickPlus(block, event.shiftKey)}
                    className="hidden size-5 place-items-center rounded-md bg-violet-600 text-white shadow-sm group-hover/block:grid hover:scale-110"
                  >
                    <PlusIcon className="size-3.5" />
                  </button>
                )}
              </div>
              <div
                className={cn(
                  'min-w-0 border-l-2 border-transparent py-1 pr-2 pl-3',
                  blockThreads.length > 0 && 'border-amber-500/50',
                  inRange(block) && 'border-violet-500',
                )}
              >
                <Markdown className="text-[14px] [&>*]:my-0">{block.text}</Markdown>
              </div>
            </div>
            {(blockThreads.length > 0 || composerHere) && (
              <div className="grid gap-2 py-2 pr-2 pl-[2.25rem]">
                {blockThreads.map((thread) => (
                  <PlanThreadView
                    key={thread.root.id}
                    id={threadElementId(thread)}
                    plan={plan}
                    thread={thread}
                    canReply={canComment}
                  />
                ))}
                {composerHere && composing && (
                  <div className="rounded-lg border border-violet-500/40 bg-card p-2 shadow-sm">
                    <p className="pb-1.5 text-[11px] text-muted-foreground">
                      {composing.startLine === composing.endLine
                        ? `Line ${composing.startLine}`
                        : `Lines ${composing.startLine}–${composing.endLine}`}
                      {composing.endLine > composing.startLine || ' · shift-click another + to take in more'}
                    </p>
                    <CommentComposer
                      plan={plan}
                      target={{ anchor: composing }}
                      placeholder="What should change here?"
                      onDone={() => setComposing(null)}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )
      })}
      {selection && (
        <Button
          size="xs"
          className="absolute z-10 bg-violet-600 text-white shadow-lg hover:bg-violet-600/90"
          style={{ top: selection.top, left: selection.left }}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            setComposing(selection.anchor)
            setSelection(null)
            window.getSelection()?.removeAllRanges()
          }}
        >
          <MessageSquarePlusIcon />
          Comment on selection
        </Button>
      )}
    </div>
  )
}
