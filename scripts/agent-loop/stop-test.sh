#!/usr/bin/env bash
# Checks that Stop kills a run at once with everything it started, with a stub claude whose children ignore SIGTERM: a
# ticket's run and a plan's, woken by the board and at the next heartbeat, with and without a systemd scope, and in a
# container; and that the run's changes are kept for the next run: bash scripts/agent-loop/stop-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
tmp=$(mktemp -d) || exit 1
# Before board.sh, which uses it as it loads.
STATE_DIR=$tmp/state
for part in triage board checkout guardrails run tickets plans; do
  # shellcheck source=/dev/null
  source "$here/$part.sh"
done
# What each run leaves for the checks: a link to a directory of its own (see stopped_run).
this_run=$tmp/this-run
# Kills whatever a failed check left running.
trap 'kill -KILL $(cat "$tmp"/run-*/pids/* 2>/dev/null) 2>/dev/null; rm -rf "$tmp"' EXIT

unset GIT_DIR GIT_WORK_TREE GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL EMAIL
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=$tmp/gitconfig
printf '[init]\n\tdefaultBranch = main\n[user]\n\tname = Someone\n\temail = someone@example.com\n' >"$GIT_CONFIG_GLOBAL"
{
  git init --quiet "$tmp/origin" && git -C "$tmp/origin" commit --quiet --allow-empty -m first &&
    git clone --quiet "$tmp/origin" "$tmp/clone"
} || exit 1
# The loop's checkouts discard local changes, so never anywhere but in the clone made here.
cd "$tmp/clone" || exit 1

PAUSE_FILE=$STATE_DIR/paused-until RUN_WAKE_FILE=$STATE_DIR/wake-run
mkdir -p "$STATE_DIR/github"
AGENT=claude LOOP_ACTOR=claude-loop MODEL=opus EFFORT=high WORKER=claude/opus/high BOARD=b KANBAN=http://kanban.invalid
worker=$WORKER model=$MODEL effort=$EFFORT PLANS=1 PLAN_EFFORT=high paused_until=0
TODO_COLUMN=Todo BACKLOG_COLUMN=Backlog IN_PROGRESS_COLUMN='In progress' CANCELLED_COLUMN=Cancelled
CONFLICTS_ONLY=0 CLAIM_LIMIT=1 MAX_BUILD_GB=0 AGENT_LOOP_CLEAN=1 claim_held='' reserve_held='' stopping=''
declare -A model_held=()
IDLE_SECONDS=1 TICKET_TIMEOUT=20 RUN_STEP_SECONDS=0 INHIBIT_SLEEP=0 RUN_SCOPE=0
RETRY_SECONDS=600 MAX_ATTEMPTS=3 MAX_CI_RUNS=2 MAX_CONFLICT_RUNS=2 MARKER='<!-- ultrakanban:claude -->'
USAGE_LIMIT_PATTERN='usage limit' API_CREDIT_PATTERN='credit balance' api_key_budget='' gh_login='' followup=''
running='' watcher='' scope_base=() scope_part_of='' claude_args=()
DOCKER=$tmp/bin/docker DOCKER_IMAGE=image

# The stub claude, only on this test's PATH: changes a file, leaves a git lock as a git killed halfway does, starts
# processes that ignore SIGTERM (its own child, one in a session of its own, one without the run's environment, and
# with a scope also one that is no longer its descendant either) and goes on until it is killed.
mkdir "$tmp/bin"
cat >"$tmp/stubborn" <<STUB
#!/usr/bin/env bash
trap '' TERM
echo \$\$ >"$this_run/pids/\$1"
for ((i = 0; i < 100; i++)); do sleep 0.2; done
STUB
cat >"$tmp/bin/claude" <<STUB
#!/usr/bin/env bash
cat >/dev/null
echo changed >work
touch "\$(git rev-parse --git-path index.lock)"
"$tmp/stubborn" child &
setsid "$tmp/stubborn" session &
env -i PATH="\$PATH" "$tmp/stubborn" bare &
[[ ! -e "$tmp/scoped" ]] || (env -i PATH="\$PATH" setsid "$tmp/stubborn" orphan &)
exec "$tmp/stubborn" claude
STUB
# The stub docker runs the command after the image, and notes the containers it is told to remove.
cat >"$tmp/bin/docker" <<STUB
#!/usr/bin/env bash
case \$1 in
  run) while [[ \$1 != image ]]; do shift; done; shift; exec "\$@" ;;
  rm) echo "\$*" >>"$this_run/removed" ;;
esac
STUB
chmod +x "$tmp/stubborn" "$tmp/bin/claude" "$tmp/bin/docker"
PATH=$tmp/bin:$PATH

# The board, with the ticket x in Todo and the plan p. Heartbeats answer that Someone asked to stop once $this_run/stop is
# there.
in_docker=false
the_ticket() {
  jq -nc --argjson docker "$in_docker" '{id: "x", number: 1, title: "A", version: 1, columnId: "t", tagIds: [],
    pullRequest: null, assignee: null, agentDocker: $docker}'
}
get() {
  case $1 in
    /boards/b\?*)
      jq -nc --argjson ticket "$(the_ticket)" '{board: {doneColumnId: "d", reviewColumnId: "r", approvalSize: "S"},
        columns: [{id: "t", name: "Todo", position: 0}, {id: "p", name: "In progress", position: 1},
          {id: "r", name: "In review", position: 2}, {id: "d", name: "Done", position: 3}],
        tags: [], tickets: [$ticket]}'
      ;;
    /tickets/x) the_ticket ;;
    /plans/p) echo '{"revision": 0}' ;;
    *) echo '[]' ;;
  esac
}
post() {
  case $1 in
    */heartbeat)
      echo beat >>"$this_run/beats"
      if [[ -e $this_run/stop ]]; then echo '{"stopRequested": {"by": "Someone"}}'; else echo '{"stopRequested": null}'; fi
      ;;
    */plans/claim-next) echo '{"id": "p", "number": 1, "title": "P", "revision": 0, "feedback": []}' ;;
    *) the_ticket ;;
  esac
  echo 200
}
log() { printf '%s\n' "$*" >>"$this_run/log"; }
use_api_key() { return 1; }
end_run() { :; }
record_run() { run_outcome "$2" >"$this_run/outcome"; }
note() { printf '%s\n' "$2" >>"$this_run/notes"; }

fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}
now_ms() { date +%s%3N; }
# How many of the run's processes have started, and the names of those that are still there.
started() { find "$this_run/pids" -type f -size +0 | wc -l | xargs; }
alive() {
  local file
  for file in "$this_run"/pids/*; do kill -0 "$(<"$file")" 2>/dev/null && printf '%s ' "${file##*/}"; done
}
# stopped_run <claim_next or handle_plans> <processes> <wake or no-wake> <ms>: starts a run, asks for it to stop once
# all its processes are there, waking the loop or not, and gives them the time to be gone. Sets left to those that
# aren't.
runs=0
stopped_run() {
  local loop i start
  runs=$((runs + 1))
  mkdir -p "$tmp/run-$runs/pids" && ln -sfn "$tmp/run-$runs" "$this_run"
  rm -f "$RUN_WAKE_FILE" "$(state_file x)" "$(state_file plan-p)"
  git update-ref -d refs/ultrakanban/work/x
  board_json=''
  "$1" >"$this_run/out" 2>&1 &
  loop=$!
  for ((i = 0; i < 100; i++)); do
    [[ $(started) == "$2" && -s $this_run/beats ]] && break
    sleep 0.1
  done
  check "  its processes started" "$(started)" "$2"
  # Past the first heartbeat, which would see the request by itself.
  sleep 0.5
  touch "$this_run/stop"
  [[ $3 != wake ]] || : >"$RUN_WAKE_FILE"
  start=$(now_ms)
  while left=$(alive) && [[ -n $left ]] && (($(now_ms) - start < $4)); do sleep 0.05; done
  echo "     (after $(($(now_ms) - start)) ms)"
  # shellcheck disable=SC2046
  [[ -z $left ]] || kill -KILL $(cat "$this_run"/pids/*) 2>/dev/null
  wait "$loop"
}
kept() { git show refs/ultrakanban/work/x:work 2>/dev/null; }

TICKET_CHECK_SECONDS=30
echo "A ticket's run, with the loop woken up:"
stopped_run claim_next 4 wake 2000
check "  nothing is left within 2 seconds" "$left" ""
check "  it ended as asked for" "$(cat "$this_run/outcome")" stop_requested
check "  the ticket says who stopped it" "$(grep -c "at Someone's request" "$this_run/notes")" 1
check "  its changes are kept, despite a git lock left behind" "$(kept)" changed
check "  bash doesn't report the kill" "$(grep -c Killed "$this_run/out")" 0

echo "A plan's run, with the loop woken up:"
stopped_run handle_plans 4 wake 2000
check "  nothing is left within 2 seconds" "$left" ""
check "  the plan's state says who stopped it" "$(jq -r .why "$(state_file plan-p)")" "Someone stopped it"

echo "In a container, with the loop woken up:"
in_docker=true
stopped_run claim_next 4 wake 2000
in_docker=false
check "  nothing is left within 2 seconds" "$left" ""
check "  the container is removed" "$(head -n 1 "$this_run/removed")" "rm --force $(container x)"

TICKET_CHECK_SECONDS=3
echo "Without the event stream (a heartbeat every 3 seconds):"
stopped_run claim_next 4 no-wake 5000
check "  a ticket's run is gone within 2 seconds of the heartbeat" "$left" ""
check "  its changes are kept" "$(kept)" changed
stopped_run handle_plans 4 no-wake 5000
check "  a plan's run is gone within 2 seconds of the heartbeat" "$left" ""

TICKET_CHECK_SECONDS=30 RUN_SCOPE=1
check_scopes
if ((${#scope_base[@]})); then
  echo "In a systemd scope, with the loop woken up:"
  touch "$tmp/scoped"
  stopped_run claim_next 5 wake 2000
  check "  nothing is left within 2 seconds" "$left" ""
  check "  its changes are kept" "$(kept)" changed
else
  echo "skip a run in a systemd scope: systemd-run can't start one here"
fi
exit "$fail"
