#!/usr/bin/env bash
# Checks the pause of one model's runs when its own usage runs out (e.g. the week's Fable usage), apart from the whole
# plan's: telling such a limit from the others, the models claim-next skips, and claims waiting for their model not
# holding back the others: bash scripts/agent-loop/model-pause-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
STATE_DIR=$(mktemp -d)
trap 'rm -rf "$STATE_DIR"' EXIT
# shellcheck source=board.sh
source "$here/board.sh"
# shellcheck source=tickets.sh
source "$here/tickets.sh"
log() { :; }

fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}

# The board's usage report, for get /system/claude-usage.
report='{}'
get() { [[ $1 == /system/claude-usage ]] && printf '%s\n' "$report"; }
fresh=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)
limits() { report=$(jq -nc --arg at "$fresh" --argjson limits "$1" '{limitsAt: $at, reportedAt: $at, error: null, limits: $limits}'); }

# The messages claude prints when usage runs out are taken for a usage limit, not a failed run.
eval "$(grep '^USAGE_LIMIT_PATTERN=' "$here/../agent-loop.sh")"
for message in "You've hit your 5-hour limit · resets 5:20am (America/New_York)" \
  "You've hit your session limit · resets 2:50pm" "You've hit your weekly limit" "You've hit your Fable limit"; do
  check "a usage limit: $message" "$(grep -qiE "$USAGE_LIMIT_PATTERN" <<<"$message" && echo limit)" limit
done
check "a 5-hour limit pauses the whole plan" "$(model_alias "You've hit your 5-hour limit" || echo plan)" plan

check "alias of an alias" "$(model_alias fable)" fable
check "alias of a full name" "$(model_alias claude-fable-5-2)" fable
check "alias of a limit" "$(model_alias 'Week, Opus')" opus
check "alias in a message" "$(model_alias "You've hit your Fable limit · resets 2:50pm")" fable
check "no alias for other models" "$(model_alias qwen3-coder:30b || echo none)" none
check "no alias inside a word" "$(model_alias fableish || echo none)" none

model=fable
limits '[]'
check "a message naming the run's model" "$(limit_model "You've hit your Fable limit · resets 2:50pm")" fable
check "a message naming no model, no report" "$(limit_model "You've hit your session limit" || echo plan)" plan
limits '[{"label": "Week, Fable", "percent": 100}, {"label": "Week, all models", "percent": 60}]'
check "the report shows the model's own week used up" "$(limit_model "You've hit your weekly limit")" fable
limits '[{"label": "Week, Fable", "percent": 100}, {"label": "Current session", "percent": 100}]'
check "the session is used up too" "$(limit_model "You've hit your weekly limit" || echo plan)" plan
model=sonnet
limits '[{"label": "Week, Fable", "percent": 100}]'
check "another model's week is used up" "$(limit_model "You've hit your weekly limit" || echo plan)" plan

check "no models paused" "$(paused_models)" '[]'
date -d '+1 hour' +%s >"$(model_pause_file fable)"
date -d '-1 minute' +%s >"$(model_pause_file opus)"
check "a model paused until later" "$(paused_models)" '["fable"]'
model_paused claude-fable-5-2 && got=paused || got=running
check "runs on that model wait" "$got" paused
model_paused sonnet && got=paused || got=running
check "runs on others go on" "$got" running
lift_model_pauses
check "an ended pause is lifted" "$([[ -e $(model_pause_file opus) ]] && echo kept || echo lifted)" lifted
check "a pause that goes on is kept" "$([[ -e $(model_pause_file fable) ]] && echo kept || echo lifted)" kept
# Lifted early once a report read since shows the model's own limit back; not on a report without that limit.
touch -d '-10 minutes' "$(model_pause_file fable)"
limits '[{"label": "Week, all models", "percent": 30}]'
lift_model_pauses
check "kept without the model's limit" "$([[ -e $(model_pause_file fable) ]] && echo kept || echo lifted)" kept
limits '[{"label": "Week, Fable", "percent": 100}, {"label": "Week, all models", "percent": 30}]'
lift_model_pauses
check "kept while it is used up" "$([[ -e $(model_pause_file fable) ]] && echo kept || echo lifted)" kept
date -d '+1 hour' +%s >"$(model_pause_file sonnet)"
touch -d '-10 minutes' "$(model_pause_file sonnet)"
limits '[{"label": "Week, Sonnet", "percent": 20}, {"label": "Week, Fable", "percent": 100}]'
lift_model_pauses
check "lifted once it is back" "$([[ -e $(model_pause_file sonnet) ]] && echo kept || echo lifted)" lifted

# The usage reserve: all work is held, or only the model's whose own limit reaches it.
rm -f "$API_KEY_FILE" "$RESERVE_FILE"
limits '[]'
check "no reserve reached" "$(reserve_hold opus || echo free)" free
report=$(jq -c '.reserveReached = {label: "Current session", percent: 91, resetsAt: "2099-01-01T00:00:00+00:00"}
  | .reserve = {week: null, session: 90}' <<<"$report")
check "the reserve holds all work" "$(reserve_hold "")" "Current session is at 91%"
report='{"limitsAt":"2000-01-01T00:00:00.000Z","reserve":{"week":null,"session":90},"reserveReached":null}'
check "a stale report doesn't lift it" "$(reserve_hold "" >/dev/null && echo held)" held
limits '[]'
check "a fresh one does" "$(reserve_hold "" || echo free)" free
report='{"reserveReached":null,"modelLimitsReached":[{"label":"Week, Fable","percent":95}]}'
check "a model's reserve holds its runs" "$(reserve_hold claude-fable-5-2)" "Week, Fable is at 95%"
check "not other models'" "$(reserve_hold opus || echo free)" free
report='{}'

# claim-next's body skips the paused models.
post() { printf '%s\n' "$2"; }
worker=claude/opus/medium BOARD=b IN_PROGRESS_COLUMN='In progress'
check "claim-next skips them" "$(claim_from Todo | jq -c .skipModels)" '["fable"]'

# A claim waiting for its model doesn't count against CLAIM_LIMIT; one waiting for a model that is back again does.
echo '{"claim": true, "heldFor": "fable"}' >"$STATE_DIR/a.json"
echo '{"claim": true}' >"$STATE_DIR/b.json"
echo '{"claim": true, "heldFor": "opus"}' >"$STATE_DIR/c.json"
check "pending claims" "$(pending_claims)" 2
rm -f "$(model_pause_file fable)"
check "pending claims once the model is back" "$(pending_claims)" 3
check "claim-next skips nothing then" "$(claim_from Todo | jq -c .skipModels)" null
exit $fail
