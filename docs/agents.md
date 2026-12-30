# Agents

## Agent API

Full reference: [`docs/API.md`](API.md), also served as markdown at `GET /api` so agents can read it
themselves. In the app, **Board menu → Agent API** shows ready-to-copy commands and instructions for the
current board.

Everything is one atomic SQLite transaction, so agents can safely work in parallel:

```sh
# Add a ticket (columns and tags by name; unknown tags are created)
curl -X POST localhost:4317/api/boards/$BOARD/tickets -H 'Content-Type: application/json' -H 'X-Actor: claude/claude-opus-5-5/high' \
  -d '{"title":"Fix login redirect","priority":"high","tags":["bug"],"column":"Todo"}'

# Take the most important unassigned ticket and start it. Never double-assigns.
curl -X POST localhost:4317/api/boards/$BOARD/tickets/claim-next -H 'Content-Type: application/json' \
  -d '{"agent":"claude/claude-opus-5-5/high","column":"Todo","moveTo":"In progress"}'
```

With a review and done column configured (**Board menu → Board settings**; the Software template and boards with
columns named "Review" and "Done" get this automatically), agents finish work like this:

```sh
# Attach screenshots of visible changes to the ticket
curl -X POST localhost:4317/api/tickets/$TICKET/attachments -H 'X-Actor: claude/claude-opus-5-5/high' -F file=@screenshot.png

# Link the PR, post a summary, move to Review
curl -X POST localhost:4317/api/tickets/$TICKET/review -H 'Content-Type: application/json' \
  -d '{"agent":"claude/claude-opus-5-5/high","pullRequest":"https://github.com/acme/app/pull/42","comment":"What changed and how it was verified"}'
```

The server polls GitHub and moves the ticket to Done when the PR is merged. Moving it there earlier is rejected
(`409 pull_request_not_merged`); in the UI you can confirm to override.

`.claude/skills/ultrakanban/SKILL.md` is a ready-made Claude Code skill for this workflow: claim a ticket, read
its comments, attach screenshots, submit the pull request, and answer review feedback. Copy it to
`~/.claude/skills/ultrakanban/` to use it from any project. It also sets the rule that keeps context small:
**one ticket per agent, one agent at a time** — finish a ticket, then start a fresh agent for the next.

The agent loop doesn't put all of `SKILL.md` in its runs' system prompt: it uses `WORKER.md` beside it, a shorter
version with only plan, checklist, review and feedback (no filing tickets, epics or splitting), which saves about
3k tokens per turn. `SKILL.md` stays for interactive use and for boards with `agentAllSkills` on.

Also: claim/release specific tickets, move to a column/position, comment, edit with optimistic concurrency
(`ifVersion`), filter tickets, and subscribe to `GET /api/events`.

### Plans

A plan is a goal you give the board (**New ticket → Plan**, or `P` on the board) for its agent to break down into
epics, tags, tickets, sub-tickets and blockers. Nothing goes on the board until you approve it, so you can let the
agent draft it, comment on it and have it revise it as often as you like:

1. The agent loop picks the plan up between its tickets' feedback and claiming a new ticket (`PLANS=1`, the default),
   and runs claude on it at `PLAN_EFFORT` (`high` by default) with the plan's model or the board's. The run reads the
   repository but changes nothing in it, and posts the plan's first revision: a markdown write-up and a proposal. A
   goal that calls for recurring work can get [repeating tickets](#repeating-tickets), created with their schedule.
2. On the plan's page, comment on any block of the write-up (the + beside it, or select text) or on any proposed
   ticket. Comments are drafts until you **Send feedback**; then the agent answers each one, in its thread, in a new
   revision. Runs on a plan carry on one claude session, so a revision doesn't explore the repository all over again.
3. **Approve** creates everything at once, in the column you pick, with the blockers written into the tickets'
   descriptions (`Blocked by #12`), so the agent works them in order like any other tickets.

The board backs off a plan whose runs fail (2, 4, then 8 minutes) and after three failures waits for you to retry it.
Stopping a run (the plan's Stop button) kills it at once with everything it started, as on a ticket, and leaves the plan
to you rather than starting it again. A board whose agent is off leaves its plans waiting: the plan's page can copy a
prompt that has Claude Code draft it with the skill's "Plans" section.

### Repeating tickets

A repeating ticket is one piece of work done again and again, such as a dependency update or research that goes stale.
Once it is in the done column and its time comes, the board sends it back to `Todo`, and the agent works it like any
other ticket. It has the `repeating` tag, which the board adds and removes with the setting.

**Set one up** with the **Repeat** property, in the ticket or the new ticket form:

- **Repeat every** so many minutes, hours, days, weeks or months,
- **On set days**: one or more weekdays, or every day, at a time, or
- **Cron expression**: five fields (minute, hour, day of month, month, day of week).

Set days and cron expressions are read in a time zone: your browser's for a new setting. **Ends** says when it stops:
never, after a number of repeats, or on a date. Over the API it is the ticket's `repeat` field, where `timeZone`
defaults to the server's (see [Repeating tickets](API.md#repeating-tickets)). A repeating ticket can't have
sub-tickets or be one.

**When it runs.** Only from the done column. An interval counts from when the ticket got there. Set days and cron
expressions run at the next set time after that, so a time that passes while the ticket is still being worked or
reviewed is skipped, not made up later. Changing the schedule counts from the change. **Run now** sends a ticket in the
done column back at once, and counts as a repeat.

**What is reset:** the assignee, the pull request link, the size estimate and plan approval, and the checklist's ticks.
The title, description, comments, attachments and history stay, old plans and pull request links among them. The agent
starts a new claude session, on a new branch from the current default branch, and is told that the history is from
earlier runs.

**Each run needs finishing** before the next can be scheduled: merge its pull request, or let the board's auto-merge do
it. A run with nothing to change, or whose result is research, is submitted for review without a pull request, with a
comment on what was checked, what was found and not found, and why: move it to Done yourself once you've read it.

Two examples:

- **Dependency update every Monday at 9:00:** on set days, Monday at 09:00 (the cron expression `0 9 * * 1`):

  ```sh
  curl -X POST localhost:4317/api/boards/$BOARD/tickets -H 'Content-Type: application/json' -d '{"title":"Update dependencies",
    "column":"Todo","repeat":{"schedule":{"kind":"cron","expression":"0 9 * * 1"},"timeZone":"Europe/Berlin"}}'
  ```

- **Research refreshed every two weeks:** an interval of 2 weeks, counted from when you move the last report to Done:

  ```sh
  curl -X POST localhost:4317/api/boards/$BOARD/tickets -H 'Content-Type: application/json' -d '{"title":"Compare the hosting prices",
    "description":"Report what changed since the last run as a comment.","column":"Todo",
    "repeat":{"schedule":{"kind":"interval","every":2,"unit":"weeks"}}}'
  ```

### Agents other than Claude Code

Codex, Gemini CLI, opencode or aider on a local model, or any other agent that can send HTTP requests works the board
the same way: paste it the instructions from **Board menu → Agent API**, or point it at `GET /api` (`SKILL.md` is plain
markdown and works as its instructions too). It names itself the same way, `<agent>/<model>/<effort>`, with its own
effort levels, or `default` for a model that has none:

- `codex/gpt-5.1-codex/medium`
- `gemini/gemini-2.5-pro/default`
- `opencode/qwen3-coder:30b/default`, or `opencode/openrouter/qwen/qwen3-coder/default`: the model is everything
  between the first and the last `/`

The overview then counts its work and tokens under that model. It can report the tokens of its runs with
`POST /tickets/:id/usage` (see [Token usage](API.md#token-usage)), without `costUsd` when it doesn't know the cost:
the overview then shows its tokens but no cost, rather than $0. It can record what each run did and how it ended with
`POST /tickets/:id/runs` (see [Run records](API.md#run-records)). Model and effort suggestions for new tickets come only
from the board's own agent's runs, so a model only another agent can run is never suggested to it.

## Running agents unattended

Don't leave one Claude Code session looping on the board for days: the Claude Code process grows in memory (and
swap) over a long session and only gives it back when it exits, and nothing in this project can change that.
Instead, [`scripts/agent-loop.sh`](../scripts/agent-loop.sh) runs the loop outside Claude Code and starts a fresh,
short-lived `claude -p` for each piece of work, so memory goes back to the OS after every run.

**Set up once, then nothing to do:**

```sh
scripts/install-services.sh
```

It installs and enables two systemd user services that start at login: `ultrakanban` (the board, as in
[Running with Docker](running.md#running-with-docker)) and `ultrakanban-agent`, the agent supervisor. It copies the agent
scripts and the skill to `~/.local/share/ultrakanban-agent`, and the supervisor keeps those copies, and the agents'
systemd units, up to date: when you pull this checkout's default branch, it installs the new versions, and each agent
loop switches to them before its next run (restarting its unit once its runs are over, when the unit changed). Run the
script again only when `deploy/ultrakanban.service` changes.

The services run the tools installed on the machine, so install them first: Claude Code (the `claude` command,
`npm install -g @anthropic-ai/claude-code`), the GitHub CLI (`gh`, which they push, open pull requests and read reviews
with; install it [from its package repository](https://github.com/cli/cli/blob/trunk/docs/install_linux.md)), jq and git. `scripts/setup.sh --agents` checks for
them.
The agents use your own logins on the machine: gh's (`gh auth login`), claude's (`claude auth login`), and git's commit
name and email. The board's **Settings > Setup** (`/settings/setup`, the gear in the header) shows
which of them the agents have, and logs them in for you (see [Logins from the Setup page](#logins-from-the-setup-page));
`scripts/setup.sh --agents` sets git's name and email from your GitHub account if you have none.

**Windows, macOS, or no systemd: the agents container.** `docker compose --profile agents up -d --build` (what
`scripts/setup.sh --agents` does where there are no systemd user services, and `scripts/setup.sh --agents=container`
does on Linux too) runs the supervisor and its loops in the
`agents` container ([`deploy/agents.Dockerfile`](../deploy/agents.Dockerfile)), next to the board. It has claude, git,
gh, jq, Node.js 26, Python 3, a C toolchain, and Playwright with Chromium (`require('playwright')` works from any
directory) so agents can take screenshots of UI changes; the loops run as the container's own child processes instead of
systemd units, and its home directory (claude's and gh's logins, the boards' clones) is the `ultrakanban-agent-home`
volume. Log it in once, on the board's Setup page:

- **GitHub**: **Log in to GitHub** shows a code to enter at github.com/login/device. The agents push branches and open
  pull requests with that login, and commit as that GitHub user; the board gets its token too if it has none. Or set
  `GITHUB_TOKEN` in `.env` (the container gets it as `GH_TOKEN`; it needs write access to the boards' repositories):
  `gh auth token` gives yours where gh is logged in, or create a
  [classic token](https://github.com/settings/tokens/new?scopes=repo,read:org,workflow&description=ultrakanban) with the
  `repo`, `read:org` and `workflow` scopes. `scripts/setup.sh` puts gh's token there when gh is logged in.
- **Claude**: **Log in to Claude** gives you Claude's sign-in link; paste the code it shows back on the page. Or
  `docker compose exec -it agents claude auth login`, or put a token from `claude setup-token` in `.env` as
  `CLAUDE_CODE_OAUTH_TOKEN`.
- GPUs: add [`deploy/compose.gpu.yml`](../deploy/compose.gpu.yml)
  (`docker compose -f docker-compose.yml -f deploy/compose.gpu.yml --profile agents up -d`) to give it the NVIDIA GPUs,
  on Linux with the NVIDIA Container Toolkit or on Windows with Docker Desktop's WSL 2 backend. Docker on macOS can't
  pass a GPU through.
- More of the machine: the agents see only their volume and the network. Mount what else they need under `volumes:`
  of the `agents` service in `docker-compose.yml`, and install other tools with your own image on top of it.

The container can't do everything the services on the machine do: **Run the agent in Docker containers** doesn't work
in it (there is no Docker inside). Logs: `docker compose logs -f agents`.

On a Linux host, the [hardware limits](#hardware-guardrails) in Settings > Resources hold for the container as a whole:

- The updater container (below) applies the combined limits, within seconds and without restarting the agents. Without it,
  the limits in `docker-compose.yml` hold (see [Running with Docker](running.md#running-with-docker)), and the board
  shows which of its own aren't enforced.
- Max parallel runs and the minimum free disk space work as elsewhere. Per-run limits don't: all runs share one container.
- The kernel counts what it kills or refuses only for the whole container, so that is a hit of every run going on at the
  time, whichever caused it, and a second one stops them all. Lower max parallel runs if that happens.

On Docker Desktop (and with Docker in WSL 2, which looks the same from inside) none of this applies: the board says
"Currently not supported on Docker Desktop", and runs go on without limits of the board's.

The app's update button needs the **updater container** there instead of the services (`--profile updater`, which
`scripts/setup.sh` adds where there are no systemd user services, with docker compose;
[`deploy/updater.sh`](../deploy/updater.sh)). It mounts the checkout and the Docker socket: when someone asks for an
update it moves the checkout to origin's default branch the same way as the supervisor (see below) and runs
`docker compose up -d --build` on the containers that run (the board, nginx and the agents), with the compose files they
were started with, so `deploy/compose.gpu.yml` stays. Agent runs stopped by the restart are picked up again. It doesn't rebuild its own container: run the `up` command yourself
when `deploy/updater.Dockerfile` changes. Logs: `docker compose logs -f updater`.

When the agents need the machine itself (a Mac's GPU, its apps or devices), run the supervisor there without systemd:
it then keeps the loops as its own child processes. On macOS that takes the GNU tools the scripts use
(`brew install bash coreutils flock jq gh`, with `$(brew --prefix)/opt/coreutils/libexec/gnubin` first in `PATH`), and
then `scripts/agent-supervisor.sh` in a terminal that stays open. This is untested on macOS. On Windows, use WSL 2
(Ubuntu with systemd on), where it is the same as on Linux.

### Logins from the Setup page

The supervisor checks in with the board every 30 seconds: where it runs (on the machine or in the container), the
GitHub account gh is logged in as, the Claude account claude is logged in as, and git's commit name and email. The
Setup page shows them, and **Log in to GitHub** or **Log in to Claude** there asks the supervisor to run
`gh auth login --web` or `claude auth login` where the agents run, within a few seconds:

- GitHub: the page shows gh's one-time code and a link to github.com/login/device. Once you approve it, the supervisor
  sets git up to push with it (`gh auth setup-git`), sets git's name and email from the GitHub account if there are
  none, and gives the board the token if the board has none.
- Claude: the page shows Claude's sign-in link and a box for the code Claude shows after you sign in; the supervisor
  passes it to `claude auth login`.

A login that isn't finished in 15 minutes stops, as its code expires, and the page says so; so does one the agents
stopped running, e.g. because their container restarted. Log in again then. The board's own GitHub token can also
be pasted there; it is kept in the board's database, takes precedence over `GITHUB_TOKEN` and gh, and the API never
sends it back.

**Updating from the app.** Once the supervisor runs, the header shows an update button, with the version the board runs
and how many commits it is behind origin (fetched every 15 minutes). **Update & restart** asks the supervisor to move
the checkout to origin's default branch, whatever it has checked out (`git checkout -B main origin/main`), rebuild and
restart the board (`compose up -d --build --force-recreate`, as `ultrakanban.service` runs it) and install the new agent
scripts. Nothing is lost on the way, and there are no merge conflicts to resolve: the checkout's local changes go into a
git stash and commits of its own that aren't on origin onto a branch `ultrakanban-backup-<time>`, and the update says
which. The board is built with the checkout's commit (`ULTRAKANBAN_COMMIT`), so the button also says when the board runs
an older build than the checkout, and the update fails if the restarted board doesn't run the commit it built. When the
board runs origin's newest commit, the button says **Up to date** instead; **Rebuild anyway** next to it still updates,
e.g. for a commit pushed since the last fetch. To keep everything running while you are logged out, also run `loginctl
enable-linger`.

**Claude usage.** The supervisor also reads how much of your Claude plan's usage limits is used (the current session,
the week, and any per-model weekly limit, as `/usage` in claude shows them) every 5 minutes (`CLAUDE_USAGE_SECONDS`),
with the claude login in `~/.claude/.credentials.json` (or `$CLAUDE_CONFIG_DIR`), and the overview shows it as bars of
the usage left and when each resets. Next to them it shows the credits the account can spend on usage besides its
limits, in dollars: a **credit grant** (dollars granted to the plan), and **usage credits** (what claude.ai calls extra
usage: they cover you once a limit is reached, while switched on), or that they are off. Neither is API credits: those
are a Claude Console balance that API keys spend, and the claude login can't read it. The board itself can't read any
of it: it runs in a container, without your login.

**Usage reserve.** Agents share your Claude plan with you, and left alone they can use up the whole week, or the
current session just when you want to work. Set the **Usage reserve** under the Claude usage on the overview (one
setting for the account, not per board), for the **Week**, the **Current session** or both, e.g. from 80% of the week
and 90% of the session: once the week of all models or the current session reaches its reserve, `claim-next` hands
out no new tickets, so every loop on every board stops claiming without any
change to it. The loop logs it once (`not claiming new tickets: ...`, and again when it lifts) and idles; the overview
marks each reserve on its bars and says when agents paused new tickets. A session reserve lifts when the session
resets, within five hours. **Usage credits**, next to the reserve, says whether agents may run on your usage credits:
by default (**Keep for me**) a limit that is used up stops claiming like a reserve at 100%; **Agents may spend them**
lets them go on claiming, with Claude spending usage credits once a limit is reached, when they are on. Tickets the agents already hold still get runs for their feedback, on purpose: a pull
request in review whose reviewer asks for a change shouldn't wait a week, and those runs are usually small. When the
session or the week does run out, Claude's own limit stops them (see below). The reserve only goes by a report from
the last 30 minutes: when the supervisor stops reporting, agents claim as usual rather than stop with it.

**One model's usage.** A weekly limit of one model, such as Fable's or Opus's, holds back only that model: once it
reaches the week's reserve, or is used up, `claim-next` skips tickets on that model (their own model, else the
board's) and goes on handing out the others. When a run
runs out of its model's own usage before the report shows it, the loop pauses only runs on that model, until the time
claude's message gives (or the report shows it back sooner): it skips new tickets on it (`skipModels`), its tickets'
feedback waits, and the rest of the board goes on being worked. The overview says which models agents paused. To have
a waiting ticket worked sooner, set it to another model. The API key below doesn't stand in for a model's own limit.

**API key for when usage runs out.** Instead of waiting for a used-up limit to reset, the agents can go on on an API
key: a Claude Console key, whose runs spend that organisation's prepaid API credits, money that is really billed. It is
the agents' own: save it on the **Setup page**, or under the Claude usage on the overview once it is set to use one. The
board doesn't keep it. It passes it to the supervisor, which checks it with Anthropic (and says so when it couldn't, but
saves it all the same) and saves it in `~/.local/share/ultrakanban-agent/api-key`, readable by your user only; the
agents use it from their next run on, with no restart. The board has no logins and answers over plain HTTP, so enter a
key on the machine itself or a network you trust. Without a saved key they use `AGENT_API_KEY` in their environment, if
set (in `.env` for the agents container; on the machine, `systemctl --user edit ultrakanban-agent.service
ultrakanban-agent@.service` and `Environment=AGENT_API_KEY=sk-ant-…` under `[Service]`). The supervisor tells the board
only whether there is one, which the Setup page shows. Then, under the Claude usage on the overview, set **When usage
runs out** to **Use the API key** (by default the agents **wait for it**), with a **Cap per run** (default $5) and, if
you like, a **Cap per month**. From then on:

- A run that hits the usage limit isn't paused: its next run resumes it on the key, and runs on every ticket of the
  loops sharing its state go on the key until the limit resets, or until the supervisor's report shows usage back. The
  loop passes the key to those runs only, as `ANTHROPIC_API_KEY` (in Docker too), never to a run on the plan. The saved
  file is no secret from the others though: agents outside Docker run as your user, so any of their runs can read it.
- Each run on the key gets `claude -p --max-budget-usd` with the run's cap, or what is left of the month's if that is
  less. A run that reaches it fails, with a note saying so, and is retried like any failed run.
- `claim-next` doesn't refuse for a used-up limit while the key is usable (switched on, the agents have one, and the
  month's cap isn't reached). The usage reserve still applies: runs only go on the key once the limit is actually hit,
  so without it agents would use the plan up past the reserve you keep for yourself.
- Once the month's cap is reached, or the setting is switched off, the loop waits for the limit again. A run on the key
  that finds its API credits used up (`Credit balance is too low`) pauses the loop until the plan's limit resets.
- Each run's record and token usage say whether it went on the key. The overview shows what runs on the key spent this
  month (calendar month, UTC) next to the setting, and its **Tokens used** keeps that spending apart from the plan's
  estimated cost; a ticket's run says `billed to the API key`.

The setting is one for the account, like the reserve, not per board: the key is the agents', and the limit it stands
in for is the account's.

**Disk usage.** Every 30 minutes (`DISK_USAGE_SECONDS`) the supervisor also measures, at low priority and in the
background, how much disk space each board's agent folder (`~/.local/share/ultrakanban-agent/boards/<board>`) takes:
its clone, the worktrees of its parallel runs, and the rest (loop state and the runs' scratch files). The overview's
Boards table shows it per board with the board's attachments (the breakdown is in the cell's tooltip), and the total
above it, with the space folders of deleted boards still take.

Then, per board, open **Board menu → Board settings**, set the **GitHub repository** (`owner/name`, or **New** to
create one on GitHub with the server's login and link it) and switch on
**Run the agent on this board** (or `PATCH /api/boards/:id` with `githubRepo` and `agentEnabled`). The supervisor
([`scripts/agent-supervisor.sh`](../scripts/agent-supervisor.sh)) checks the boards every 30 seconds and keeps one
`ultrakanban-agent@<board>` unit running per enabled board. It stops the loop when the board is switched off or
deleted, and systemd restarts a loop that dies, with backoff up to 15 minutes. Each board gets its own clone,
made with `gh repo clone`, under `~/.local/share/ultrakanban-agent/boards/<board>/repo` (when the repository is a fork,
gh there is pointed at it rather than at its parent, so pull requests go to the fork); your own working copies
are never touched. Before every run the loop fetches and checks out the default branch (detached, so create a branch
from it) or, for feedback on a pull request, its branch, with no local changes, and goes back to the default branch
afterwards. Logs: `journalctl --user -u ultrakanban-agent -u 'ultrakanban-agent@*' -f`.

Nothing should stop the agents halfway through a run. While a run goes on, the loop holds a systemd-logind inhibitor
lock, so the machine doesn't suspend or go idle (`INHIBIT_SLEEP=0` turns this off; see `systemd-inhibit --list`). When
the kernel kills something in a run for lack of memory, the loop carries on (`OOMPolicy=continue`) instead of systemd
stopping the whole loop, and so does the run (see [Hardware guardrails](#hardware-guardrails)). What you are doing on the machine goes first, though: the loops and their runs have a lower
priority (`Nice=10`), and when the CPU or the disk is busy, all agents together get a fifth of what any other app gets
(`CPUWeight=20`, `IOWeight=20`).

**Memory, swap and CPU.** The agents mustn't starve the rest of the machine either. Every board's loop, and every run
and build it starts, goes in one systemd slice, [`app-ultrakanban.slice`](../deploy/app-ultrakanban.slice), which holds
them together to hardware limits: see [Hardware guardrails](#hardware-guardrails).

Runs also clean up after themselves. Agents like to put clones, builds and test output in `/tmp`, which is often held
in memory (tmpfs) and never emptied, so it ends up in swap for good. Each run gets a scratch directory on disk instead,
as `TMPDIR`, under the loop's state directory (`boards/<board>/state/tmp/<ticket>`), and its prompt asks it to use that
directory. The directory is removed when the ticket's run finishes, and kept when the run stops partway and will be
resumed. Directories no run has used for 3 days are removed too. Each run also goes in a systemd scope and slice of its
own, `ultrakanban-run-<id>.scope` in `app-ultrakanban-run<id>.slice`, inside `app-ultrakanban.slice`. When the run ends,
the loop stops that slice with everything still in it, such as a dev server started in the background, so nothing the
run started keeps holding memory or swap.
That includes processes started with an environment of their own (`env -i`, or a script's `subprocess` with `env=`).
Stopping the loop's service stops its runs' scopes too. Where systemd can't start scopes (macOS, the Docker image), or
with `RUN_SCOPE=0`, the loop instead stops whatever still has the run's `ULTRAKANBAN_RUN` marker in its environment,
which every process the run starts inherits unless it is given an environment of its own.

**Max turns.** The board's **Max turns per run** setting (`agentMaxTurns`) caps how many turns one `claude -p` run may
take; the loop passes it as `--max-turns`. Without it a run is limited only by `TICKET_TIMEOUT`. A run that hits the cap
isn't retried, as a new one would most likely hit it too: the loop says so on the ticket and keeps the run's session,
and the next run, once there is new feedback such as a comment, carries on where it left off.

**Parallel runs.** By default a board's agent runs one `claude -p` at a time. The board's **Parallel runs** setting
(`agentConcurrency`, up to 8) lets it work that many tickets at once: the unit then runs that many loops, the first in
the clone and each other one in its own git worktree of it (`boards/<board>/worktrees/<n>`), so their branches and
files never get in each other's way. The loops share the board's state and lock each ticket while they look at it or
work it, so two runs never work the same ticket, and when one runs out of Claude usage they all wait. They claim at most
that many new tickets at a time, too: a claimed ticket whose run fails stays in progress to be retried, and until its
run succeeds (or someone moves it back to Todo) it takes up one of the slots, so runs that keep failing don't drag the
whole Todo or Backlog column into progress.

**Parallel conflict fixes.** Merging one pull request often leaves several others in Review with merge conflicts. So
that they don't wait for each other, or for the ticket a loop is working, the board's agent also runs **Parallel
conflict fixes** (`agentConflictConcurrency`, 0 to 8, 2 by default) more loops, however many parallel runs it has, each
in a worktree of its own too (after the parallel runs' ones). These claim no tickets: they only look at the agent's
tickets in Review whose pull request has conflicts now (the board's view of it spares them reading GitHub for the
others), and start a run for one with new feedback, such as the conflicts themselves or the "fix conflicts" button's
comment. As for any run, they hand it everything new on the ticket. People often comment while such a run works, so the
loop that ran it also handles the human feedback that came in meanwhile, and keeps doing so as long as more comes in
during its runs, rather than leaving it for a loop that works tickets, which could be busy for hours. The loops that
work tickets still fix conflicts too, and the ticket locks keep them all apart, so with the button pressed on a board
working one ticket at a time, three pull requests' conflicts are fixed at once. Set it to None to fix them one after
another as before; each loop's worktree has its own build output (see `MAX_BUILD_GB` below). Changing either setting
restarts the board's loops, which stops runs in progress (they are resumed, see below). The button left of the update
button in the header is green while each board whose agent is on has its loop running, and a warning sign when one
doesn't (or they are all stopped). It opens the list of boards with what each one's agent is doing. The switch next to a
board is its own **Run the agent on this board** setting; the buttons below stop, start or restart all of them, and say
how many that is. With all of them stopped, the supervisor stops all the loops and the containers their runs use, until
they are started again; **Start missing now** starts the loops that stopped now, rather than after the supervisor's
wait. The boards themselves also run side by side: three enabled boards with two parallel runs each can mean six agents
working at once, all on your `claude` login and its usage limits. On Linux, the hardware limits cap how many runs go at
once on all boards together (`maxParallelRuns`, see [Hardware guardrails](#hardware-guardrails)).

**Backlog.** The agent claims new tickets from the **Todo** column. Switch on **Take tickets from Backlog when Todo is
empty** (`agentBacklog`) to let it go on to the **Backlog** column once Todo has none left, as long as the **In
progress** column holds fewer of the agent's tickets than **Parallel runs**: its tickets already in progress take up
the slots, so the backlog isn't pulled into progress while they're being worked. Only tickets assigned to the board's
agent count (its name, or `name/model/effort` for its runs): tickets there that other agents (your own Claude Code
session working through the API, say) or people hold, or that nobody holds, don't take up its slots. The loop reads the setting each time it looks for a
ticket, so it takes effect without a restart. It never picks at random: from either column it takes the ticket with
the highest **priority** first, then the earliest **due date**, then the one nearest the top of the column, so set
priorities or drag tickets into the order of your roadmap to decide what it works on next. It skips blocked tickets: those tagged `blocked`, and
those whose description says they wait for another ticket (`blocked by #12`, `depends on #3 and #4`) until that ticket
is done or its pull request is merged, and tickets whose sub-tickets aren't all done yet. An agent that finds a ticket blocked marks it this way before handing it back,
so the loop doesn't keep claiming it only to find out again that it can't be done yet.

**Checklists.** When a ticket's description has a checklist (`- [ ] step`), each run's prompt lists the steps not
checked yet, with their indexes, and asks the agent to check each one off on the board as soon as it's done rather than
all at once before submitting, so the card shows how far it is. A step the agent skipped or found doesn't apply stays
unchecked, with the reason in its review comment; auto-merge waits until you check it or remove it.

**Approval.** Each run that starts a ticket first posts a short plan with a size estimate (S, M or L), shown in the
ticket's activity and on its card. Set **Wait for approval of the plan on** (`approvalSize`) to hold large tickets, or
medium and large ones, or every ticket: the run stops after posting the plan, and the ticket waits in **In progress**
with an **Awaiting approval** badge (and in the overview's waiting list) until you press **Approve plan** on the ticket.
That starts the next run, which does the work. Comment on the ticket instead to ask for a different plan: the agent
answers and posts a revised one, and waits again. Move the ticket back to Backlog or cancel it to drop it.

**Names.** The board's **Agent name** (default `claude`) names the loop, which controls the work; its notes on
tickets come from `<agent>-loop`. The runs it starts claim tickets as `<agent>/<model>/<effort>`, from the board's
**Model** (default `opus`; aliases `fable`, `opus`, `sonnet`, `haiku`) and **Effort** (default `medium`) settings, which the loop passes to `claude`. So the board
always shows which model and effort did the work, e.g. `claude/claude-opus-5-5/high`; a full model name keeps
model versions apart. A ticket can ask for its own model and effort (**Agent model** and **Agent effort** in the
ticket's properties, shown while the board's agent is on), e.g. `sonnet` for copy changes or `high` for a hard bug;
tickets that don't use the board's. Agents that file tickets pick a model and effort for each one from how hard it
looks (the skill's "Choosing the model and effort" section has the guide), and so does plan mode for each ticket it
proposes. Runs the loop starts only to fix merge conflicts, or only
to fix failing CI (and any conflicts with it), use the board's **Conflict fix model**/**effort**
(`agentConflictModel`/`agentConflictEffort`) or **CI fix model**/**effort** (`agentCiModel`/`agentCiEffort`) instead,
`sonnet` at `medium` by default, whatever the ticket's: rebasing onto the base branch or fixing a check rarely needs the
model the ticket was worked with. A run that also hands over someone's comment, review or move, or carries on a run
that didn't finish, keeps the ticket's setting. When you change the model or effort, the loop
lets the runs in progress finish, starts again with the new setting and reassigns each ticket it holds to the new name before its next run on it. Agents you run yourself should follow the same pattern (see the skill).

Running the services on the host, not in the containers, is deliberate: the agents use your `claude` login, your
`gh` auth and git.

**What the loop does.** Each round, it first checks the tickets the agent holds and starts a run for one with new
feedback: a ticket comment, a pull request comment, review or inline review comment, a check on the latest commit
that ran and failed, merge conflicts, or someone moving the ticket back into In progress (e.g. from Review, to
ask for more work). The prompt lists exactly what is new, and every prompt includes the board's description (Board
settings), so put conventions for all of the board's tickets there. Bots and the agent's own replies
don't count: the agent posts from the same GitHub account as you, so the skill makes it end every pull request
comment with `<!-- ultrakanban:<agent> -->`, which the loop ignores. Pull request comments and reviews posted from the
agent's GitHub account while one of its runs on the ticket was going don't count either, in case the agent left the
marker out (so if you review from that account, one you post during a run doesn't start a new one: say it on the ticket
instead). Other accounts' feedback always counts. A pull request closed without merging moves
its ticket to the `Cancelled` column (`CANCELLED_COLUMN`; add it to the board, the loop won't fall back to Todo)
and unassigns it, so it is never picked up again. When none of its tickets needs work, it claims a new Todo ticket,
and when there is nothing to do at all it waits `IDLE_SECONDS` (60 under the supervisor), or until the board wakes it
up. The board does that as soon as someone gives the agent feedback on one of its tickets: a comment, an approved
plan, or a move back into In progress, by anyone but the agent itself. So the agent answers a comment within seconds
rather than after the idle wait; GitHub pull request feedback and CI, which the board doesn't see happen, still wait for
it (a [local pull request](#boards-with-a-local-repository)'s comments don't: they are on the board).
The review column's "fix conflicts" button and the Stop button (below) wake it up too.

You can drag the agent's tickets like any other. A ticket you move back to Todo (`TODO_COLUMN`), or to a column
before it such as Backlog, goes back to the queue: the loop releases it, with a note, and forgets its state, so it is
claimed again from Todo like any other ticket (park it in Backlog to keep it from being picked up). While a run is
going, the loop checks its ticket every `TICKET_CHECK_SECONDS` (30), and stops the run, with a note, as soon as
someone takes the ticket away: moves it back to the queue like that, to Cancelled or Done, unassigns or reassigns it,
or deletes it. Moving a ticket back into In progress asks for more work (see above). Moving one into Review changes
nothing, and the loop leaves tickets it doesn't hold alone, so dragging a Todo ticket to In progress yourself keeps it
away from the agent.

**Stopping a run to redirect it.** A run already going doesn't see a new comment until its next run, and a run can
take hours. To change its course without taking the ticket away (which forgets the run), press **Stop** on the
running ticket's card or in the ticket, or write your new instructions in the ticket's comment box and press
**Comment and stop run**. The board wakes the loop up for it, so the run is gone within about two seconds (the card
says "Stopping…" until then). When the loop can't read the board's event stream, it sees the request at its next
heartbeat, within `TICKET_CHECK_SECONDS`.

Stop kills the run with everything it started (`SIGKILL`), without a grace period, so it also ends a build or test
that is eating the machine's memory or ignores being asked to stop. That works on every platform: the loop kills the
run's process tree and process groups, its systemd scope where it has one, every process with its `ULTRAKANBAN_RUN`
marker, and its Docker container. What the run itself handed to another service manager goes on, as when a run ends
(see above). A run stopped like this usually leaves no token usage on its record.

The loop then notes on the ticket who stopped the run. Nothing the run did is lost and it doesn't count as a failure:
the loop keeps its `claude` session, its scratch directory and, in a dedicated clone, the work it left in the checkout
(as for a run cut short by a restart, below). The ticket then waits for feedback the stopped run wasn't given: a
comment, an approved plan or a move back into In progress, or pull request feedback. A comment posted just before the stop, as **Comment and stop run** does, counts, so that one resumes right
away. The next run resumes the stopped session with `claude --resume`, told that you stopped it to give it new
instructions and handed the new feedback, so it carries on with everything it already knew. A stopped claimed ticket
whose first run hadn't finished still counts against `CLAIM_LIMIT` while it waits, so the agent doesn't start on
another ticket in the meantime.

Every run leaves a record on its ticket, so you can see what the agent did and why it's stuck without reading the
loop's logs. The loop runs claude with `--output-format stream-json --verbose`, which writes each message and tool call
as the run goes, and once the run ends posts a record of it (`POST /tickets/:id/runs`): how it ended (finished, failed,
timed out, killed, stopped because the ticket was taken away, because someone asked or along with the loop, or out of
Claude usage), its exit status, how long it took, its turns and cost, its final message (or what it last said, for a
run cut short) and each tool call with a short target: a command's first line (less a `cd` to the checkout), a file's
path, a search pattern. A run of more than 150 tool calls keeps its first and last 75. The ticket's activity shows the
records among its other events: open one to see the steps, numbered, with failed ones in red; narrow them to one tool,
to the failed ones or to a text, or show them all at once instead of in a list that scrolls. Runs that time out or are
killed are recorded too, though they leave no token usage, and so is a run cut short by the loop itself stopping (a
restart), which the next run resumes. None of this costs tokens: the loop builds it from claude's output, and the model
is never asked for it.

While a run is going, its card and the ticket show what it does: its latest tool call (`Bash: npm test`, or the
Agent call that started a subagent while that works), which the loop reads from the same output every
`RUN_STEP_SECONDS` (10) and sends with the run's heartbeat when it changed. Before its first call, and with
`RUN_STEP_SECONDS=0`, they show what the run is for: working the ticket, or the feedback it answers. They also show
the tokens the run has used so far, which the loop adds up from the same output and sends with each heartbeat, so a
runaway run shows while it goes on; its record on the ticket shows the tokens it used in all once it ends. The
ticket's activity also shows the run going on: open it to see the tool calls it has made so far, as in its record,
which the loop reads from the same output with its step and sends with the heartbeat when they changed, so you can
follow a run without waiting for it to end.

Nothing is missed, even while a run is going: before each run the loop notes the newest ticket activity id,
pull request comment, review and inline comment ids, and the head commit's checks and conflict state. It saves
that as the ticket's watermark (one small JSON file per ticket, removed when the ticket is no longer the agent's)
only after the run succeeds. Anything newer starts the next run. A missing or unreadable state file means everything
is handed over again, never skipped. As a run is only handed what was there when it started, its prompt also tells
the agent to read the ticket's activity and the pull request's comments again just before it submits the ticket or
posts its closing comment, so its summary doesn't skip a comment that came in while it worked.

To spare GitHub's API rate limit, each round lists the open pull requests with one `gh pr list` call per repository,
and reads a pull request's comments, reviews, inline comments and checks again only when it changed since the last
read: a new `updatedAt` or head commit, or checks that were still running. What it read last is kept next to the
watermark and used for at most `PR_RECHECK_SECONDS` (default 600), which catches what doesn't change `updatedAt`, such
as a re-run check.

CI failing for reasons other than the code can't make it loop. A failing check counts once per commit and check
name, so re-running CI doesn't start a run. Checks that never ran or failed around the code (`startup_failure`,
`action_required`, `timed_out`, billing or spending-limit messages, jobs where no step failed) never start a run;
the loop leaves one ticket note per commit saying CI isn't running. Cancelled, skipped and neutral checks are
ignored. On top of that, after `MAX_CI_RUNS` (default 2) runs in a row started only by CI, it stops starting CI runs
for the ticket, with a note, until someone comments. Merge conflicts work the same way: a pull request that stays in
conflict starts a run each time the base branch moves, so after `MAX_CONFLICT_RUNS` (default 2) runs in a row started
only by conflicts, the loop stops starting them, with a note, until someone comments. And the agent is told not to push anything when a failure
isn't from the code.

A failed run saves nothing and is retried with backoff (`RETRY_SECONDS`, doubling, up to `MAX_ATTEMPTS` in a row,
then again when new feedback arrives), with a ticket note saying why it failed. Running out of Claude usage doesn't
count as a failure: the note quotes claude's limit message, and the loop starts no runs on any ticket until the time
the message says the limit resets, or until the Claude usage the supervisor reports to the board shows none of its
limits used up, if that is sooner (as when you reset your usage on claude.ai or buy more): while paused, the loop reads
the board's report every `USAGE_CHECK_SECONDS` (default 60), and the supervisor reads the usage every
`CLAUDE_USAGE_SECONDS` (default 300), so it picks back up within a few minutes. With an API key for the agents and the
board allowing it (see **API key for when usage runs out** above), runs go on the key until then instead.

A ticket's runs carry on one conversation. Each run is a `claude` session whose id the loop keeps with the ticket,
and the ticket's next run resumes it with `claude --resume`, so it still knows what it read, decided and did, even
when another of the board's loops picks it up:

- **After a run that finished**, such as the one that posted a plan for approval or submitted the ticket for review,
  the run for the approval and each run for review feedback continue its conversation instead of reading the ticket
  and exploring the code again.
- **Runs that don't finish** pick up where they left off: a run cut short by the usage limit, or by the loop stopping
  (restarting the service, changing the board's agent settings, a reboot or a crash), is resumed and told why it
  stopped.
- **A run that failed or timed out** drops its session, so the retry starts a new one, since resuming it would likely
  fail the same way. So does a run whose ticket was taken away.
- **Runs only to fix merge conflicts or failing CI** start a session of their own rather than resume the ticket's.
  That is often a long conversation with the ticket's model, which the cheaper fix model would read all over again
  with no prompt cache, likely for more than a new session's prompt costs. The loop keeps the ticket's session aside
  meanwhile: once the fix run finishes or fails, the ticket's next run resumes it again, told that runs in other
  sessions fixed conflicts or CI since, so the branch may have changed. A fix run that doesn't finish is resumed like
  any other.

Only a new session gets the whole prompt: the loop's instructions, the board's description, the task and the ticket's
unchecked checklist steps. A resumed run already has those earlier in its conversation, so it gets only what is new:
a line saying what it continues, then the feedback the loop started it for (or, for a run that didn't finish, its task
again). If another model or effort runs it this time (e.g. the ticket's model was changed since), it is told its name
for this run; if it runs in another checkout than before, it is told to work only there. When
the session can't be resumed (claude answers "No conversation found", e.g. because its history was cleared or it ran
in a checkout claude doesn't look in), the loop starts the run again at once as a new session with the whole prompt.

The work such a run left in the checkout is kept too: before the loop cleans a checkout it saves an unfinished run's
branch, local commits and uncommitted changes, untracked files included, under `refs/ultrakanban/work/<ticket>` in
the board's clone, and puts them back before the ticket's next run, telling the agent. Worktrees removed when
**Parallel runs** goes down have theirs saved first. Other settings are listed at the top of the script. It needs `curl`, `jq`,
`timeout`, git, an authenticated `gh` and the skill.

**Permissions:** the loop passes `--dangerously-skip-permissions`, so with the agent switched on, `claude` runs
automatically as your user on the host and can execute any command, edit any file and use the network without
asking. Run it on a machine, VM or user account that only has access to this work (Claude Code may refuse the flag
as root). `SKIP_PERMISSIONS=0` turns it off; then allow the tools the work needs in the project's
`.claude/settings.json`.

**MCP servers:** runs load none (`--strict-mcp-config`), since every request of a run carries their tools and
instructions. To give the agent some, pass them with `CLAUDE_ARGS="--mcp-config <file>"`, or set `STRICT_MCP=0` to
load the usual ones (the account's connectors, plugins' and the repository's `.mcp.json`).

**Keeping runs small:** each request of a run sends the whole conversation again (mostly as prompt cache reads), so a
run costs about its number of requests times its context. Besides loading no MCP servers, the loop:

- gives runs only the ultrakanban skill, in their system prompt, instead of listing every skill of the account and its
  plugins in each request. A repository with skills or commands of its own under `.claude/` keeps them all, and so does
  a board with **Load all skills in agent runs** (`agentAllSkills`) on.
- leaves out tools a run has no use for, such as scheduling and worktree tools (`DISALLOWED_TOOLS`).
- caps how much of a file one read returns (10k tokens) and how much command output a run sees (15k characters), so
  one big read doesn't ride along with every later request (`CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS` and
  `BASH_MAX_OUTPUT_LENGTH`).

**Ultracode:** a ticket with its **Ultracode** property on (`agentUltracode`) is worked with Claude Code's
`ultracode` setting on: the loop starts its runs' `claude -p` with `--settings '{"ultracode":true}'` (added to the
`--settings` that `CLAUDE_ARGS` has, if any, since claude only takes the last one). The run then orchestrates
multi-agent workflows to plan, build and check its work: more thorough, but it uses many times the tokens, so turn it on
for large or hard tickets. Runs only to fix merge conflicts or failing CI never use it. It needs a Claude Code version
and a model that support ultracode; the setting has no effect otherwise.

**Running agents in Docker:** with **Run the agent in Docker containers** (`agentDocker`) on in Board settings, the
loop starts each run's `claude -p` in a throwaway container instead of directly on the machine. The container gets the
run's checkout (at the same path), the agent's `~/.claude`, `~/.claude.json`, gh and git settings and the host's
network (to reach the board), and nothing else of the machine. A ticket can choose otherwise in its **Agent runs in**
property, either way. It needs Docker or Podman on the host (Podman, rootless or not, when Docker isn't installed, or
with `DOCKER=podman`); the default image, `ultrakanban-agent` (Node.js, Claude Code, git, gh, jq), is built the first
time a run needs it, and kept: `docker rmi ultrakanban-agent` has the next run build it anew, with the current Claude Code
and Node.js. A repository that needs more to build and test (another language, a database) needs an image of its
own with Claude Code, git and gh in it (and bash, for telling the agent about limit hits): set `DOCKER_IMAGE` for the
loop, and `DOCKER_ARGS` for more arguments of `docker run`. A gh login kept in the machine's keyring reaches the
container as `GH_TOKEN`, and the `ANTHROPIC_*` variables (see [Other models](#other-models)) reach it too.

Where the board's [hardware limits](#hardware-guardrails) are supported, each container gets limits on
memory, swap, CPU and processes, as far as Docker can set them there: the per-run limit where one is set, and otherwise
the combined limit divided by the max parallel runs, so that all containers together stay below the combined one. It is
split evenly, also while fewer runs go. Per-run limits aren't split: containers of Docker's can add up to more than the
combined limit if those times the max parallel runs do. The supervisor reports this as `partial` in `enforcement` when a
board has Docker runs on. Containers of rootless Podman also go in `app-ultrakanban.slice`, so the combined limits hold
for them as for any other run. The containers have a lower CPU and disk priority than others, too. What `DOCKER_ARGS`
sets, such as `--memory 8g --cpus 4`, goes instead of the loop's own. A container keeps the limits it started with. On
macOS and Windows, containers get no limits but those of `DOCKER_ARGS`.

To run the loop by hand instead, start it in a dedicated clone of the repository:

```sh
KANBAN=http://localhost:4317 BOARD=$BOARD AGENT_LOOP_CLEAN=1 ~/ultrakanban/scripts/agent-loop.sh
```

`AGENT_LOOP_CLEAN=1` lets it reset the checkout before each run; leave it out in a working copy of your own. To work
several tickets at once by hand, start one loop per checkout (the clone plus `git worktree add --detach` ones), with
the same `BOARD`, agent settings and `STATE_DIR`; `CONFLICTS_ONLY=1` makes a loop one that only fixes conflicts.

A reset keeps build output (ignored files such as `target/` or `node_modules/`) so builds stay incremental, until a
checkout's ignored files pass `MAX_BUILD_GB` (default 20): then the loop removes them all before the next run. Each
board's clone and worktree has its own, so a Rust board with several parallel runs could otherwise fill the disk.
`MAX_BUILD_GB=0` keeps them. The board's **Max build output (GB)** setting (`agentMaxBuildGb`) overrides it for that
board, with no restart: set it above what one full build takes, or every run starts from nothing, and keep in mind that
each worktree can reach it. To clear them sooner, use **Clear build output** in the board's Disk usage dialog (its
menu): each of the board's loops then removes its checkout's ignored files between runs, at once when idle.

### Hardware guardrails

Limits that keep agent runs from freezing the machine they run on. They are **supported on Linux only** for now: with
systemd user services, or in the agents container on a Linux host.

**What is limited.** All agent runs together, on all boards: memory, swap, CPU and processes. Optionally each run too,
with per-run limits on the same four, so one run can't take all that the agents may use. Also how many runs go at once
over all boards, and how much disk must stay free. GPU memory isn't limited, and neither is the network.

**Where to set it.** In the board's **Settings > Resources** (`/settings/resources`, or `PUT /api/system/guardrails`,
see [API.md](API.md#hardware-limits-for-agent-runs)). Don't use `systemctl --user set-property` or `edit` on
`app-ultrakanban.slice` any more: the board writes its limits to
`~/.config/systemd/user/app-ultrakanban.slice.d/zz-ultrakanban-guardrails.conf`, which takes precedence over those
overrides. The page warns when the limits in effect differ from the ones set there, and names the other files that set
them (`overrides` in the API). To remove an old override, run `systemctl --user revert app-ultrakanban.slice`. That
removes all the slice's drop-ins, the board's too, which the supervisor writes again within two minutes.

The limits are applied as soon as the agents update to a version with them, without anyone pressing **Apply**: where
nobody set one, it is the default recommended for the machine. Slices you made inside the agents' slice (such as an
`app-ultrakanban-heavy.slice`) are left as they are: the page lists them as **Not managed by ultrakanban** while
something runs in them, and the combined limits hold for them too.

**The recommended defaults** leave headroom for your desktop:

| Limit             | Default                                                                                  |
| ----------------- | ---------------------------------------------------------------------------------------- |
| Memory            | 60% of the machine's RAM, rounded down to 0.5 GB (at least 1 GB)                         |
| Swap              | a quarter of the machine's swap, at most 2 GB                                            |
| CPU               | all cores but two (at least one)                                                         |
| Processes         | 8192                                                                                     |
| Each run          | no limits of its own                                                                     |
| Free disk space   | 5% of the disk, at least 10 GB                                                           |
| Max parallel runs | one per core and per 4 GB of the CPU and memory limits, whichever is less (at least one) |

The agents also have a lower CPU and disk priority than your apps (see above), so what you do on the machine goes first
when both are busy.

**The limits on all runs together** hold for the slice as a whole, and a change applies within seconds, without
restarting anything, **to runs already going too**: lowering the memory limit below what they use kills processes in
them. At the memory limit the kernel first takes back page cache, and when that isn't enough, it kills one of the
agents' processes, never one outside. There is no `MemoryHigh`, and the supervisor switches off one set elsewhere: over
it a memory hog isn't killed but slowed down, for good once the swap is full, and every other run with it.

**The other limits apply to runs started from then on**, and stop none that is going. The loops read them before each
run:

- **Per-run limits** go on the run's own slice (or its container).
- **Max parallel runs** counts the runs of all boards: a loop takes one of that many slots (locks in
  `~/.local/share/ultrakanban-agent/run-slots`, `RUN_SLOTS_DIR`) before it claims a ticket or starts any run, and holds
  it until the run is cleaned up after. With none free it claims nothing, logs that once, and goes on when one is.
- Below the **minimum free disk space** on the disk of the agents' folders, no run starts, on any board; the log says
  so, and the agents' button in the header shows it as why the agent takes no ticket. With runs in Docker, the same goes
  for the disk of Docker's data folder. It isn't a quota: a run that is going can still fill the disk, which counts as
  a hit (below).

Each run is told its limits, in its prompt and as `ULTRAKANBAN_MEMORY_MAX` (bytes), `ULTRAKANBAN_CPUS` and
`ULTRAKANBAN_TASKS_MAX`: its own where it has them, or else those all runs share.

**When a run hits a limit.** While a run goes on, the loop looks every 3 seconds (`LIMIT_CHECK_SECONDS`) whether the
kernel killed something in it for memory, whether it was refused a new process, or whether the disk went below the
minimum free space. Several kills within a check, or up to the next one, are one hit.

- **The first hit** is recorded on the ticket's activity, with the limit, its value, whether it is the run's own or the
  one all runs share, and the process that was killed if the kernel's log says so. The run goes on. After the tool call
  that hit the limit, the agent is told the same, and to use less rather than run the same thing again. A hook does that
  (`scripts/agent-loop/limit-hook.sh`), which the loop adds to the run's `--settings`, next to any in `CLAUDE_ARGS`.
- **The second hit** stops the run at once, with everything it started, as Stop does. The board comments on the ticket
  and sends one notification. The ticket then waits for a person: nothing else starts a run on it, neither a retry nor
  failing CI, merge conflicts or a comment from before the stop.
- **Any comment from a person** on the ticket starts the next run, with the count back at zero. It resumes the stopped
  session, and its prompt names the limit that stopped the last run and what that limit is now, so raise the limit first
  if the work needs more.

The board counts a ticket's hits over all its runs since a person last commented. So when claude itself is killed, that
is a hit too: after a first one the run fails and is retried like any other, told which limit ended the last one, and the
second one ends it for good. A hit on the disk's minimum counts again only once another quarter of the minimum is gone.
The Resources page lists recent hits. Runs that write plans aren't watched for hits, and one of those that is killed is
retried like any failed run.

**Stop** works without limits too: it kills the run with everything it started, at once, so it also ends one that is
eating the machine's memory (see "Stopping a run to redirect it" above).

**What is enforced where:**

| Where the agents run                          | All runs together             | Each run                  | Parallel runs, free disk | Hits noticed               |
| --------------------------------------------- | ----------------------------- | ------------------------- | ------------------------ | -------------------------- |
| Linux with systemd                            | yes                           | yes, when set             | yes                      | yes                        |
| `agentDocker` runs, Docker on that machine    | split between the containers  | yes: its own or its share | yes                      | yes                        |
| `agentDocker` runs, rootless Podman           | yes                           | yes: its own or its share | yes                      | yes                        |
| Agents container, Linux host                  | yes, the container as a whole | no                        | yes                      | yes, for all runs going on |
| macOS, Windows, Docker Desktop (Docker too)   | currently not supported       | no                        | no                       | no                         |
| Linux without systemd, outside that container | currently not supported       | no                        | no                       | no                         |

Where limits aren't supported, the board says so and runs work without them.

- With systemd, a controller that isn't delegated to user services (or swap the kernel doesn't count by cgroup) leaves
  that limit unenforced, and the page says which. Without the memory and process controllers, none of this applies.
- On the machine itself, per-run limits and hits need runs in systemd scopes, so `RUN_SCOPE=0` switches them off
  (runs in containers keep theirs).
- Rootless Podman counts as such where it uses systemd's cgroup manager; otherwise it is like Docker.
- For `agentDocker`, see [Running agents in Docker](#running-agents-unattended) above for how the limits of containers
  are worked out.
- In the agents container, the updater container applies the combined limits (`--profile updater`); without it, those in
  `docker-compose.yml` hold (see [Running with Docker](running.md#running-with-docker)). The kernel counts what it kills
  or refuses only for the whole container, so that is a hit of every run going on at the time, and a second one stops
  them all. Lower max parallel runs if that happens.
- Docker in WSL 2 looks the same from inside the agents container as Docker Desktop, so it isn't supported either.

**What can still escape.** On Linux with systemd, the loop keeps what a run hands to systemd within the limits:

- `systemd-run --user`, as a run finds it in its `PATH`, starts the unit in the run's own slice. A limit the agent sets
  for it (`-p MemoryMax=20G`) holds, but under the run's and the combined limits. A slice of yours inside the agents'
  slice (`--slice=app-ultrakanban-<name>.slice`) is left as asked for: it has its own limits and the combined ones, not
  the run's. What can't be held to the limits, such as a timer or a unit of the system, is refused, with a message that
  names the run's limits.
- `systemctl --user` reads anything, but a run can't change or stop the agents' slice, the slices in it, the board, the
  loops or other runs with it, nor change the environment that systemd gives to what is started later.
- Every 3 seconds the loop looks for processes with the run's `ULTRAKANBAN_RUN` marker outside `app-ultrakanban.slice`,
  such as those of `/usr/bin/systemd-run`, called past the above. It kills them with their unit, and says so in its log
  and once on the ticket. Apps that put themselves in a scope of their own (`app-<name>-<pid>.scope`), as Chromium does
  even without a window, are moved back into the run's slice instead, so screenshots and browser tests go on working.

This stops accidents and shortcuts, not an agent set on getting out. Not caught are:

- a process that both drops its environment (`env -i`) and talks to the user's systemd directly;
- a service the agent writes a unit file for and starts with `systemctl --user start`, as systemd starts it without the
  marker;
- Docker and Podman containers the agent starts itself, which belong to Docker or to a scope of Podman's.

Only running the agents as another user or in a container (see "Running agents in Docker" above) closes those. With
`RUN_SCOPE=0`, or where systemd can't start scopes, none of this applies. Nor does any limit cover GPU memory: a run
that uses the GPU can fill it.

**Proving that the limits hold.** `npm run test:guardrails` is a stress test: it runs the real loop against a real board
server, with a stub claude whose commands eat memory, in about a minute. It shows that such a process is killed at the
combined limit and at the run's own, also when it asks systemd for more or gets past the shim, that too many processes
are a hit, and that the second hit stops the run and tells a person once. It is safe on a machine in use: the test has a
slice of its own with 512 MB and no swap, its processes stop by themselves at 800 MB, it never touches
`app-ultrakanban.slice`, and it removes everything at the end. It isn't part of `npm test`, as it needs Linux with
systemd user services. Without those, and inside an agent run, it says why it skips. Its slice gets its limits from the
same code as the agents' one.

### Boards with a local repository

A board can work on a git repository on the machine instead of one on GitHub: in its settings, turn on **Local
repository** and give the repository's path (absolute, or starting with `~/`; `localRepoPath` in the API), then switch
on **Run the agent on this board**. The supervisor starts its loop as for a GitHub board, and the board's clone is made
with `git clone <path>` (`~/` is the agents' home directory) rather than `gh repo clone`, worktrees and all. The
settings check the path as you type it: a green check when it is a git repository, and what is wrong in red when it
isn't, with **Create one** for a missing path or an empty folder (a new repository with an empty first commit). A
repository without commits yet gets an empty first commit on its current branch, as git can't check out a repository
without one: when the settings are saved, and from the loop before it clones it. Anything else is left as it is: a
folder that has files but isn't a repository fails until you make it one (`git init`, then commit what the agent should
start from). The local repository is the clone's `origin`: the loop fetches from it before every run, and the agents push their branches to it,
so they show up there, and you review and merge them on the board. Changing the path makes a new clone. The default
branch the runs start from is the one the repository had checked out when the clone was made. With Docker runs on, the
repository is mounted in each run's container too.

Nothing on such a board goes to GitHub: the loop reads no GitHub pull requests, reviews or CI checks, and each run's
prompt tells the agent not to use `gh` and how to work local pull requests instead (the skill has them too, under
**Local pull requests**). The whole flow:

1. **Opening.** The agent works the ticket on a branch of its own, pushes it to the local repository (`origin`) and
   opens a local pull request for it on the board (`POST /api/tickets/:id/local-pull-request`, see
   [Local pull requests](API.md#local-pull-requests)), which links it to the ticket. Then it submits the ticket for
   review, as on a GitHub board.
2. **Reviewing.** The pull request has a page on the board (`/b/<board>/pr/<number>`, linked from the ticket), laid out
   like GitHub's: **Conversation** and **Files changed**. Comment on the whole pull request there, or on a line of its
   diff. A comment from anyone but the agent wakes the loop at once, as a ticket comment does, and starts a run that is
   handed the new comments (with their file and line for inline ones) along with any new ticket feedback. The run
   starts on the pull request's branch, pushes its fixes to it, and replies on the pull request (inline replies on the
   same line), ending each reply with the marker line; the loop also ignores comments by the agent's own name, so its
   replies never start runs.
3. **Merging.** **Merge** on the pull request's page merges the branch into the base in the local repository and moves
   the ticket to the done column. Auto-merge, **Merge all** and a card's merge button merge local pull requests by
   the same rules as GitHub ones (with a merge commit). The board checks open local pull requests for conflicts with their base every sync
   interval (and whenever one is read), as GitHub does for its own: the page then names the conflicting files, Merge
   is off, and the ticket's pull request shows them. The loop starts a run to fix them like it does for a GitHub pull
   request's: the agent rebases its branch onto the base, resolves the conflicts and force-pushes. Local pull requests
   have no CI checks.
4. **Closing.** A local pull request closed without merging moves its ticket from the review column to `Cancelled`, as
   a GitHub one does.

A branch you have checked out in the repository can't be pushed to, so check out an agent's branch to try it in a
worktree of its own (`git worktree add ../try <branch>`) or detached (`git checkout --detach <branch>`), or the agent
can't push its fixes.

The agents need git and the repository, nothing else: no GitHub login. In the agents container, the repository has to be
in the container too: mount it in `docker-compose.yml`'s `agents` service at the path the board names.

The board itself opens, shows and merges the pull requests with git in the repository, so it has to see it too. Run in
Docker, it sees your home directory: its container mounts `ULTRAKANBAN_HOME` from `.env` at the same path, and `~/` in
a board's path stands for it. `scripts/setup.sh` sets it to your home directory on Linux and macOS (rerun it, or set it
yourself, then `docker compose up -d --build`); a repository outside it needs a mount of its own in the `app` service.
Git in the container trusts the repository whoever owns it (`safe.directory`), so the board shows its pull requests
even when your uid on the host isn't the container's. The container runs as uid 1000, though, so merging, which writes
to the repository, needs it to be writable by uid 1000: on Linux, if `id -u` isn't 1000, give uid 1000 write access to
it, or run the board [without Docker](running.md#without-docker).

### Other models

The board's agent runs Claude Code, and Claude Code can run a local model or another provider's through an endpoint
that speaks Anthropic's API: [Ollama](https://docs.ollama.com/integrations/claude-code) (local or cloud models),
LiteLLM, OpenRouter and other gateways. Point Claude Code at it where the agents run, with `ANTHROPIC_BASE_URL` and
its token in `ANTHROPIC_AUTH_TOKEN`:

- On the machine, in `~/.claude/settings.json` (your own Claude Code sessions there read it too):

  ```json
  {
    "env": { "ANTHROPIC_BASE_URL": "http://localhost:11434", "ANTHROPIC_AUTH_TOKEN": "ollama", "ANTHROPIC_API_KEY": "" }
  }
  ```

  Or for the agents only, in their services: run
  `systemctl --user edit ultrakanban-agent.service ultrakanban-agent@.service` and add
  `Environment=ANTHROPIC_BASE_URL=http://localhost:11434` and `Environment=ANTHROPIC_AUTH_TOKEN=ollama` under
  `[Service]`.

- In the agents container: `ANTHROPIC_BASE_URL` and `ANTHROPIC_AUTH_TOKEN` in `.env`, then
  `docker compose --profile agents up -d`. On Docker Desktop, Ollama on the machine is at
  `http://host.docker.internal:11434`.

Then set the board's **Model** in Board settings to one the endpoint serves, e.g. `qwen3-coder:30b` from Ollama or
`openai/gpt-5` from OpenRouter, and its runs claim tickets as `claude/qwen3-coder:30b/medium`. A ticket's own model
has to be one the endpoint serves too (the ticket templates leave their Claude models out on such a board). The effort
level is sent as for Claude; what it does depends on the endpoint and the model. Local models need tool calling and a
long context window (Ollama recommends 64k tokens or more).

Claude Code prices models it doesn't know as if they were Opus. The loop leaves those prices out, so the board shows
such runs' tokens but no cost. The Setup page counts the endpoint's token as the agents' Claude login. The overview's
Claude usage bars still need a claude.ai login, so with only an endpoint they say there is none.
