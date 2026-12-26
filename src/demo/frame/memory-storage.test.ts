import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MemoryStorage } from './memory-storage'

test('MemoryStorage works like a Storage', () => {
  const storage = new MemoryStorage({ theme: 'dark' })
  assert.equal(storage.getItem('theme'), '"dark"')
  assert.equal(storage.getItem('other'), null)

  storage.setItem('other', '1')
  assert.deepEqual([storage.length, storage.key(0), storage.key(1), storage.key(2)], [2, 'theme', 'other', null])
  storage.removeItem('theme')
  assert.equal(storage.getItem('theme'), null)
  storage.clear()
  assert.equal(storage.length, 0)
})

test('a storage of its own is not seen by another', () => {
  const [one, two] = [new MemoryStorage(), new MemoryStorage()]
  one.setItem('theme', 'light')
  assert.equal(two.getItem('theme'), null)
})
