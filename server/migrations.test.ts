import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { describe, test } from 'node:test'
import { MIGRATIONS } from './db.ts'

describe('migrations', () => {
  test('keep token usage, and its split by model, when token_usage is rebuilt to outlive its tickets', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys = ON')
    const setNull = MIGRATIONS.findIndex((sql) => sql.includes('token_usage_models_kept'))
    assert.ok(setNull > 0)
    for (const sql of MIGRATIONS.slice(0, setNull)) db.exec(sql)

    const at = new Date().toISOString()
    db.exec(`
      INSERT INTO boards (id, name, created_at, updated_at) VALUES ('b', 'Board', '${at}', '${at}');
      INSERT INTO columns (id, board_id, name, color, position) VALUES ('c', 'b', 'Todo', 'gray', 0);
      INSERT INTO tickets (id, board_id, column_id, number, title, position, created_at, updated_at)
        VALUES ('t', 'b', 'c', 1, 'Ticket', 0, '${at}', '${at}');
      INSERT INTO token_usage (id, board_id, ticket_id, agent, input_tokens, output_tokens, cache_read_tokens,
          cache_write_tokens, cost_usd, created_at, routing_source)
        VALUES (7, 'b', 't', 'claude/opus/high', 1, 2, 3, 4, 0.5, '${at}', 'history');
      INSERT INTO token_usage_models (usage_id, model, input_tokens, output_tokens, cache_read_tokens,
          cache_write_tokens, cost_usd)
        VALUES (7, 'opus', 1, 2, 3, 4, 0.5);
    `)
    for (const sql of MIGRATIONS.slice(setNull)) db.exec(sql)

    const run = () =>
      db
        .prepare('SELECT id, ticket_id, cost_usd, routing_source FROM token_usage')
        .all()
        .map((row) => ({ ...row }))
    assert.deepEqual(run(), [{ id: 7, ticket_id: 't', cost_usd: 0.5, routing_source: 'history' }])
    assert.deepEqual(
      db
        .prepare('SELECT usage_id, model FROM token_usage_models')
        .all()
        .map((row) => ({ ...row })),
      [{ usage_id: 7, model: 'opus' }],
    )

    // Deleting the ticket keeps its run, with no ticket; deleting the board removes it.
    db.exec("DELETE FROM tickets WHERE id = 't'")
    assert.deepEqual(run(), [{ id: 7, ticket_id: null, cost_usd: 0.5, routing_source: 'history' }])
    assert.equal(db.prepare('SELECT count(*) AS n FROM token_usage_models').get()?.n, 1)
    db.exec("DELETE FROM boards WHERE id = 'b'")
    assert.deepEqual(run(), [])
    assert.equal(db.prepare('SELECT count(*) AS n FROM token_usage_models').get()?.n, 0)
  })

  test('remove Jev’s settings, requests and columns, and keep the boards, tickets and runs it routed', () => {
    const db = new DatabaseSync(':memory:')
    db.exec('PRAGMA foreign_keys = ON')
    const remove = MIGRATIONS.findIndex((sql) => sql.includes('DROP COLUMN jev_enabled'))
    assert.ok(remove > 0)
    for (const sql of MIGRATIONS.slice(0, remove)) db.exec(sql)

    const at = new Date().toISOString()
    db.exec(`
      UPDATE setup SET typesafe_api_key = 'ts_key';
      INSERT INTO boards (id, name, created_at, updated_at, jev_enabled, jev_models, jev_threshold, jev_only_lower,
          jev_combine, jev_mode)
        VALUES ('b', 'Board', '${at}', '${at}', 1, '["haiku"]', 0.8, 1, 'higher', 'on');
      INSERT INTO columns (id, board_id, name, color, position) VALUES ('c', 'b', 'Todo', 'gray', 0);
      INSERT INTO tickets (id, board_id, column_id, number, title, position, created_at, updated_at)
        VALUES ('t', 'b', 'c', 1, 'By Jev', 0, '${at}', '${at}'), ('u', 'b', 'c', 2, 'By default', 1, '${at}', '${at}');
      INSERT INTO ticket_routes (ticket_id, source, model, effort, confidence, default_model, default_effort,
          jev_model, jev_effort, jev_confidence, content_key, created_at)
        VALUES ('t', 'jev', 'haiku', 'low', 0.9, 'opus', 'medium', 'haiku', 'low', 0.9, 'key', '${at}'),
          ('u', 'default', 'opus', 'medium', NULL, 'opus', 'medium', 'haiku', 'low', 0.5, 'key', '${at}');
      INSERT INTO token_usage (id, board_id, ticket_id, agent, input_tokens, output_tokens, cache_read_tokens,
          cache_write_tokens, cost_usd, created_at, routing_source, routing_confidence, jev_model, jev_effort,
          jev_confidence)
        VALUES (1, 'b', 't', 'jev', 1200, 0, 0, 0, 0.00005, '${at}', NULL, NULL, NULL, NULL, NULL),
          (2, 'b', 't', 'claude/haiku/low', 1, 2, 3, 4, 0.5, '${at}', 'jev', 0.9, 'haiku', 'low', 0.9),
          (3, 'b', 'u', 'claude/opus/medium', 1, 2, 3, 4, 0.5, '${at}', 'default', NULL, 'haiku', 'low', 0.5);
      INSERT INTO token_usage_models (usage_id, model, input_tokens, output_tokens, cache_read_tokens,
          cache_write_tokens, cost_usd)
        VALUES (1, 'jev-1', 1200, 0, 0, 0, 0.00005), (2, 'haiku', 1, 2, 3, 4, 0.5);
    `)
    for (const sql of MIGRATIONS.slice(remove)) db.exec(sql)

    const rows = (query: string) =>
      db
        .prepare(query)
        .all()
        .map((row) => Object.values(row))
    assert.deepEqual(rows('SELECT id, name FROM boards'), [['b', 'Board']])
    assert.deepEqual(rows('SELECT id, title FROM tickets ORDER BY id'), [
      ['t', 'By Jev'],
      ['u', 'By default'],
    ])
    assert.deepEqual(rows('SELECT ticket_id, source, model FROM ticket_routes'), [['u', 'default', 'opus']])
    assert.deepEqual(rows('SELECT id, agent, cost_usd, routing_source FROM token_usage ORDER BY id'), [
      [2, 'claude/haiku/low', 0.5, null],
      [3, 'claude/opus/medium', 0.5, 'default'],
    ])
    assert.deepEqual(rows('SELECT usage_id, model FROM token_usage_models'), [[2, 'haiku']])
    assert.deepEqual(
      rows(`SELECT m.name, c.name AS column_name FROM sqlite_master m, pragma_table_info(m.name) c
            WHERE m.type = 'table' AND (c.name LIKE '%jev%' OR c.name LIKE '%typesafe%')`),
      [],
    )
  })
})
