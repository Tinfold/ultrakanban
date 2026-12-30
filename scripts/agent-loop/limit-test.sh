#!/usr/bin/env bash
# Checks that a run a usage limit turned down reads as one, whatever claude's message says (note_rejected and
# RUN_SUMMARY's rejected): bash scripts/agent-loop/limit-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=run.sh
source "$here/run.sh"
eval "$(grep '^USAGE_LIMIT_PATTERN=' "$here/../agent-loop.sh")"

fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}
event() { printf '{"type":"rate_limit_event","rate_limit_info":{"status":"%s","resetsAt":4102444800,"rateLimitType":"five_hour"}}\n' "$1"; }
summary() { jq -cnR --arg cwd "$PWD" "$RUN_SUMMARY"; }

check "a rejected request is kept" "$(event rejected | summary | jq -r .rejected.resetsAt)" 4102444800
check "a later allowed one clears it" "$({ event rejected; event allowed; } | summary | jq -c .rejected)" null

# Sets code and claude_result as run_claude's caller would see them.
noted() {
  local code=$1 claude_result=$2
  note_rejected "${4:-}" "$3"
  printf '%s %s' "$code" "$(head -n 1 <<<"$claude_result")"
}
rejected=$(event rejected | summary)
check "an unknown message reads as a usage limit" "$(noted 1 'Something new' "$rejected")" \
  "1 usage limit reached: five_hour|4102444800"
check "a known one stays" "$(noted 1 "You've hit your session limit" "$rejected")" "1 You've hit your session limit"
check "without a rejection nothing changes" "$(noted 1 'Boom' '{}')" "1 Boom"
in_progress() { [[ $1 == working ]]; }
check "a run cut short mid-ticket didn't finish" "$(noted 0 'Wrapping up' "$rejected" working)" \
  "1 usage limit reached: five_hour|4102444800"
check "one that finished its ticket did" "$(noted 0 'Done' "$rejected" submitted)" "0 Done"
exit $fail
