import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  formatAttachmentLimit,
  maxAttachmentBytes,
  parseLocalPullRequestUrl,
  parsePullRequestUrl,
} from '../../shared/domain.ts'
import { parseChecklist } from '../../shared/checklist.ts'
import {
  approvePlanSchema,
  archiveTicketSchema,
  checkItemSchema,
  claimTicketSchema,
  commentSchema,
  createSubticketSchema,
  heartbeatSchema,
  listActivityQuerySchema,
  listRunsQuerySchema,
  mergeTicketSchema,
  moveTicketSchema,
  postPlanSchema,
  recordLimitHitSchema,
  recordRunSchema,
  recordUsageSchema,
  releaseTicketSchema,
  submitForReviewSchema,
  updateTicketSchema,
} from '../../shared/schemas.ts'
import type { AppServices } from '../app.ts'
import { attachmentFilename, detectAttachmentType } from '../attachment-files.ts'
import { newId, transaction } from '../db.ts'
import { badRequest, gitHubFailure, gitHubUnauthenticated, HttpError } from '../errors.ts'
import type { GitHubClient } from '../github.ts'
import { actorOf, errorBody, readJson, readOptionalJson } from '../http.ts'
import { listActivity } from '../store/activity.ts'
import { createAttachment, listAttachments } from '../store/attachments.ts'
import { recordLimitHit } from '../store/limit-hits.ts'
import { addLocalPullRequestComment } from '../store/local-pull-requests.ts'
import {
  addComment,
  approvePlan,
  checkItem,
  claimTicket,
  createTicket,
  deleteTicket,
  getTicket,
  listSubtickets,
  moveTicket,
  postPlan,
  getLiveRun,
  recordHeartbeat,
  endRun,
  releaseTicket,
  repeatTicket,
  requestStop,
  setTicketArchived,
  submitForReview,
  updateTicket,
} from '../store/tickets.ts'
import { routeClaim } from '../store/routing.ts'
import { listRuns, recordRun } from '../store/runs.ts'
import { listUsage, recordUsage } from '../store/usage.ts'

/** Posts the comment on the ticket's pull request, on GitHub or a local one; returns its URL. */
async function commentOnPullRequest(github: GitHubClient, ticketId: string, body: string, actor: string) {
  const url = getTicket(ticketId).pullRequest?.url
  const local = url && parseLocalPullRequestUrl(url)
  if (local) {
    const comment = transaction(() => addLocalPullRequestComment(local.boardId, local.number, { body }, actor))
    return `${local.url}#comment-${comment.id}`
  }
  const pullRequest = url && parsePullRequestUrl(url)
  if (!pullRequest) throw badRequest('The ticket has no GitHub pull request to comment on')
  if (!(await github.auth())) throw gitHubUnauthenticated()
  try {
    return await github.commentOnPullRequest(pullRequest.repo, pullRequest.number, body)
  } catch (error) {
    throw gitHubFailure(error)
  }
}

const tooLargeMessage = (maxBytes: number) => `Attachments can be at most ${formatAttachmentLimit(maxBytes)}`

export const ticketRoutes = ({ pullRequests, mergeQueue, attachmentFiles, notifier }: AppServices) =>
  new Hono()
    .get('/:ticketId', (c) => c.json(getTicket(c.req.param('ticketId'))))
    .patch('/:ticketId', async (c) => {
      const input = await readJson(c, updateTicketSchema)
      const ticket = transaction(() => updateTicket(c.req.param('ticketId'), input, actorOf(c)))
      pullRequests.checkSoon(ticket)
      return c.json(ticket)
    })
    .get('/:ticketId/children', (c) => c.json(listSubtickets(c.req.param('ticketId'))))
    .post('/:ticketId/children', async (c) => {
      const input = await readJson(c, createSubticketSchema)
      const ticket = transaction(() => {
        const parent = getTicket(c.req.param('ticketId'))
        return createTicket(parent.boardId, { ...input, parent: parent.id }, actorOf(c))
      })
      pullRequests.checkSoon(ticket)
      return c.json(ticket, 201)
    })
    .get('/:ticketId/checklist', (c) => c.json(parseChecklist(getTicket(c.req.param('ticketId')).description)))
    .post('/:ticketId/checklist/:index', async (c) => {
      const index = Number(c.req.param('index'))
      if (!Number.isInteger(index) || index < 0) throw badRequest('Checklist item index must be a whole number, from 0')
      const input = await readJson(c, checkItemSchema)
      return c.json(transaction(() => checkItem(c.req.param('ticketId'), index, input, actorOf(c))))
    })
    .post('/:ticketId/plan', async (c) => {
      const input = await readJson(c, postPlanSchema)
      const ticket = transaction(() => postPlan(c.req.param('ticketId'), input))
      if (ticket.approval === 'pending') {
        notifier.notify(ticket, 'approval', `plan:${ticket.version}`, `${input.estimate}: ${input.plan}`)
      }
      return c.json(ticket)
    })
    .post('/:ticketId/approve', async (c) => {
      // The body is optional: it only carries ifVersion.
      const input = await readOptionalJson(c, approvePlanSchema)
      return c.json(transaction(() => approvePlan(c.req.param('ticketId'), input, actorOf(c))))
    })
    .post('/:ticketId/review', async (c) => {
      const input = await readJson(c, submitForReviewSchema)
      const ticket = transaction(() => submitForReview(c.req.param('ticketId'), input))
      pullRequests.checkSoon(ticket)
      if (!ticket.pullRequest && input.comment) {
        notifier.notify(ticket, 'answer', `answer:${ticket.version}`, input.comment)
      }
      return c.json(ticket)
    })
    .post('/:ticketId/pull-request/sync', async (c) => c.json(await pullRequests.syncTicket(c.req.param('ticketId'))))
    .post('/:ticketId/merge', async (c) => {
      const { method } = await readJson(c, mergeTicketSchema)
      // Local pull requests too, by the same rules as GitHub ones (see `mergeTicket`).
      return c.json(await mergeQueue.mergeTicket(c.req.param('ticketId'), method, actorOf(c)))
    })
    .get('/:ticketId/attachments', (c) => c.json(listAttachments(c.req.param('ticketId'))))
    .post(
      '/:ticketId/attachments',
      // Agents are held to a smaller limit than people (see `maxAttachmentBytes`). Multipart framing adds some overhead
      // on top of the file itself.
      (c, next) => {
        const maxBytes = maxAttachmentBytes(actorOf(c))
        return bodyLimit({
          maxSize: maxBytes + 64 * 1024,
          onError: (c) => c.json(errorBody('payload_too_large', tooLargeMessage(maxBytes)), 413),
        })(c, next)
      },
      async (c) => {
        const ticketId = getTicket(c.req.param('ticketId')).id
        const { file } = await c.req.parseBody()
        if (!(file instanceof File)) {
          throw badRequest('Send the file as multipart/form-data in a field named "file"')
        }
        const maxBytes = maxAttachmentBytes(actorOf(c))
        if (file.size > maxBytes) throw new HttpError(413, 'payload_too_large', tooLargeMessage(maxBytes))

        const bytes = new Uint8Array(await file.arrayBuffer())
        const contentType = detectAttachmentType(bytes)

        const id = newId()
        await attachmentFiles.write(id, bytes)
        try {
          const attachment = transaction(() =>
            createAttachment(
              ticketId,
              { id, filename: attachmentFilename(file.name, contentType), contentType, size: bytes.length },
              actorOf(c),
            ),
          )
          return c.json(attachment, 201)
        } catch (error) {
          await attachmentFiles.remove(id)
          throw error
        }
      },
    )
    .delete('/:ticketId', (c) => {
      transaction(() => deleteTicket(c.req.param('ticketId')))
      return c.body(null, 204)
    })
    .post('/:ticketId/move', async (c) => {
      const input = await readJson(c, moveTicketSchema)
      return c.json(transaction(() => moveTicket(c.req.param('ticketId'), input, actorOf(c))))
    })
    // Takes no body (any is ignored): sends a repeating ticket back now rather than when its time comes.
    .post('/:ticketId/repeat', (c) => c.json(transaction(() => repeatTicket(c.req.param('ticketId'), actorOf(c)))))
    // Their bodies are optional: they only carry ifVersion.
    .post('/:ticketId/archive', async (c) => {
      const { ifVersion } = await readOptionalJson(c, archiveTicketSchema)
      return c.json(transaction(() => setTicketArchived(c.req.param('ticketId'), true, actorOf(c), ifVersion)))
    })
    .post('/:ticketId/unarchive', async (c) => {
      const { ifVersion } = await readOptionalJson(c, archiveTicketSchema)
      return c.json(transaction(() => setTicketArchived(c.req.param('ticketId'), false, actorOf(c), ifVersion)))
    })
    .post('/:ticketId/claim', async (c) => {
      const input = await readJson(c, claimTicketSchema)
      const ticket = transaction(() => claimTicket(c.req.param('ticketId'), input))
      routeClaim(ticket.id)
      return c.json(ticket)
    })
    .post('/:ticketId/release', async (c) => {
      const input = await readJson(c, releaseTicketSchema)
      return c.json(transaction(() => releaseTicket(c.req.param('ticketId'), input)))
    })
    .post('/:ticketId/heartbeat', async (c) => {
      // The body is optional: a heartbeat without one keeps the run's step.
      const input = await readOptionalJson(c, heartbeatSchema)
      return c.json(recordHeartbeat(c.req.param('ticketId'), input))
    })
    .get('/:ticketId/run', (c) => c.json(getLiveRun(c.req.param('ticketId'))))
    .delete('/:ticketId/heartbeat', (c) => {
      endRun(c.req.param('ticketId'))
      return c.body(null, 204)
    })
    // Takes no body (any is ignored): the request is recorded with who sent it (X-Actor).
    .post('/:ticketId/stop', (c) => c.json(transaction(() => requestStop(c.req.param('ticketId'), actorOf(c)))))
    .get('/:ticketId/activity', (c) => {
      const ticket = getTicket(c.req.param('ticketId'))
      const query = listActivityQuerySchema.parse({ afterId: c.req.query('afterId'), type: c.req.queries('type') })
      return c.json(listActivity(ticket.id, query))
    })
    .get('/:ticketId/usage', (c) => c.json(listUsage(c.req.param('ticketId'))))
    .post('/:ticketId/usage', async (c) => {
      const input = await readJson(c, recordUsageSchema)
      return c.json(
        transaction(() => recordUsage(c.req.param('ticketId'), input)),
        201,
      )
    })
    .get('/:ticketId/runs', (c) => {
      const { limit } = listRunsQuerySchema.parse({ limit: c.req.query('limit') })
      return c.json(listRuns(c.req.param('ticketId'), limit))
    })
    .post('/:ticketId/runs', async (c) => {
      const input = await readJson(c, recordRunSchema)
      return c.json(
        transaction(() => recordRun(c.req.param('ticketId'), input)),
        201,
      )
    })
    .post('/:ticketId/limit-hits', async (c) => {
      const input = await readJson(c, recordLimitHitSchema)
      const ticketId = c.req.param('ticketId')
      const { result, stopped } = transaction(() => recordLimitHit(ticketId, input))
      if (stopped) notifier.notify(getTicket(ticketId), 'attention', stopped.key, stopped.message)
      return c.json(result, 201)
    })
    .post('/:ticketId/comments', async (c) => {
      const { body, pullRequest, notify } = await readJson(c, commentSchema)
      const ticketId = c.req.param('ticketId')
      // Posted on the pull request first, so a comment GitHub turns down isn't left on the ticket alone.
      const pullRequestComment = pullRequest
        ? await commentOnPullRequest(pullRequests.github, ticketId, body, actorOf(c))
        : undefined
      const comment = transaction(() => addComment(ticketId, body, actorOf(c), pullRequestComment))
      const ticket = getTicket(ticketId)
      // The newest comment is the assignee's while the ticket is worked: its agent waits for an answer.
      if (notify) notifier.notify(ticket, 'attention', `comment:${comment.id}`, body)
      // Stopped at a hardware limit, it was already told about, and its agent's comments ask nothing.
      else if (ticket.waitingSince && !ticket.limitStop)
        notifier.notify(ticket, 'question', `comment:${comment.id}`, body)
      return c.json(comment, 201)
    })
