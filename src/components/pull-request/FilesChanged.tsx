import { plural } from '@/lib/format'
import { RelativeTime } from '@/components/common/RelativeTime'
import { ChevronDownIcon, ChevronRightIcon, PlusIcon, TriangleAlertIcon } from 'lucide-react'
import { Fragment, useState } from 'react'
import type {
  DiffFile,
  DiffLine,
  DiffSide,
  LocalPullRequestComment,
  LocalPullRequestDetail,
  LocalPullRequestDiff,
} from '@shared/domain'
import { Markdown } from '@/components/common/Markdown'
import { UserAvatar } from '@/components/common/UserAvatar'
import { Button } from '@/components/ui/button'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useLocalPullRequestDiff } from '@/hooks/queries'
import { renderedAs } from '@/lib/diagram-diff'
import { cn } from '@/lib/utils'
import { CommentForm } from './CommentForm'
import { RenderedFile } from './RenderedFile'

/** Where a comment on the line goes, as on GitHub: a deleted line on the left (the base's), any other on the right. */
function placeOf(line: DiffLine): { side: DiffSide; line: number } {
  return line.type === 'delete' ? { side: 'left', line: line.oldLine! } : { side: 'right', line: line.newLine! }
}

const placeKey = (path: string, side: DiffSide, line: number) => `${side}:${line}:${path}`

const GUTTER = 'w-12 min-w-12 border-r px-2 text-right text-muted-foreground select-none'

const LINE_STYLES = {
  add: { row: 'bg-emerald-500/15', gutter: 'bg-emerald-500/25', sign: '+' },
  delete: { row: 'bg-red-500/15', gutter: 'bg-red-500/25', sign: '-' },
  context: { row: '', gutter: '', sign: ' ' },
} as const

const STATUS_LABELS: Record<DiffFile['status'], string> = {
  added: 'Added',
  deleted: 'Deleted',
  modified: 'Modified',
  renamed: 'Renamed',
  copied: 'Copied',
}

function InlineComment({ comment }: { comment: LocalPullRequestComment }) {
  return (
    <div
      id={`comment-${comment.id}`}
      className="font-sans flex scroll-mt-16 gap-2 border-t bg-background px-3 py-2 first:border-t-0"
    >
      <UserAvatar name={comment.author} size="xs" className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <p className="text-xs">
          <span className="font-medium">{comment.author}</span>{' '}
          <RelativeTime iso={comment.createdAt} className="text-muted-foreground" />
        </p>
        <Markdown className="text-sm">{comment.body}</Markdown>
      </div>
    </div>
  )
}

type FileView = 'source' | 'rendered'

interface FileDiffProps {
  file: DiffFile
  pullRequest: LocalPullRequestDetail
  /** The commits the diff compares. */
  commits: Pick<LocalPullRequestDiff, 'baseSha' | 'headSha'>
  comments: Map<string, LocalPullRequestComment[]>
  /** Whether it conflicts with the base branch. */
  conflicted: boolean
}

/**
 * One file's diff, collapsible, with a comment form under the line being commented on. Markdown and diagram files can
 * also be shown rendered.
 */
function FileDiff({ file, pullRequest, commits, comments, conflicted }: FileDiffProps) {
  const [open, setOpen] = useState(true)
  const [view, setView] = useState<FileView>('source')
  const [commenting, setCommenting] = useState<string | null>(null)
  const kind = file.binary ? null : renderedAs(file.path)
  const rendered = kind !== null && view === 'rendered'
  // Those the source shows: a comment on a line that is no longer in the diff isn't.
  const commentCount = file.hunks
    .flatMap((hunk) => hunk.lines)
    .reduce((sum, line) => {
      const place = placeOf(line)
      return sum + (comments.get(placeKey(file.path, place.side, place.line))?.length ?? 0)
    }, 0)

  return (
    <section
      id={`file-${encodeURIComponent(file.path)}`}
      className={cn('scroll-mt-4 overflow-hidden rounded-lg border', conflicted && 'border-amber-500/60')}
    >
      <div
        className={cn('sticky top-0 z-10 flex flex-wrap items-center bg-muted/60 backdrop-blur', open && 'border-b')}
      >
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex min-w-0 flex-1 basis-60 items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
        >
          {open ? <ChevronDownIcon className="size-4 shrink-0" /> : <ChevronRightIcon className="size-4 shrink-0" />}
          <span className="min-w-0 flex-1 truncate font-mono text-xs">
            {file.oldPath && file.oldPath !== file.path ? `${file.oldPath} → ${file.path}` : file.path}
          </span>
          {conflicted && (
            <span
              className="flex shrink-0 items-center gap-1 rounded-full bg-amber-500/15 px-2 text-xs font-medium text-amber-700 dark:text-amber-400"
              title={`Conflicts with ${pullRequest.base}`}
            >
              <TriangleAlertIcon className="size-3" />
              Conflict
            </span>
          )}
          <span className="shrink-0 text-xs text-muted-foreground">{STATUS_LABELS[file.status]}</span>
          <span className="shrink-0 font-mono text-xs tabular-nums">
            <span className="text-emerald-600 dark:text-emerald-400">+{file.additions}</span>{' '}
            <span className="text-red-600 dark:text-red-400">−{file.deletions}</span>
          </span>
        </button>
        {kind && (
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            spacing={0}
            value={view}
            onValueChange={(value) => {
              if (!value) return
              setView(value as FileView)
              setOpen(true)
            }}
            aria-label={`How to show ${file.path}`}
            // On phones it wraps onto a row of its own.
            className="mx-3 my-1 max-sm:mt-0 max-sm:mb-2 sm:ml-1"
          >
            <ToggleGroupItem
              value="source"
              className="h-6 text-xs text-muted-foreground data-[state=on]:bg-foreground data-[state=on]:text-background"
            >
              Source
            </ToggleGroupItem>
            <ToggleGroupItem
              value="rendered"
              className="h-6 text-xs text-muted-foreground data-[state=on]:bg-foreground data-[state=on]:text-background"
            >
              Rendered
            </ToggleGroupItem>
          </ToggleGroup>
        )}
      </div>
      {open && rendered && (
        <>
          {commentCount > 0 && (
            <p className="flex flex-wrap items-center gap-x-2 border-b bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
              {plural(commentCount, 'inline comment')} on this file.
              <Button variant="link" size="xs" className="px-0" onClick={() => setView('source')}>
                Show in the source
              </Button>
            </p>
          )}
          <RenderedFile kind={kind} path={file.path} pullRequest={pullRequest} commits={commits} />
        </>
      )}
      {open &&
        (file.binary || !file.hunks.length ? (
          <p hidden={rendered} className="px-3 py-4 text-center text-sm text-muted-foreground">
            {file.binary ? 'Binary file not shown.' : 'No changes to show.'}
          </p>
        ) : (
          // Only hidden while the file is rendered, so that a comment being written isn't lost.
          <div hidden={rendered} className="overflow-x-auto">
            <table className="w-full border-collapse font-mono text-xs leading-5">
              <tbody>
                {file.hunks.map((hunk) => (
                  <Fragment key={hunk.header}>
                    <tr className="bg-sky-500/10 text-muted-foreground">
                      <td colSpan={3} className="px-3 py-1 whitespace-pre">
                        {hunk.header}
                      </td>
                    </tr>
                    {hunk.lines.map((line, index) => {
                      const place = placeOf(line)
                      const key = placeKey(file.path, place.side, place.line)
                      const lineComments = comments.get(key) ?? []
                      const style = LINE_STYLES[line.type]
                      return (
                        <Fragment key={index}>
                          <tr
                            className={cn('group/line cursor-pointer', style.row, 'hover:brightness-95')}
                            title="Comment on this line"
                            // Not when the click ends selecting text to copy.
                            onClick={() => !window.getSelection()?.toString() && setCommenting(key)}
                          >
                            <td className={cn('relative', GUTTER, style.gutter)}>
                              <PlusIcon
                                aria-hidden
                                className="absolute top-0.5 -right-2 z-1 hidden size-4 rounded bg-blue-600 p-0.5 text-white group-hover/line:block"
                              />
                              {line.oldLine ?? ''}
                            </td>
                            <td className={cn(GUTTER, style.gutter)}>{line.newLine ?? ''}</td>
                            <td className="px-3 whitespace-pre">
                              <span className="select-none">{style.sign}</span>
                              {line.text}
                            </td>
                          </tr>
                          {(lineComments.length > 0 || commenting === key) && (
                            <tr>
                              <td colSpan={3} className="border-y bg-muted/30 p-2">
                                <div className="max-w-3xl overflow-hidden rounded-md border bg-background">
                                  {lineComments.map((comment) => (
                                    <InlineComment key={comment.id} comment={comment} />
                                  ))}
                                  {commenting === key && (
                                    <div className={cn('p-2 font-sans', lineComments.length > 0 && 'border-t')}>
                                      <CommentForm
                                        boardId={pullRequest.boardId}
                                        number={pullRequest.number}
                                        inline={{ path: file.path, ...place }}
                                        autoFocus
                                        onDone={() => setCommenting(null)}
                                      />
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ))}
    </section>
  )
}

/** The Files changed tab: each file's diff, with inline comments under their lines. */
export function FilesChanged({ pullRequest }: { pullRequest: LocalPullRequestDetail }) {
  const { data, error, isPending } = useLocalPullRequestDiff(pullRequest.boardId, pullRequest.number)

  if (isPending) return <p className="py-8 text-center text-sm text-muted-foreground">Loading the diff…</p>
  if (error || !data) {
    return <p className="py-8 text-center text-sm text-destructive">{error?.message ?? "Couldn't load the diff."}</p>
  }
  if (!data.files.length) return <p className="py-8 text-center text-sm text-muted-foreground">No files changed.</p>

  const comments = new Map<string, LocalPullRequestComment[]>()
  for (const comment of pullRequest.comments) {
    if (!comment.path || !comment.line) continue
    const key = placeKey(comment.path, comment.side ?? 'right', comment.line)
    comments.set(key, [...(comments.get(key) ?? []), comment])
  }
  // From the pull request rather than the diff: that is refetched as the base moves on, the diff only on new commits.
  const conflicts = new Set(pullRequest.mergeability?.conflicts ?? [])
  const additions = data.files.reduce((sum, file) => sum + file.additions, 0)
  const deletions = data.files.reduce((sum, file) => sum + file.deletions, 0)

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">
        {plural(data.files.length, 'file')} changed,{' '}
        <span className="text-emerald-600 dark:text-emerald-400">+{additions}</span>{' '}
        <span className="text-red-600 dark:text-red-400">−{deletions}</span>
      </p>
      {conflicts.size > 0 && (
        <p className="flex items-start gap-2 rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 text-sm">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <span>
            {conflicts.size === 1 ? 'A file conflicts' : `${conflicts.size} files conflict`} with{' '}
            <code className="text-xs">{pullRequest.base}</code>, so this can't be merged until{' '}
            <code className="text-xs">{pullRequest.head}</code> is rebased onto it and they are resolved.
          </span>
        </p>
      )}
      {data.files.map((file) => (
        <FileDiff
          key={file.path}
          file={file}
          pullRequest={pullRequest}
          commits={data}
          comments={comments}
          conflicted={conflicts.has(file.path)}
        />
      ))}
    </div>
  )
}
