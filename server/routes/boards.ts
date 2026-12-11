import { Hono } from 'hono'
import {
  agentSuggestionQuerySchema,
  attachmentCleanupSchema,
  boardDetailQuerySchema,
  boardExportSchema,
  bulkTicketsSchema,
  claimNextSchema,
  createBoardSchema,
  createColumnSchema,
  createEpicSchema,
  createGitHubRepoSchema,
  createTagSchema,
  createTicketSchema,
  jevSuggestionSchema,
  listTicketsQuerySchema,
  mergeRunSchema,
  recordUsageSchema,
  updateBoardSchema,
} from '../../shared/schemas.ts'
import { transaction } from '../db.ts'
import { gitHubFailure, HttpError } from '../errors.ts'
import { wake } from '../events.ts'
import { actorOf, readJson } from '../http.ts'
import { routeClaim, suggestWithJev } from '../jev-routing.ts'
import { prepareLocalRepository } from '../local-git.ts'
import { heldModels } from '../store/claude-usage.ts'
import { typesafeKey } from '../typesafe.ts'
import type { AppServices } from '../app.ts'
import { createBoard, deleteBoard, getBoard, getBoardDetail, listBoards, updateBoard } from '../store/boards.ts'
import { recordClaim } from '../store/agent-services.ts'
import { createColumn } from '../store/columns.ts'
import { listAttachmentIds } from '../store/attachments.ts'
import { boardDiskBreakdown, cleanUpAttachments, requestAgentCleanup } from '../store/disk-usage.ts'
import { createEpic, listEpics } from '../store/epics.ts'
import { createTag } from '../store/tags.ts'
import {
  bulkUpdateTickets,
  claimNextTicket,
  createTicket,
  compactTicket,
  getTicketByNumber,
  listTickets,
  requestConflictFixes,
} from '../store/tickets.ts'
import { compareRouting } from '../store/routing.ts'
import { suggestAgent } from '../store/suggestions.ts'
import { exportBoard, importBoard } from '../store/transfer.ts'
import { listBoardUsage, recordBoardUsage } from '../store/usage.ts'

/**
 * Gives the local repository a board is set to a first commit when it has none (see `prepareLocalRepository`), so the
 * agent can start from it. Quietly: a path with no repository is the settings' to point out.
 */
const prepareRepository = (localRepoPath: string | null | undefined) =>
  localRepoPath ? prepareLocalRepository(localRepoPath).catch(() => {}) : Promise.resolve()

export const boardRoutes = ({ pullRequests, mergeQueue, attachmentFiles }: AppServices) =>
  new Hono()
    .get('/', (c) => c.json(listBoards()))
    .post('/', async (c) => {
      const input = await readJson(c, createBoardSchema)
      const board = transaction(() => createBoard(input))
      await prepareRepository(board.localRepoPath)
      return c.json(board, 201)
    })
    .post('/import', async (c) => {
      const data = await readJson(c, boardExportSchema)
      return c.json(
        transaction(() => importBoard(data, actorOf(c))),
        201,
      )
    })
    .get('/:boardId', (c) => {
      const query = boardDetailQuerySchema.parse({
        archived: c.req.query('archived'),
        compact: c.req.query('compact'),
      })
      const detail = getBoardDetail(c.req.param('boardId'), query)
      return c.json(query.compact ? { ...detail, tickets: detail.tickets.map(compactTicket) } : detail)
    })
    .patch('/:boardId', async (c) => {
      const input = await readJson(c, updateBoardSchema)
      const board = transaction(() => updateBoard(c.req.param('boardId'), input))
      if (input.localRepoPath) await prepareRepository(board.localRepoPath)
      return c.json(board)
    })
    .delete('/:boardId', (c) => {
      transaction(() => deleteBoard(c.req.param('boardId')))
      return c.body(null, 204)
    })
    .post('/:boardId/github-repo', async (c) => {
      const boardId = getBoard(c.req.param('boardId')).id
      const input = await readJson(c, createGitHubRepoSchema)
      const { github } = pullRequests
      if (!(await github.auth())) {
        throw new HttpError(
          400,
          'github_unauthenticated',
          'Not signed in to GitHub. Add a GitHub token on the Setup page (/setup), or set GITHUB_TOKEN',
        )
      }
      const created = await github.createRepository(input).catch((error: unknown) => {
        throw gitHubFailure(error)
      })
      return c.json(
        transaction(() => updateBoard(boardId, { githubRepo: created.repo })),
        201,
      )
    })
    .get('/:boardId/export', (c) => c.json(exportBoard(c.req.param('boardId'))))
    .post('/:boardId/columns', async (c) => {
      const input = await readJson(c, createColumnSchema)
      return c.json(
        transaction(() => createColumn(c.req.param('boardId'), input)),
        201,
      )
    })
    .post('/:boardId/tags', async (c) => {
      const input = await readJson(c, createTagSchema)
      return c.json(
        transaction(() => createTag(c.req.param('boardId'), input)),
        201,
      )
    })
    .get('/:boardId/epics', (c) => c.json(listEpics(getBoard(c.req.param('boardId')).id)))
    .post('/:boardId/epics', async (c) => {
      const input = await readJson(c, createEpicSchema)
      return c.json(
        transaction(() => createEpic(c.req.param('boardId'), input)),
        201,
      )
    })
    .get('/:boardId/tickets', (c) => {
      const boardId = getBoard(c.req.param('boardId')).id
      const query = listTicketsQuerySchema.parse({
        column: c.req.query('column'),
        assignee: c.req.query('assignee'),
        unassigned: c.req.query('unassigned'),
        tag: c.req.queries('tag'),
        priority: c.req.queries('priority'),
        epic: c.req.query('epic'),
        q: c.req.query('q'),
        compact: c.req.query('compact'),
      })
      const tickets = listTickets(boardId, query)
      return c.json(query.compact ? tickets.map(compactTicket) : tickets)
    })
    .get('/:boardId/tickets/:number{[0-9]+}', (c) =>
      c.json(getTicketByNumber(c.req.param('boardId'), Number(c.req.param('number')))),
    )
    .post('/:boardId/tickets', async (c) => {
      const input = await readJson(c, createTicketSchema)
      const ticket = transaction(() => createTicket(c.req.param('boardId'), input, actorOf(c)))
      pullRequests.checkSoon(ticket)
      return c.json(ticket, 201)
    })
    .post('/:boardId/tickets/bulk', async (c) => {
      const boardId = getBoard(c.req.param('boardId')).id
      const input = await readJson(c, bulkTicketsSchema)
      return c.json({ tickets: transaction(() => bulkUpdateTickets(boardId, input, actorOf(c))) })
    })
    .post('/:boardId/tickets/claim-next', async (c) => {
      const boardId = c.req.param('boardId')
      const input = await readJson(c, claimNextSchema)
      // Noted for the header's agents button: a loop whose claims fail runs, but never works a ticket.
      try {
        const ticket = transaction(() => claimNextTicket(boardId, input))
        transaction(() => recordClaim(boardId, null))
        const routed = await routeClaim(ticket, heldModels(input.skipModels))
        return c.json(routed ? { ...ticket, routed } : ticket)
      } catch (error) {
        // Nothing to do, or the usage reserve holding agents back on purpose (the overview says so), isn't a failure.
        const waiting =
          error instanceof HttpError && (error.code === 'no_ticket_available' || error.code === 'usage_reserve_reached')
        transaction(() => recordClaim(boardId, waiting ? null : error instanceof Error ? error.message : String(error)))
        throw error
      }
    })
    .post('/:boardId/fix-conflicts', (c) => {
      const boardId = getBoard(c.req.param('boardId')).id
      const tickets = transaction(() => requestConflictFixes(boardId, actorOf(c)))
      return c.json({ tickets })
    })
    .get('/:boardId/disk-usage', (c) => c.json(boardDiskBreakdown(c.req.param('boardId'))))
    .post('/:boardId/attachments/cleanup', async (c) => {
      const input = await readJson(c, attachmentCleanupSchema)
      const deleted = transaction(() => cleanUpAttachments(c.req.param('boardId'), input))
      if (deleted.count) await attachmentFiles.sweep(listAttachmentIds())
      return c.json(deleted)
    })
    .post('/:boardId/agent-cleanup', (c) => {
      const board = transaction(() => requestAgentCleanup(c.req.param('boardId')))
      wake({ boardId: board.id })
      return c.json(board)
    })
    .get('/:boardId/agent-suggestion', (c) => {
      const query = agentSuggestionQuerySchema.parse({
        title: c.req.query('title'),
        tag: c.req.queries('tag'),
        steps: c.req.query('steps'),
        estimate: c.req.query('estimate'),
      })
      const boardId = c.req.param('boardId')
      return c.json({ ...suggestAgent(boardId, query), routing: compareRouting([boardId]) })
    })
    .post('/:boardId/jev-suggestion', async (c) => {
      const boardId = c.req.param('boardId')
      getBoard(boardId)
      const draft = await readJson(c, jevSuggestionSchema)
      if (!typesafeKey()) {
        throw new HttpError(409, 'jev_unavailable', 'Jev needs a TypeSafe key; set one up in the setup page')
      }
      const suggestion = await suggestWithJev(boardId, draft)
      if (!suggestion) throw new HttpError(502, 'jev_failed', 'Jev could not be asked, or its answer did not fit')
      return c.json(suggestion)
    })
    .get('/:boardId/usage', (c) => c.json(listBoardUsage(c.req.param('boardId'))))
    .post('/:boardId/usage', async (c) => {
      const input = await readJson(c, recordUsageSchema)
      return c.json(
        transaction(() => recordBoardUsage(c.req.param('boardId'), input)),
        201,
      )
    })
    .get('/:boardId/merge-plan', async (c) => c.json(await mergeQueue.plan(c.req.param('boardId'))))
    .get('/:boardId/merge-run', (c) => c.json(mergeQueue.latest(getBoard(c.req.param('boardId')).id)))
    .post('/:boardId/merge-run', async (c) => {
      const { method } = await readJson(c, mergeRunSchema)
      return c.json(await mergeQueue.start(c.req.param('boardId'), method, actorOf(c)), 202)
    })
