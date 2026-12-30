import type { SetupStatus } from '@shared/domain'

/** Whether the board has no working GitHub token, or the agents are missing a login. */
export function missingLogin(setup: SetupStatus | undefined): boolean {
  if (!setup) return false
  const { github, agents } = setup
  return !github.login || (!!agents.seenAt && (!agents.githubLogin || !agents.claudeAccount))
}
