import {
  type Activity,
  AGENT_IDLE_MINUTES,
  type BoardDetail,
  type BoardSummary,
  isBoardAgent,
  parseWorkerName,
  type Ticket,
} from '@shared/domain'
import { isQuestion, repeatPlace } from './workflow'

/** Whether a ticket reads as a conversation: a question, without a pull request. */
export const isConversation = (detail: BoardDetail, ticket: Ticket) =>
  ticket.pullRequest === null && isQuestion(detail, ticket)

/** Whether an agent run is working the ticket; one silent for `AGENT_IDLE_MINUTES` has ended, as on the server. */
export const isRunning = ({ run }: Pick<Ticket, 'run'>, now: number) =>
  run !== null && now - Date.parse(run.seenAt) < AGENT_IDLE_MINUTES * 60_000

/** What a question's card says: a run is answering it, or its answer is in the review column. */
export function questionBadge(detail: BoardDetail, ticket: Ticket, now: number) {
  if (!isConversation(detail, ticket)) return null
  if (isRunning(ticket, now)) return 'answering'
  return ticket.columnId === detail.board.reviewColumnId ? 'answered' : null
}

type Comment = Extract<Activity, { type: 'comment' }>

export interface QuestionMessage {
  entry: Comment
  /** `loop`: the agent loop's own notes, which are neither an answer nor a follow-up. */
  from: 'agent' | 'loop' | 'person'
}

function author(board: Pick<BoardSummary, 'agentName'>, assignee: string | null, actor: string) {
  if (actor.endsWith('-loop')) return 'loop'
  // Agents other than the board's answer under their own names: `codex`, or a worker's `codex/gpt-5/high`.
  const holder = assignee?.split('/')[0]
  const agent =
    isBoardAgent(board, actor) ||
    parseWorkerName(actor) !== null ||
    (holder !== undefined && (actor === assignee || actor === holder))
  return agent ? 'agent' : 'person'
}

/** The comments on a question, oldest first, which make up its conversation. */
export const questionMessages = (
  detail: BoardDetail,
  ticket: Pick<Ticket, 'assignee'>,
  activity: Activity[],
): QuestionMessage[] =>
  activity.flatMap((entry) =>
    entry.type === 'comment' ? [{ entry, from: author(detail.board, ticket.assignee, entry.actor) }] : [],
  )

const THANKS =
  /^(thanks?|thank you|thx|ty|lgtm|looks good( to me)?|nice|great|perfect|awesome|cool|ok(ay)?|done|good|approved?|\+1|ship it|merged?|sounds good|great work|good job|nice work)( (you|so much|a lot|everyone|all))?$/

/** A short "thanks" after an answer starts no run (`ack` in scripts/agent-loop/triage.sh). */
function isAcknowledgement(body: string) {
  const text = body.replace(/^[\s\p{P}]+|[\s\p{P}]+$/gu, '').toLowerCase()
  return text.length <= 40 && (!/[\p{L}\p{N}]/u.test(text) || THANKS.test(text))
}

export interface QuestionState {
  /** There is an answer: an agent commented and the ticket reached review or done. */
  answered: boolean
  /** What comes next: a run is answering, or a question or follow-up waits for one; null when neither. */
  pending: 'answering' | 'waiting' | null
}

export function questionState(
  detail: BoardDetail,
  ticket: Ticket,
  messages: QuestionMessage[],
  now: number,
): QuestionState {
  const inReview = ticket.columnId === detail.board.reviewColumnId
  // Done or cancelled: nothing is going to answer it any more.
  const closed = ticket.archived || repeatPlace(detail, ticket.columnId) !== 'other'
  const answered = (inReview || closed) && messages.some(({ from }) => from === 'agent')
  if (isRunning(ticket, now)) return { answered, pending: 'answering' }
  if (closed) return { answered, pending: null }

  const said = messages.filter(({ from }) => from !== 'loop')
  const last = said.at(-1)
  // The agent spoke last: an answer, or a question of its own, which the "Waiting on you" badge says.
  if (last?.from === 'agent') return { answered, pending: null }
  const asked = said.findLast(({ from }) => from === 'agent')?.entry.data.body.includes('?')
  const thanks = answered && !asked && last !== undefined && isAcknowledgement(last.entry.data.body)
  return { answered, pending: thanks ? null : 'waiting' }
}
