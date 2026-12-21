# The story: the Lumen board

The mock data every scene of the reel shows. Lumen is a notes app (editor, sync, billing) run by Maya on three boards:
**Lumen** (`acme/lumen`), **Lumen API** (`acme/lumen-api`) and **Website** (`acme/lumen-website`). During one afternoon
she asks the agent for a plan for **offline mode**, comments on it, approves the second revision, and the agents work
the nine tickets it made, next to the tickets that were there already, until most of them are merged.

```ts
import { storyWorld } from '../story/world.ts'

const world = storyWorld('working') // a DemoWorld, for AppFrame or installMockApi
```

`scenes/_story/long.tsx` walks through it all (board, plan, ticket, overview tabs, Setup) in one scene. It isn't in the
storyboard: open it in the preview to check the data.

## The moments

The story is a log: every ticket has its happenings in minutes on the story clock. A moment is the log read up to a
minute, so the same ids, numbers, pull requests and costs come back in every moment, and a later moment only adds to an
earlier one. The moment's minute is always "now" on the clock of `ago()`, so at `shipped` minute 0 was 137 minutes ago; the history before the afternoon sits on the working days before.

| moment    | minute | what the board shows                                                                                                                                            |
| --------- | -----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `empty`   |      0 | The board before the plan: a backlog, #57 being worked, #59 in review, two weeks of history in Done                                                             |
| `planned` |   32.2 | The plan approved a minute ago; its nine tickets wait in Todo, some blocked by others                                                                           |
| `working` |   70.2 | Three agents at work, #70 waiting for its plan to be approved, #66 in review with a failing `e2e (chromium)`                                                    |
| `review`  |  101.2 | Most of the plan in review: #70 waits for #71 to merge, #69 has merge conflicts, #68 waits for checks; auto-merge is on                                         |
| `shipped` |  137.4 | Seven of nine merged; #72 is marked to merge by hand, #73 (filed during the work) is being worked, #74 was filed two minutes ago; nothing waits on Maya but #72 |

`storyWorldAt(minute)` gives any minute in between, for a scene that shows the board moving. `MOMENTS` has the minutes,
`PLAN_TIMES` (in `plan.ts`) and `AUTO_MERGE_AT` (in `tickets.ts`) the times of the plan and of auto-merge being switched
on.

## Handles

`ids.ts` has the ids a scene can point at: `BOARD`, `API_BOARD`, `WEBSITE_BOARD`, `PLAN` (`/b/lumen/plans/offline-mode`),
`PERSON` (Maya, the actor), and `TICKETS` / `NUMBERS` by name, for example:

| handle         |   # | ticket                                              |
| -------------- | --: | --------------------------------------------------- |
| `proration`    |  53 | Yearly plans are prorated one day short (overdue)   |
| `localStore`   |  64 | Keep every note in IndexedDB, behind the note store |
| `appShell`     |  66 | Start the app without a connection                  |
| `offlineQueue` |  67 | Queue edits made offline and send them in order     |
| `offlineBadge` |  68 | Offline badge in the editor toolbar (a screenshot)  |
| `syncEngine`   |  70 | Sync engine: push the queue, pull what changed      |
| `conflicts`    |  71 | Ask which version to keep (a screenshot, a thread)  |
| `tourStep`     |  72 | Say in the first-run tour that notes work offline   |
| `evictNotes`   |  73 | Evict old notes when the browser runs low           |

A ticket's id is `TICKETS.syncEngine`; a column's is `columnId(BOARD, 'In Progress')`. `jevSuggestion` is a
`JevSuggestion` for the new-ticket dialog.

## Jev

Routing with Jev is on for Lumen (`jevEnabled`, mode `on`, opus, sonnet and haiku, the TypeSafe key set on the board).
About half the worked tickets carry a Jev pick; those at 0.7 or more were worked at it and show the `Jev` badge, the
others fell back to the similar-tickets suggestion or the board's default. The Routing and Savings tabs are computed
from the same runs, so Jev comes out cheapest per finished ticket because the runs say so, not because a number was
typed in.

## Rules the data keeps

`world.test.ts` checks them, at every moment:

- every GET the app makes returns 200, and every id it references exists;
- a ticket's cost is the sum of its runs, the overview's totals are the sum of its days and of its boards;
- counts on the overview match the boards; agents with a live run are listed as working;
- times are in the past and in the order things happened, all through `ago()`; nothing needs the network;
- titles are specific and unique, with no placeholder words; fewer than a third of costs and durations are round, and
  no headline total is a round number.

The world is untidy on purpose: a due date missed (#53), a failing check fixed on the second run (#66), a run that
failed (#70), merge conflicts (#69), a codex ticket on the API board that took two hours, three cancelled tickets, a
quiet weekend.

## Files

| file          | what's in it                                                                        |
| ------------- | ----------------------------------------------------------------------------------- |
| `world.ts`    | the boards, `storyWorldAt`, `storyWorld`, `MOMENTS`, `jevSuggestion`                |
| `log.ts`      | the happenings, the workers, routing, and `replay`, which turns a log into a ticket |
| `tickets.ts`  | Lumen's tickets of the afternoon                                                    |
| `history.ts`  | the weeks before, on all three boards                                               |
| `plan.ts`     | the plan: goal, both revisions, the comment thread                                  |
| `activity.ts` | the longer texts: run steps, comments, the failing check                            |
| `overview.ts` | the overview, routing, savings and usage, ported from the server's queries          |
| `setup.ts`    | the Setup page and the agents' services                                             |
| `assets/`     | two screenshots the agents attach, of the offline badge and the conflict dialog     |

The two screenshots were drawn for this as HTML and rendered with headless Chromium; they show Lumen, not ultrakanban.
