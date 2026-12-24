import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { MIGRATIONS } from './db.ts'

/**
 * The migrations on main when this was last updated: a database on main is at `count` (its user_version), and
 * `migrate()` only runs the ones after it, so these must never change or move. Update both when main has more.
 */
const MAIN = { count: 62, sha256: '4092dedbb511c6787550a3674862444700f85f4f91ed94eeda333a528c165a18' }

const hash = (migrations: string[]) => createHash('sha256').update(migrations.join('\0')).digest('hex')

test("keeps main's migrations first and unchanged, so a database on main migrates", () => {
  assert.equal(hash(MIGRATIONS.slice(0, MAIN.count)), MAIN.sha256, "add new migrations after main's, at the end")
})
