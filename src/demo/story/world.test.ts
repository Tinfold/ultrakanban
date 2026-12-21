import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { parseBlockers } from '@shared/blockers'
import { mergeUsage, noUsage, totalTokens } from '@shared/domain'
import { dailyActivity } from '../../lib/overview.ts'
import { route } from '../mock/router.ts'
import type { DemoWorld } from '../mock/world.ts'
import { API_BOARD, BOARD, NUMBERS, PLAN, TICKETS, WEBSITE_BOARD } from './ids.ts'
import { MOMENTS, type Moment, storyWorld } from './world.ts'

const moments = Object.keys(MOMENTS) as Moment[]
const worlds = Object.fromEntries(moments.map((moment) => [moment, storyWorld(moment)])) as Record<Moment, DemoWorld>
const BOARDS = [BOARD, API_BOARD, WEBSITE_BOARD]

const detailsOf = (world: DemoWorld) => Object.values(world.boardDetails ?? {})
const ticketsOf = (world: DemoWorld) => detailsOf(world).flatMap((detail) => detail.tickets)
const get = (world: DemoWorld, path: string) => route(world, 'GET', `/api${path}`)

/** Words of made-up data. A bar of the UI, such as the status bar, is a real one. */
const PLACEHOLDERS =
  /lorem|\bfoo\b|(?<!(status|tab|tool|side|menu|title|progress|scroll) )\bbar\b|example|john doe|test ticket|ticket \d+\b|todo:|tbd/i

/** Whether an amount is round: whole dimes, or whole minutes. */
const roundCost = (usd: number) =>
  Math.round(usd * 100) % 10 === 0 && Math.abs(usd * 100 - Math.round(usd * 100)) < 1e-6
const roundDuration = (ms: number) => ms % 60_000 === 0

describe('the story at every moment', () => {
  for (const moment of moments) {
    const world = worlds[moment]
    describe(moment, () => {
      test('every GET of the app answers 200 for its boards, tickets and plan', () => {
        const paths = [
          '/boards',
          '/system/update',
          '/system/claude-usage',
          '/system/setup',
          '/system/agents/services',
          '/github',
          ...[7, 14, 30].flatMap((days) => [`/overview?days=${days}`, `/overview/activity?days=${days}`]),
          ...BOARDS.flatMap((board) => [
            `/boards/${board}`,
            `/boards/${board}?archived=true`,
            `/boards/${board}/export`,
            `/boards/${board}/plans`,
            `/boards/${board}/agent-suggestion?title=Sync&steps=2`,
            `/boards/${board}/disk-usage`,
            `/boards/${board}/merge-plan`,
            `/boards/${board}/merge-run`,
            `/overview/activity?days=14&board=${board}`,
          ]),
          ...detailsOf(world).flatMap((detail) => detail.columns.map((column) => `/columns/${column.id}/idle-tickets`)),
          ...ticketsOf(world).flatMap((ticket) =>
            ['activity', 'runs', 'run', 'attachments'].map((part) => `/tickets/${ticket.id}/${part}`),
          ),
          ...(moment === 'empty' ? [] : [`/plans/${PLAN}`]),
        ]
        const failed = paths.filter((path) => get(world, path).status !== 200)
        assert.deepEqual(failed, [])
      })

      test('every column, epic, tag, parent and blocker a ticket names exists', () => {
        for (const detail of detailsOf(world)) {
          const numbers = new Set(detail.tickets.map((ticket) => ticket.number))
          for (const ticket of detail.tickets) {
            const name = `#${ticket.number} on ${detail.board.name}`
            assert.ok(
              detail.columns.some((column) => column.id === ticket.columnId),
              `${name}: column`,
            )
            assert.ok(ticket.epicId === null || detail.epics.some((epic) => epic.id === ticket.epicId), `${name}: epic`)
            for (const tag of ticket.tagIds)
              assert.ok(
                detail.tags.some((other) => other.id === tag),
                `${name}: tag`,
              )
            assert.ok(ticket.parentId === null || detail.tickets.some((other) => other.id === ticket.parentId), name)
            for (const blocker of parseBlockers(ticket.description))
              assert.ok(numbers.has(blocker), `${name}: #${blocker}`)
          }
        }
      })

      test('a ticket costs what its runs did, and its runs are counted', () => {
        for (const ticket of ticketsOf(world)) {
          const runs = world.runs?.[ticket.id] ?? []
          const total = runs.reduce((sum, run) => sum + (run.costUsd ?? 0), 0)
          assert.equal(ticket.usage.runs, runs.length, `#${ticket.number}`)
          // Asking Jev costs a hundredth of a cent, which it adds to the ticket's cost.
          if (runs.length) assert.ok(Math.abs((ticket.usage.costUsd ?? 0) - total) < 0.001, `#${ticket.number}`)
          for (const run of runs)
            assert.ok(run.costUsd! >= 0.02 && run.costUsd! <= 2.5, `#${ticket.number}: a run's cost`)
          if (ticket.pullRequest) assert.ok(runs.length > 0, `#${ticket.number} has a pull request and no run`)
        }
      })

      test('the overview counts what the boards show', () => {
        for (const days of [7, 14, 30] as const) {
          const overview = world.overviews![days]!
          for (const detail of detailsOf(world)) {
            const row = overview.boards.find((board) => board.id === detail.board.id)!
            assert.equal(row.open, detail.board.ticketCount, `${detail.board.name}: open`)
            assert.equal(row.review, detail.board.reviewCount, `${detail.board.name}: in review`)
            const working = detail.tickets.filter(
              (ticket) => ticket.assignee && ticket.columnId === `${detail.board.id}-in-progress`,
            )
            assert.equal(row.working, working.length, `${detail.board.name}: working`)
          }
          // Every agent running on a board is one the overview lists, on that ticket.
          for (const ticket of ticketsOf(world).filter((other) => other.run)) {
            const agent = overview.agents.find((other) => other.name === ticket.assignee)
            assert.ok(
              agent?.tickets.some((held) => held.id === ticket.id),
              `#${ticket.number}'s agent`,
            )
          }
        }
      })

      test('the usage of each day adds up to the totals', () => {
        const overview = world.overviews![14]!
        const days = dailyActivity(overview, Date.parse(overview.generatedAt))
        const summed = days.reduce((total, day) => mergeUsage(total, day.usage), noUsage())
        assert.equal(totalTokens(summed), totalTokens(overview.totals.usage))
        assert.ok(Math.abs((summed.costUsd ?? 0) - (overview.totals.usage.costUsd ?? 0)) < 1e-6)
        const byBoard = overview.boards.reduce((sum, board) => sum + (board.costUsd ?? 0), 0)
        assert.ok(Math.abs(byBoard - (overview.totals.usage.costUsd ?? 0)) < 1e-6)
        // Days differ: a quiet weekend, and no two working days with the same cost.
        const costs = days.map((day) => Math.round((day.usage.costUsd ?? 0) * 100)).filter(Boolean)
        assert.equal(new Set(costs).size, costs.length)
        // The headline “Spent” of every range isn't a round number either.
        for (const range of [7, 14, 30] as const) {
          const spent = world.overviews![range]!.totals.usage.costUsd ?? 0
          assert.ok(!roundCost(spent), `${range} days: $${spent.toFixed(2)}`)
        }
      })

      test('every time is in the past, and in the order things happened', () => {
        const now = Date.parse(world.overviews![14]!.generatedAt)
        for (const ticket of ticketsOf(world)) {
          const entries = world.activity?.[ticket.id] ?? []
          const name = `#${ticket.number}`
          const times = entries.map((entry) => Date.parse(entry.createdAt))
          assert.deepEqual(
            times,
            times.toSorted((a, b) => a - b),
            `${name}: activity in order`,
          )
          assert.ok(
            times.every((at) => at <= now),
            `${name}: activity in the past`,
          )
          assert.equal(entries[0]?.type, 'created', `${name} starts with its creation`)
          const at = (type: string, event?: string) =>
            entries.findIndex(
              (entry) => entry.type === type && (!event || ('event' in entry.data && entry.data.event === event)),
            )
          const order = [
            at('created'),
            at('claimed'),
            at('pull_request', 'linked'),
            at('pull_request', 'merged'),
          ].filter((index) => index >= 0)
          assert.deepEqual(
            order,
            order.toSorted((a, b) => a - b),
            `${name}: created, claimed, pull request, merged`,
          )
          for (const run of world.runs?.[ticket.id] ?? []) assert.ok(Date.parse(run.createdAt) <= now, name)
          assert.ok(Date.parse(ticket.createdAt) <= Date.parse(ticket.movedAt), name)
        }
      })
    })
  }
})

describe('the story across moments', () => {
  test('a ticket keeps its id, number and pull request, and none goes away', () => {
    for (const [before, after] of moments.slice(0, -1).map((moment, i) => [worlds[moment], worlds[moments[i + 1]]])) {
      const later = new Map(ticketsOf(after).map((ticket) => [ticket.id, ticket]))
      for (const ticket of ticketsOf(before)) {
        const next = later.get(ticket.id)
        assert.ok(next, `${ticket.id} went away`)
        assert.equal(next.number, ticket.number)
        if (ticket.pullRequest) assert.equal(next.pullRequest?.url, ticket.pullRequest.url)
      }
    }
  })

  test('the handles name the board’s tickets', () => {
    const tickets = new Map(ticketsOf(worlds.shipped).map((ticket) => [ticket.id, ticket]))
    for (const [key, id] of Object.entries(TICKETS)) {
      assert.equal(tickets.get(id)?.number, NUMBERS[key as keyof typeof NUMBERS], key)
      assert.equal(tickets.get(id)?.boardId, BOARD, key)
    }
  })

  test('building a moment twice gives the same ids', () => {
    const ids = (world: DemoWorld) => ticketsOf(world).map((ticket) => `${ticket.id} #${ticket.number}`)
    assert.deepEqual(ids(storyWorld('working')), ids(worlds.working))
  })

  test('the plan has two revisions, a comment with a reply, and becomes the tickets it proposed', () => {
    const plan = worlds.planned.planDetails![PLAN]
    assert.equal(plan.status, 'applied')
    assert.deepEqual(
      plan.revisions.map((revision) => revision.proposal.tickets.length),
      [8, 9],
    )
    assert.equal(plan.comments.length, 2)
    const board = worlds.planned.boardDetails![BOARD]
    for (const created of plan.tickets) {
      const ticket = board.tickets.find((other) => other.id === created.ticketId)
      assert.equal(ticket?.number, created.number)
      assert.equal(board.columns.find((column) => column.id === ticket?.columnId)?.name, 'Todo')
    }
  })
})

describe('data that looks real', () => {
  const world = worlds.shipped
  const tickets = ticketsOf(world)

  test('no two tickets have the same title, and titles are 3 to 11 words', () => {
    const titles = tickets.map((ticket) => ticket.title)
    assert.equal(new Set(titles).size, titles.length)
    for (const title of titles) {
      const words = title.split(/\s+/).length
      assert.ok(words >= 3 && words <= 11, title)
    }
  })

  test('no title, name or text is a placeholder', () => {
    const texts = [
      ...tickets.flatMap((ticket) => [ticket.title, ticket.description, ticket.assignee ?? '']),
      ...world.boards.flatMap((board) => [board.name, board.description]),
      ...Object.values(world.activity ?? {})
        .flat()
        .flatMap((entry) => [entry.actor, 'body' in entry.data ? entry.data.body : '']),
      ...Object.values(world.runs ?? {})
        .flat()
        .map((run) => run.message),
      ...Object.values(world.planDetails ?? {}).flatMap((plan) => [
        plan.goal,
        ...plan.revisions.map((revision) => revision.body),
        ...plan.comments.map((comment) => comment.body),
      ]),
      JSON.stringify(world.setup),
    ]
    assert.deepEqual(
      texts.filter((text) => PLACEHOLDERS.test(text)),
      [],
    )
  })

  test('fewer than a third of the costs and durations are round', () => {
    const runs = Object.values(world.runs ?? {}).flat()
    const costs = runs.flatMap((run) => (run.costUsd === null ? [] : [run.costUsd]))
    const durations = runs.flatMap((run) => (run.durationMs === null ? [] : [run.durationMs]))
    assert.ok(costs.filter(roundCost).length < costs.length / 3, 'costs')
    assert.ok(durations.filter(roundDuration).length < durations.length / 3, 'durations')
  })

  test('columns don’t all hold the same number of cards', () => {
    for (const moment of moments) {
      const board = worlds[moment].boardDetails![BOARD]
      const counts = board.columns.map(
        (column) => board.tickets.filter((ticket) => ticket.columnId === column.id && !ticket.archived).length,
      )
      assert.ok(new Set(counts).size > 2, `${moment}: ${counts.join(', ')}`)
    }
  })
})
