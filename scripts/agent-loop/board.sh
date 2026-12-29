# Helpers: logging, ticket locks, the usage-limit pause, board API calls and saved ticket state.
# Part of agent-loop.sh, which sources it; the settings it uses are described there.

# Works the next ticket with the given model and at the given effort level (the ticket's own), or with MODEL and at
# EFFORT for those that are empty.
use_worker() {
  model=${1:-$MODEL}
  effort=${2:-$EFFORT}
  worker="$AGENT/$model/$effort"
}

log() { printf '%s %s%s\n' "$(date '+%F %T')" "${LOOP_ID:+[$LOOP_ID] }" "$*"; }

# The ticket lock this loop holds (a file descriptor), if any. Loops sharing STATE_DIR only triage, note on or run a
# ticket while they hold its lock, so they never work the same ticket at once.
lock_fd=
lock_ticket() {
  exec {lock_fd}>"$STATE_DIR/$1.lock" && flock -n "$lock_fd" && return 0
  unlock_ticket
  return 1
}
unlock_ticket() {
  if [[ -n $lock_fd ]]; then exec {lock_fd}>&-; fi
  lock_fd=
}

# Claiming a ticket (exclusive) can't overlap with reading the tickets the agent holds (shared), so no loop sees a
# newly claimed ticket before its claim is saved and locked, and none forgets its state as not the agent's.
claim_fd=
claim_lock() { exec {claim_fd}>"$STATE_DIR/claim.lock" && flock "$1" "$claim_fd"; }
claim_unlock() {
  if [[ -n $claim_fd ]]; then exec {claim_fd}>&-; fi
  claim_fd=
}

# Where loops sharing STATE_DIR keep the time no run may start before, when Claude usage ran out.
PAUSE_FILE=$STATE_DIR/paused-until

# The time (epoch seconds) a file of STATE_DIR holds, or 0 when it is missing or holds something else.
read_until() {
  local value
  value=$(cat "$1" 2>/dev/null)
  [[ $value =~ ^[0-9]+$ ]] && echo "$value" || echo 0
}

# Whether Claude usage ran out (in this loop or another one) and hasn't reset yet. Sets paused_until.
paused() {
  paused_until=$(read_until "$PAUSE_FILE")
  ((paused_until > $(date +%s)))
}

# Where loops sharing STATE_DIR keep the time until which runs go on the agents' API key (AGENT_API_KEY), when Claude
# usage ran out and the board allows that (see AgentApiKey in shared/domain.ts): the time the limit resets.
API_KEY_FILE=$STATE_DIR/api-key-until

# Where loops sharing STATE_DIR keep when the limit resets whose usage reserve holds them (see reserve_hold).
RESERVE_FILE=$STATE_DIR/reserve-until

# Whether the usage reserve holds back all work now, or work on the given model (its own weekly limit), going by the
# board's usage report (GET /system/claude-usage). Prints the limit and how used it is. A report gone stale meanwhile
# (e.g. the claude login expired while nothing ran) doesn't lift a hold of all work before the limit resets. Never
# while runs go on the agents' API key (API_KEY_FILE), which spends none of the plan's usage.
reserve_hold() {
  local usage alias= hold resets
  (($(read_until "$API_KEY_FILE") > $(date +%s))) && return 1
  usage=$(get /system/claude-usage) || return 1
  [[ -z ${1:-} ]] || alias=$(model_alias "$1") || alias=
  hold=$(jq -r --arg alias "$alias" '
    (.reserveReached // (if $alias == "" then null else
        first(.modelLimitsReached[]? | select(.label | ascii_downcase | [splits("[^a-z]+")] | index([$alias]))) end))
    // empty | "\(.label) is at \(.percent | round)%"' <<<"$usage" 2>/dev/null)
  if [[ -n $hold ]]; then
    resets=$(jq -r '.reserveReached.resetsAt // empty' <<<"$usage")
    [[ -z $resets ]] || date -d "$resets" +%s >"$RESERVE_FILE" 2>/dev/null
    printf '%s\n' "$hold"
    return 0
  fi
  if (($(read_until "$RESERVE_FILE") > $(date +%s))) && jq -e '(.reserve.week // .reserve.session) != null
    and (.limitsAt // "" | sub("\\.[0-9]+"; "") | try fromdateiso8601 catch 0) < now - 1800' \
    <<<"$usage" >/dev/null 2>&1; then
    echo "the last usage report was at the reserve, and there is no newer one"
    return 0
  fi
  rm -f "$RESERVE_FILE"
  return 1
}

# Where loops sharing STATE_DIR note when they last lifted the pause early (see usage_back).
USAGE_BACK_FILE=$STATE_DIR/usage-back

# Whether Claude usage is back before the time its limit message gave, as when it is reset on claude.ai or more is
# bought: the supervisor's report on the board (GET /system/claude-usage), read after the pause began, has limits and
# none of them used up. If so, lifts the pause for every loop sharing STATE_DIR. Not when the limit was reached again
# within an hour of lifting it early, which means the report was wrong: then the pause lasts as long as the message says.
# Given API_KEY_FILE, it is about runs going on the API key instead of the pause: they go back to the plan. Given a
# model's pause (model_pause_file) and its alias, it is about that model's own limit: the report has it, not used up.
usage_back() {
  local file=${1:-$PAUSE_FILE} alias=${2:-} since lifted usage back=$USAGE_BACK_FILE${2:+.$2}
  since=$(stat -c %Y "$file" 2>/dev/null) || return 1
  lifted=$(stat -c %Y "$back" 2>/dev/null) || lifted=0
  ((since - lifted > 3600)) || return 1
  usage=$(get /system/claude-usage) || return 1
  jq -e --argjson since "$since" --arg alias "$alias" '
    (.reportedAt // "" | sub("\\.[0-9]+"; "") | try fromdateiso8601 catch 0) > $since and .error == null
    and (.limits | if $alias == "" then . else map(select(.label | ascii_downcase | [splits("[^a-z]+")]
      | index([$alias]))) end | length > 0 and all(.percent < 100))' <<<"$usage" >/dev/null || return 1
  touch "$back"
  rm -f "$file"
  if [[ -n $alias ]]; then
    log "$alias usage is back before the time its limit message gave; runs on $alias resume"
  elif [[ $file == "$PAUSE_FILE" ]]; then
    paused_until=0
    log "Claude usage is back before the time its limit message gave; resuming"
  else
    log "Claude usage is back before the time its limit message gave; runs go back from the API key to the plan"
  fi
}

# The model alias (fable, opus, sonnet or haiku) a model name or a limit message is about, as a word in it: fable for
# fable, claude-fable-5-2 or "You've hit your Fable limit". As modelAlias in shared/domain.ts. Fails for other models
# and for messages that name none.
model_alias() {
  local alias
  for alias in fable opus sonnet haiku; do
    if [[ ${1,,} =~ (^|[^a-z])$alias([^a-z]|$) ]]; then
      printf '%s\n' "$alias"
      return 0
    fi
  done
  return 1
}

# Where loops sharing STATE_DIR keep, for a model alias, the time no run on that model may start before, when its own
# usage ran out (e.g. the week's Fable usage, a limit apart from the session and the week of all models). Runs on
# other models go on meanwhile, and claim-next skips new tickets on it (skipModels, see paused_models).
model_pause_file() { printf '%s.%s\n' "$PAUSE_FILE" "$1"; }

# Whether runs on the given model wait for its own usage (see model_pause_file). Sets model_paused_until.
model_paused() {
  local alias
  model_paused_until=0
  alias=$(model_alias "$1") || return 1
  model_paused_until=$(read_until "$(model_pause_file "$alias")")
  ((model_paused_until > $(date +%s)))
}

# The aliases of the models whose runs wait for their own usage (see model_pause_file), as a JSON array.
paused_models() {
  local file alias
  for file in "$PAUSE_FILE".*; do
    [[ -e $file ]] || continue
    alias=${file##*.}
    model_paused "$alias" && printf '%s\n' "$alias"
  done | jq -Rsc 'split("\n") | map(select(. != ""))'
}

# Ends the pauses of models whose usage is back: the time their limit message gave has passed, or the board's usage
# report shows it back sooner (see usage_back). Once a round.
lift_model_pauses() {
  local file alias
  for file in "$PAUSE_FILE".*; do
    [[ -e $file ]] || continue
    alias=${file##*.}
    if ! model_paused "$alias"; then
      rm -f "$file"
      log "$alias usage is back: runs on $alias resume"
    else
      usage_back "$file" "$alias"
    fi
  done
}

# The alias of the run's model (model, see use_worker) when the limit message it ended with is about that model's own
# usage, not the session's or the week's of all models: the message names the model ("You've hit your Fable limit"),
# or the board's fresh usage report shows that model's own limit used up and no limit of every model used up. Fails
# otherwise.
limit_model() {
  local alias
  alias=$(model_alias "$model") || return 1
  if [[ $(model_alias "$1") == "$alias" ]] ||
    get /system/claude-usage | jq -e --arg alias "$alias" '
      def model: ascii_downcase | [splits("[^a-z]+")] as $words
        | first("fable", "opus", "sonnet", "haiku" | select(. as $a | $words | index([$a]))) // null;
      (.limitsAt // "" | sub("\\.[0-9]+"; "") | try fromdateiso8601 catch 0) > now - 1800
      and ([.limits[] | select(.percent >= 100) | .label | model] | length > 0 and all(. == $alias))' \
      >/dev/null 2>&1; then
    printf '%s\n' "$alias"
    return 0
  fi
  return 1
}

# Whether the agents have an API key now, setting AGENT_API_KEY to it: the one saved in the app, which agent-supervisor.sh
# keeps in AGENT_API_KEY_FILE, or else the one this loop was started with. Read again each time, so a key saved, changed
# or removed in the app counts from the next run on.
own_api_key=${AGENT_API_KEY:-}
has_api_key() {
  # Not for the loop's own children (git, gh, docker), also when the loop was given one in its environment.
  export -n AGENT_API_KEY
  AGENT_API_KEY=
  [[ -n ${AGENT_API_KEY_FILE:-} && -r $AGENT_API_KEY_FILE ]] && AGENT_API_KEY=$(<"$AGENT_API_KEY_FILE")
  [[ -n $AGENT_API_KEY ]] || AGENT_API_KEY=$own_api_key
  [[ -n $AGENT_API_KEY ]]
}

# Whether the next run goes on the agents' API key: Claude usage ran out (in this loop or another one), the limit
# hasn't reset (nor is usage back early, see usage_back), and the board still allows it (GET /system/claude-usage's
# apiKey.usable: switched on, and under the monthly cap). Sets api_key_budget to what the run may spend: the run's cap,
# or what is left of the month's if that is less. When the board no longer allows it, or the loop has no key, runs wait
# for the limit like any other, so this turns into the usage-limit pause and returns 1.
use_api_key() {
  local until settings
  api_key_budget=
  until=$(read_until "$API_KEY_FILE")
  ((until > $(date +%s))) || return 1
  usage_back "$API_KEY_FILE" && return 1
  if has_api_key && settings=$(get /system/claude-usage) &&
    api_key_budget=$(jq -er '.apiKey | select(.usable) | [.runBudgetUsd, if .monthlyBudgetUsd == null then empty
      else .monthlyBudgetUsd - .spentThisMonthUsd end] | min | . * 100 | floor / 100 | select(. > 0)' <<<"$settings"); then
    return 0
  fi
  api_key_budget=
  rm -f "$API_KEY_FILE"
  printf '%s\n' "$until" >"$PAUSE_FILE"
  paused_until=$until
  log "runs may no longer go on the API key (switched off, over its monthly cap, or there is none); waiting until \
$(date -d "@$until" '+%F %T') for Claude usage"
  return 1
}

get() { curl -sf "$KANBAN/api$1"; }

# The board (compact: its tickets without descriptions and the like), fetched once per round by refresh_board and
# reused by everything that reads it during the round. Fetches it itself if the round's fetch failed.
board_json=
refresh_board() { board_json=$(get "/boards/$BOARD?compact=true") || board_json=; }
board() {
  [[ -n $board_json ]] || refresh_board
  [[ -n $board_json ]] && printf '%s\n' "$board_json"
}

# The board's IDLE_COLUMNS.
idle_columns() {
  jq -ce --arg todo "$TODO_COLUMN" --arg working "$IN_PROGRESS_COLUMN" --arg cancelled "$CANCELLED_COLUMN" \
    "$IDLE_COLUMNS" <<<"${1:-$(board)}"
}

# Whether a name is the agent's: the loop's own or one of its workers'.
ours() { [[ $1 == "$AGENT" || $1 == "$LOOP_ACTOR" || $1 == "$AGENT/"* ]]; }

# Sends JSON (POST unless a method is given) as the worker, or as the given actor; prints the response body and then
# the HTTP status on its own line.
post() {
  curl -s -w '\n%{http_code}' -X "${4:-POST}" "$KANBAN/api$1" \
    -H 'Content-Type: application/json' -H "X-Actor: ${3:-$worker}" -d "$2"
}

# A heartbeat's body: what the run is doing (run_step), the tokens it has used so far (run_tokens) and, when given, its
# tool calls so far (JSON {steps, omittedSteps}).
heartbeat_body() {
  jq -nc --arg step "${run_step:-}" --arg tokens "${run_tokens:-}" --arg steps "${1:-}" '
    (if $step == "" then {} else {step: $step} end) + (if $tokens == "" then {} else {tokens: ($tokens | tonumber)} end)
    + (if $steps == "" then {} else $steps | fromjson end)'
}

# Sets stop_requested_by to who asked for the run to stop, from a heartbeat's response (see post): empty when no one did.
stop_request_from() {
  stop_requested_by=$(jq -r '.stopRequested.by // empty' <<<"${1%$'\n'*}" 2>/dev/null) || stop_requested_by=
}

# Tells the board the agent is working on a ticket right now, what the run is doing (run_step), how many tokens it
# has used so far (run_tokens) and its tool calls so far (run_steps, JSON {steps, omittedSteps}), so the ticket shows
# the run. Sets stop_requested_by to who asked for the run to stop (empty when no one did): the board answers with it,
# so the loop needn't read the ticket for it. Sets heartbeat_failed when the board didn't take the heartbeat; one whose
# tool calls the board refuses is sent again without them, so they can't keep the ticket from looking worked on.
heartbeat() {
  local body response steps=${run_steps:-}
  while :; do
    body=$(heartbeat_body "$steps")
    response=$(post "/tickets/$1/heartbeat" "$body")
    [[ ${response##*$'\n'} != 400 || -z $steps ]] && break
    steps=
  done
  heartbeat_failed=
  [[ ${response##*$'\n'} == 200 && $steps == "${run_steps:-}" ]] || heartbeat_failed=1
  stop_request_from "$response"
}

# Tells the board the run on a ticket has ended.
end_run() { curl -s -o /dev/null -X DELETE "$KANBAN/api/tickets/$1/heartbeat" -H "X-Actor: $worker"; }

# Comments on a ticket as the loop rather than the agent. With a third argument "notify", the comment needs a
# person, so the board also sends its notification (if it has a notifyUrl).
note() {
  curl -s -o /dev/null -X POST "$KANBAN/api/tickets/$1/comments" \
    -H 'Content-Type: application/json' -H "X-Actor: $LOOP_ACTOR" \
    -d "$(jq -nc --arg body "$2" --arg notify "${3:-}" '{body: $body} + if $notify == "notify" then {notify: true} else {} end')"
}

# All pages of a GitHub REST list as one array.
gh_list() { gh api --paginate "$1" </dev/null | jq -cs 'add // []'; }

state_file() { printf '%s/%s.json' "$STATE_DIR" "$1"; }

# A ticket's saved state, or {} if it is missing or unreadable (which means handling everything again).
read_state() {
  jq -cs '.[0] | if type == "object" then . else {} end' "$(state_file "$1")" 2>/dev/null || echo '{}'
}

write_state() {
  local file
  file=$(state_file "$1")
  printf '%s\n' "$2" >"$file.tmp" && mv "$file.tmp" "$file"
}

# Applies a jq filter to a ticket's saved state; $v in the filter is the third argument.
update_state() {
  write_state "$1" "$(read_state "$1" | jq -c --arg v "${3:-}" "$2")"
}
