#!/usr/bin/env bash
# Checks what an expired GitHub login does: a run whose checkout can't be updated fails on its ticket without ending the
# loop, whatever the previous run printed, and the supervisor's check-in says there is no login rather than sending
# GitHub's error as one: bash scripts/agent-loop/github-login-test.sh
# As in agent-loop.sh: a variable that was never set ends the loop.
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STATE_DIR=$(mktemp -d) || exit 1
trap 'rm -rf "$STATE_DIR"' EXIT
PAUSE_FILE=$STATE_DIR/paused-until MAX_ATTEMPTS=3 BOARD=b AGENT=claude AGENT_LOOP_CLEAN=1
model=opus effort=high worker=claude/opus/high api_key_budget='' stopping=''
# shellcheck source=board.sh
source "$here/board.sh"
# shellcheck source=run.sh
source "$here/run.sh"
eval "$(grep -E '^(USAGE_LIMIT|API_CREDIT)_PATTERN=' "$here/../agent-loop.sh")"

fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}

log() { :; }
use_api_key() { :; }
reserve_hold() { return 1; }
remove_scratch() { :; }
note() { printf '%s\n' "$2" >"$STATE_DIR/note"; }
run_claude() { echo ran >"$STATE_DIR/ran"; }
# git can't log in to fetch.
checkout() { return 1; }

# In a subshell, which an unset variable ends as it does the loop.
failed_checkout() {
  rm -f "$STATE_DIR/note"
  (
    [[ -z ${1:-} ]] || claude_result=$1
    run_on_ticket x "Ticket x is already yours." '{}' fp
    echo "went on"
  ) 2>&1
}
check "the loop goes on after a checkout that failed" "$(failed_checkout)" "went on"
check "without running claude" "$([[ -e $STATE_DIR/ran ]] && echo ran || echo no)" no
check "the failure counts on the ticket" "$(read_state x | jq -r .failures)" 1
check "and its comment says why" "$(grep -c "Can't update the checkout" "$STATE_DIR/note")" 1
check "a limit the previous run reached isn't taken for this one's" \
  "$(failed_checkout "You've hit your 5-hour limit") $([[ -e $PAUSE_FILE ]] && echo paused || echo running)" "went on running"

# The supervisor's check-in.
eval "$(sed -n '/^report_agents() {$/,/^}$/p' "$here/../agent-supervisor.sh")"
KANBAN=http://board CLAUDE_USAGE_SECONDS=300 runs_in=machine login_pid='' CLAUDE_CODE_OAUTH_TOKEN=token
api_key_fields() { echo '{"apiKey":false,"apiKeySource":null}'; }
timeout() { shift && "$@"; }
git() { echo Someone; }
send() { printf '%s' "$2" >"$STATE_DIR/agents" && echo '{}'; }
check_in() { last_agents='' && report_agents && jq -r '.githubLogin' "$STATE_DIR/agents"; }
gh() { echo '{"message": "Requires authentication", "status": "401"}' && return 1; }
check "a check-in without a GitHub login says so" "$(check_in)" null
gh() { echo someone; }
check "and one with a login names it" "$(check_in)" someone
exit $fail
