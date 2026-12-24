import type { AgentServices, BoardDetail, SetupStatus } from '@shared/domain'
import { agentServices, setupStatus } from '../mock/builders.ts'
import { PERSON } from './ids.ts'

/** The setup before anything is set up, and once it all is: GitHub and the agents' logins. */
export function storySetup(state: 'fresh' | 'ready', at: string): SetupStatus {
  if (state === 'fresh') {
    return setupStatus({
      github: { auth: null, login: null, error: null },
      agents: {
        seenAt: null,
        runsIn: null,
        githubLogin: null,
        claudeAccount: null,
        gitIdentity: null,
        apiKey: false,
        apiKeySource: null,
        apiKeyChange: null,
        login: null,
      },
      serverTime: at,
    })
  }
  return setupStatus({
    github: { auth: 'gh', login: 'maya-lumen', error: null },
    agents: {
      seenAt: new Date(Date.parse(at) - 17_000).toISOString(), // the loop checks in every half minute or so
      runsIn: 'machine',
      githubLogin: 'maya-lumen',
      claudeAccount: 'maya@lumen.test',
      gitIdentity: `${PERSON} <maya@lumen.test>`,
      apiKey: false,
      apiKeySource: null,
      apiKeyChange: null,
      login: null,
    },
    serverTime: at,
  })
}

/** The agents' services: the loops of the boards whose agent is on, running; none before the setup. */
export function storyAgentServices(
  details: BoardDetail[],
  at: string,
  state: 'fresh' | 'ready' = 'ready',
): AgentServices {
  const boards = state === 'ready' ? details.filter(({ board }) => board.agentEnabled).map(({ board }) => board.id) : []
  return agentServices({
    wanted: boards,
    running: boards,
    reportedAt: state === 'ready' ? at : null,
    serverTime: at,
    changedAt: null,
  })
}
