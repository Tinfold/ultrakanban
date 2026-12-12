import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, beforeEach, describe, test } from 'node:test'
import type { ApiErrorBody, BoardSummary, LocalRepositoryCheck } from '../shared/domain.ts'
import { call } from './test-app.ts'

const root = mkdtempSync(join(tmpdir(), 'ultrakanban-local-repo-'))
// Git configured only by these tests: no identity and no default branch, as on a fresh machine.
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.GIT_CONFIG_GLOBAL = join(root, 'gitconfig')
writeFileSync(process.env.GIT_CONFIG_GLOBAL, '')
after(() => rmSync(root, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'Tester', GIT_AUTHOR_EMAIL: 'tester@example.com' },
  }).trim()
const commitAll = (cwd: string, message: string) =>
  git(
    cwd,
    '-c',
    'user.name=Tester',
    '-c',
    'user.email=tester@example.com',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    message,
  )
const commits = (repo: string) => Number(git(repo, 'rev-list', '--count', '--all'))

const check = (path: string) =>
  call<LocalRepositoryCheck & ApiErrorBody>('GET', `/local-repository?path=${encodeURIComponent(path)}`)
const create = (path: string) => call<LocalRepositoryCheck & ApiErrorBody>('POST', '/local-repository', { path })

/** What the agent does with the repository: a clone, and a worktree of it, which needs a commit checked out. */
function clonable(repo: string) {
  const clone = join(dir, 'clone')
  execFileSync('git', ['clone', '-q', repo, clone])
  execFileSync('git', ['-C', clone, 'worktree', 'add', '-q', '--detach', join(dir, 'worktree')])
  return true
}

let dir: string

describe('local repository paths', () => {
  beforeEach(() => {
    dir = mkdtempSync(join(root, 'case-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  test('a missing path can be created: a repository with an empty first commit on main', async () => {
    const path = join(dir, 'Games', 'Engine')
    const { status, body } = await check(path)
    assert.equal(status, 200)
    assert.deepEqual(
      [body.state, body.creatable, body.resolvedPath, body.branch],
      ['missing', true, path, null],
      'nothing is made by checking',
    )
    assert.match(body.problem ?? '', /no git repository/)
    assert.equal(existsSync(path), false)

    const created = await create(path)
    assert.equal(created.status, 201)
    assert.deepEqual([created.body.state, created.body.branch, created.body.problem], ['ready', 'main', null])
    assert.equal(commits(path), 1)
    assert.equal(git(path, 'ls-tree', 'HEAD'), '', 'the first commit is empty')
    assert.equal(git(path, 'log', '-1', '--format=%an <%ae>'), 'ultrakanban <ultrakanban@localhost>')
    assert.ok(clonable(path))

    const again = await create(path)
    assert.equal(again.status, 200, 'creating it again leaves it as it is')
    assert.equal(commits(path), 1)
  })

  test('~/ is the home directory', async () => {
    process.env.ULTRAKANBAN_HOME = dir
    try {
      const { body } = await check('~/Engine')
      assert.deepEqual([body.path, body.resolvedPath], ['~/Engine', join(dir, 'Engine')])
      assert.equal((await create('~/Engine')).status, 201)
      assert.equal(commits(join(dir, 'Engine')), 1)
    } finally {
      delete process.env.ULTRAKANBAN_HOME
    }
  })

  test('an empty folder can be created; one with files is left alone', async () => {
    const empty = join(dir, 'empty')
    mkdirSync(empty)
    assert.deepEqual([(await check(empty)).body.state, (await check(empty)).body.creatable], ['not_repository', true])
    assert.equal((await create(empty)).body.state, 'ready')

    const files = join(dir, 'files')
    mkdirSync(files)
    writeFileSync(join(files, 'notes.txt'), 'notes\n')
    const { body } = await check(files)
    assert.deepEqual([body.state, body.creatable], ['not_repository', false])
    assert.match(body.problem ?? '', /git init/)
    const refused = await create(files)
    assert.equal(refused.status, 409)
    assert.equal(refused.body.error.code, 'not_creatable')
    assert.equal(existsSync(join(files, '.git')), false)
  })

  test('a repository without commits shows as usable, and gets an empty first commit when the board saves it', async () => {
    const repo = join(dir, 'Vengine')
    git(dir, 'init', '-q', '-b', 'main', repo)
    writeFileSync(join(repo, 'staged.txt'), 'a\n')
    git(repo, 'add', 'staged.txt')
    writeFileSync(join(repo, 'untracked.txt'), 'b\n')
    const { body } = await check(repo)
    assert.deepEqual([body.state, body.branch, body.problem], ['empty', 'main', null])
    assert.equal(commits(repo), 0, 'checking changes nothing')

    const { body: board } = await call<BoardSummary>('POST', '/boards', { name: 'Engine' })
    const saved = await call<BoardSummary>('PATCH', `/boards/${board.id}`, { localRepoPath: repo })
    assert.equal(saved.status, 200)
    assert.equal(commits(repo), 1)
    assert.equal(git(repo, 'ls-tree', 'HEAD'), '')
    assert.equal(git(repo, 'status', '--porcelain'), 'A  staged.txt\n?? untracked.txt', 'staged and other files stay')
    assert.equal((await check(repo)).body.state, 'ready')
    assert.ok(clonable(repo))

    const other = join(dir, 'Other')
    git(dir, 'init', '-q', other)
    await call('POST', '/boards', { name: 'Other', localRepoPath: other })
    assert.equal(commits(other), 1, 'as does creating a board with it')
  })

  test('saving a board leaves alone a repository with commits, and a path with none', async () => {
    const repo = join(dir, 'App')
    git(dir, 'init', '-q', '-b', 'trunk', repo)
    commitAll(repo, 'first')
    const head = git(repo, 'rev-parse', 'HEAD')
    assert.deepEqual([(await check(repo)).body.state, (await check(repo)).body.branch], ['ready', 'trunk'])

    const { body: board } = await call<BoardSummary>('POST', '/boards', { name: 'App', localRepoPath: repo })
    assert.equal(git(repo, 'rev-parse', 'HEAD'), head)

    const missing = join(dir, 'missing')
    const saved = await call<BoardSummary>('PATCH', `/boards/${board.id}`, { localRepoPath: missing })
    assert.equal(saved.status, 200, 'a missing path is the settings to point out, not a reason to refuse it')
    assert.equal(saved.body.localRepoPath, missing)
    assert.equal(existsSync(missing), false)
  })

  test('a folder in another repository is not one of its own', async () => {
    const outer = join(dir, 'outer')
    git(dir, 'init', '-q', outer)
    const inner = join(outer, 'inner')
    mkdirSync(inner)
    const { body } = await check(inner)
    assert.deepEqual([body.state, body.creatable], ['not_repository', true])
    assert.match(body.problem ?? '', /a folder in the git repository/)

    writeFileSync(join(inner, 'a.txt'), 'a\n')
    assert.equal((await check(inner)).body.creatable, false)
    await call('POST', '/boards', { name: 'Inner', localRepoPath: inner })
    assert.equal(commits(outer), 0, 'no commit is made in the other repository')
  })

  test('a new branch without commits while others have some is left for people', async () => {
    const repo = join(dir, 'App')
    git(dir, 'init', '-q', '-b', 'main', repo)
    commitAll(repo, 'first')
    git(repo, 'checkout', '-q', '--orphan', 'fresh')
    const { body } = await check(repo)
    assert.deepEqual([body.state, body.branch, body.creatable], ['unusable', 'fresh', false])
    assert.match(body.problem ?? '', /no commits yet/)
    assert.equal((await create(repo)).status, 409)
    await call('POST', '/boards', { name: 'App', localRepoPath: repo })
    assert.equal(git(repo, 'for-each-ref', 'refs/heads/fresh'), '', 'no commit is made on it')
  })

  test('the path must be absolute or start with ~/', async () => {
    assert.equal((await check('Projects/Engine')).status, 400)
    assert.equal((await create('Projects/Engine')).status, 400)
  })
})
