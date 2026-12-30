#!/usr/bin/env bash
# Checks the runs of a repeating ticket: the prompt says what a repeat run is (and says nothing of it for a first run),
# and it starts with a new claude session and none of the last run's unfinished work, also when the ticket went to the
# done column and came back while the loop was stopped: bash scripts/agent-loop/repeat-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
# Before board.sh, which uses it as it loads.
STATE_DIR=$tmp/state
# shellcheck source=triage.sh
source "$here/triage.sh"
# shellcheck source=board.sh
source "$here/board.sh"
# shellcheck source=checkout.sh
source "$here/checkout.sh"
# shellcheck source=guardrails.sh
source "$here/guardrails.sh"
# shellcheck source=run.sh
source "$here/run.sh"
# shellcheck source=tickets.sh
source "$here/tickets.sh"

unset GIT_DIR GIT_WORK_TREE GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL EMAIL
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=$tmp/gitconfig
printf '[init]\n\tdefaultBranch = main\n[user]\n\tname = Someone\n\temail = someone@example.com\n' >"$GIT_CONFIG_GLOBAL"
{
  git init --quiet "$tmp/origin" && git -C "$tmp/origin" commit --quiet --allow-empty -m first &&
    git clone --quiet "$tmp/origin" "$tmp/clone"
} || exit 1
# The loop's checkouts discard local changes, so never anywhere but in the clone made here.
cd "$tmp/clone" || exit 1

STATE_DIR=$tmp/state PAUSE_FILE=$tmp/state/paused-until
mkdir -p "$STATE_DIR/github"
AGENT=claude LOOP_ACTOR=claude-loop MODEL=opus EFFORT=high WORKER=claude/opus/high BOARD=b KANBAN=http://kanban
TODO_COLUMN=Todo BACKLOG_COLUMN=Backlog IN_PROGRESS_COLUMN='In progress' CANCELLED_COLUMN=Cancelled
CONFLICTS_ONLY=0 CLAIM_LIMIT=1 MAX_BUILD_GB=0 AGENT_LOOP_CLEAN=1 claim_held='' reserve_held='' stopping=''
declare -A model_held=()

# The board, with no ticket held by the agent; claim-next answers with $the_ticket.
the_ticket=
get() {
  case $1 in
    /boards/b\?*)
      echo '{"board": {"doneColumnId": "d"}, "columns": [{"id": "t", "name": "Todo"},
        {"id": "p", "name": "In progress"}, {"id": "d", "name": "Done"}],
        "tickets": [{"id": "x", "number": 1, "columnId": "t", "assignee": null}]}'
      ;;
    /tickets/x) printf '%s\n' "$the_ticket" ;;
    *) echo '[]' ;;
  esac
}
post() { printf '%s\n200\n' "$the_ticket"; }
log() { :; }
use_api_key() { :; }
intro() { echo INTRO; }
# Stands in for claude: keeps the prompt and how the session was started.
got_prompt='' got_start=''
run_claude() { got_prompt=$2 got_start=$3; }

# a_ticket <repeat runs, or - for a ticket that doesn't repeat> [pull request url]
a_ticket() {
  the_ticket=$(jq -nc --arg runs "$1" --arg pr "${2:-}" '{id: "x", number: 1, title: "A", version: 1,
    repeat: (if $runs == "-" then null else {runs: ($runs | tonumber)} end),
    pullRequest: (if $pr == "" then null else {url: $pr} end)}')
}
claim() {
  got_prompt='' got_start=''
  claim_next
}
fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}
has() { if [[ $got_prompt == *"$1"* ]]; then echo yes; else echo no; fi; }
note='new run of a repeating ticket'

a_ticket -
claim
check "a ticket that doesn't repeat has no note" "$got_start $(has "$note")" "--session-id no"
a_ticket 0
claim
check "nor does the first run of one that does" "$got_start $(has "$note")" "--session-id no"
a_ticket 1
claim
check "a repeat run has it" "$(has "$note")" yes
check "which says where the earlier runs end" "$(has 'before the latest `repeated` entry')" yes
check "to use a new branch" "$(has 'on a new branch with a new name')" yes
check "and that it may need no pull request" "$(has 'submit it for review without a pull request')" yes

# The claim's run failed, so the retry is a new session that didn't get the claim's prompt.
write_state x '{"claim": true}'
got_prompt=''
run_on_ticket x "Ticket x is already yours." '{}' fp
check "a retry has the note too" "$(has "$note")" yes

a_ticket 1 https://github.com/o/r/pull/2
claim
check "a run with a pull request of its own keeps to it" \
  "$(has "$note") $(has "pull/2, is this run's own") $(has 'on a new branch')" "yes yes no"

# What a run the loop was stopped in leaves behind: its session in the state, and its work in the checkout.
stopped_run() {
  write_state x '{"session": {"id": "old"}}'
  printf 'x %s\n' "$(git rev-parse HEAD)" >"$(run_file)"
  echo unfinished >left-over
}
work() { git rev-parse --verify --quiet refs/ultrakanban/work/x >/dev/null && echo kept || echo dropped; }

# The ticket went to done and was sent back before the loop started again, which first keeps the work (save_work, as
# agent-loop.sh does) and then finds the ticket unassigned.
stopped_run
save_work
check "a stopped run's work is kept when the loop starts" "$(work)" kept
board_json=''
handle_feedback
check "and forgotten with its session once the ticket isn't held" \
  "$(work) $([[ -e $(state_file x) ]] && echo state || echo none)" "dropped none"
a_ticket 1
claim
check "so the repeat run starts afresh" "$got_start $(has "unfinished work") $([[ -e left-over ]] && echo old || echo clean)" \
  "--session-id no clean"

# The same, but the ticket is claimed before a round could forget it.
stopped_run
claim
check "also when claimed before that" \
  "$got_start $(has "unfinished work") $(work) $([[ -e left-over ]] && echo old || echo clean)" "--session-id no dropped clean"
exit $fail
