import assert from 'node:assert/strict'
import { test } from 'node:test'
import { claimNextSchema } from '../../../../shared/schemas.ts'
import { PRIORITIES } from '../../../../shared/domain.ts'
import { BOARD } from '../../story/ids.ts'
import { answer, claimed, CLAIMED, COMMAND, openingWorld } from './story.ts'

const world = openingWorld()
const detail = world.boardDetails![BOARD]

test('the request is one the server accepts, to the route docs/API.md names', () => {
  const body = /-d '(.+)'$/.exec(COMMAND)?.[1]
  assert.ok(COMMAND.startsWith('curl -X POST $KANBAN/api/boards/$BOARD/tickets/claim-next '))
  const input = claimNextSchema.parse(JSON.parse(body!))
  assert.equal(
    detail.columns.some(({ name }) => name.toLowerCase() === input.column.toLowerCase()),
    true,
  )
  assert.equal(
    detail.columns.some(({ name }) => name.toLowerCase() === input.moveTo!.toLowerCase()),
    true,
  )
})

test('the ticket it answers with is the one claim-next hands out: the highest priority, then the first of the column', () => {
  const todo = detail.columns.find(({ name }) => name === 'Todo')!
  const next = detail.tickets
    .filter((ticket) => ticket.columnId === todo.id && !ticket.assignee)
    .sort((a, b) => PRIORITIES.indexOf(b.priority) - PRIORITIES.indexOf(a.priority) || a.position - b.position)[0]
  assert.equal(next.id, CLAIMED.id)
})

test('the answer is the ticket as the server has it, shortened', () => {
  const shown = answer(world)
  const ticket = JSON.parse(shown.replace(',…}', '}'))
  assert.equal(ticket.number, CLAIMED.number)
  assert.equal(ticket.title, detail.tickets.find(({ id }) => id === CLAIMED.id)!.title)
})

test('the claim gives the ticket the agent and moves it to In Progress', () => {
  const after = claimed(world).boardDetails![BOARD]
  const ticket = after.tickets.find(({ id }) => id === CLAIMED.id)!
  assert.equal(ticket.assignee, 'codex')
  assert.equal(after.columns.find(({ id }) => id === ticket.columnId)!.name, 'In Progress')
})
