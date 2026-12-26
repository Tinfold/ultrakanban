import assert from 'node:assert/strict'
import { test } from 'node:test'
import { publish, wake } from './events.ts'
import { app } from './test-app.ts'

/** The events read from the stream until one has `last` as its data. */
async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, last: string) {
  let text = ''
  while (!text.includes(last)) text += new TextDecoder().decode((await reader.read()).value)
  return text
}

test('streams the changes and wake ups of the board asked for, until the client leaves', async () => {
  const res = await app.request('/api/events?board=mine')
  assert.equal(res.headers.get('content-type'), 'text/event-stream')
  const reader = res.body!.getReader()
  await readUntil(reader, 'event: ping')
  publish({ boardId: 'other' })
  publish({ boardId: 'mine' })
  wake({ boardId: 'mine' })
  const text = await readUntil(reader, 'event: wake')
  assert.match(text, /event: change\ndata: {"boardId":"mine"}/)
  assert.doesNotMatch(text, /other/)
  await reader.cancel()
  publish({ boardId: 'mine' })
})
