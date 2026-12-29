import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tag, Ticket } from '@shared/domain'
import { createTicketWithFiles, tagIdsFor, templateModel, todoColumn } from './new-ticket.ts'

test('a ticket for the agent goes to Todo, else the first column', () => {
  assert.equal(todoColumn([{ name: 'Backlog' }, { name: 'TODO' }])?.name, 'TODO')
  assert.equal(todoColumn([{ name: 'Inbox' }, { name: 'Done' }])?.name, 'Inbox')
  assert.equal(todoColumn([]), undefined)
})

test("a template's model is left to the board when its agent isn't on Claude", () => {
  const template = { agentModel: 'opus' }
  assert.equal(templateModel(template, null), 'opus')
  assert.equal(templateModel(template, 'claude-sonnet-5-6'), 'opus')
  assert.equal(templateModel(template, 'qwen3-coder'), null)
})

test('tags are matched whatever their case, and created when missing', async () => {
  const tag = (id: string, name: string) => ({ id, name }) as Tag
  const created: string[] = []
  const createTag = async ({ name }: { name: string }) => {
    created.push(name)
    return name === 'broken' ? undefined : tag(`new-${name}`, name)
  }
  assert.deepEqual(await tagIdsFor(['bug', 'chore', 'broken'], [tag('t1', 'Bug')], createTag), ['t1', 'new-chore'])
  assert.deepEqual(created, ['chore', 'broken'])
})

/** Files a ticket with `files`, of which those named in `failing` don't upload, and logs the requests in order. */
async function fileWith(files: string[], { failing = [] as string[], unassigns = true } = {}) {
  const log: string[] = []
  const ticket = { id: 't1' } as Ticket
  const result = await createTicketWithFiles(
    {
      createTicket: async ({ assignee }) => {
        log.push(`create for ${assignee ?? 'nobody'}`)
        return ticket
      },
      uploadAttachments: async (_, uploads) => {
        log.push(`upload ${uploads.map(({ name }) => name).join(', ')}`)
        return uploads.filter(({ name }) => failing.includes(name))
      },
      updateTicket: async (_, { assignee }) => {
        log.push(`assign to ${assignee ?? 'nobody'}`)
        return unassigns ? ticket : undefined
      },
    },
    { title: 'Broken' },
    files.map((name) => new File(['x'], name)),
    'ann',
  )
  return { log, held: result?.held, failed: result?.failed.map(({ name }) => name) }
}

test('a ticket with files is only unassigned once all of them are uploaded', async () => {
  assert.deepEqual(await fileWith([]), { log: ['create for nobody'], held: false, failed: [] })
  assert.deepEqual(await fileWith(['a.png', 'b.log']), {
    log: ['create for ann', 'upload a.png, b.log', 'assign to nobody'],
    held: false,
    failed: [],
  })
  assert.deepEqual(await fileWith(['a.png', 'b.log'], { failing: ['b.log'] }), {
    log: ['create for ann', 'upload a.png, b.log'],
    held: true,
    failed: ['b.log'],
  })
  assert.deepEqual((await fileWith(['a.png'], { unassigns: false })).held, true)
})

test("nothing is uploaded when the ticket couldn't be created", async () => {
  const unexpected = () => assert.fail('no request expected')
  const actions = { createTicket: async () => undefined, uploadAttachments: unexpected, updateTicket: unexpected }
  assert.equal(await createTicketWithFiles(actions, { title: 'Broken' }, [new File([], 'a')], 'ann'), undefined)
})
