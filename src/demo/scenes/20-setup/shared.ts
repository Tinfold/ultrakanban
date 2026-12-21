import type { SetupStatus } from '@shared/domain'
import { SITE } from '../../config'
import type { Target } from '../../frame/targets'
import type { DemoWorld } from '../../mock/world'
import { space } from '../../stage/tokens'
import { storyAgentServices, storySetup } from '../../story/setup'
import { storyWorld } from '../../story/world'

/*
 * What both cuts share: the three commands of the README's Install section, the Setup page's story (a fresh install
 * that sets itself up in four changes of the world) and the page's targets.
 */

/**
 * The README's Install section. The clone address is the product's own, built from `SITE`: no address is written here.
 * The README's third command has a comment (`# leave out --agents for the board alone`) that a terminal doesn't need.
 */
export const CLONE_URL = `https://${SITE}/ultrakanban.git`

export const COMMANDS = [`git clone ${CLONE_URL}`, 'cd ultrakanban', 'scripts/setup.sh --agents'] as const

/** The Setup page, where `scripts/setup.sh` opens the browser. */
export const ROUTE = '/setup'

export const targets = {
  /** The page's steps, from the top: GitHub, TypeSafe, the agents, their GitHub login, their Claude login, … */
  github: 'main section:nth-of-type(1)',
  agents: 'main section:nth-of-type(3)',
  githubLogin: 'main section:nth-of-type(4)',
  claude: 'main section:nth-of-type(5)',
  /** The header's agents switch, once the supervisor has reported. */
  agentsSwitch: { role: 'button', name: 'Stop the agents' },
  /** The same switch in any state ("Start the agents", "Stop or restart the agents", "Stop the agents"). */
  agentsSwitchAnyState: { role: 'button', name: 'the agents' },
} as const satisfies Record<string, Target>

/** The stage px at the bottom of the safe area that the camera leaves to the captions and the scene's scrim. */
export const CAMERA_ROOM = { long: space(31), short: space(36) } as const

/** The story at `planned`, as a fresh install: the page's steps are open, and no agent has reported yet. */
export function openingWorld(): DemoWorld {
  const world = storyWorld('planned')
  const at = world.setup!.serverTime
  return {
    ...world,
    setup: storySetup('fresh', at),
    agentServices: storyAgentServices(Object.values(world.boardDetails!), at, 'fresh'),
  }
}

/** What the page has set up at the end: the story's own `ready` setup. */
const ready = (world: DemoWorld): SetupStatus => storySetup('ready', world.setup!.serverTime)

/** The board has GitHub: the first step turns green. */
export const githubConnected = (world: DemoWorld): DemoWorld => ({
  ...world,
  setup: { ...world.setup!, github: ready(world).github },
})

/** The agents are logged in to Claude: the fifth step turns green. */
export const claudeLoggedIn = (world: DemoWorld): DemoWorld => ({
  ...world,
  setup: { ...world.setup!, agents: { ...world.setup!.agents, claudeAccount: ready(world).agents.claudeAccount } },
})

/** The agents' loop checks in: it runs, so its step is green, and so are its GitHub login and its commit identity. */
export const agentsRunning = (world: DemoWorld): DemoWorld => ({
  ...world,
  setup: { ...world.setup!, agents: ready(world).agents },
})

/**
 * The supervisor reports, once the agents are installed: the boards whose agent is on are wanted but their loops aren't
 * running yet, so the header's agents switch shows a warning.
 */
export function supervisorReports(world: DemoWorld): DemoWorld {
  const at = world.setup!.serverTime
  const services = storyAgentServices(Object.values(world.boardDetails!), at, 'ready')
  return { ...world, agentServices: { ...services, running: [] } }
}

/** The loops are running: the switch is green. */
export function loopsRunning(world: DemoWorld): DemoWorld {
  const at = world.setup!.serverTime
  return { ...world, agentServices: storyAgentServices(Object.values(world.boardDetails!), at, 'ready') }
}
