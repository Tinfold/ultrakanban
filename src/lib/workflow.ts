import { type BoardDetail, CANCELLED_COLUMN, QUESTION_TAG, REPEATING_TAG, type Tag, type Ticket } from '@shared/domain'
import { type RepeatPlace, repeatStatus } from './repeat'

/** Whether a ticket is tagged as a question, answered without a pull request. */
export const isQuestion = (detail: BoardDetail, ticket: Ticket) =>
  detail.tags.some((tag) => ticket.tagIds.includes(tag.id) && tag.name.toLowerCase() === QUESTION_TAG)

/**
 * Whether moving a ticket into a column needs a merged pull request (the board's done column). Questions and
 * repeating tickets without a pull request don't.
 */
export const requiresMergedPullRequest = (detail: BoardDetail, ticket: Ticket, columnId: string) =>
  columnId === detail.board.doneColumnId &&
  columnId !== ticket.columnId &&
  ticket.pullRequest?.state !== 'merged' &&
  !(ticket.pullRequest === null && (ticket.repeat || isQuestion(detail, ticket)))

/** The tag the board adds to a ticket that repeats, and removes when it stops; on other tickets it is an ordinary one. */
export const isRepeatingTag = (tag: Pick<Tag, 'name'>) => tag.name.toLowerCase() === REPEATING_TAG

/** Which of the columns that matter to its repeat a ticket is in. */
export function repeatPlace(detail: BoardDetail, columnId: string): RepeatPlace {
  if (columnId === detail.board.doneColumnId) return 'done'
  const column = detail.columns.find(({ id }) => id === columnId)
  return column?.name.toLowerCase() === CANCELLED_COLUMN ? 'cancelled' : 'other'
}

/** Whether a ticket's repeat has ended, and one line on when it runs next; null when it doesn't repeat. */
export const ticketRepeatStatus = (detail: BoardDetail, ticket: Ticket, now = new Date()) =>
  ticket.repeat &&
  repeatStatus(ticket.repeat, repeatPlace(detail, ticket.columnId), {
    pullRequestOpen: ticket.pullRequest?.state === 'open' || ticket.pullRequest?.state === 'draft',
    now,
  })
