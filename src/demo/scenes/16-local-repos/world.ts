import {
  type DiffFile,
  type DiffLine,
  type LocalCommit,
  type LocalPullRequestComment,
  type LocalPullRequestDetail,
  type LocalPullRequestDiff,
  type PullRequest,
  type PullRequestState,
  type Ticket,
} from '@shared/domain'
import { ago, boardDetail, localPullRequest, localPullRequestComment } from '../../mock/builders'
import type { Handlers } from '../../mock/router'
import { createWorld, withBoard, type DemoWorld } from '../../mock/world'
import { PERSON } from '../../story/ids'
import { columnId } from '../../story/world'

/*
 * The scene's own small board: Lumen on a folder of the machine (`~/code/lumen`, no GitHub), with one ticket in Review
 * whose local pull request has a diff and a comment on it. It is not the story's Lumen board (that one is on GitHub),
 * so it is built with the mock's builders. Merging is a write, answered by `handlers`: the pull request is merged and
 * the ticket goes to Done, as the server's merge does.
 */

export const BOARD = 'lumen'
export const REPO_PATH = '~/code/lumen'
/** The agent that opened the pull request, and the person who reviews it. */
export const AGENT = 'claude/opus/high'
export const REVIEWER = PERSON

/** The ticket in Review and its local pull request. */
export const TICKET = { id: 'lumen-local-13', number: 13 } as const
export const PULL_REQUEST = { number: 3, url: `/b/${BOARD}/pr/3` } as const
const HEAD = 'ticket-13-last-note'
const BASE = 'main'

const DONE = columnId(BOARD, 'Done')

/** The two shas the pull request compares, and the one its merge makes. */
const HEAD_SHA = '9c4e1f07a2b86d35e0c1f4a7d9b3826e5f10a4c7'
const BASE_SHA = '1d7a63b0e95c2f48a6d01b3e7c85f924a0e6b3d1'
const MERGE_SHA = 'e3b50a98c14d7f62b09a1e5d3c7f84a26b0d9e15'

/** A hunk from the lines of a diff, written as in a patch (`+`, `-` or a space first), numbered as git does. */
function hunk(oldStart: number, newStart: number, patch: string[]) {
  let oldLine = oldStart
  let newLine = newStart
  const lines: DiffLine[] = patch.map((row) => {
    const text = row.slice(1)
    if (row.startsWith('+')) return { type: 'add', oldLine: null, newLine: newLine++, text }
    if (row.startsWith('-')) return { type: 'delete', oldLine: oldLine++, newLine: null, text }
    return { type: 'context', oldLine: oldLine++, newLine: newLine++, text }
  })
  const oldLines = lines.filter((line) => line.oldLine !== null).length
  const newLines = lines.filter((line) => line.newLine !== null).length
  return {
    header: `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`,
    oldStart,
    oldLines,
    newStart,
    newLines,
    lines,
  }
}

function file(path: string, status: DiffFile['status'], hunks: ReturnType<typeof hunk>[]): DiffFile {
  const all = hunks.flatMap((one) => one.lines)
  return {
    path,
    oldPath: null,
    status,
    binary: false,
    additions: all.filter((line) => line.type === 'add').length,
    deletions: all.filter((line) => line.type === 'delete').length,
    hunks,
  }
}

const DIFF: LocalPullRequestDiff = {
  baseSha: BASE_SHA,
  headSha: HEAD_SHA,
  conflicts: [],
  files: [
    file('src/app/launch.ts', 'modified', [
      hunk(1, 1, [
        " import { openNote } from '../notes/open'",
        "-import { firstNote } from '../notes/store'",
        "+import { findNote, firstNote } from '../notes/store'",
        "+import { lastNoteId } from '../notes/last-note'",
        ' ',
        ' export async function launch() {',
        '-  const note = await firstNote()',
        '+  const id = lastNoteId()',
        '+  const note = (id && (await findNote(id))) || (await firstNote())',
        '   openNote(note)',
        ' }',
      ]),
    ]),
    file('src/notes/last-note.ts', 'added', [
      hunk(0, 1, [
        "+const KEY = 'lumen.lastNote'",
        '+',
        '+/** The note that was open when the app last closed, if there was one. */',
        '+export function lastNoteId(): string | null {',
        '+  return localStorage.getItem(KEY)',
        '+}',
        '+',
        '+export function rememberNote(id: string) {',
        '+  localStorage.setItem(KEY, id)',
        '+}',
      ]),
    ]),
  ],
}

const COMMITS: LocalCommit[] = [
  {
    sha: '5a02c7e91b3d4f86a0e7c1d5b9f23a68c4e0d17b',
    author: AGENT,
    email: 'agent@lumen.local',
    date: ago({ minutes: 31 }),
    subject: 'Remember the note that was open',
    body: '',
  },
  {
    sha: HEAD_SHA,
    author: AGENT,
    email: 'agent@lumen.local',
    date: ago({ minutes: 26 }),
    subject: 'Reopen it on launch, or start from the first note',
    body: '',
  },
]

/** Maya's comment, on the line that picks the note: it shows in the diff and in the conversation. */
const COMMENT: LocalPullRequestComment = localPullRequestComment({
  id: 'lumen-local-comment-1',
  author: REVIEWER,
  body: 'Nice: a note that was deleted since falls back to the first one.',
  path: 'src/app/launch.ts',
  line: 7,
  side: 'right',
  createdAt: ago({ minutes: 4 }),
})

const BODY = `Opens the note that was open when Lumen last closed, instead of always starting from the first one.

- \`rememberNote\` keeps its id in local storage
- \`launch\` falls back to the first note when that one is gone`

const open = (): LocalPullRequestDetail =>
  localPullRequest({
    boardId: BOARD,
    number: PULL_REQUEST.number,
    ticketId: TICKET.id,
    ticketNumber: TICKET.number,
    title: 'Reopen the last note on launch',
    body: BODY,
    head: HEAD,
    base: BASE,
    author: AGENT,
    headSha: HEAD_SHA,
    baseSha: BASE_SHA,
    comments: [COMMENT],
    createdAt: ago({ minutes: 25 }),
    updatedAt: ago({ minutes: 4 }),
  })

const ticketPullRequest = (state: PullRequestState, number: number = PULL_REQUEST.number): PullRequest => ({
  url: `/b/${BOARD}/pr/${number}`,
  repo: 'local/lumen',
  number,
  state,
  title: number === PULL_REQUEST.number ? 'Reopen the last note on launch' : null,
  conflicts: false,
  checks: null,
  failingChecks: [],
  checkedAt: null,
})

/** The board with its tickets: Todo, In Progress, Review and Done, which are four columns that fit the frame. */
export function openingWorld(): DemoWorld {
  const columns = ['Todo', 'In Progress', 'Review', 'Done'].map((name) => ({ id: columnId(BOARD, name), name }))
  const spec = (id: string, number: number, column: string, title: string, more: Partial<Ticket> = {}) => ({
    id: `lumen-local-${id}`,
    number,
    column,
    title,
    createdAt: ago({ days: 2 }),
    ...more,
  })
  const detail = boardDetail({
    board: {
      id: BOARD,
      name: 'Lumen',
      description: 'The notes app. Works on a repository in `~/code/lumen`, with its pull requests on this board.',
      githubRepo: null,
      localRepoPath: REPO_PATH,
      agentModel: 'opus',
      agentEffort: 'high',
      agentName: 'claude',
    },
    columns,
    tickets: [
      spec('14', 14, 'Todo', 'Export a note as Markdown', { priority: 'medium' }),
      spec('15', 15, 'Todo', 'Search inside note titles'),
      spec('16', 16, 'In Progress', 'Pin notes to the top of the list', { assignee: 'claude/sonnet/medium' }),
      spec('13', 13, 'Review', 'Reopen the last note on launch', {
        priority: 'high',
        assignee: AGENT,
        pullRequest: ticketPullRequest('open'),
        commentCount: 0,
        movedAt: ago({ minutes: 25 }),
      }),
      spec('12', 12, 'Done', 'Show the sync status in the toolbar', { pullRequest: ticketPullRequest('merged', 2) }),
      spec('11', 11, 'Done', 'Add a dark theme to the editor', { pullRequest: ticketPullRequest('merged', 1) }),
    ],
  })
  return createWorld([detail], {
    localPullRequests: { [BOARD]: [{ detail: open(), diff: DIFF, commits: COMMITS }] },
  })
}

/** The pull request is merged and its ticket goes to Done, on top of the column where the newest card is. */
export function merge(world: DemoWorld): DemoWorld {
  const detail = world.boardDetails![BOARD]
  const ticket = detail.tickets.find(({ id }) => id === TICKET.id)!
  const merged: Ticket = {
    ...ticket,
    columnId: DONE,
    movedAt: ago({}),
    pullRequest: { ...ticketPullRequest('merged'), checkedAt: ago({}) },
  }
  const rest = detail.tickets.filter(({ id }) => id !== TICKET.id)
  const firstDone = rest.findIndex(({ columnId: column }) => column === DONE)
  const tickets = [...rest.slice(0, firstDone), merged, ...rest.slice(firstDone)]
  const [entry] = world.localPullRequests![BOARD]
  const closed: LocalPullRequestDetail = {
    ...entry.detail,
    state: 'merged',
    closedBy: REVIEWER,
    closedAt: ago({ minutes: 0.2 }),
    mergeSha: MERGE_SHA,
    mergeability: null,
    updatedAt: ago({}),
  }
  return {
    ...withBoard(world, boardDetail({ ...detail, tickets })),
    localPullRequests: { [BOARD]: [{ ...entry, detail: closed }] },
  }
}

/** The pull request's page asks to merge it; the world changes as above, and the page gets the merged pull request. */
export const handlers: Handlers = {
  [`POST /boards/:boardId/pull-requests/:number/merge`]: ({ world, update }) => {
    const next = merge(world)
    update(() => next)
    return { status: 200, json: next.localPullRequests![BOARD][0].detail }
  },
}
