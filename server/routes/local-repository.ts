import { Hono } from 'hono'
import { localRepositorySchema } from '../../shared/schemas.ts'
import { readJson } from '../http.ts'
import { checkLocalRepository, createLocalRepository } from '../local-git.ts'

/**
 * A local repository path for a board (`BoardSummary.localRepoPath`), from its settings: what is there (see
 * `LocalRepositoryCheck`), and creating a repository there when there is none.
 */
export const localRepositoryRoutes = new Hono()
  .get('/local-repository', async (c) => {
    const { path } = localRepositorySchema.parse({ path: c.req.query('path') })
    return c.json(await checkLocalRepository(path))
  })
  .post('/local-repository', async (c) => {
    const { path } = await readJson(c, localRepositorySchema)
    const { created, check } = await createLocalRepository(path)
    return c.json(check, created ? 201 : 200)
  })
