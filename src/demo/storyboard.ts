/**
 * The scenes in order, with each one's length and captions: the only place that holds the demo's timing and copy.
 * `*word*` marks the accent words of a caption. A row without `short` is in the long cut only. Every length is a whole
 * number of bars (an even number of seconds), so every cut between scenes falls on a bar line of the music.
 */
export type StoryboardRow = {
  id: string
  title: string
  long: { seconds: number; captions: string[] }
  short?: { seconds: number; caption: string }
}

export const STORYBOARD: StoryboardRow[] = [
  {
    id: '01-hook',
    title: 'Hook',
    long: {
      seconds: 14,
      captions: [
        'Five agents. Five terminals.',
        'Who is doing what? *Nobody knows.*',
        'Meet *ultrakanban*.',
        'The kanban board your AI agents *work from*.',
      ],
    },
    short: { seconds: 4, caption: 'What if your backlog *shipped itself*?' },
  },
  {
    id: '02-board',
    title: 'The board',
    long: { seconds: 10, captions: ['A *fast* kanban board.', 'Drag, tag, search. All from the keyboard.'] },
    short: { seconds: 2, caption: 'A *fast* kanban board.' },
  },
  {
    id: '03-agents-claim',
    title: 'Agents claim tickets',
    long: { seconds: 14, captions: ['Agents *claim* tickets.', 'They post a plan and tick the checklist, *live*.'] },
    short: { seconds: 4, caption: 'Agents *claim* tickets.' },
  },
  {
    id: '04-ticket',
    title: 'Run records',
    long: { seconds: 12, captions: ['See *everything* a run did.', 'Time, turns, cost, every tool call.'] },
    short: { seconds: 2, caption: 'See *every* run.' },
  },
  {
    id: '05-plan-approval',
    title: 'Plan approval',
    long: { seconds: 8, captions: ['Big ticket? It *waits for you*.', 'Approve the plan before tokens are spent.'] },
    short: { seconds: 2, caption: 'You approve the *plan*.' },
  },
  {
    id: '06-steer',
    title: 'Steer a run',
    long: { seconds: 10, captions: ['Change your mind *mid-run*.', 'Comment or stop. It answers in seconds.'] },
    short: { seconds: 2, caption: 'Steer it *mid-run*.' },
  },
  {
    id: '07-pull-request',
    title: 'Pull requests',
    long: { seconds: 12, captions: ['Every ticket ends in a *pull request*.', 'Done only when it is *merged*.'] },
    short: { seconds: 4, caption: 'Every ticket ends in a *pull request*.' },
  },
  {
    id: '08-merge',
    title: 'Merge all',
    long: { seconds: 10, captions: ['Merge everything in *one click*.', 'In an order that avoids conflicts.'] },
    short: { seconds: 4, caption: 'Merge all. *One click.*' },
  },
  {
    id: '09-plan-draft',
    title: 'Plan mode: draft',
    long: { seconds: 14, captions: ['Describe a *goal*.', 'The agent reads your repo and drafts the plan.'] },
    short: { seconds: 4, caption: 'Describe a *goal*. Get a plan.' },
  },
  {
    id: '10-plan-review',
    title: 'Plan mode: review',
    long: { seconds: 14, captions: ['Review it like a *pull request*.', 'Approve, and every ticket lands at once.'] },
    short: { seconds: 4, caption: 'Approve. Tickets *land*.' },
  },
  {
    id: '11-epics',
    title: 'Epics, sub-tickets, blockers',
    long: { seconds: 10, captions: ['Epics, sub-tickets, blockers.', 'Big features stay *in order*.'] },
    short: { seconds: 2, caption: 'Epics. Blockers. *Order.*' },
  },
  {
    id: '12-routing',
    title: 'Model per ticket',
    long: {
      seconds: 12,
      captions: ['The right model for *each ticket*.', 'Pick it yourself, or take the *suggestion*.'],
    },
    short: { seconds: 4, caption: 'The right model for *each ticket*.' },
  },
  {
    id: '13-costs',
    title: 'Costs and usage',
    long: {
      seconds: 10,
      captions: ['Know what it *costs*.', 'Per ticket, agent and model. Keep a reserve for yourself.'],
    },
    short: { seconds: 2, caption: 'Know what it *costs*.' },
  },
  {
    id: '14-overview',
    title: 'Overview',
    long: { seconds: 8, captions: ['All boards. All agents.', '*One dashboard.*'] },
    short: { seconds: 2, caption: '*One* dashboard.' },
  },
  {
    id: '15-notifications',
    title: 'Notifications',
    long: { seconds: 8, captions: ['It pings you *only when it needs you*.', 'ntfy, Discord or a webhook.'] },
    short: { seconds: 2, caption: 'Needs you? It *pings* you.' },
  },
  {
    id: '16-local-repos',
    title: 'Local repositories',
    long: {
      seconds: 10,
      captions: ['No GitHub? *No problem.*', 'Local repositories, with review and merge built in.'],
    },
    short: { seconds: 2, caption: 'No GitHub? *No problem.*' },
  },
  {
    id: '17-any-agent',
    title: 'Any agent',
    long: {
      seconds: 10,
      captions: ['Works with *any agent*.', 'Claude Code, Codex, Gemini CLI, local models: one HTTP API.'],
    },
    short: { seconds: 4, caption: 'Works with *any agent*.' },
  },
  {
    id: '18-everyday',
    title: 'Everyday board',
    long: { seconds: 8, captions: ['And it is a *real board*.', 'Bulk edits, files, phones, templates.'] },
  },
  {
    id: '19-themes',
    title: 'Dark and light',
    long: { seconds: 8, captions: ['Dark. Or *light*.', 'One click. Or follow your system.'] },
    short: { seconds: 2, caption: 'Dark. Or *light*.' },
  },
  {
    id: '20-setup',
    title: 'Setup',
    long: { seconds: 8, captions: ['Three commands to *install*.', 'The Setup page does the rest.'] },
    short: { seconds: 2, caption: 'Install in *three commands*.' },
  },
  {
    id: '21-outro',
    title: 'Outro',
    long: {
      seconds: 10,
      captions: [
        'You approve the plan.',
        'Agents do the work.',
        'Done means *merged*.',
        'Plan. Ship. *Merge.*',
        'Open source. MIT.',
      ],
    },
    short: { seconds: 6, caption: 'Plan. Ship. *Merge.*' },
  },
]
