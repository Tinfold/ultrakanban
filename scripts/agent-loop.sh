#!/usr/bin/env bash
# Works an ultrakanban board with Claude Code for as long as you leave it running, one `claude -p` at a time.
# Several of these loops can work one board together, each in its own checkout (see "Several loops" below).
#
# The loop is the board's agent (its controller), named AGENT. The runs it starts are its workers, and they claim
# tickets under a name made of the agent, the model and the effort level they run with: AGENT/MODEL/EFFORT, e.g.
# claude/opus/high. The loop passes that model and effort to claude, so the name always says what did the work.
# A ticket can ask for its own model and effort level (its agentModel and agentEffort); tickets that don't are worked
# with MODEL at EFFORT.
# Runs started only to fix merge conflicts, or only to fix failing CI, use the board's setting for those instead
# (agentConflictModel/agentConflictEffort and agentCiModel/agentCiEffort, sonnet at medium when not set).
# Tickets held under another of the agent's names (another model or effort, or the bare agent name) are its own too:
# before a run on one, the loop reassigns it to the current worker.
#
# A single Claude Code session left looping for days keeps growing in memory (and swap) until the process ends.
# This loop runs outside Claude Code and starts a fresh, short-lived `claude -p` for every piece of work, so all
# of that memory goes back to the OS after each run. The loop itself keeps no history, so it doesn't grow.
#
# Each round it first checks the tickets the agent holds, and starts a run for the first one with new feedback:
#   - a ticket comment from someone else
#   - a pull request comment, review or inline review comment (not from bots, and not the agent's own replies,
#     which end with the marker line <!-- ultrakanban:AGENT -->)
#   - checks on the pull request's latest commit that ran and failed (see ci_status for what counts)
#   - merge conflicts with the base branch
#   - someone else moving the ticket into the in-progress column, e.g. back from review: they want more work on it
#   - someone approving the ticket's plan (POST /tickets/:id/approve), when it waited for approval
# A pull request closed without merging moves its ticket to the cancelled column. Only when none of its tickets
# needs work does it claim the next ticket from the todo column, or, when the board's agentBacklog setting is on and
# the todo column has none left and fewer than CLAIM_LIMIT of its tickets are in progress (tickets other agents or
# people hold don't count), from the backlog column.
#
# The first run on a claimed ticket posts a plan with a size estimate (POST /tickets/:id/plan) before it starts the
# work. When the board holds tickets of that size for approval (its approvalSize setting), the run exits there and the
# ticket waits in the in-progress column, without a run, until someone approves the plan: that starts the next run.
# Comments on it meanwhile start runs that answer them and may post a revised plan, but don't start the work.
#
# People can drag the agent's tickets around the board too. A ticket someone moves back to the todo column, or to a
# column before it such as a backlog, goes back to the queue: the loop releases it (unassigns it) and forgets its
# state, and it is claimed again from the todo column like any other ticket. While a run is going, the loop checks its
# ticket every TICKET_CHECK_SECONDS, and stops the run when someone else takes the ticket away from the agent: moves it
# back to the queue like that, or to the done or cancelled column, unassigns or reassigns it, or deletes it. Moving a
# ticket into the review column, or tickets the agent doesn't hold, changes nothing for the loop. Each of those checks
# also sends the board a heartbeat for the ticket (POST /tickets/:id/heartbeat): the board counts tickets without one
# (and without other activity) for 10 minutes as idle, and offers to move them back to the todo column. The heartbeats
# say what the run is doing (its latest tool call, read from its output every RUN_STEP_SECONDS, or before its first one
# what it is for: working the ticket, or the feedback it answers), its tool calls so far and how many tokens it has
# used so far, and the loop tells the board when the run ends, so the ticket shows the run while it goes on.
#
# People can also stop a run without taking the ticket away, to give the agent new instructions (the Stop button,
# POST /tickets/:id/stop). The same check of the ticket sees that and stops the run, but keeps its session and its
# unfinished work as for a run cut short by a restart (see below), and doesn't count a failure. The ticket then waits
# for feedback the stopped run wasn't given, such as a comment (one posted just before the stop counts), and its next
# run resumes the stopped session with that feedback.
#
# The board wakes the loop up from its idle wait when someone gives feedback on one of its tickets (a comment, an
# approved plan, a move into the in-progress column), so the agent answers within seconds rather than IDLE_SECONDS.
#
# Before each run the loop takes a snapshot of what it hands over: the newest ticket activity id, the newest pull
# request comment, review and inline comment ids, and the failing checks and conflict state of the pull request's
# head commit. Only when the run exits successfully does it save that snapshot as the ticket's watermark, in a
# small file per ticket under STATE_DIR. Feedback above the watermark, including anything that arrived during the
# run, starts the next run. A failed run saves nothing and is retried after RETRY_SECONDS, doubling each time, up
# to MAX_ATTEMPTS; new feedback resets the count. A missing or unreadable state file means handling everything
# again, never skipping it.
#
# Runs get only the ultrakanban skill, in their system prompt, unless the board's agentAllSkills setting is on or the
# repository has skills or commands of its own (under .claude/): the account's and plugins' skills are listed in every
# request a run makes, and it has no use for them.
#
# A board with agentDocker on (or a ticket with its own agentDocker on) runs claude in a Docker container rather than
# directly on the machine (see use_docker in agent-loop/run.sh): a run then only sees its checkout and the agent's
# Claude, GitHub and git settings, not the rest of the machine. Everything else, the checkout included, is the same.
#
# A ticket with agentUltracode on is worked with claude's ultracode setting on (see use_ultracode in agent-loop/run.sh),
# so its runs orchestrate multi-agent workflows; runs only to fix merge conflicts or failing CI never do.
#
# Runs clean up after themselves, so nothing they leave holds memory or swap for good: each run's TMPDIR is a scratch
# directory of its ticket's on disk (STATE_DIR/tmp/<ticket>), removed once a run on the ticket finishes, and when a run
# ends the loop stops whatever it left running: its systemd slice, and what has its marker (see run_scope and
# stop_leftovers in agent-loop/run.sh).
#
# Each run's token usage (from the result at the end of claude's stream-json output) is reported to the board with
# POST /tickets/:id/usage, so the overview can show how many tokens each agent uses; a run that ended without a result
# (stopped by the timeout, or killed) has no usage to report. Every run, finished or not, is also recorded on its ticket
# with POST /tickets/:id/runs: how it ended, how long it took, its turns and cost, its final message and the tool calls
# it made (see record_run in agent-loop/run.sh), so the ticket shows what the agent did and why it is stuck.
#
# CI can fail for reasons that aren't the code, and a fix can fail again. So a failing check counts once per commit
# and check name (re-running CI on the same commit doesn't start a run), checks that never ran or failed for billing,
# runner or approval reasons never start a run (the loop notes them on the ticket once per commit), and after
# MAX_CI_RUNS runs in a row started only by CI, it stops starting CI runs for the ticket until a human comments.
# MAX_CONFLICT_RUNS does the same for runs started only by merge conflicts.
#
# A run that fails because the account is out of Claude usage doesn't count as a failure. The loop says so on the
# ticket, quoting claude's message, and starts no runs at all until the time the message says the limit resets
# (RETRY_SECONDS later if it doesn't say), then resumes the run. It ends the pause sooner when usage is back before then,
# as when it is reset on claude.ai: every USAGE_CHECK_SECONDS it reads the usage the agent supervisor reports to the
# board (every few minutes), and resumes once a report read after the pause began has no limit used up.
#
# A run that runs out of its model's own usage (e.g. the week's Fable usage, a limit apart from the session's and the
# week's of all models: claude's message names the model, or the board's usage report shows only that limit used up)
# pauses only runs on that model, until the time the message gives (or the report shows it back sooner). Tickets on
# other models go on being worked: claim-next skips new tickets on the paused model (skipModels), feedback runs on it
# wait, and a claimed ticket waiting for it doesn't count against CLAIM_LIMIT. The board does the same once its usage
# report shows that model's limit used up, before any run has hit it.
#
# The usage reserve (on the overview, one setting for the whole Claude account) stops agents before that, keeping the
# rest of the week, of the current session or both for people: once a weekly limit or the current session reaches its
# reserve, claim-next hands out no new tickets (429 usage_reserve_reached), and the loop says so in its log once and
# claims nothing until it lifts. Tickets the agent holds still get runs for their feedback, so work in progress and in
# review isn't left halfway.
#
# A ticket's runs carry on one claude session (claude --resume), so each keeps everything the earlier ones knew and
# did: the run after a plan approval and each run for review feedback continue the conversation of the run before,
# and get only the new feedback rather than the whole prompt again. Runs only to fix merge conflicts or failing CI
# start a session of their own instead, so that the fix model doesn't read the ticket's whole conversation again, and
# the runs after them go back to the ticket's session. Runs that don't finish are resumed, not started over: a run cut
# short by the usage limit or by the loop stopping (a restart of the service or the machine, a crash) is continued in
# that same session. A run that failed starts a new one, and so does a run whose session can't be
# resumed (see run_on_ticket in agent-loop/run.sh). With AGENT_LOOP_CLEAN=1, the work such a
# run (or a failed one) left in the checkout isn't discarded either: the loop keeps its commits and uncommitted
# changes under refs/ultrakanban/work/<ticket> and puts them back before the ticket's next run, in whichever checkout.
#
# Several loops: to work several tickets at once, run one loop per checkout of the repository, e.g. the clone and git
# worktrees of it (agent-board.sh does this for a board's agentConcurrency), all with the same BOARD, AGENT and
# STATE_DIR. They share the watermarks and the usage-limit pause, and locks in STATE_DIR keep them apart: a loop only
# looks at or runs a ticket while it holds that ticket's lock, so no two loops ever work the same ticket. With
# AGENT_LOOP_CLEAN=1 the default branch is checked out detached (a branch can only be checked out in one worktree),
# and fetches are serialized.
#
# Conflict loops: a loop with CONFLICTS_ONLY=1 claims no tickets and only looks at the tickets in the review column
# whose pull request the board shows with merge conflicts. It starts a run for one when its pull request has conflicts
# now and it has new feedback (the conflicts, or e.g. the "fix conflicts" button's comment), handing over everything
# new on it as usual. Merging one pull request often leaves several others with conflicts: run a few of these beside
# the loops that work the tickets (agent-board.sh runs the board's agentConflictConcurrency of them), and they are fixed
# side by side rather than one after another, while the other loops go on with their tickets. People often comment
# while such a run works: a conflict loop also hands the ticket it last ran the human feedback that came in meanwhile,
# and keeps doing so for as long as more comes in during its runs, rather than leaving it for the other loops.
#
# Hardware limits (see "Hardware guardrails" in docs/agents.md, and Settings > Resources on the board): before each run
# the loop reads the board's limits for agent runs (GET /system/guardrails; Linux only, and only where they are
# supported). A run's slice gets the limits of a single run, if there are any. What the run starts
# with systemd-run goes in that slice too (agent-loop/shims.sh), and what still ends up outside the agents' slice is
# killed (sweep_escaped in agent-loop/run.sh). At most
# maxParallelRuns runs go at once over the loops of all boards: a loop takes a slot (a lock in RUN_SLOTS_DIR) before it
# claims a ticket or starts a run, and holds it until the run is cleaned up after; with none free it claims nothing and
# waits for one. While the disk has less free space than minFreeDiskBytes no run starts, and the board shows that as why
# the agent takes no ticket. A run in Docker gets the limits of a single run, or else its share of the combined ones, on
# its container. While a run in a scope or a container goes on, the loop looks every LIMIT_CHECK_SECONDS whether it hit a
# limit (something in it was killed for memory or refused a process, or the disk is below its minimum), tells the board
# (POST /tickets/:id/limit-hits) and, through a hook of claude's, the agent. The board says when that was one too many:
# then the run is killed and the ticket waits for a person. See agent-loop/guardrails.sh.
#
# Plans: someone gives the board a goal (a plan, made from the New ticket dialog), and its agent turns it into a
# proposal of epics, tags and tickets with their blockers, revised with people's comments until someone approves it,
# which creates them all (see agent-loop/plans.sh). After the feedback on its tickets and before claiming a new one,
# each round the loop takes the plan that has waited longest for a revision (claimed on the board, so two loops never
# take the same one) and runs claude on it at PLAN_EFFORT. Plan runs read the repository but change nothing in it;
# their runs on a plan carry on one claude session, so a revision starts from what the earlier ones read. The board
# counts a plan's failed runs and backs off; a plan whose run someone stopped waits for them.
#
# Run it from the repository the tickets are about, with the ultrakanban skill installed and gh authenticated (no gh
# for a board with a local repository, localRepoPath: it then reads nothing from GitHub, and its runs push their
# branches to origin and open local pull requests on the board):
#
#   KANBAN=http://localhost:4317 BOARD=<board id> scripts/agent-loop.sh
#
# Optional settings (environment variables):
#   AGENT               name of the board's agent; its workers claim tickets as AGENT/MODEL/EFFORT (default: claude)
#   MODEL               Claude model the workers run, an alias or a full name such as claude-opus-5-5, or one that
#                       the endpoint in ANTHROPIC_BASE_URL serves instead, such as qwen3-coder:30b (see docs/agents.md;
#                       default: opus)
#   EFFORT              effort level the workers run at unless the ticket sets its own: low, medium, high, xhigh
#                       or max (default: medium)
#   TODO_COLUMN         column to take new tickets from (default: Todo)
#   BACKLOG_COLUMN      column to take new tickets from when the todo column has none, the board's agentBacklog
#                       setting is on and the in-progress column holds fewer than CLAIM_LIMIT of the agent's tickets
#                       (others' don't count) (default: Backlog)
#   IN_PROGRESS_COLUMN  column to move claimed tickets to (default: In progress)
#   CANCELLED_COLUMN    column for tickets whose pull request was closed without merging (default: Cancelled)
#   IDLE_SECONDS        wait between rounds when there is nothing to do (default: 300); the board can cut it short
#   TICKET_TIMEOUT      stop a run that takes longer than this, as accepted by timeout(1) (default: 4h)
#   TICKET_CHECK_SECONDS  how often a run's ticket is checked for having been taken away from the agent or for a
#                       request to stop the run (which the board also wakes the loop up for, so that takes about a
#                       second), and a heartbeat sent for it; keep it well under 10 minutes (default: 30)
#   RUN_STEP_SECONDS    how often a run's latest tool call and its tool calls so far are read from its output and,
#                       when they changed, sent to the board as the run's step and steps, so the ticket shows what the
#                       run does as it goes; 0 shows only what the run is for (working the ticket, or the feedback it
#                       answers) (default: 10)
#   INHIBIT_SLEEP       1 keeps the machine from suspending or going idle while a run is going (a systemd-logind
#                       inhibitor lock, where systemd-inhibit is available), 0 doesn't (default: 1)
#   RUN_SCOPE           1 starts each run in a systemd scope of its own, where systemd-run can, so that everything it
#                       started is stopped when it ends; 0 stops only what still has the run's marker (default: 1)
#   LIMIT_CHECK_SECONDS how often a run is checked for having hit a hardware limit (default: 3)
#   RETRY_SECONDS       wait before retrying a failed run, doubled after each failure (default: 600)
#   USAGE_CHECK_SECONDS how often, while out of Claude usage, the board's usage report is read to see whether it is
#                       back before the time claude's limit message gave (default: 60)
#   MAX_ATTEMPTS        failed runs in a row before waiting for new feedback (default: 3)
#   MAX_CI_RUNS         runs in a row started only by failing CI, with no human feedback between (default: 2)
#   PR_RECHECK_SECONDS  longest the loop goes on using what it last read of an open pull request (its comments, reviews,
#                       inline comments and checks) while the pull request looks unchanged: same updatedAt and head
#                       commit, and no checks still running. Each round lists the open pull requests with one call per
#                       repository and reads GitHub again only for the ones that changed; this catches what doesn't
#                       change updatedAt, such as a re-run check (default: 600)
#   MAX_CONFLICT_RUNS   runs in a row started only by merge conflicts, with no human feedback between (default: 2)
#   CLAIM_LIMIT         most new tickets claimed whose first run hasn't finished yet (it is going, failed or stopped),
#                       across the loops sharing STATE_DIR: no loop claims another while that many are pending, so
#                       runs that fail right away don't drag the whole todo column into progress (default: 1;
#                       agent-board.sh sets it to the board's agentConcurrency)
#   SKIP_PERMISSIONS    1 passes --dangerously-skip-permissions to claude, 0 doesn't (default: 1)
#   STRICT_MCP          1 passes --strict-mcp-config to claude, so runs load no MCP servers (the account's connectors,
#                       plugins' or the repository's) except those given with --mcp-config in CLAUDE_ARGS: their tools
#                       and instructions are sent with every request of a run. 0 loads them as usual (default: 1)
#   DISALLOWED_TOOLS    Claude Code tools the runs don't get, separated by spaces: every tool's definition is sent with
#                       each request of a run, and a run started by the loop has no use for these. Empty gives the runs
#                       every tool (default: ScheduleWakeup CronCreate CronDelete CronList RemoteTrigger
#                       PushNotification ListAgents SendMessage EnterWorktree ExitWorktree DesignSync)
#   CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS, BASH_MAX_OUTPUT_LENGTH
#                       the most tokens of a file one Read returns to a run, and the most characters of a command's
#                       output it sees: whatever a run reads is sent again with each of its later requests, so a big
#                       read costs many times its size (default: 10000 and 15000; Claude Code's own are 25000 and 30000)
#   DOCKER              command that runs the containers of a board or ticket with agentDocker on (default: docker,
#                       or podman when docker isn't installed; podman works as it is, rootless or not)
#   DOCKER_IMAGE        image those runs use: it needs claude, git and gh, and whatever the repository's builds and
#                       tests need. The default, ultrakanban-agent, is built from run.sh's DOCKERFILE (Node.js, claude,
#                       git, gh, jq, curl) the first time a run needs it (default: ultrakanban-agent)
#   DOCKER_ARGS         extra arguments for docker run, separated by spaces, e.g. --memory 8g --cpus 4.
#                       They replace the limits a container gets from the board's hardware limits
#   CLAUDE_ARGS         extra arguments for claude; set the model and effort with MODEL and EFFORT, not here
#   AGENT_API_KEY       a Claude API key (Claude Console) runs go on once Claude usage runs out, when the board allows
#                       it (Overview → Claude usage, "When usage runs out"): passed to those runs only, as
#                       ANTHROPIC_API_KEY, with the board's spending cap (--max-budget-usd). Never sent to the board
#   AGENT_API_KEY_FILE  file with the API key saved in the app, which goes before AGENT_API_KEY; agent-board.sh sets it
#   STATE_DIR           where watermarks are kept (default: $XDG_STATE_HOME/ultrakanban-agent-loop/BOARD-AGENT)
#   AGENT_LOOP_CLEAN    1 when running in a dedicated clone: before each run the loop fetches, discards local
#                       changes and checks out the default branch (or the pull request's branch for feedback runs).
#                       agent-board.sh sets it. Leave it unset in a working copy of your own.
#   MAX_BUILD_GB        with AGENT_LOOP_CLEAN=1, the most GB of ignored files (build output such as target/ or
#                       node_modules/) a checkout keeps between runs; over it, they are all removed before the next
#                       run, which then builds from scratch. 0 never removes them (default: 20)
#   CONFLICTS_ONLY      1 makes this a conflict loop (see "Conflict loops" above), 0 doesn't (default: 0)
#   PLANS               1 has the loop draft and revise the board's plans (see "Plans" above), 0 leaves them to
#                       other loops or to people (default: 1)
#   PLAN_EFFORT         effort level of the runs on a plan that doesn't set one: planning is worth thinking hard
#                       about (default: high; the model is the plan's, or MODEL)
#   LOOP_ID             label for this loop's log lines when several loops work the board (agent-board.sh numbers them)
#   RUN_SLOTS_DIR       where the loops of all boards on this machine keep the locks of the run slots (see "Hardware limits"
#                       above; default: run-slots in $ULTRAKANBAN_AGENT_HOME, or in $XDG_DATA_HOME/ultrakanban-agent)
#   WATCH_FILES         files separated by ":"; when one of them changes, the loop exits with status 75 before its next
#                       run, so it can be started again with the new version (agent-board.sh sets it to the installed
#                       scripts and skill)
#
# Not settings, but set by the loop for each run that is under hardware limits, so what it starts can go by them: its own
# limits, or those it shares with all runs, in bytes and counts. Changing them changes no limit.
#   ULTRAKANBAN_MEMORY_MAX, ULTRAKANBAN_CPUS, ULTRAKANBAN_TASKS_MAX
#
# Requires curl, jq, gh (except for a board with a local repository), timeout (coreutils), flock and uuidgen
# (util-linux) and claude. Logs go to stdout. Stop it with Ctrl-C or SIGTERM.

set -uo pipefail

: "${KANBAN:?set KANBAN to the board server, e.g. http://localhost:4317}"
: "${BOARD:?set BOARD to the board id}"
AGENT=${AGENT:-claude}
MODEL=${MODEL:-opus}
EFFORT=${EFFORT:-medium}
WORKER="$AGENT/$MODEL/$EFFORT"
# The model, effort and name of the run being prepared; use_worker sets them per ticket.
model=$MODEL
effort=$EFFORT
worker=$WORKER
LOOP_ACTOR="$AGENT-loop"
MARKER="<!-- ultrakanban:$AGENT -->"
TODO_COLUMN=${TODO_COLUMN:-Todo}
BACKLOG_COLUMN=${BACKLOG_COLUMN:-Backlog}
IN_PROGRESS_COLUMN=${IN_PROGRESS_COLUMN:-In progress}
CANCELLED_COLUMN=${CANCELLED_COLUMN:-Cancelled}
IDLE_SECONDS=${IDLE_SECONDS:-300}
TICKET_TIMEOUT=${TICKET_TIMEOUT:-4h}
TICKET_CHECK_SECONDS=${TICKET_CHECK_SECONDS:-30}
RUN_STEP_SECONDS=${RUN_STEP_SECONDS:-10}
INHIBIT_SLEEP=${INHIBIT_SLEEP:-1}
RUN_SCOPE=${RUN_SCOPE:-1}
RETRY_SECONDS=${RETRY_SECONDS:-600}
USAGE_CHECK_SECONDS=${USAGE_CHECK_SECONDS:-60}
MAX_ATTEMPTS=${MAX_ATTEMPTS:-3}
MAX_CI_RUNS=${MAX_CI_RUNS:-2}
PR_RECHECK_SECONDS=${PR_RECHECK_SECONDS:-600}
MAX_CONFLICT_RUNS=${MAX_CONFLICT_RUNS:-2}
MAX_BUILD_GB=${MAX_BUILD_GB:-20}
CLAIM_LIMIT=${CLAIM_LIMIT:-1}
CONFLICTS_ONLY=${CONFLICTS_ONLY:-0}
PLANS=${PLANS:-1}
PLAN_EFFORT=${PLAN_EFFORT:-high}
# Check output or annotations that mean CI itself didn't run, not that the code failed.
INFRA_PATTERN='billing|spending limit|payments have failed|account is locked|account has been locked'
INFRA_PATTERN+='|was not started|minutes quota|exceeded .*(minutes|quota)'
# What claude prints when the account is out of Claude usage, e.g. "You've hit your session limit · resets 2:50pm
# (America/New_York)" or "You've hit your 5-hour limit · resets 5:20am (America/New_York)".
USAGE_LIMIT_PATTERN="hit your [a-z0-9 -]*limit|usage limit|limit reached|out of (extra )?usage"
# What claude prints when a run on the API key (AGENT_API_KEY) is out of API credits.
API_CREDIT_PATTERN="credit balance is too low|insufficient credit"
STATE_DIR=${STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/ultrakanban-agent-loop/$BOARD-${AGENT//\//_}}
read -r -a claude_args <<<"${CLAUDE_ARGS:-}"
if [[ ${SKIP_PERMISSIONS:-1} == 1 ]]; then
  claude_args+=(--dangerously-skip-permissions)
fi
if [[ ${STRICT_MCP:-1} == 1 ]]; then
  claude_args+=(--strict-mcp-config)
fi
DISALLOWED_TOOLS=${DISALLOWED_TOOLS-ScheduleWakeup CronCreate CronDelete CronList RemoteTrigger PushNotification \
ListAgents SendMessage EnterWorktree ExitWorktree DesignSync}
read -r -a disallowed <<<"$DISALLOWED_TOOLS"
if ((${#disallowed[@]})); then
  claude_args+=(--disallowedTools "$(IFS=,; echo "${disallowed[*]}")")
fi
if [[ -z ${DOCKER:-} ]]; then
  DOCKER=docker
  command -v docker >/dev/null || ! command -v podman >/dev/null || DOCKER=podman
fi
DOCKER_IMAGE=${DOCKER_IMAGE:-ultrakanban-agent}
export CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS=${CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS:-10000}
export BASH_MAX_OUTPUT_LENGTH=${BASH_MAX_OUTPUT_LENGTH:-15000}
mkdir -p "$STATE_DIR/github" || exit 1

# The rest of the loop is split into parts by what they do, so that changing one means reading only that part.
parts=$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/agent-loop
for part in triage board ci checkout guardrails run tickets plans; do
  [[ -r $parts/$part.sh ]] || { echo "agent-loop: $parts/$part.sh is missing" >&2; exit 1; }
  # shellcheck source=/dev/null
  . "$parts/$part.sh"
done

# Waits the given number of seconds in the background, so a signal ends the wait at once.
pause() {
  sleep "$1" &
  sleeper=$!
  wait "$sleeper"
  sleeper=
}

# Where wake-ups are recorded: a file that exists when the board woke the loop up since idle last looked. A listener
# runs for the whole life of the loop, so a wake-up that arrives during triage or a run is kept, not lost.
WAKE_FILE=$STATE_DIR/wake.$$
# The same for the run going on (wait_for_check), which looks at its ticket at once when woken, as someone may have
# asked for it to stop. A file of its own, so that doesn't take the wake-up from idle.
RUN_WAKE_FILE=$STATE_DIR/wake-run.$$

# Reads the board's event stream and sets the wake flags on each `wake` event (sent for a person's feedback on a ticket
# the agent holds, and by buttons such as the review column's "fix conflicts"). Reconnects when the stream ends.
listen_for_wakes() {
  local line
  while true; do
    while IFS= read -r line; do
      [[ $line == 'event: wake' ]] && : >"$WAKE_FILE" && : >"$RUN_WAKE_FILE"
    done < <(exec curl -sfN "$KANBAN/api/events?board=$BOARD" 2>/dev/null)
    sleep 5
  done
}

# Waits the given number of seconds, or less when the wake flag is set (or gets set meanwhile); clears the flag, and
# doesn't wait at all when it was already set. Waits them out anyway if the stream can't be read.
idle() {
  local end=$((SECONDS + $1))
  while ((SECONDS < end)); do
    if [[ -e $WAKE_FILE ]]; then
      rm -f "$WAKE_FILE"
      log "woken up from the board"
      return
    fi
    pause 1
    # Waiting for a run slot: takes one as soon as it is free, for the round that follows.
    if [[ -n $slot_wanted ]] && (((end - SECONDS) % 2 == 0)) && take_slot; then return; fi
  done
}

# Stops the wake listener, if it runs: its curl first, which would otherwise go on reading the stream.
stop_listener() {
  [[ -n $listener ]] || return 0
  pkill -P "$listener" 2>/dev/null
  kill "$listener" 2>/dev/null
  listener=
  rm -f "$WAKE_FILE" "$RUN_WAKE_FILE"
}

sleeper=
listener=
# Set when Claude usage runs out: no run starts before this time (seconds since the epoch). Kept in PAUSE_FILE, so
# the other loops working the board wait too.
paused_until=0
# Set while a run goes on the agents' API key, Claude usage having run out: what it may spend (see use_api_key).
api_key_budget=
# The pending claims last reported as holding back claim_next, so the log says it once rather than every round.
claim_held=
# Set while the usage reserve holds back claim_next, so the log says it once rather than every round.
reserve_held=
# The tickets waiting for their model's own usage (see model_pause_file), with until when, so the log says it once.
declare -A model_held=()
# In a conflict loop, the ticket it last ran: its new human feedback is this loop's to handle (see handle_feedback).
followup=
# The GitHub account the agent posts from, once read (see read_pr_feedback).
gh_login=
# The run in progress and the process watching its ticket (see run_claude), if any.
running=
watcher=
# Set by the trap: a run in progress is stopped, then run_claude ends and records it as loop_stopped (end_run,
# stop_leftovers, record_run), and run_on_ticket keeps when it ran (the state's runs) before the loop exits.
stopping=
trap 'log "stopped"; stop_listener; kill $sleeper $watcher 2>/dev/null
  if [[ -n $running ]]; then stopping=1; kill $running 2>/dev/null; else exit 0; fi' INT TERM
# However the loop exits (a signal, its scripts being updated, an error), the listener goes with it.
trap 'stop_listener; release_slot' EXIT

# `agent-loop.sh save-work` only keeps the work of an unfinished run in the current checkout (see save_work):
# agent-board.sh does this before it removes a worktree.
if [[ ${1:-} == save-work ]]; then
  save_work
  exit
fi

check_scopes
rm -f "$WAKE_FILE" "$RUN_WAKE_FILE"
listen_for_wakes &
listener=$!

# The files in WATCH_FILES as they are now, to tell when one of them is replaced or changed.
watched() {
  local files file
  IFS=: read -r -a files <<<"${WATCH_FILES:-}"
  for file in ${files[@]+"${files[@]}"}; do
    stat -c '%n %i %Y %s' "$file" 2>/dev/null || printf '%s missing\n' "$file"
  done
}
watching=$(watched)

if [[ $CONFLICTS_ONLY == 1 ]]; then
  log "fixing the merge conflicts of $AGENT's pull requests on board $BOARD as $WORKER (or with the model and effort a \
ticket asks for)"
else
  log "working board $BOARD as $AGENT, claiming tickets as $WORKER (or with the model and effort a ticket asks for)"
fi
# A run stopped along with the loop left its work here; keep it now, so whichever loop resumes the ticket gets it back.
if [[ ${AGENT_LOOP_CLEAN:-0} == 1 ]]; then save_work; fi
while true; do
  # Waits out a usage-limit pause a little at a time, to resume as soon as usage is back.
  if paused && ! usage_back; then
    release_slot
    slot_wanted=
    left=$((paused_until - $(date +%s)))
    pause "$((left < USAGE_CHECK_SECONDS ? left : USAGE_CHECK_SECONDS))"
    continue
  fi
  if [[ $(watched) != "$watching" ]]; then
    log "the agent scripts were updated; stopping to start again with the new ones"
    exit 75
  fi
  lift_model_pauses
  refresh_board
  clear_requested_build_output
  if handle_feedback || handle_plans || claim_next; then
    # A loop of another board that waits for the slot takes it before this one goes on (see idle).
    release_slot && pause 3
  else
    release_slot
    idle "$IDLE_SECONDS"
  fi
done
