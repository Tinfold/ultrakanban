import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { BANNER_TICKETS, banners, HEADLINES, openingWorld } from './wording.ts'

const server = readFileSync(new URL('../../../../server/notifications.ts', import.meta.url), 'utf8')

test('the banners say what the server says', () => {
  for (const [kind, headline] of Object.entries(HEADLINES)) {
    assert.ok(server.includes(`${kind}: '${headline}',`), `server/notifications.ts has no headline "${headline}"`)
  }
})

test('each banner is titled with its ticket, as the server does', () => {
  const titles = banners(openingWorld()).map(({ title }) => title)
  titles.forEach((title, i) => assert.match(title, new RegExp(`^#${BANNER_TICKETS[i]} .+: .+`)))
})

test('the scene opens on a board that has somewhere to send to', () => {
  assert.match(openingWorld().boardDetails!.lumen.board.notifyUrl ?? '', /^https:\/\/ntfy\.sh\//)
})
