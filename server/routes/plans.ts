import type { Context } from 'hono'
import { Hono } from 'hono'
import type { z } from 'zod'
import {
  applyPlanSchema,
  claimPlanSchema,
  createPlanSchema,
  listPlansQuerySchema,
  planCommentSchema,
  planHeartbeatSchema,
  postPlanRevisionSchema,
  recordUsageSchema,
  releasePlanSchema,
  sendPlanFeedbackSchema,
  updatePlanCommentSchema,
  updatePlanSchema,
} from '../../shared/schemas.ts'
import type { AppServices } from '../app.ts'
import { transaction } from '../db.ts'
import { badRequest } from '../errors.ts'
import { actorOf, readJson } from '../http.ts'
import { getBoard } from '../store/boards.ts'
import {
  addPlanComment,
  applyPlan,
  claimNextPlan,
  claimPlan,
  createPlan,
  deletePlan,
  deletePlanComment,
  discardPlan,
  getPlan,
  getPlanDetail,
  listPlans,
  planHeartbeat,
  postRevision,
  releasePlan,
  reopenPlan,
  requestPlanStop,
  retryPlan,
  sendPlanFeedback,
  updatePlan,
  updatePlanComment,
} from '../store/plans.ts'
import { recordPlanUsage } from '../store/usage.ts'

/** A JSON body that may be left out altogether, as `{}`. */
async function readOptionalJson<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  const text = await c.req.text()
  if (!text.trim()) return schema.parse({})
  try {
    return schema.parse(JSON.parse(text))
  } catch (error) {
    if (error instanceof SyntaxError) throw badRequest('Request body must be valid JSON')
    throw error
  }
}

/**
 * Plans (see `Plan`): a goal the board's agent turns into a proposal of epics, tags and tickets, revised with a person
 * until they approve it, which creates them.
 */
export const planRoutes = ({ notifier }: AppServices) =>
  new Hono()
    .get('/boards/:boardId/plans', (c) => {
      const boardId = getBoard(c.req.param('boardId')).id
      const { status } = listPlansQuerySchema.parse({ status: c.req.queries('status') })
      return c.json(listPlans(boardId, status))
    })
    .post('/boards/:boardId/plans', async (c) => {
      const input = await readJson(c, createPlanSchema)
      return c.json(
        transaction(() => createPlan(c.req.param('boardId'), input, actorOf(c))),
        201,
      )
    })
    .post('/boards/:boardId/plans/claim-next', async (c) => {
      const { agent } = await readJson(c, claimPlanSchema)
      return c.json(transaction(() => claimNextPlan(c.req.param('boardId'), agent)))
    })
    .get('/plans/:planId', (c) => c.json(getPlanDetail(c.req.param('planId'), actorOf(c))))
    .patch('/plans/:planId', async (c) => {
      const input = await readJson(c, updatePlanSchema)
      return c.json(transaction(() => updatePlan(c.req.param('planId'), input)))
    })
    .delete('/plans/:planId', (c) => {
      transaction(() => deletePlan(c.req.param('planId')))
      return c.body(null, 204)
    })
    .post('/plans/:planId/claim', async (c) => {
      const { agent } = await readJson(c, claimPlanSchema)
      return c.json(transaction(() => claimPlan(c.req.param('planId'), agent)))
    })
    .delete('/plans/:planId/claim', async (c) => {
      const { error } = await readOptionalJson(c, releasePlanSchema)
      return c.json(transaction(() => releasePlan(c.req.param('planId'), actorOf(c), error ?? null)))
    })
    .post('/plans/:planId/heartbeat', async (c) => {
      const input = await readOptionalJson(c, planHeartbeatSchema)
      return c.json(transaction(() => planHeartbeat(c.req.param('planId'), actorOf(c), input)))
    })
    .post('/plans/:planId/stop', (c) => c.json(transaction(() => requestPlanStop(c.req.param('planId'), actorOf(c)))))
    .post('/plans/:planId/revisions', async (c) => {
      const input = await readJson(c, postPlanRevisionSchema)
      const plan = transaction(() => postRevision(c.req.param('planId'), actorOf(c), input))
      if (plan.status === 'review') {
        const revision = plan.revisions.at(-1)!
        const counts = plan.counts!
        notifier.notifyPlan(
          plan,
          `Revision ${revision.number} proposes ${counts.tickets} ticket${counts.tickets === 1 ? '' : 's'}` +
            (counts.questions ? ` and asks ${counts.questions} question${counts.questions === 1 ? '' : 's'}` : '') +
            (revision.summary ? `: ${revision.summary}` : '.'),
        )
      }
      return c.json(plan, 201)
    })
    .post('/plans/:planId/comments', async (c) => {
      const input = await readJson(c, planCommentSchema)
      return c.json(
        transaction(() => addPlanComment(c.req.param('planId'), actorOf(c), input)),
        201,
      )
    })
    .patch('/plans/:planId/comments/:commentId', async (c) => {
      const input = await readJson(c, updatePlanCommentSchema)
      return c.json(
        transaction(() => updatePlanComment(c.req.param('planId'), c.req.param('commentId'), actorOf(c), input)),
      )
    })
    .delete('/plans/:planId/comments/:commentId', (c) => {
      transaction(() => deletePlanComment(c.req.param('planId'), c.req.param('commentId'), actorOf(c)))
      return c.body(null, 204)
    })
    .post('/plans/:planId/feedback', async (c) => {
      const { body } = await readOptionalJson(c, sendPlanFeedbackSchema)
      return c.json(transaction(() => sendPlanFeedback(c.req.param('planId'), actorOf(c), body || undefined)))
    })
    .post('/plans/:planId/approve', async (c) => {
      const input = await readOptionalJson(c, applyPlanSchema)
      return c.json(transaction(() => applyPlan(c.req.param('planId'), actorOf(c), input)))
    })
    .post('/plans/:planId/discard', (c) => c.json(transaction(() => discardPlan(c.req.param('planId')))))
    .post('/plans/:planId/reopen', (c) => c.json(transaction(() => reopenPlan(c.req.param('planId')))))
    .post('/plans/:planId/retry', (c) => c.json(transaction(() => retryPlan(c.req.param('planId')))))
    .post('/plans/:planId/usage', async (c) => {
      const input = await readJson(c, recordUsageSchema)
      const plan = getPlan(c.req.param('planId'))
      return c.json(
        transaction(() => recordPlanUsage(plan.boardId, plan.id, input)),
        201,
      )
    })
