import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, test } from 'node:test'
import type {
  Activity,
  ApiErrorBody,
  DiffFile,
  LocalCommit,
  LocalPullRequest,
  LocalPullRequestComment,
  LocalPullRequestDetail,
  LocalPullRequestDiff,
  LocalPullRequestFile,
  Ticket,
} from '../shared/domain.ts'
import type { HttpError } from './errors.ts'
import { subscribeWake } from './events.ts'
import { merge } from './local-git.ts'
import { checkLocalConflicts } from './routes/local-pull-requests.ts'
import { addTicket, boardId, call, ticketsIn, useBoard } from './test-app.ts'

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Tester',
  GIT_AUTHOR_EMAIL: 'tester@example.com',
  GIT_COMMITTER_NAME: 'Tester',
  GIT_COMMITTER_EMAIL: 'tester@example.com',
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, env: { ...process.env, ...IDENTITY }, encoding: 'utf8' }).trim()

/** Writes (or with `null` deletes) files in `dir` and commits them on its checked-out branch. */
function commit(dir: string, message: string, files: Record<string, string | null>) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) git(dir, 'rm', '-q', path)
    else {
      mkdirSync(dirname(join(dir, path)), { recursive: true })
      writeFileSync(join(dir, path), content)
      git(dir, 'add', path)
    }
  }
  git(dir, 'commit', '-q', '-m', message)
  return git(dir, 'rev-parse', 'HEAD')
}

const lines = (count: number, change: Record<number, string> = {}) =>
  Array.from({ length: count }, (_, i) => change[i + 1] ?? `line ${i + 1}`).join('\n') + '\n'

describe('local pull requests', () => {
  let root: string
  /** The board's local repository, with `main` checked out. */
  let repo: string
  /** A clone of it, where branches are made and pushed back, as an agent does. */
  let work: string
  let ticket: Ticket
  const pr = (path = '') => `/boards/${boardId}/pull-requests${path}`

  /** Commits on a new branch in `work` and pushes it to the local repository. */
  function pushBranch(branch: string, files: Record<string, string | null>, message = `Change on ${branch}`) {
    git(work, 'checkout', '-q', '-B', branch, 'origin/main')
    const sha = commit(work, message, files)
    git(work, 'push', '-q', 'origin', branch)
    return sha
  }

  const open = (input: Record<string, unknown>, ticketId = ticket.id, actor = 'claude/opus/high') =>
    call<LocalPullRequestDetail & ApiErrorBody>('POST', `/tickets/${ticketId}/local-pull-request`, input, actor)

  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), 'ultrakanban-local-pr-'))
    repo = join(root, 'App')
    mkdirSync(repo)
    git(repo, 'init', '-q', '-b', 'main')
    commit(repo, 'Initial commit', { 'README.md': '# App\n', 'src/main.ts': lines(20), 'old.txt': 'old\n' })
    git(root, 'clone', '-q', repo, 'work')
    work = join(root, 'work')

    const { body } = await call<{ id: string }>('POST', '/boards', {
      name: 'Local',
      columns: ['Todo', 'In progress', 'Review', 'Done'],
      reviewColumn: 'Review',
      doneColumn: 'Done',
      localRepoPath: repo,
    })
    useBoard(body.id)
    ticket = await addTicket({ title: 'Add a feature', column: 'In progress', assignee: 'claude/opus/high' })
  })

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  test('opening one links it to the ticket', async () => {
    pushBranch('feature', { 'src/main.ts': lines(20, { 3: 'changed' }) })
    const { status, body } = await open({ head: 'feature', body: 'What it does' })
    assert.equal(status, 201)
    assert.equal(body.number, 1)
    assert.equal(body.url, `/b/${boardId}/pr/1`)
    assert.deepEqual(
      [body.title, body.body, body.head, body.base, body.state, body.author, body.ticketNumber, body.comments],
      ['Add a feature', 'What it does', 'feature', 'main', 'open', 'claude/opus/high', ticket.number, []],
      "the title is the ticket's and the base the default branch, unless given",
    )

    const { body: linked } = await call<Ticket>('GET', `/tickets/${ticket.id}`)
    assert.deepEqual(
      linked.pullRequest && [linked.pullRequest.url, linked.pullRequest.repo, linked.pullRequest.number],
      [body.url, 'local/App', 1],
    )
    assert.equal(linked.pullRequest?.state, 'open')
    assert.equal(linked.pullRequest?.title, 'Add a feature')
    const { body: activity } = await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)
    assert.ok(activity.some((entry) => entry.type === 'pull_request' && entry.data.event === 'linked'))

    // Submitting it for review needs no pull request link: it has one, and naming it again is fine too.
    const review = await call<Ticket>('POST', `/tickets/${ticket.id}/review`, {
      agent: 'claude/opus/high',
      pullRequest: `http://localhost:4317${body.url}`,
    })
    assert.equal(review.status, 200)
    assert.equal(review.body.pullRequest?.url, body.url)

    // Stacked on it, for another ticket.
    pushBranch('other', { 'other.txt': 'x\n' })
    const stacked = await addTicket({ title: 'Build on it' })
    const second = await open({ head: 'other', base: 'feature', title: 'Stacked' }, stacked.id)
    assert.deepEqual([second.body.number, second.body.base, second.body.title], [2, 'feature', 'Stacked'])

    const { body: list } = await call<LocalPullRequest[]>('GET', pr())
    assert.deepEqual(
      list.map((item) => item.number),
      [2, 1],
    )
    assert.deepEqual((await call<LocalPullRequest[]>('GET', pr('?state=merged'))).body, [])
    assert.equal((await call<LocalPullRequestDetail>('GET', pr('/1'))).body.title, 'Add a feature')
    assert.equal((await call('GET', pr('/3'))).status, 404)
    assert.equal((await call('GET', pr('/x'))).status, 404)
  })

  test('opening one is refused when it has nothing to merge, or its branches are missing', async () => {
    pushBranch('feature', { 'a.txt': 'a\n' })
    const refused = async (input: Record<string, unknown>, status = 400) => {
      const { status: actual, body } = await open(input)
      assert.equal(actual, status, JSON.stringify(input))
      return body.error
    }
    assert.match((await refused({ head: 'missing' })).message, /no branch "missing"/)
    assert.match((await refused({ head: 'feature', base: 'missing' })).message, /no branch "missing"/)
    assert.match((await refused({ head: 'main' })).message, /must differ/)
    git(work, 'push', '-q', 'origin', 'origin/main:refs/heads/empty')
    assert.match((await refused({ head: 'empty' })).message, /no commits/)
    await refused({ head: '-delete' })
    await refused({ head: '../x' })

    assert.equal((await open({ head: 'feature' })).status, 201)
    assert.equal((await refused({ head: 'feature' }, 409)).code, 'pull_request_exists')

    const other = await call<{ id: string }>('POST', '/boards', {
      name: 'GitHub',
      columns: ['Todo'],
      githubRepo: 'acme/app',
    })
    useBoard(other.body.id)
    const elsewhere = await addTicket({ title: 'B' })
    assert.match((await open({ head: 'feature' }, elsewhere.id)).body.error.message, /no local repository/)

    await call('PATCH', `/boards/${other.body.id}`, { localRepoPath: join(root, 'nowhere') })
    assert.match((await open({ head: 'feature' }, elsewhere.id)).body.error.message, /isn't there/)
    await call('PATCH', `/boards/${other.body.id}`, { localRepoPath: root })
    assert.match((await open({ head: 'feature' }, elsewhere.id)).body.error.message, /isn't a git repository/)
  })

  test('a ticket has one open local pull request at a time', async () => {
    pushBranch('feature', { 'a.txt': 'a\n' })
    pushBranch('again', { 'b.txt': 'b\n' })
    await open({ head: 'feature' })
    const { status, body } = await open({ head: 'again' })
    assert.deepEqual([status, body.error.code], [409, 'pull_request_exists'])
    assert.match(body.error.message, /#1 is open for this ticket already, from "feature"/)
    assert.equal((body.error.details as { pullRequest: LocalPullRequest }).pullRequest.number, 1)
    assert.equal((await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.pullRequest?.url, `/b/${boardId}/pr/1`)

    // Once it is closed, another can be opened, and the ticket links that one.
    await call('POST', pr('/1/close'))
    const again = await open({ head: 'again' })
    assert.deepEqual([again.status, again.body.number], [201, 2])
    assert.equal((await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.pullRequest?.url, again.body.url)
  })

  test('the base is the branch HEAD is on when left out, also with a tag named like it', async () => {
    git(repo, 'tag', 'main')
    pushBranch('feature', { 'a.txt': 'a\n' })
    const { status, body } = await open({ head: 'feature' })
    assert.deepEqual([status, body.base], [201, 'main'])
    git(repo, 'checkout', '-q', '--detach')
    pushBranch('other', { 'b.txt': 'b\n' })
    assert.match((await open({ head: 'other' })).body.error.message, /HEAD isn't on a branch/)
  })

  test('a ticket links only a local pull request opened for it', async () => {
    pushBranch('feature', { 'a.txt': 'a\n' })
    const { body } = await open({ head: 'feature' })
    const other = await addTicket({ title: 'Other' })
    const relink = await call<ApiErrorBody>('PATCH', `/tickets/${other.id}`, { pullRequest: body.url })
    assert.equal(relink.status, 400)
    assert.match(relink.body.error.message, /opened for another ticket/)
    const missing = await call<ApiErrorBody>('PATCH', `/tickets/${other.id}`, { pullRequest: `/b/${boardId}/pr/9` })
    assert.match(missing.body.error.message, /no local pull request/)
    const created = await call('POST', `/boards/${boardId}/tickets`, { title: 'New', pullRequest: body.url })
    assert.equal(created.status, 400)

    // Unlinked and linked again, it keeps its state rather than waiting for GitHub.
    await call('PATCH', `/tickets/${ticket.id}`, { pullRequest: null })
    const { body: relinked } = await call<Ticket>('PATCH', `/tickets/${ticket.id}`, { pullRequest: body.url })
    assert.equal(relinked.pullRequest?.state, 'open')
  })

  test('the diff and commits come from git, file by file', async () => {
    git(work, 'checkout', '-q', '-b', 'feature')
    commit(work, 'Change main', { 'src/main.ts': lines(21, { 3: 'three', 21: 'twenty-one' }) })
    git(work, 'mv', 'old.txt', 'renamed.txt')
    commit(work, 'Rename, add and delete\n\nWith a body.', { 'new file.txt': 'new\n', 'README.md': null })
    git(work, 'push', '-q', 'origin', 'feature')
    // Commits on main after it branched off aren't part of it.
    commit(repo, 'Elsewhere', { 'elsewhere.txt': 'x\n' })
    await open({ head: 'feature' })

    const { body: diff } = await call<LocalPullRequestDiff>('GET', pr('/1/diff'))
    assert.equal(diff.headSha, git(repo, 'rev-parse', 'feature'))
    assert.equal(diff.baseSha, git(repo, 'rev-parse', 'main~1'))
    const files = Object.fromEntries(diff.files.map((file) => [file.path, file]))
    assert.deepEqual(
      diff.files.map((file) => [file.path, file.status, file.oldPath, file.additions, file.deletions]).sort(),
      [
        ['README.md', 'deleted', null, 0, 1],
        ['new file.txt', 'added', null, 1, 0],
        ['renamed.txt', 'renamed', 'old.txt', 0, 0],
        ['src/main.ts', 'modified', null, 2, 1],
      ],
    )
    const [first, second] = files['src/main.ts'].hunks
    assert.deepEqual([first.oldStart, first.oldLines, first.newStart, first.newLines], [1, 6, 1, 6])
    assert.deepEqual(first.lines.slice(1, 4), [
      { type: 'context', oldLine: 2, newLine: 2, text: 'line 2' },
      { type: 'delete', oldLine: 3, newLine: null, text: 'line 3' },
      { type: 'add', oldLine: null, newLine: 3, text: 'three' },
    ])
    assert.match(second.header, /^@@ -18,3 \+18,4 @@/)
    assert.deepEqual(second.lines.at(-1), { type: 'add', oldLine: null, newLine: 21, text: 'twenty-one' })
    assert.deepEqual(files['renamed.txt'].hunks, [])

    const { body: commits } = await call<LocalCommit[]>('GET', pr('/1/commits'))
    assert.deepEqual(
      commits.map((c) => [c.subject, c.body, c.author, c.email]),
      [
        ['Change main', '', 'Tester', 'tester@example.com'],
        ['Rename, add and delete', 'With a body.', 'Tester', 'tester@example.com'],
      ],
    )
    assert.equal(commits[1].sha, diff.headSha)
    assert.ok(!Number.isNaN(Date.parse(commits[0].date)))

    // A binary file has no hunks.
    git(work, 'checkout', '-q', '-b', 'binary', 'origin/main')
    writeFileSync(join(work, 'image.bin'), Buffer.from([0, 1, 2, 0, 255]))
    git(work, 'add', 'image.bin')
    git(work, 'commit', '-q', '-m', 'Binary')
    git(work, 'push', '-q', 'origin', 'binary')
    await open({ head: 'binary' }, (await addTicket({ title: 'Add an image' })).id)
    const { body: binary } = await call<LocalPullRequestDiff>('GET', pr('/2/diff'))
    assert.deepEqual(
      binary.files.map((file) => [file.path, file.binary, file.hunks]),
      [['image.bin', true, []]],
    )
  })

  test('the diff gives each file its own hunks, after a file turned into a symlink and with quoted paths', async () => {
    git(work, 'checkout', '-q', '-b', 'feature')
    rmSync(join(work, 'README.md'))
    symlinkSync('target.txt', join(work, 'README.md'))
    git(work, 'add', 'README.md')
    git(work, 'mv', 'src/main.ts', 'src/"main".ts')
    commit(work, 'Symlink', {
      'old.txt': 'new\n',
      'src/"main".ts': lines(20, { 3: 'three' }),
      'tab\there.txt': 'tab\n',
    })
    git(work, 'push', '-q', 'origin', 'feature')
    await open({ head: 'feature' })

    const { body: diff } = await call<LocalPullRequestDiff>('GET', pr('/1/diff'))
    const changes = (file: DiffFile) =>
      file.hunks.flatMap((hunk) => hunk.lines.filter((l) => l.type !== 'context').map((l) => `${l.type} ${l.text}`))
    assert.deepEqual(
      diff.files.map((file) => [file.path, file.status, file.oldPath, file.additions, file.deletions, changes(file)]),
      [
        // Its deletion as a file and its creation as a symlink.
        ['README.md', 'modified', null, 1, 1, ['delete # App', 'add target.txt']],
        ['old.txt', 'modified', null, 1, 1, ['delete old', 'add new']],
        ['src/"main".ts', 'renamed', 'src/main.ts', 1, 1, ['delete line 3', 'add three']],
        ['tab\there.txt', 'added', null, 1, 0, ['add tab']],
      ],
    )
    assert.deepEqual(diff.files[2].hunks[0].lines.slice(2, 4), [
      { type: 'delete', oldLine: 3, newLine: null, text: 'line 3' },
      { type: 'add', oldLine: null, newLine: 3, text: 'three' },
    ])
  })

  const readFile = (path: string, number = 1) =>
    call<LocalPullRequestFile & ApiErrorBody>('GET', pr(`/${number}/file?path=${encodeURIComponent(path)}`))

  test('a changed file is read whole, before and after', async () => {
    const spaced = 'docs/ünïcode notes + 日本.md'
    commit(repo, 'Files to change', { [spaced]: 'vorher\n', 'moved.txt': lines(20) })
    git(work, 'fetch', '-q', 'origin')
    git(work, 'checkout', '-q', '-b', 'feature', 'origin/main')
    git(work, 'mv', 'moved.txt', 'now here.txt')
    commit(work, 'Change them', {
      'src/main.ts': lines(20, { 3: 'three' }),
      'now here.txt': lines(20, { 4: 'four' }),
      'added.txt': ' indented, no newline at the end',
      'empty.txt': '',
      'old.txt': null,
      [spaced]: 'nachher ✓\n',
    })
    git(work, 'push', '-q', 'origin', 'feature')
    const baseSha = git(repo, 'rev-parse', 'main')
    const headSha = git(repo, 'rev-parse', 'feature')
    // The base moves on, also changing a file the pull request changes: its side stays where the head branched off.
    commit(repo, 'Elsewhere', { 'src/main.ts': lines(20, { 15: 'fifteen' }), 'elsewhere.txt': 'x\n' })
    await open({ head: 'feature' })

    const read = async (path: string) => {
      const { status, body } = await readFile(path)
      assert.equal(status, 200, JSON.stringify(body))
      return body
    }
    const file = (path: string, before: string | null, after: string | null, oldPath: string | null = null) => ({
      baseSha,
      headSha,
      path,
      oldPath,
      before,
      after,
    })
    assert.deepEqual(await read('src/main.ts'), file('src/main.ts', lines(20), lines(20, { 3: 'three' })))
    assert.deepEqual(await read('added.txt'), file('added.txt', null, ' indented, no newline at the end'))
    assert.deepEqual(await read('empty.txt'), file('empty.txt', null, ''))
    assert.deepEqual(await read('old.txt'), file('old.txt', 'old\n', null))
    assert.deepEqual(await read('now here.txt'), file('now here.txt', lines(20), lines(20, { 4: 'four' }), 'moved.txt'))
    assert.deepEqual(await read(spaced), file(spaced, 'vorher\n', 'nachher ✓\n'))

    // Only what the pull request changes: not a file it leaves alone, one only the base changed, or a renamed one's old
    // path.
    for (const path of ['README.md', 'elsewhere.txt', 'moved.txt', 'nothing.txt', '../secret', 'src']) {
      const { status, body } = await readFile(path)
      assert.deepEqual([status, body.error.code], [404, 'not_found'], path)
    }
    for (const query of ['', '?path=']) {
      const { status, body } = await call<ApiErrorBody>('GET', pr(`/1/file${query}`))
      assert.deepEqual([status, body.error.code], [400, 'validation_error'], query)
    }
    assert.equal((await readFile('src/main.ts', 2)).status, 404)

    // Once merged, it is read from the commits it had then, without its branch.
    assert.equal((await call('POST', pr('/1/merge'))).status, 200)
    git(repo, 'branch', '-q', '-D', 'feature')
    commit(repo, 'Later', { 'src/main.ts': 'later\n' })
    assert.deepEqual(await read('src/main.ts'), file('src/main.ts', lines(20), lines(20, { 3: 'three' })))
  })

  test('a binary file, a submodule or one over 1 MB is not read', async () => {
    const limit = 1024 * 1024
    commit(repo, 'Files to change', { 'shrunk.txt': 'x'.repeat(limit + 1), 'was-binary.bin': '\0\x01' })
    git(work, 'fetch', '-q', 'origin')
    git(work, 'checkout', '-q', '-b', 'feature', 'origin/main')
    const submodule = git(work, 'rev-parse', 'HEAD')
    git(work, 'update-index', '--add', '--cacheinfo', `160000,${submodule},vendor/lib`)
    commit(work, 'Change them', {
      'image.bin': '\x89PNG\0\0',
      'was-binary.bin': 'text now\n',
      'big.txt': 'x'.repeat(limit + 1),
      'at-the-limit.txt': 'x'.repeat(limit),
      'shrunk.txt': 'small\n',
    })
    git(work, 'push', '-q', 'origin', 'feature')
    await open({ head: 'feature' })

    for (const [path, message] of [
      ['image.bin', /is a binary file/],
      ['was-binary.bin', /is a binary file/],
      ['big.txt', /over 1 MB/],
      ['shrunk.txt', /over 1 MB/],
      ['vendor/lib', /is a submodule/],
    ] as const) {
      const { status, body } = await readFile(path)
      assert.equal(status, 400, path)
      assert.match(body.error.message, message, path)
    }
    assert.equal((await readFile('at-the-limit.txt')).body.after?.length, limit)
  })

  test('comments, general or inline, wake the agent unless it wrote them', async () => {
    pushBranch('feature', { 'a.txt': 'a\n' })
    await open({ head: 'feature' })
    const woken: string[] = []
    const unsubscribe = subscribeWake(({ boardId: id }) => woken.push(id))
    try {
      const comment = (input: Record<string, unknown>, actor = 'reviewer') =>
        call<LocalPullRequestComment & ApiErrorBody>('POST', pr('/1/comments'), input, actor)
      const general = await comment({ body: 'Looks good' })
      assert.equal(general.status, 201)
      assert.deepEqual(
        [general.body.body, general.body.author, general.body.path, general.body.line, general.body.side],
        ['Looks good', 'reviewer', null, null, null],
      )
      assert.deepEqual(woken, [boardId])

      const inline = await comment({ body: 'Rename this', path: 'a.txt', line: 1 }, 'claude/opus/high')
      assert.deepEqual([inline.body.path, inline.body.line, inline.body.side], ['a.txt', 1, 'right'])
      assert.deepEqual(woken, [boardId], "the agent's own comment doesn't wake it")
      const left = await comment({ body: 'Was this needed?', path: 'a.txt', line: 1, side: 'left' })
      assert.equal(left.body.side, 'left')

      for (const input of [
        { body: '' },
        { body: 'x', line: 1 },
        { body: 'x', path: 'a.txt' },
        { body: 'x', side: 'left' },
      ]) {
        assert.equal((await comment(input)).status, 400, JSON.stringify(input))
      }
      assert.equal((await call('POST', `/boards/${boardId}/pull-requests/2/comments`, { body: 'x' })).status, 404)

      // A ticket comment posted on the pull request lands on the local one.
      const onTicket = await call<Activity>(
        'POST',
        `/tickets/${ticket.id}/comments`,
        { body: 'Fixed', pullRequest: true },
        'claude/opus/high',
      )
      assert.equal(onTicket.status, 201)
      const { body: detail } = await call<LocalPullRequestDetail>('GET', pr('/1'))
      assert.deepEqual(
        detail.comments.map((c) => [c.author, c.body]),
        [
          ['reviewer', 'Looks good'],
          ['claude/opus/high', 'Rename this'],
          ['reviewer', 'Was this needed?'],
          ['claude/opus/high', 'Fixed'],
        ],
      )
      assert.equal(detail.commentCount, 4)
      assert.equal(
        (onTicket.body.data as { pullRequestComment?: string }).pullRequestComment,
        `/b/${boardId}/pr/1#comment-${detail.comments[3].id}`,
      )
    } finally {
      unsubscribe()
    }
  })

  test('merging runs git merge --no-ff where the base is checked out and moves the ticket to done', async () => {
    const headSha = pushBranch('feature', { 'src/main.ts': lines(20, { 5: 'five' }) })
    commit(repo, 'Meanwhile on main', { 'other.txt': 'other\n' })
    const baseSha = git(repo, 'rev-parse', 'main')
    await open({ head: 'feature' })
    await call('POST', `/tickets/${ticket.id}/review`, { agent: 'claude/opus/high' })

    const { status, body } = await call<LocalPullRequestDetail>('POST', pr('/1/merge'), undefined, 'reviewer')
    assert.equal(status, 200)
    assert.deepEqual([body.state, body.closedBy, body.headSha, body.baseSha], ['merged', 'reviewer', headSha, baseSha])
    assert.equal(body.mergeSha, git(repo, 'rev-parse', 'main'))
    assert.equal(git(repo, 'rev-parse', 'main^1'), baseSha)
    assert.equal(git(repo, 'rev-parse', 'main^2'), headSha)
    assert.equal(git(repo, 'log', '-1', '--format=%s', 'main'), 'Merge pull request #1 from feature')
    assert.equal(readFileSync(join(repo, 'src/main.ts'), 'utf8'), lines(20, { 5: 'five' }), 'the worktree follows')
    assert.equal(git(repo, 'status', '--porcelain'), '')

    const { body: merged } = await call<Ticket>('GET', `/tickets/${ticket.id}`)
    assert.equal(merged.pullRequest?.state, 'merged')
    const { body: columns } = await call<{ columns: { id: string; name: string }[] }>('GET', `/boards/${boardId}`)
    assert.equal(columns.columns.find((column) => column.id === merged.columnId)?.name, 'Done')
    const { body: activity } = await call<Activity[]>('GET', `/tickets/${ticket.id}/activity`)
    const event = activity.find((entry) => entry.type === 'pull_request' && entry.data.event === 'merged')
    assert.equal(event?.actor, 'reviewer')

    // Its diff and commits stay readable after its branch is gone and the base moves on.
    git(repo, 'branch', '-q', '-D', 'feature')
    commit(repo, 'Later', { 'later.txt': 'later\n' })
    const { body: diff } = await call<LocalPullRequestDiff>('GET', pr('/1/diff'))
    assert.deepEqual(
      diff.files.map((file) => file.path),
      ['src/main.ts'],
    )
    assert.equal((await call<LocalCommit[]>('GET', pr('/1/commits'))).body.length, 1)

    const again = await call<ApiErrorBody>('POST', pr('/1/merge'))
    assert.deepEqual([again.status, again.body.error.code], [409, 'pull_request_not_open'])
  })

  test('merging refuses conflicts, changing nothing', async () => {
    pushBranch('feature', { 'src/main.ts': lines(20, { 5: 'theirs' }) })
    commit(repo, 'Conflicting', { 'src/main.ts': lines(20, { 5: 'ours' }) })
    const before = git(repo, 'rev-parse', 'main')
    await open({ head: 'feature' })

    const { status, body } = await call<ApiErrorBody>('POST', pr('/1/merge'))
    assert.deepEqual(
      [status, body.error.code, body.error.details],
      [409, 'merge_conflicts', { files: ['src/main.ts'] }],
    )
    assert.match(body.error.message, /conflict in src\/main\.ts/)
    assert.equal(git(repo, 'rev-parse', 'main'), before)
    assert.equal(git(repo, 'status', '--porcelain'), '')
    assert.equal((await call<LocalPullRequestDetail>('GET', pr('/1'))).body.state, 'open')
    assert.equal((await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.pullRequest?.conflicts, true)
  })

  test('conflicts with the base show on the pull request, its diff and its ticket until a rebase resolves them', async () => {
    const headSha = pushBranch('feature', { 'src/main.ts': lines(20, { 5: 'theirs' }), 'a.txt': 'a\n' })
    const { body: opened } = await open({ head: 'feature' })
    const baseSha = git(repo, 'rev-parse', 'main')
    assert.deepEqual(opened.mergeability, { baseSha, headSha, conflicts: [] })

    // The base moves on: the next check finds the conflict, and records it on the ticket.
    const conflicting = commit(repo, 'Conflicting', { 'src/main.ts': lines(20, { 5: 'ours' }) })
    assert.equal((await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.pullRequest?.conflicts, false)
    await checkLocalConflicts()
    assert.equal((await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.pullRequest?.conflicts, true)
    const { body: detail } = await call<LocalPullRequestDetail>('GET', pr('/1'))
    assert.deepEqual(detail.mergeability, { baseSha: conflicting, headSha, conflicts: ['src/main.ts'] })
    const { body: diff } = await call<LocalPullRequestDiff>('GET', pr('/1/diff'))
    assert.deepEqual(diff.conflicts, ['src/main.ts'])
    assert.deepEqual(
      diff.files.map((file) => file.path),
      ['a.txt', 'src/main.ts'],
    )

    // Its agent rebases the branch onto the base, resolving the conflict, and force-pushes it.
    git(work, 'fetch', '-q', 'origin')
    git(work, 'checkout', '-q', '-B', 'feature', 'origin/main')
    const rebased = commit(work, 'Change on feature', { 'src/main.ts': lines(20, { 5: 'both' }), 'a.txt': 'a\n' })
    git(work, 'push', '-q', '--force', 'origin', 'feature')
    const { body: resolved } = await call<LocalPullRequestDetail>('GET', pr('/1'))
    assert.deepEqual(resolved.mergeability, { baseSha: conflicting, headSha: rebased, conflicts: [] })
    assert.equal((await call<Ticket>('GET', `/tickets/${ticket.id}`)).body.pullRequest?.conflicts, false)
    assert.equal((await call<LocalPullRequestDetail>('POST', pr('/1/merge'))).status, 200)
    assert.equal((await call<LocalPullRequestDetail>('GET', pr('/1'))).body.mergeability, null)
  })

  test('merging without a worktree on the base: a bare repository, or the base not checked out', async () => {
    const bare = join(root, 'bare.git')
    git(root, 'clone', '-q', '--bare', repo, bare)
    await call('PATCH', `/boards/${boardId}`, { localRepoPath: bare })
    git(work, 'remote', 'set-url', 'origin', bare)
    git(work, 'fetch', '-q', 'origin')
    const headSha = pushBranch('feature', { 'a.txt': 'a\n' })
    const baseSha = git(bare, 'rev-parse', 'main')
    await open({ head: 'feature' })

    // Merged from the ticket in review, as a card's merge button does.
    await call('POST', `/tickets/${ticket.id}/move`, { column: 'Review' })
    const { status, body } = await call<Ticket>('POST', `/tickets/${ticket.id}/merge`, {})
    assert.equal(status, 200)
    assert.equal(body.pullRequest?.state, 'merged')
    assert.deepEqual([git(bare, 'rev-parse', 'main^1'), git(bare, 'rev-parse', 'main^2')], [baseSha, headSha])
    const { body: merged } = await call<LocalPullRequestDetail>('GET', pr('/1'))
    assert.equal(merged.mergeSha, git(bare, 'rev-parse', 'main'))

    // Into a branch nobody has checked out, in a repository with a worktree.
    git(repo, 'branch', '-q', 'release')
    pushBranch('fix', { 'b.txt': 'b\n' })
    await call('PATCH', `/boards/${boardId}`, { localRepoPath: repo })
    git(work, 'remote', 'set-url', 'origin', repo)
    git(work, 'fetch', '-q', 'origin')
    git(work, 'push', '-q', 'origin', 'fix')
    const fix = await addTicket({ title: 'Fix' })
    await open({ head: 'fix', base: 'release' }, fix.id)
    assert.equal((await call('POST', pr('/2/merge'))).status, 200)
    assert.equal(git(repo, 'rev-parse', 'release^2'), git(repo, 'rev-parse', 'fix'))
    assert.equal(git(repo, 'show', 'release:b.txt'), 'b')
  })

  test('merging into a branch checked out in a worktree that is gone is refused, changing nothing', async () => {
    git(repo, 'branch', '-q', 'release')
    const gone = join(root, 'gone')
    git(repo, 'worktree', 'add', '-q', gone, 'release')
    rmSync(gone, { recursive: true })
    pushBranch('feature', { 'a.txt': 'a\n' })
    await open({ head: 'feature', base: 'release' })
    const before = git(repo, 'rev-parse', 'release')

    const { status, body } = await call<ApiErrorBody>('POST', pr('/1/merge'))
    assert.deepEqual([status, body.error.code], [409, 'merge_failed'])
    assert.match(body.error.message, /gone, where "release" is checked out, isn't there.*git worktree prune/)
    // From its ticket: only in the review column, and refused there with the same error.
    const early = await call<ApiErrorBody>('POST', `/tickets/${ticket.id}/merge`, {})
    assert.match(early.body.error.message, /review column/)
    assert.equal(early.status, 400)
    await call('POST', `/tickets/${ticket.id}/move`, { column: 'Review' })
    const fromTicket = await call<ApiErrorBody>('POST', `/tickets/${ticket.id}/merge`, {})
    assert.deepEqual([fromTicket.status, fromTicket.body.error.code], [409, 'merge_failed'])
    // Git that can't run there at all, as when it is a file now, fails the same way.
    writeFileSync(gone, '')
    const file = await call<ApiErrorBody>('POST', pr('/1/merge'))
    assert.deepEqual([file.status, file.body.error.code], [409, 'merge_failed'])
    assert.equal(git(repo, 'rev-parse', 'release'), before)
    assert.equal((await call<LocalPullRequestDetail>('GET', pr('/1'))).body.state, 'open')

    // Once git forgets the worktree, the merge is made without one.
    rmSync(gone)
    git(repo, 'worktree', 'prune')
    assert.equal((await call('POST', pr('/1/merge'))).status, 200)
    assert.equal(git(repo, 'rev-parse', 'release^1'), before)
  })

  test('merging the commit that was checked is refused once its branch has moved on', async () => {
    const checked = pushBranch('feature', { 'a.txt': 'a\n' })
    commit(work, 'Later', { 'a.txt': 'b\n' })
    git(work, 'push', '-q', 'origin', 'feature')
    const before = git(repo, 'rev-parse', 'main')
    await assert.rejects(
      merge(repo, { base: 'main', head: 'feature', message: 'Merge', headSha: checked }),
      (error: HttpError) => error.code === 'head_moved',
    )
    assert.equal(git(repo, 'rev-parse', 'main'), before)
    const moved = await merge(repo, {
      base: 'main',
      head: 'feature',
      message: 'Merge',
      headSha: git(repo, 'rev-parse', 'feature'),
    })
    assert.equal(moved.headSha, git(repo, 'rev-parse', 'feature'))
  })

  test('closing keeps it unmerged, and the ticket where it is', async () => {
    const headSha = pushBranch('feature', { 'a.txt': 'a\n' })
    await open({ head: 'feature' })
    const { status, body } = await call<LocalPullRequestDetail>('POST', pr('/1/close'), undefined, 'reviewer')
    assert.equal(status, 200)
    assert.deepEqual([body.state, body.closedBy, body.headSha, body.mergeSha], ['closed', 'reviewer', headSha, null])
    const { body: closed } = await call<Ticket>('GET', `/tickets/${ticket.id}`)
    assert.equal(closed.pullRequest?.state, 'closed')
    assert.equal(closed.columnId, ticket.columnId)
    assert.equal(git(repo, 'ls-tree', '--name-only', 'main', 'a.txt'), '')
    assert.equal((await call('POST', pr('/1/merge'))).status, 409)
    assert.equal((await call('POST', pr('/1/close'))).status, 409)
    assert.deepEqual(
      (await call<LocalPullRequest[]>('GET', pr('?state=closed'))).body.map((item) => item.number),
      [1],
    )

    // A new one can be opened for the same branch once it is closed.
    assert.equal((await open({ head: 'feature' })).status, 201)
  })

  test('closing while a merge is under way waits for it, then finds it merged', async () => {
    const headSha = pushBranch('feature', { 'a.txt': 'a\n' })
    await open({ head: 'feature' })
    const [merge, close] = await Promise.all([
      call<LocalPullRequestDetail>('POST', pr('/1/merge')),
      call<ApiErrorBody>('POST', pr('/1/close')),
    ])
    assert.deepEqual([merge.status, merge.body.state], [200, 'merged'])
    assert.deepEqual([close.status, close.body.error.code], [409, 'pull_request_not_open'])
    assert.equal(git(repo, 'rev-parse', 'main^2'), headSha)
    assert.equal((await call<LocalPullRequestDetail>('GET', pr('/1'))).body.state, 'merged')
    assert.deepEqual(
      (await ticketsIn('Done')).map((done) => [done.id, done.pullRequest?.state]),
      [[ticket.id, 'merged']],
    )
  })

  test('a repository in the home directory, without a git identity of its own', async () => {
    const home = process.env.HOME
    process.env.HOME = root
    try {
      await call('PATCH', `/boards/${boardId}`, { localRepoPath: `~/${basename(repo)}` })
      const headSha = pushBranch('feature', { 'a.txt': 'a\n' })
      git(repo, 'checkout', '-q', '--detach')
      await open({ head: 'feature', base: 'main' })
      assert.equal((await call('POST', pr('/1/merge'))).status, 200)
      assert.equal(git(repo, 'rev-parse', 'main^2'), headSha)
      assert.equal(
        execFileSync('git', ['log', '-1', '--format=%an', 'main'], { cwd: repo, encoding: 'utf8' }).trim(),
        'ultrakanban',
      )
    } finally {
      process.env.HOME = home
    }
  })

  test('~/ is ULTRAKANBAN_HOME when it is set: the host home directory a board in Docker sees', async () => {
    process.env.ULTRAKANBAN_HOME = root
    try {
      await call('PATCH', `/boards/${boardId}`, { localRepoPath: `~/${basename(repo)}` })
      pushBranch('feature', { 'a.txt': 'a\n' })
      assert.equal((await open({ head: 'feature' })).status, 201)
    } finally {
      delete process.env.ULTRAKANBAN_HOME
    }
  })
})
