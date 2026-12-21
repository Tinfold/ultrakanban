import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BoardDetail, Column } from '../shared/domain.ts'
import { boardId, call } from './test-app.ts'

const names = async () =>
  (await call<BoardDetail>('GET', `/boards/${boardId}`)).body.columns.map((column) => column.name)

test('adds, changes, moves and deletes columns', async () => {
  const before = await names()
  const { body: column } = await call<Column>('POST', `/boards/${boardId}/columns`, { name: 'Later', position: 0 })
  assert.deepEqual(await names(), ['Later', ...before])
  const changed = await call<Column>('PATCH', `/columns/${column.id}`, { name: 'Someday', wipLimit: 2 })
  assert.equal(changed.body.name, 'Someday')
  assert.equal(changed.body.wipLimit, 2)
  await call('POST', `/columns/${column.id}/move`, { position: 1 })
  assert.deepEqual(await names(), [before[0], 'Someday', ...before.slice(1)])
  await call('DELETE', `/columns/${column.id}`)
  assert.deepEqual(await names(), before)
})
