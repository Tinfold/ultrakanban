# Running claude on a ticket: what the run did, token usage, the usage limit, watching the ticket, and the prompt.
# Part of agent-loop.sh, which sources it; the settings it uses are described there.

# What the loop needs from a run's output, read in one pass. Claude writes stream-json: one JSON object per line as
# the run goes (its init, each message of the model and each tool result, then a final `"type": "result"` object with
# the final message, turns, cost and usage). The output can be many megabytes, as tool results are in it, so this
# keeps only what is needed, small enough to handle as a whole:
#   result  the final result object, or null when the run ended without one (it timed out or was killed)
#   text    the run's last text message, for a run without a result
#   output  what claude printed that isn't JSON, such as an error before the run started (at most 50 lines)
#   turns   how many responses the model gave, for a run without a result (parallel tool calls share one)
#   steps   the run's tool calls in order as {tool, summary, error}, for its record: not its subagents' (the Agent
#           call that started one is a step), the summary a short target for people (a command's first line, less a
#           leading cd to the checkout, a file's path relative to the checkout $cwd, a search pattern), error whether
#           the tool reported one
# Lines that don't parse are skipped, such as the last one when claude was killed while writing it, and every field is
# optional, so an older or newer claude still gives what it can. STEP_SUMMARY is the short target of a tool call
# (tool_use block), shared with RUN_STEP.
read -r -d '' STEP_SUMMARY <<'JQ'
def clip($n): if length > $n then .[:($n - 1)] + "…" else . end;
def path: ltrimstr($cwd + "/") | if length > 120 then "…" + .[(length - 119):] else . end;
# A command without the `cd` to the checkout it starts with, if it does, which agents often put before each command.
def nocd:
  first(capture("^\\s*cd +(?<dir>[^;&|]+?) *(;|&&) *(?<rest>.*)$")
    | select(.dir | IN($cwd, "\"\($cwd)\"", "$PWD", "\"$PWD\"", ".")) | .rest) // .;
def summary:
  ((.input | objects) // {}) as $in
  | if .name == "Bash" then $in.command // "" | split("\n") | .[0] // "" | nocd
    elif .name | IN("Read", "Edit", "MultiEdit", "Write") then $in.file_path // "" | path
    elif .name == "NotebookEdit" then $in.notebook_path // "" | path
    elif .name | IN("Grep", "Glob") then
      ($in.pattern // "") + (if $in.path then " in \($in.path | tostring | path)" else "" end)
    elif .name == "WebFetch" then $in.url // ""
    elif .name == "WebSearch" then $in.query // ""
    elif .name | IN("Task", "Agent") then $in.description // ""
    elif .name == "Skill" then $in.skill // $in.command // ""
    elif .name == "TodoWrite" then [$in.todos[]? | objects | select(.status == "in_progress") | .content][0] // ""
    else [$in[] | strings][0] // "" end
  | tostring | gsub("\\s+"; " ") | clip(120);
JQ
read -r -d '' RUN_SUMMARY <<'JQ'
reduce (inputs | . as $line | try fromjson catch $line) as $event (
  {result: null, text: null, output: [], turns: 0, message: null, steps: [], failed: {}};
  if ($event | type) == "string" then
    if ($event | test("^\\s*[{\\[]|^\\s*$") | not) and (.output | length) < 50 then .output += [$event] else . end
  elif ($event | type) != "object" then .
  elif $event.type == "result" then .result = $event
  elif $event.type == "assistant" and $event.parent_tool_use_id == null then
    (if $event.message.id != .message then .turns += 1 | .message = $event.message.id else . end)
    | reduce ($event.message.content // [] | .[] | objects) as $block (.;
        if $block.type == "tool_use" then
          .steps += [{id: $block.id, tool: ($block.name // "unknown"), summary: ($block | summary)}]
        elif $block.type == "text" and ($block.text // "" | test("\\S")) then .text = $block.text
        else . end)
  elif $event.type == "user" then
    .failed += ([$event.message.content[]? | objects | select(.type == "tool_result" and .is_error == true)
      | {key: .tool_use_id, value: true}] | from_entries)
  else . end)
| .failed as $failed
| .steps |= map({tool, summary, error: ($failed[.id] // false)})
| del(.failed, .message)
JQ
RUN_SUMMARY="$STEP_SUMMARY
$RUN_SUMMARY"

# What a run that is going on is doing right now, for its heartbeat's step: its latest tool call as "Tool: target"
# (e.g. "Bash: npm test"), not its subagents' (while one works, the Agent call that started it). Reads claude's output
# backwards (tac), so it stops at the latest call however long the output is; prints nothing before the first one.
read -r -d '' RUN_STEP <<'JQ'
first(inputs | try fromjson catch null | objects | select(.type == "assistant" and .parent_tool_use_id == null)
  | [.message.content[]? | objects | select(.type == "tool_use")] | last // empty
  | (.name // "unknown") + (summary | if . == "" then "" else ": " + . end) | clip(200)) // empty
JQ
RUN_STEP="$STEP_SUMMARY
$RUN_STEP"

# Prints the latest tool call of the run whose output (claude's stream-json) is in the given file (see RUN_STEP).
current_step() {
  tac "$1" 2>/dev/null | grep -F '"parent_tool_use_id":null' | grep -F '"type":"tool_use"' |
    jq -nRr --arg cwd "$PWD" "$RUN_STEP" 2>/dev/null
}

# The tokens a run that is going on has used so far, for its heartbeat: the input, output and cache tokens of each of
# its model's responses in claude's output, subagents' included. A response that came in several parts repeats its
# usage in each, so each counts once, with its latest. Prints nothing before the first response.
read -r -d '' RUN_TOKENS <<'JQ'
reduce (inputs | try fromjson catch null | objects | select(.type == "assistant") | .message | objects
  | select(.id and .usage)) as $m ({}; .[$m.id] = ($m.usage | (.input_tokens // 0) + (.output_tokens // 0)
    + (.cache_read_input_tokens // 0) + (.cache_creation_input_tokens // 0)))
| if . == {} then empty else add end
JQ

# Prints the tokens used so far by the run whose output (claude's stream-json) is in the given file (see RUN_TOKENS).
current_tokens() {
  grep -F '"type":"assistant"' "$1" 2>/dev/null | jq -nR "$RUN_TOKENS" 2>/dev/null
}

# A run's tool calls (RUN_SUMMARY's steps) as its record and heartbeats hold them, {steps, omittedSteps}: a run of more
# than 150 (RUN_MAX_STEPS) keeps its first and last 75, saying how many were left out between them.
read -r -d '' CLIP_STEPS <<'JQ'
def clip_steps:
  75 as $half
  | length as $count
  | if $count > 2 * $half then
      {steps: (.[:$half] + .[($count - $half):]), omittedSteps: {after: $half, count: ($count - 2 * $half)}}
    else {steps: ., omittedSteps: null} end;
JQ

# Prints the tool calls so far of the run whose output (claude's stream-json) is in the given file, for its heartbeat,
# as {steps, omittedSteps} (see CLIP_STEPS), so the ticket shows them while the run goes on rather than only once it is
# recorded. Reads only the lines that can hold them: its tool calls and the tool results that reported an error.
current_steps() {
  grep -F -e '"type":"tool_use"' -e '"is_error":true' "$1" 2>/dev/null |
    jq -nRc --arg cwd "$PWD" "$CLIP_STEPS
$RUN_SUMMARY
| .steps | clip_steps" 2>/dev/null
}

# A run's record, the body of POST /tickets/:id/runs (see RunRecord in shared/domain.ts), from RUN_SUMMARY's output
# and what the loop knows: $outcome, the exit $code, the $duration in ms, the run's $usage (USAGE's output, or null)
# for its tokens and cost, whether it went on the agents' API key ($apiKey), and the end of what claude printed to stderr
# ($errors), the message of a run that left no other.
# The message is clipped to 4000 characters (RUN_MESSAGE_MAX), and the steps as CLIP_STEPS says.
read -r -d '' RUN_RECORD <<'JQ'
def clip($n): if length > $n then .[:($n - 1)] + "…" else . end;
{agent: $agent, outcome: $outcome, exitCode: $code, durationMs: $duration,
   turns: (.result.num_turns // .turns // null),
   tokens: (($usage | objects | .inputTokens + .outputTokens + .cacheReadTokens + .cacheWriteTokens) // null),
   costUsd: (($usage | objects | .costUsd) // null), apiKey: $apiKey,
   message: (((.result.result // .text // (.output // [] | join("\n"))) | strings | select(test("\\S"))) // $errors
     | clip(4000))}
+ (.steps // [] | clip_steps)
JQ
RUN_RECORD="$CLIP_STEPS
$RUN_RECORD"

# The tokens a run used, from the result object of claude's output (every model it called, subagents included), in all
# and per model, as the body of POST /tickets/:id/usage. Claude prices models it doesn't know (another provider's, or
# a local one, through ANTHROPIC_BASE_URL) as if they were Opus and says so with costBasis "unknown": those costs are
# left out. $apiKey says whether the run went on the agents' API key, its cost then billed rather than estimated.
read -r -d '' USAGE <<'JQ'
def total($field): [.[] | .[$field] // 0] | add // 0;
def cost: if .costBasis == "unknown" then null else .costUSD end;
select(.type == "result")
| (if (.modelUsage // {}) != {} then [.modelUsage[]] else [.usage // {} | {
    inputTokens: .input_tokens, outputTokens: .output_tokens,
    cacheReadInputTokens: .cache_read_input_tokens, cacheCreationInputTokens: .cache_creation_input_tokens}]
  end) as $models
| {agent: $agent, inputTokens: ($models | total("inputTokens")), outputTokens: ($models | total("outputTokens")),
   cacheReadTokens: ($models | total("cacheReadInputTokens")),
   cacheWriteTokens: ($models | total("cacheCreationInputTokens")),
   costUsd: (if any(.modelUsage // {} | .[]; .costBasis == "unknown") then [.modelUsage[] | cost // empty] | add
     else .total_cost_usd end),
   durationMs: .duration_ms, apiKey: $apiKey,
   models: [.modelUsage // {} | to_entries[] | {model: .key, inputTokens: (.value.inputTokens // 0),
     outputTokens: (.value.outputTokens // 0), cacheReadTokens: (.value.cacheReadInputTokens // 0),
     cacheWriteTokens: (.value.cacheCreationInputTokens // 0), costUsd: (.value | cost)}]}
JQ

# What a run added to its session. Claude's result counts the whole session, so that of a resumed run (--resume) includes
# every run before it, cost and tokens alike. The input is USAGE's output for the run, and $before USAGE's output for the
# session's last run, or null for its first. Totals of one session only go up, so if any went down, they aren't: the
# input is left as it is. A model that added nothing is left out.
read -r -d '' USAGE_ADDED <<'JQ'
def counts: ["inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens"];
def went_down($old): . as $new | any(counts[]; $new[.] < ($old[.] // 0));
def less($old): . as $new | reduce counts[] as $count ($new; .[$count] -= ($old[$count] // 0))
  | .costUsd = (if ($new.costUsd | type) == "number" and ($old.costUsd | type) == "number"
      then [$new.costUsd - $old.costUsd, 0] | max else $new.costUsd end);
def earlier: . as $model | first($before.models[]? | select(.model == $model.model)) // {};
if $before == null or went_down($before) or any(.models[]; went_down(earlier)) then .
else less($before) | .models |= map(less(earlier) | select(. as $model | any(counts[]; $model[.] > 0))) end
JQ

# Prints what a run added to its session, from USAGE's output for the run (see USAGE_ADDED), and keeps that as the
# session's last totals in the state of what it works on: session_usage KEY SESSION TOTALS.
session_usage() {
  local before
  before=$(read_state "$1" | jq -c --arg session "$2" '.sessionTotals[$session] // null')
  jq -c --argjson before "${before:-null}" "$USAGE_ADDED" <<<"$3" || printf '%s\n' "$3"
  update_state "$1" '($v | fromjson) as $last | .sessionTotals += {($last.session): $last.totals}' \
    "$(jq -nc --arg session "$2" --argjson totals "$3" '{session: $session, totals: $totals}')"
}

# When Claude usage resets, from claude's limit message: "... resets 2:50pm (America/New_York)", "... resets Oct 3,
# 9am (...)", or seconds since the epoch after a "|". Prints it in seconds since the epoch, a minute late to be safe,
# or RETRY_SECONDS from now if the message doesn't say or says something that can't be right.
limit_reset() {
  local now when tz at=
  now=$(date +%s)
  if [[ $1 =~ \|([0-9]{10}) ]]; then
    at=${BASH_REMATCH[1]}
  elif [[ $1 =~ resets\ ([^\(]*[^\ \(])(\ \(([^\)]+)\))? ]]; then
    when=${BASH_REMATCH[1]//,/} tz=${BASH_REMATCH[3]}
    if [[ -n $tz ]]; then at=$(TZ=$tz date -d "$when" +%s 2>/dev/null); else at=$(date -d "$when" +%s 2>/dev/null); fi
    # A time of day that passed within the last hour is just now (clocks differ); an earlier one is tomorrow's.
    if [[ -n $at ]] && ((at <= now)); then
      if ((at > now - 3600)); then at=$now; else at=$((at + 86400)); fi
    fi
  fi
  if [[ -z $at ]] || ((at < now || at > now + 8 * 86400)); then
    at=$((now + RETRY_SECONDS))
  else
    at=$((at + 60))
  fi
  printf '%s\n' "$at"
}

# Prints why the run on a ticket must stop, from one look at the ticket (GET /tickets/:id), given the board's
# IDLE_COLUMNS. That is a kind and a text, separated by a tab:
#   taken      why the agent no longer has the ticket: someone else moved it to one of those columns, unassigned it or
#              gave it to someone else, or deleted it
# (A request to stop the run, POST /tickets/:id/stop, comes back with the heartbeat: see watch_run.)
# Fails while the run may go on, including when the agent moved or released the ticket itself (e.g. to the cancelled
# column, as the skill says to when its pull request was closed).
stop_reason() {
  local id=$1 idle=$2 response ticket why actor by
  response=$(curl -s -w '\n%{http_code}' "$KANBAN/api/tickets/$id")
  case ${response##*$'\n'} in
    404)
      printf 'taken\t%s\n' "the ticket was deleted"
      return 0
      ;;
    200) ticket=${response%$'\n'*} ;;
    *) return 1 ;;
  esac
  why=$(jq -r --argjson idle "$idle" --arg agent "$AGENT" --arg loop "$LOOP_ACTOR" '
    def ours: . == $agent or . == $loop or startswith($agent + "/");
    if $idle[.columnId] then "it was moved to \($idle[.columnId].name)"
    elif .assignee == null then "it was unassigned"
    elif .assignee | ours | not then "it was reassigned to \(.assignee)"
    else empty end' <<<"$ticket") || return 1
  if [[ -n $why ]]; then
    actor=$(get "/tickets/$id/activity" |
      jq -r '[.[] | select(.type | IN("moved", "claimed", "released"))] | last | .actor // ""') || return 1
    if ! ours "$actor"; then
      printf 'taken\t%s%s\n' "$why" "${actor:+ (by $actor)}"
      return 0
    fi
  fi
  return 1
}

# Waits for the next look at a run (process pid): until SECONDS reaches the given time, or less when the board wakes the
# loop up (see RUN_WAKE_FILE), which sets woken. Fails once the run has ended. Meanwhile it looks every SWEEP_SECONDS for
# processes of the run (id $4, on the ticket $3 or plan-<id>) that left the agents' slice (see sweep_escaped).
SWEEP_SECONDS=3 swept_at=0
wait_for_check() {
  woken=
  while kill -0 "$2" 2>/dev/null; do
    if ((SECONDS - swept_at >= SWEEP_SECONDS)); then
      # Not interrupted by run_claude ending this watcher, so that what was killed is also noted on the ticket.
      trap '' TERM
      sweep_escaped "$3" "$4"
      trap - TERM
      swept_at=$SECONDS
    fi
    if [[ -e $RUN_WAKE_FILE ]]; then
      rm -f "$RUN_WAKE_FILE"
      woken=1
      return 0
    fi
    ((SECONDS < $1)) || return 0
    sleep 1
  done
  return 1
}

# Checks a run's ticket every TICKET_CHECK_SECONDS while the run (process pid, id run) goes on, and stops the run if
# someone takes the ticket away from the agent or asks for the run to stop, writing why to the given file (see
# stop_reason). A request to stop comes back with a heartbeat, and the board wakes the loop up for it, which sends one
# at once; without the event stream, the next regular one finds it.
# Each check also tells the board the agent is working on the ticket, so the board doesn't count it as idle. Every
# RUN_STEP_SECONDS it also reads the run's latest tool call from its output file (see current_step), and tells the
# board when it changed, so the ticket shows what the run does as it goes, with its tool calls so far (see
# current_steps; sent only when they changed). Each heartbeat also says how many tokens the run has used so far (see
# current_tokens), so a runaway run shows while it goes on.
# In between, every LIMIT_CHECK_SECONDS, it looks whether the run hit a hardware limit (see check_limits), and kills the
# run when the board says that was one too many.
watch_run() {
  local id=$1 pid=$2 file=$3 output=$4 run=$5 idle= reason step due checked=$SECONDS interval=$TICKET_CHECK_SECONDS
  local run_tokens= run_steps= steps sent_steps= heartbeat_failed= next woken limit_next=$SECONDS limit_stop=
  trap - INT TERM
  unlock_ticket
  close_slot
  ((RUN_STEP_SECONDS > 0 && RUN_STEP_SECONDS < interval)) && interval=$RUN_STEP_SECONDS
  heartbeat "$id"
  next=$((SECONDS + interval))
  while :; do
    if [[ -n $stop_requested_by ]]; then
      stop_on_request "ticket $id" "$id" "$run" "$pid" "$file"
      return
    fi
    wait_for_check "$((${#limit_dir} && limit_next < next ? limit_next : next))" "$pid" "$id" "$run" || return
    if [[ -n $limit_dir ]] && ((SECONDS >= limit_next)); then
      # Not interrupted by run_claude ending this watcher, so that no hit is sent to the board twice.
      trap '' TERM
      check_limits "$id" "$run"
      trap - TERM
      limit_next=$((SECONDS + LIMIT_CHECK_SECONDS))
      if [[ -n $limit_stop ]]; then
        stop_at_limit "$id" "$run" "$pid" "$file"
        return
      fi
    fi
    if [[ -n $woken ]]; then
      run_steps=
      heartbeat "$id"
      continue
    fi
    ((SECONDS >= next)) || continue
    next=$((SECONDS + interval))
    due=$((SECONDS - checked >= TICKET_CHECK_SECONDS))
    step=
    ((RUN_STEP_SECONDS > 0)) && step=$(current_step "$output")
    if [[ -n $step && $step != "$run_step" ]]; then
      run_step=$step
    elif ((!due)); then
      continue
    fi
    run_tokens=$(current_tokens "$output")
    run_steps=
    if ((RUN_STEP_SECONDS > 0)); then
      steps=$(current_steps "$output")
      [[ $steps == "$sent_steps" ]] || run_steps=$steps
    fi
    heartbeat "$id"
    [[ -z $run_steps || -n $heartbeat_failed ]] || sent_steps=$run_steps
    [[ -z $stop_requested_by ]] || continue
    ((due)) || continue
    checked=$SECONDS
    [[ -n $idle ]] || idle=$(idle_columns) || { idle=; continue; }
    reason=$(stop_reason "$id" "$idle") || continue
    printf '%s\n' "$reason" >"$file"
    log "ticket $id: ${reason#*$'\t'}; stopping its run"
    kill -TERM "$pid"
    return
  done
}

# Keeps the machine from suspending or going idle while the run (process pid) for the given ticket goes on, so it
# isn't paused halfway: a systemd-logind inhibitor lock, released by itself when the run ends. Not taken with
# INHIBIT_SLEEP=0 or without systemd-inhibit; a lock that can't be taken doesn't hold up the run.
inhibit_sleep() {
  [[ $INHIBIT_SLEEP == 1 ]] && command -v systemd-inhibit >/dev/null || return 0
  (
    unlock_ticket
    close_slot
    exec systemd-inhibit --what=sleep:idle --mode=block --who="ultrakanban agent $AGENT" \
      --why="working on ticket $1" tail --pid="$2" -f /dev/null
  ) </dev/null >/dev/null 2>&1 &
}

# A ticket's scratch directory: its runs' TMPDIR, under STATE_DIR on disk. Agents otherwise leave clones, builds and
# test output in /tmp, which is often held in memory (tmpfs) and never cleaned up, so it ends up filling swap for good.
# It is removed when a run on the ticket finishes (remove_scratch), and kept for the next run when the run is resumed.
scratch_dir() { printf '%s/tmp/%s' "$STATE_DIR" "$1"; }

# Creates the given ticket's scratch directory and prints it. Removes the scratch directories no run has used for 3
# days first: those of tickets the agent no longer works, or whose run stopped and was never resumed. (A run lasts at
# most TICKET_TIMEOUT, and each one touches its directory as it starts.)
make_scratch() {
  local dir
  dir=$(scratch_dir "$1")
  find "$STATE_DIR/tmp" -mindepth 1 -maxdepth 1 -type d -mtime +2 -exec rm -rf {} + 2>/dev/null
  mkdir -p "$dir" && touch "$dir" && printf '%s\n' "$dir"
}

remove_scratch() { rm -rf "$(scratch_dir "$1")"; }

# Forgets a ticket or plan: its saved state and its scratch folder.
forget() {
  rm -f "$(state_file "$1")"
  remove_scratch "$1"
}

# Each run goes in a systemd scope of its own, ultrakanban-run-<run>.scope, so that when it ends everything it started
# can be stopped, whatever environment that was started with (env -i, or a script's
# subprocess given an environment of its own), not only what still has its ULTRAKANBAN_RUN marker. The scope is part of
# the loop's own unit, if the loop runs in one, so stopping the loop stops its runs too. Not with RUN_SCOPE=0, or
# where systemd-run can't start a user scope (macOS, Docker, no user manager): then only the marker is used.
#
# The scope is in a slice of the run's own inside the agents' slice, app-ultrakanban-run<run>.slice (the id without its
# dashes, which would nest it deeper). What the run starts with systemd-run goes in that slice as well (see shims.sh), so
# it is under the run's limits together with the rest of the run, and is stopped with it.
scope_unit() { printf 'ultrakanban-run-%s.scope' "$1"; }
# The slice of the run that goes on, if it has one, and the folder with the shims, if runs get them.
run_slice= shims=

# Finds out whether runs can go in scopes of their own (see above), once as the loop starts: sets scope_base to the
# start of the command a run starts in (empty if they can't), scope_part_of to the loop's own unit, and scope_oom to what
# keeps a scope going when the kernel kills something in it for memory: systemd (from 253, which has the setting for
# scopes) otherwise stops all of it, so the agent would never hear of it (see check_limits).
check_scopes() {
  local expand command
  scope_base=() scope_part_of= scope_oom=() shims=
  # By its path, as a run's PATH has the shim first.
  [[ $RUN_SCOPE == 1 ]] && command=$(command -v systemd-run) || return 0
  # systemd 254 and later expand $VARIABLES in the command (claude's arguments) unless told not to; older ones
  # neither do nor know the option.
  for expand in --expand-environment=no ''; do
    if "$command" --user --scope --quiet --collect --slice="$GUARDRAILS_SLICE" ${expand:+"$expand"} true </dev/null >/dev/null 2>&1; then
      scope_base=("$command" --user --scope --quiet --collect --slice="$GUARDRAILS_SLICE" ${expand:+"$expand"})
      scope_part_of=$(sed -n 's|^0::.*/\([^/]*\.service\)$|\1|p' /proc/self/cgroup 2>/dev/null)
      write_shims || log "can't write the shims for systemd-run and systemctl to $STATE_DIR/shims: runs go without"
      "${scope_base[@]}" -p OOMPolicy=continue true </dev/null >/dev/null 2>&1 && scope_oom=(-p OOMPolicy=continue)
      return 0
    fi
  done
  log "can't start runs in systemd scopes of their own; when a run ends, only what has its marker is stopped"
}

# Writes the commands that stand in for systemd-run and systemctl in a run (see shims.sh) and sets shims to their folder.
# The loops that share STATE_DIR write the same.
write_shims() {
  local dir=$STATE_DIR/shims file name tmp
  file=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/shims.sh
  [[ -r $file ]] && mkdir -p "$dir" || return 1
  for name in systemd-run systemctl; do
    tmp=$(mktemp "$dir/.$name.XXXXXX") && printf '#!/usr/bin/env bash\n. %q && shim %s "$@"\n' "$file" "$name" >"$tmp" &&
      chmod 755 "$tmp" && mv -f "$tmp" "$dir/$name" || return 1
  done
  shims=$(cd "$dir" && pwd)
}

# Puts the shims first in the PATH of a run in a scope, and tells them the run's slice. Called in the run's own process.
use_shims() {
  ((${#scope_args[@]})) || return 0
  # Not the one of a run this loop is in: without a slice, the shims refuse to start units.
  unset ULTRAKANBAN_RUN_SLICE
  if [[ -n $run_slice ]]; then export ULTRAKANBAN_RUN_SLICE=$run_slice; fi
  if [[ -n $shims ]] && ! ((${#docker_args[@]})); then export PATH=$shims:$PATH; fi
}

# Sets scope_args to the command the given run (on the given ticket) starts in, before timeout: none when runs don't
# go in scopes. The scope, and run_slice around it, have the limits of a single run, if the board sets any (see
# run_limit_args); a run keeps those it started with.
run_scope() {
  local limit_args
  scope_args=() run_slice=
  ((${#scope_base[@]})) || return 0
  run_limit_args
  make_run_slice "$1" "$2" ||
    log "can't make a systemd slice for the run on $2: what it starts with systemd-run --user is refused"
  # Only a run watched for limit hits goes on after a kill. Not for the slice, which has no such setting.
  [[ -z $limit_dir ]] || limit_args+=(${scope_oom[@]+"${scope_oom[@]}"})
  scope_args=("${scope_base[@]}" ${run_slice:+--slice="$run_slice"} --unit="$(scope_unit "$1")"
    --description="ultrakanban run on ticket $2" -p TimeoutStopSec=5 ${limit_args[@]+"${limit_args[@]}"}
    ${scope_part_of:+-p "PartOf=$scope_part_of"} --)
}

# Makes the slice of the given run (on the given ticket) with limit_args, and sets run_slice to it. systemd-run can't
# make one, and `systemctl set-property` would leave files behind. In a loop that is itself part of a run, it goes in
# that run's slice.
make_run_slice() {
  local id=${1//-/} parent=${ULTRAKANBAN_RUN_SLICE:-$GUARDRAILS_SLICE} arg properties=() count=1 slice
  slice=${parent%.slice}-run$id.slice
  for arg in ${limit_args[@]+"${limit_args[@]}"}; do
    case $arg in
      -p) continue ;;
      CPUQuota=*) arg=${arg#*=} && properties+=(CPUQuotaPerSecUSec t "$((${arg%\%} * 10000))") ;;
      *) properties+=("${arg%%=*}" t "${arg#*=}") ;;
    esac
    ((++count))
  done
  if [[ -n $scope_part_of ]]; then
    properties+=(PartOf as 1 "$scope_part_of")
    ((++count))
  fi
  busctl --user --quiet call org.freedesktop.systemd1 /org/freedesktop/systemd1 org.freedesktop.systemd1.Manager \
    StartTransientUnit 'ssa(sv)a(sa(sv))' "$slice" fail "$count" Description s "ultrakanban run on ticket $2" \
    ${properties[@]+"${properties[@]}"} 0 >/dev/null 2>&1 && run_slice=$slice
}

# Adds everything in the run's slice to pids, if it has one.
slice_processes() {
  local cgroup more
  [[ -n $run_slice ]] && cgroup=$(systemctl --user show -p ControlGroup --value "$run_slice" 2>/dev/null) &&
    [[ $cgroup == */"$run_slice" ]] || return 0
  mapfile -t more < <(find "$GUARDRAILS_CGROUPS$cgroup" -name cgroup.procs -exec cat {} + 2>/dev/null)
  pids+=(${more[@]+"${more[@]}"})
}

# Sets group to the cgroup the given process is in, or to nothing.
process_cgroup() {
  local line
  group=
  while read -r line; do
    if [[ $line == 0::* ]]; then group=${line#0::}; fi
  done 2>/dev/null <"/proc/$1/cgroup"
}

# Whether a unit of the user's systemd was made on the fly since the run began, so that everything in it can be taken for
# the run's. A process can also have been moved into a unit of the person's.
made_by_run() {
  local since
  since=$(systemctl --user show -p ActiveEnterTimestampMonotonic --value "$(scope_unit "$2")" 2>/dev/null)
  systemctl --user show -p Transient -p ActiveEnterTimestampMonotonic "$1" 2>/dev/null |
    awk -F= -v since="${since:-0}" '$1 == "Transient" { made = $2 == "yes" } $1 ~ /^Active/ { at = $2 }
      END { exit !(made && since > 0 && at >= since) }'
}

# Moves everything in the given cgroup to a new scope in the run's slice. Fails if it can't.
bring_back() {
  local pids=()
  [[ -n $run_slice ]] && mapfile -t pids 2>/dev/null <"$GUARDRAILS_CGROUPS$1/cgroup.procs" && ((${#pids[@]})) || return 1
  busctl --user --quiet call org.freedesktop.systemd1 /org/freedesktop/systemd1 org.freedesktop.systemd1.Manager \
    StartTransientUnit 'ssa(sv)a(sa(sv))' "ultrakanban-moved-${pids[0]}-$RANDOM.scope" fail 3 Slice s "$run_slice" \
    TimeoutStopUSec t 5000000 PIDs au "${#pids[@]}" "${pids[@]}" 0 >/dev/null 2>&1
}

# Looks for processes of a run (id $2, on the ticket $1 or plan-<id>) that are outside the agents' slice, and so outside
# all limits, and kills them with the unit they are in, which the log and (once) the ticket say. Some apps leave by
# themselves, though: Chromium, also without a window, puts itself in a scope named after it (app-<name>-<pid>.scope, as
# desktops name an app's). Agents use it for screenshots and tests, so what is in such a scope is moved into the run's
# slice instead, unless the run has ended (a third argument).
#
# This catches what gets past the shims, such as /usr/bin/systemd-run, but only by the run's marker in the environment:
# not a process without it (env -i, a service that systemd starts from a unit file), nor what is in a container the run
# started. Not for a run in a container, or one outside a scope.
escape_noted=
sweep_escaped() {
  local id=$1 run=$2 ended=${3:-} pids=() pid group own path unit names escaped=() killed=()
  local -A units=() moved=()
  ((${#scope_base[@]})) && ! ((${#docker_args[@]})) || return 0
  marked_processes "$run"
  ((${#pids[@]})) || return 0
  # The run starts in the loop's own cgroup, before systemd-run moves it to its scope.
  process_cgroup self
  own=$group
  for pid in "${pids[@]}"; do
    process_cgroup "$pid"
    [[ -n $group && $group != "$own" && $group != */"$GUARDRAILS_SLICE"/* ]] || continue
    # The unit of the user's systemd: what follows its slices.
    unit=
    if [[ $group == */user@*.service/* ]]; then
      path=${group#*/user@*.service/}
      while [[ $path == */* && ${path%%/*} == *.slice ]]; do path=${path#*/}; done
      unit=${path%%/*}
    fi
    if [[ $unit == *.scope || $unit == *.service ]] && [[ -z ${units[$unit]:-} ]] && made_by_run "$unit" "$run"; then
      units[$unit]=${group%%/"$unit"*}/$unit
      if [[ -z $ended && $unit == app-*.scope ]] && bring_back "${units[$unit]}"; then
        moved[$unit]=1
        log "ticket $id: moved $unit, which its run started outside $GUARDRAILS_SLICE, back under the run's limits"
      else
        killed+=("$unit")
      fi
    fi
    [[ -n $unit && -n ${moved[$unit]:-} ]] || escaped+=("$pid")
  done
  ((${#escaped[@]})) || return 0
  names=$(process_names "${escaped[@]}")
  kill -KILL "${escaped[@]}" 2>/dev/null
  for unit in ${killed[@]+"${killed[@]}"}; do
    systemctl --user kill --signal=KILL "$unit" 2>/dev/null
    systemctl --user stop --no-block "$unit" 2>/dev/null
  done
  log "ticket $id: killed what its run started outside $GUARDRAILS_SLICE: ${names:-?}${killed[*]:+ (${killed[*]})}"
  [[ -z $escape_noted && -z $ended && $id != plan-* ]] || return 0
  escape_noted=1
  note "$id" "The run started something outside the agents' hardware limits, so I killed it: \`${names:-?}\`\
${killed[*]:+ in \`${killed[*]}\`}. \`systemd-run --user\` as the run finds it in its \`PATH\` keeps a unit within the \
limits; \`/usr/bin/systemd-run\` and other ways past it don't."
}

# The names of the given processes, once each, comma separated.
process_names() { ps -o comm= -p "$(IFS=,; echo "$*")" | sort -u | paste -sd, -; }

# Sets pids to the processes that have the given run's ULTRAKANBAN_RUN marker in their environment.
marked_processes() {
  local run=$1 proc pid rest
  pids=()
  if [[ -d /proc/self ]]; then
    # One grep for all, as the run's watcher does this every few seconds.
    while read -r proc; do
      proc=${proc%/environ}
      if [[ -O $proc ]]; then pids+=("${proc#/proc/}"); fi
    done < <(grep -lzxF "ULTRAKANBAN_RUN=$run" /proc/[0-9]*/environ 2>/dev/null)
  else
    # macOS has no /proc; its ps shows the environment with -E.
    while read -r pid rest; do
      if [[ $rest == *"ULTRAKANBAN_RUN=$run"* ]]; then pids+=("$pid"); fi
    done < <(ps -Eww -axo pid=,command= 2>/dev/null)
  fi
}

# Prints the given process and all its descendants, and the process groups they lead or are in (as -<group>, which kill
# takes too), except the loop's own group, which claude is in.
process_tree() {
  ps -axo pid=,ppid=,pgid= | awk -v root="$1" -v loop="$$" '
    { parent[$1] = $2; group[$1] = $3 }
    END {
      for (pid in parent) {
        at = pid
        for (depth = 0; at != root && at in parent && depth < 1000; depth++) at = parent[at]
        if (at != root) continue
        print pid
        if (loop in group && group[pid] != group[loop] && group[pid] > 1) groups[group[pid]] = 1
      }
      for (pgid in groups) print "-" pgid
    }'
}

# Stops a run (process pid, id run) because someone asked for it (stop_requested_by): writes that to the given file and
# kills the run. what is the ticket or plan, for the log.
stop_on_request() {
  local what=$1 id=$2 run=$3 pid=$4 file=$5
  # run_claude and handle_plans end the watcher this runs in once claude is gone; they wait for the rest to be, too.
  trap '' INT TERM
  printf 'requested\t%s\n' "$stop_requested_by" >"$file"
  log "$what: $stop_requested_by asked for its run to stop; killing it"
  kill_run "$id" "$run" "$pid"
}

# Stops a run on a ticket (process pid, id run) because it hit hardware limits too often (limit_stop), as above.
stop_at_limit() {
  local id=$1 run=$2 pid=$3 file=$4
  trap '' INT TERM
  printf 'limit\t%s\n' "$(limit_label "$limit_stop")" >"$file"
  log "ticket $id: its run hit hardware limits too often; killing it"
  kill_run "$id" "$run" "$pid"
}

# Kills the run (process pid, id run) on a ticket or plan at once, with everything it started and without a grace
# period, on any platform: its process tree and process groups, its scope if it has one, every process with its
# ULTRAKANBAN_RUN marker, and its container.
kill_run() {
  local id=$1 run=$2 pid=$3 pids=() remover= i lock
  if ((${#docker_args[@]})); then
    "$DOCKER" rm --force "$(container "$id")" >/dev/null 2>&1 &
    remover=$!
  fi
  # Listed before any of it is killed, as what a killed process started is no longer its descendant.
  mapfile -t pids < <(process_tree "$pid")
  kill -KILL -- "$pid" ${pids[@]+"${pids[@]}"} 2>/dev/null
  if ((${#scope_base[@]})); then systemctl --user kill --signal=KILL "$(scope_unit "$run")" 2>/dev/null; fi
  # Again until none is left, for those started meanwhile.
  for ((i = 0; i < 20; i++)); do
    marked_processes "$run"
    slice_processes
    ((${#pids[@]})) || break
    kill -KILL "${pids[@]}" 2>/dev/null
    sleep 0.05
  done
  [[ -z $remover ]] || wait "$remover"
  # A git killed halfway leaves its lock, which would keep save_work from adding the run's changes. Only in the loop's
  # own checkout: in a working copy it could be someone else's git.
  if [[ ${AGENT_LOOP_CLEAN:-0} == 1 ]]; then
    for lock in index.lock HEAD.lock; do rm -f "$(git rev-parse --git-path "$lock")"; done
  fi
}

# Stops what a run left running when it ended, such as a dev server it started in the background: its slice or, without
# one, its scope (see run_scope), with everything still in it, then every process that still has the run's ULTRAKANBAN_RUN
# marker in its environment, including those that left its process group.
stop_leftovers() {
  local id=$1 run=$2 unit cgroup pid pids=() left i
  sweep_escaped "$id" "$run" ended
  if [[ -n $run_slice ]]; then
    slice_processes
    ((${#pids[@]})) && log "ticket $id: stopping what its run left running: $(process_names "${pids[@]}")"
    systemctl --user stop "$run_slice" 2>/dev/null
    run_slice=
  else
    unit=$(scope_unit "$run")
    # A scope that emptied when the run ended is already gone.
    if ((${#scope_base[@]})) && cgroup=$(systemctl --user show -p ControlGroup --value "$unit" 2>/dev/null) &&
      [[ -n $cgroup ]]; then
      mapfile -t pids < <(find "$GUARDRAILS_CGROUPS$cgroup" -name cgroup.procs -exec cat {} + 2>/dev/null)
      ((${#pids[@]})) && log "ticket $id: stopping what its run left running: $(process_names "${pids[@]}")"
      systemctl --user stop "$unit" 2>/dev/null
    fi
  fi
  marked_processes "$run"
  ((${#pids[@]})) || return 0
  log "ticket $id: stopping what its run left running: $(process_names "${pids[@]}")"
  kill -TERM "${pids[@]}" 2>/dev/null
  for i in 1 2 3 4 5; do
    left=()
    for pid in "${pids[@]}"; do kill -0 "$pid" 2>/dev/null && left+=("$pid"); done
    ((${#left[@]})) || return 0
    sleep 1
  done
  kill -KILL "${left[@]}" 2>/dev/null
}

# The skills the next run gets, as arguments for claude (skill_args): only the ultrakanban skill, in the system prompt
# (the short WORKER.md next to SKILL.md when there is one, which leaves out filing and splitting tickets), unless the board's agentAllSkills is on or the repository has skills or commands of its own.
use_skills() {
  local skill=.claude/skills/ultrakanban/SKILL.md
  skill_args=()
  [[ -f $skill ]] || return 0
  if [[ -n $(find .claude/commands .claude/skills -mindepth 1 -maxdepth 1 ! -path "${skill%/*}" -print -quit \
    2>/dev/null) ]] || board | jq -e .board.agentAllSkills >/dev/null; then
    return 0
  fi
  [[ -f ${skill%/*}/WORKER.md ]] && skill=${skill%/*}/WORKER.md
  skill_args=(--disable-slash-commands --append-system-prompt "This run has no Skill tool: the ultrakanban skill it \
uses is already loaded, here.

$(<"$skill")")
}

# The arguments for claude of the next run on a ticket (run_args): CLAUDE_ARGS and the loop's own (claude_args), with
# ultracode on (claude's ultracode setting: the run orchestrates multi-agent workflows) when the ticket's
# agentUltracode is on. Never for a run only to fix merge conflicts or failing CI (run_on_ticket's fix).
use_ultracode() {
  local id=$1
  run_args=(${claude_args[@]+"${claude_args[@]}"})
  ((${fix:-0})) && return 0
  get "/tickets/$id" | jq -e '.agentUltracode == true' >/dev/null || return 0
  add_settings "$id" ultracode '. + {ultracode: true}'
}

# Has claude run limit-hook.sh after each tool call of a run watched for limit hits (limit_dir), whether the tool
# succeeded or, as a killed command does, failed: it tells the agent about a hit.
use_limit_hook() {
  [[ -n $limit_dir ]] || return 0
  add_settings "$1" "the hook for hardware limits" '
    (.hooks.PostToolUse, .hooks.PostToolUseFailure) += [{hooks: [{type: "command", command: $v, timeout: 30}]}]' \
    "$(jq -nr --arg hook "$LIMIT_HOOK" --arg dir "$limit_dir" --argjson contained "$((${#docker_args[@]} > 0))" \
      '"bash \($hook | @sh) \($dir | @sh)" + if $contained == 1 then " /sys/fs/cgroup" else "" end')"
}

# Changes the settings run_args gives claude with a jq filter; $v in it is the fourth argument. claude only takes the last
# --settings, so the change goes into the one CLAUDE_ARGS has, if any (inline JSON or a file), rather than dropping it.
add_settings() {
  local id=$1 what=$2 filter=$3 v=${4:-} i at= value merged
  for i in "${!run_args[@]}"; do
    [[ ${run_args[i]} == --settings || ${run_args[i]} == --settings=* ]] && at=$i
  done
  if [[ -z $at ]]; then
    run_args+=(--settings "$(jq -nc --arg v "$v" "{} | $filter")")
    return 0
  fi
  if [[ ${run_args[at]} == --settings ]]; then value=${run_args[at + 1]-}; else value=${run_args[at]#--settings=}; fi
  if [[ $value == '{'* ]]; then merged=$(jq -c --arg v "$v" "$filter" <<<"$value" 2>/dev/null); else
    merged=$(jq -c --arg v "$v" "$filter" "$value" 2>/dev/null)
  fi
  if [[ -z $merged ]]; then
    log "ticket $id: can't add $what to the settings CLAUDE_ARGS gives claude ($value); running without it"
  elif [[ ${run_args[at]} == --settings ]]; then
    run_args[at + 1]=$merged
  else
    run_args[at]=--settings=$merged
  fi
}

# The image runs use in Docker when DOCKER_IMAGE isn't set: the tools the loop gives a run on the machine (claude,
# git, gh, jq, curl) and Node.js. Built the first time a run needs it.
read -r -d '' DOCKERFILE <<'DOCKERFILE'
FROM node:26-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends gh jq ripgrep && rm -rf /var/lib/apt/lists/* \
  && npm install -g @anthropic-ai/claude-code && npm cache clean --force
DOCKERFILE

# Whether the ticket's runs go in a Docker container, as the command claude is started with (docker_args): the ticket's
# agentDocker, or the board's when the ticket doesn't set it. Empty runs claude directly on the machine. Returns 1, with
# why in docker_error, if the container can't be set up.
#
# The container sees the checkout (and, for a worktree, the clone's .git) at the same path, and the agent's Claude,
# GitHub and git settings, so claude logs in, resumes sessions, pushes and opens pull requests as it does on the
# machine; nothing else of the home directory. It runs as the agent's user, on the host's network to reach the board,
# and is removed when the run ends. It has the limits of docker_limit_args; DOCKER_ARGS can set others. GitHub's token goes in GH_TOKEN, as gh can't reach the machine's keyring from there.
# With podman, the container keeps the agent's user id (rootless podman maps it to root otherwise) and runs without
# SELinux labels, which would deny it the mounted files.
use_docker() {
  local id=$1 setting git_dir origin home=$HOME path extra
  docker_args=() docker_error= docker_disk=
  setting=$(get "/tickets/$id" | jq -r 'if .agentDocker == null then empty else .agentDocker end')
  [[ -n $setting ]] || setting=$(board | jq -r '.board.agentDocker // false')
  [[ $setting == true ]] || return 0
  if ! "$DOCKER" image inspect "$DOCKER_IMAGE" >/dev/null 2>&1; then
    if [[ $DOCKER_IMAGE != ultrakanban-agent ]]; then
      docker_error="the Docker image $DOCKER_IMAGE (DOCKER_IMAGE) doesn't exist"
    else
      log "building the Docker image $DOCKER_IMAGE"
      "$DOCKER" build --quiet --tag "$DOCKER_IMAGE" - <<<"$DOCKERFILE" >/dev/null ||
        docker_error="can't build the Docker image $DOCKER_IMAGE with $DOCKER"
    fi
    [[ -z $docker_error ]] || { log "$docker_error"; return 1; }
  fi
  docker_host
  docker_used=1 docker_disk=$docker_root
  docker_limit_args
  docker_args=("$DOCKER" run --interactive --init --name "$(container "$id")" --network host
    --user "$(id -u):$(id -g)" --workdir "$PWD" --env HOME="$home" --env KANBAN --env BOARD
    --env CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS --env BASH_MAX_OUTPUT_LENGTH
    --mount "type=tmpfs,destination=$home,tmpfs-mode=1777" --mount "type=bind,source=$PWD,destination=$PWD")
  git_dir=$(readlink -f "$(git rev-parse --git-common-dir 2>/dev/null)")
  if [[ -n $git_dir && $git_dir != "$PWD"/* ]]; then
    docker_args+=(--mount "type=bind,source=$git_dir,destination=$git_dir")
  fi
  # A board's local repository (origin, a directory on the machine), so the run can push its branch to it.
  origin=$(git remote get-url origin 2>/dev/null)
  if [[ $origin == /* && -d $origin ]]; then
    docker_args+=(--mount "type=bind,source=$origin,destination=$origin")
  fi
  for path in .claude .claude.json .config/gh .gitconfig .config/git; do
    [[ -e $home/$path ]] && docker_args+=(--mount "type=bind,source=$home/$path,destination=$home/$path")
  done
  if [[ -n $docker_podman ]]; then
    docker_args+=(--security-opt label=disable)
    [[ -n $docker_rootless ]] && docker_args+=(--userns keep-id)
  fi
  if ((${#docker_limits[@]})); then
    # Not --rm: container_oomed asks about it after it ended, and the loop removes it then.
    docker_args+=("${docker_limits[@]}" --env ULTRAKANBAN_MEMORY_MAX --env ULTRAKANBAN_CPUS --env ULTRAKANBAN_TASKS_MAX)
  else
    docker_args+=(--rm)
  fi
  [[ -n ${GH_TOKEN:-} ]] || GH_TOKEN=$(gh auth token 2>/dev/null) || GH_TOKEN=
  [[ -n $GH_TOKEN ]] && export GH_TOKEN && docker_args+=(--env GH_TOKEN)
  # Claude's API key, and the endpoint that serves another provider's or a local model and its token
  # (ANTHROPIC_BASE_URL, ANTHROPIC_AUTH_TOKEN), when they are set.
  while read -r name; do docker_args+=(--env "$name"); done < <(compgen -e | grep '^ANTHROPIC_')
  read -r -a extra <<<"${DOCKER_ARGS:-}"
  docker_args+=(${extra[@]+"${extra[@]}"} "$DOCKER_IMAGE")
}

# The name of the container a run on the given ticket goes in.
container() { printf 'ultrakanban-%s-%s-%s' "$BOARD" "$1" "$$"; }

# How a run that exited with the given status ended, for its record (see RunOutcome in shared/domain.ts), from
# claude_stop_requested, claude_stopped, stopping and claude_result: in the order run_on_ticket looks at them, so the
# record says what the loop did.
run_outcome() {
  if (($1 == 0)); then
    echo finished
  elif [[ -n $claude_stop_requested ]]; then
    echo stop_requested
  elif [[ -n $claude_stopped ]]; then
    echo stopped
  elif [[ -n $stopping ]]; then
    echo loop_stopped
  elif (($1 == 124)); then
    echo timed_out
  elif (($1 > 128)); then
    echo killed
  elif grep -qiE "$USAGE_LIMIT_PATTERN" <<<"$claude_result"; then
    echo usage_limit
  else
    echo failed
  fi
}

# Records a run on the ticket, given its exit status, RUN_SUMMARY's output, its usage (or null) and how long it took in
# ms, with POST /tickets/:id/runs, so the ticket's activity shows what the run did and how it ended. Every run is
# recorded, whether or not it left a result or its usage could be reported.
record_run() {
  local id=$1 code=$2 summary=$3 usage=$4 duration=$5 record response
  record=$(jq -c --arg agent "$worker" --arg outcome "$(run_outcome "$code")" --argjson code "$code" \
    --argjson duration "$duration" --argjson usage "$usage" --arg errors "$(tail -n 20 <<<"$claude_errors")" \
    --argjson apiKey "$([[ -n $api_key_budget ]] && echo true || echo false)" "$RUN_RECORD" <<<"$summary") || { log "can't make the record of the run on $id"; return 1; }
  response=$(post "/tickets/$id/runs" "$record")
  [[ ${response##*$'\n'} == 201 ]] || log "can't record the run on $id: ${response%$'\n'*}"
}

# Runs claude on a ticket with the given prompt and further arguments (the session to start or resume), telling the
# board it is going on and what it does (run_step, see heartbeat) until it ends. Prints its
# final message (and keeps it in claude_result, and what it printed to stderr in claude_errors), reports the tokens
# it used and records what it did on the ticket (record_run). Returns claude's exit status. If someone takes the ticket
# away from the agent meanwhile, the run is stopped and claude_stopped says why; if someone asks for the run to stop, it
# is killed (kill_run) and claude_stop_requested says who asked (both are empty otherwise). limit_hit is the last hardware
# limit the run hit (JSON, see check_limits), if any, and claude_limit_stopped names the one the board stopped the ticket
# at: the run was killed for it, or claude itself was. A run stopped any of these ways, or along
# with the loop (stopping), returns a failure, whatever claude exited with. With api_key_budget set (see use_api_key),
# the run goes on the agents' API key (AGENT_API_KEY, as claude's ANTHROPIC_API_KEY) and may spend at most that many
# dollars; other runs never see the key.
# claude_subtype is the subtype of the run's result, e.g. error_max_budget_usd for one that reached that cap.
run_claude() {
  local id=$1 prompt=$2 output errors stopped code usage=null totals response scratch= run started summary kind= reason= \
    budget_args=() scope_args=() limits limit_dir= limit_stop
  shift 2
  output=$(mktemp) && errors=$(mktemp) && stopped=$(mktemp) || return 1
  use_skills
  use_ultracode "$id"
  if ! use_docker "$id"; then
    claude_stopped= claude_stop_requested= claude_limit_stopped= limit_hit= claude_errors= claude_subtype= claude_result="Can't run it in Docker: $docker_error."
    rm -f "$output" "$errors" "$stopped"
    return 1
  fi
  if [[ -n $api_key_budget ]]; then
    budget_args=(--max-budget-usd "$api_key_budget")
    # The container gets the key from the environment, as an option before the image.
    if ((${#docker_args[@]})); then docker_options --env ANTHROPIC_API_KEY; fi
  fi
  # A run in a container has its own /tmp, which goes with the container.
  if ! ((${#docker_args[@]})) && scratch=$(make_scratch "$id"); then
    prompt+="

Put scratch files (clones, builds, test output, screenshots) in \$TMPDIR ($scratch), not in /tmp: /tmp may be held \
in memory and is never cleaned up. \$TMPDIR is on disk, and the loop empties it once the ticket's run finishes."
  fi
  run_limits
  prompt+=$(limits_note)
  # The board's agentMaxTurns, when set, caps how many turns the run may take (run_on_ticket's max_turns).
  max_turns=$(board | jq -r '.board.agentMaxTurns // empty' 2>/dev/null)
  [[ $max_turns =~ ^[0-9]+$ ]] || max_turns=
  run=$(new_session_id)
  # A container gets only the limits' part of a scratch directory.
  watch_limits "$(if ((${#docker_args[@]})); then make_scratch "$id"; else printf '%s' "$scratch"; fi)"
  use_limit_hook "$id"
  run_scope "$run" "$id"
  started=$(date +%s%3N)
  (
    # Without the descriptors of the ticket lock and the run slot: anything claude leaves running mustn't keep them.
    unlock_ticket
    close_slot
    # The marker stop_leftovers looks for, inherited by everything the run starts.
    export ULTRAKANBAN_RUN=$run
    use_shims
    if [[ -n $scratch ]]; then export TMPDIR=$scratch; fi
    export_limits
    # The agents' API key reaches only a run that goes on it, as claude's own.
    if [[ -n $api_key_budget ]]; then export ANTHROPIC_API_KEY=$AGENT_API_KEY; fi
    unset AGENT_API_KEY AGENT_API_KEY_FILE
    exec ${scope_args[@]+"${scope_args[@]}"} timeout --foreground -k "${TICKET_KILL_AFTER:-30}" "$TICKET_TIMEOUT" ${docker_args[@]+"${docker_args[@]}"} claude -p ${run_args[@]+"${run_args[@]}"} \
      ${skill_args[@]+"${skill_args[@]}"} ${budget_args[@]+"${budget_args[@]}"} ${max_turns:+--max-turns "$max_turns"} --model "$model" --effort "$effort" \
      --output-format stream-json --verbose "$@"
  ) <<<"$prompt" >"$output" 2>"$errors" &
  running=$!
  inhibit_sleep "$id" "$running"
  watch_run "$id" "$running" "$stopped" "$output" "$run" &
  watcher=$!
  # Without bash's own message about a killed run, which has the whole command.
  wait "$running" 2>/dev/null
  code=$?
  # A signal for the loop interrupts wait while the run is still stopping (see the INT/TERM trap).
  while kill -0 "$running" 2>/dev/null; do wait "$running" 2>/dev/null; code=$?; done
  kill "$watcher" 2>/dev/null
  wait "$watcher" 2>/dev/null
  limit_hit=
  if [[ -n $limit_dir ]]; then
    # What the watcher didn't get to see, above all claude itself being killed.
    if ((code != 0)) && [[ ! -s $stopped && -z $stopping ]]; then
      check_limits "$id" "$run" "$code"
      [[ -z $limit_stop ]] || printf 'limit\t%s\n' "$(limit_label "$limit_stop")" >"$stopped"
    fi
    limit_hit=$(cat "$limit_dir/last" 2>/dev/null)
  fi
  end_run "$id"
  # A container whose docker client was killed would go on running.
  if ((${#docker_args[@]})); then "$DOCKER" rm --force "$(container "$id")" >/dev/null 2>&1; fi
  stop_leftovers "$id" "$run"
  running= watcher=
  IFS=$'\t' read -r kind reason <"$stopped"
  claude_stopped= claude_stop_requested= claude_limit_stopped=
  case $kind in
    limit) claude_limit_stopped=$reason ;;
    taken) claude_stopped=$reason ;;
    requested) claude_stop_requested=$reason ;;
  esac
  # Even if claude exited cleanly on the TERM (the watcher's or the loop's), the run didn't finish.
  if [[ (-n $kind || -n $stopping) && $code == 0 ]]; then code=143; fi
  claude_errors=$(<"$errors")
  [[ -n $claude_errors ]] && printf '%s\n' "$claude_errors" >&2
  summary=$(jq -cnR --arg cwd "$PWD" "$RUN_SUMMARY" "$output" 2>/dev/null) || summary='{}'
  # The final message, or what claude printed instead of JSON when it couldn't run (e.g. an error about its options).
  claude_result=$(jq -r 'if .result then .result.result // empty else .output // [] | join("\n") end' <<<"$summary")
  claude_subtype=$(jq -r '.result.subtype // empty' <<<"$summary")
  printf '%s\n' "$claude_result"
  if totals=$(jq -c '.result // empty' <<<"$summary" | jq -ce --arg agent "$worker" \
    --argjson apiKey "$([[ -n $api_key_budget ]] && echo true || echo false)" "$USAGE" 2>/dev/null); then
    usage=$(session_usage "$id" "${2:-}" "$totals")
    response=$(post "/tickets/$id/usage" "$usage")
    [[ ${response##*$'\n'} == 201 ]] || log "can't record the token usage of the run on $id: ${response%$'\n'*}"
  else
    usage=null
  fi
  record_run "$id" "$code" "$summary" "$usage" "$(($(date +%s%3N) - started))"
  rm -f "$output" "$errors" "$stopped"
  return "$code"
}

new_session_id() { { uuidgen 2>/dev/null || cat /proc/sys/kernel/random/uuid; } | tr 'A-F' 'a-f'; }

# Runs claude on a ticket with the given task (what this run is for: the claim, or the new feedback). On success saves
# the snapshot as the ticket's watermark; on failure keeps the old one and counts the failure for the backoff.
#
# Each run is a claude session whose id is kept in the ticket's state (with the checkout it ran in and the worker that
# ran it), and the next run on the ticket resumes it (claude --resume) with everything the earlier runs already knew
# and did, rather than reading the ticket and exploring the code again:
# - A run that finished keeps its session (`done`), so the run after its plan is approved, and each run for review
#   feedback, carries on the same conversation.
# - A run that didn't end, because the loop or the machine stopped, or that ran out of Claude usage, keeps it too
#   (without `done`), with why it stopped, and the next run picks up where it left off.
# - A run that failed or timed out drops it, so the retry starts a new session, as resuming it would likely fail the
#   same way. So does a run whose ticket was taken away.
# - A run that reached the board's turn limit (agentMaxTurns) keeps it, with why it stopped, but isn't retried: a new
#   session would most likely reach the limit too. The next run, on new feedback, carries on where it left off.
# - A run only to fix merge conflicts or failing CI (the eighth argument is 1) starts a session of its own rather than
#   resume the ticket's finished one: that is often a long conversation with the ticket's model, which the fix model
#   would read all over again with no prompt cache, likely for more than a new session's prompt costs. The ticket's
#   session waits in `mainSession` meanwhile, and comes back once the fix run finishes or fails (dropping the fix
#   run's), marked `fixedElsewhere` so that its next run is told (resumed_prompt). A fix run that didn't end is
#   resumed like any other, whatever the next run is for, and stays a fix run (its session's `fix`).
# A new session gets the whole prompt: the intro, the board's description, the task and the ticket's checklist steps
# that aren't checked yet (unless the seventh argument is 0), and for a repeating ticket what a repeat run is
# (repeat_note). A resumed one already has all that but the task, so it gets only the task, after a line saying what
# it continues (resumed_prompt). If the session can't be resumed (claude says "No conversation found", e.g. its
# history was cleared), the run is started again at once as a new session.
# Either way, the unfinished work in the checkout is put back first (save_work, restore_work).
#
# A run a person stopped (POST /tickets/:id/stop) keeps its session too, with why it stopped, and its work. The ticket
# then waits for feedback that run wasn't handed, such as a comment with new instructions, rather than starting again
# at once: its state's `stopped` holds the stopped run's snapshot, which TRIAGE compares the feedback with. The next
# run resumes the session with that feedback, and drops `stopped`.
#
# A run that hit hardware limits too often (see check_limits) is one the board says to stop. It is treated as both of
# the above: it keeps its session and isn't retried, and `stopped` keeps the ticket waiting for a person, whatever else
# happens on it (failing CI, a comment from before the stop). The state's `limitHit` is the limit that ended the last
# run, for the prompt of the next one (limit_hit_note); one that failed after its first hit leaves it too.
run_on_ticket() {
  local id=$1 task=$2 snapshot=$3 fingerprint=$4 ci_runs=${5:-0} branch=${6:-} steps=${7:-1} fix=${8:-0} code limit \
    why state session start prompt notes= work= until max_turns= alias ticket limit_hit= claude_limit_stopped= seen
  # Whether this run goes on the API key, Claude usage having run out (see use_api_key), which turns into a pause if
  # the board no longer allows that.
  use_api_key
  # Another loop may have run out of Claude usage since this round started, or of the usage of this run's model alone
  # (see model_pause_file): the ticket then waits for it like the others on that model.
  paused && return 0
  if model_paused "$model"; then
    update_state "$id" '.heldFor = $v' "$(model_alias "$model")"
    return 0
  fi
  state=$(read_state "$id")
  session=$(jq -r '.session.id // ""' <<<"$state")
  # A session that didn't finish is resumed whatever this run is for, and stays a fix run's or the ticket's own; a
  # finished one isn't resumed by a fix run (see above).
  if [[ -n $session && $(jq -r '.session.done // false' <<<"$state") != true ]]; then
    fix=$(jq -r 'if .session.fix then 1 else 0 end' <<<"$state")
  elif ((fix)); then
    [[ -z $session ]] || update_state "$id" '.mainSession = .session + {fixedElsewhere: true}'
    session=
  fi
  # The result too: run_claude, which sets it, doesn't run when the checkout fails.
  claude_stopped= claude_stop_requested= claude_subtype= claude_errors= claude_result=
  if branch=$(checkout "$branch"); then
    if [[ ${AGENT_LOOP_CLEAN:-0} == 1 ]]; then
      printf '%s %s\n' "$id" "$(git rev-parse HEAD)" >"$(run_file)"
      work=$(restore_work "$id") && log "ticket $id: put back the unfinished work of its previous run ($work)"
    fi
    if [[ -n $work ]]; then
      notes="

The previous run on this ticket didn't finish, and the loop kept its unfinished work: the repository is on $work, \
with that run's uncommitted changes back in the working tree (see git status and git log). Carry on from there. If the \
pull request's branch has moved on origin since, merge it in."
    elif [[ -n $branch && ${AGENT_LOOP_CLEAN:-0} == 1 && -z $(git branch --show-current) ]]; then
      notes="

The repository is checked out at origin/$branch (a detached HEAD, so create your branch from it), freshly updated \
from origin with no local changes."
    elif [[ -n $branch ]]; then
      notes="

The repository is checked out on $branch$(
        [[ ${AGENT_LOOP_CLEAN:-0} == 1 ]] && printf '%s' ", freshly updated from origin with no local changes")."
    fi
    notes+=$(limit_hit_note "$state")
    while :; do
      if [[ -n $session ]]; then
        start=--resume
        prompt="$(resumed_prompt "$id" "$state")

$task$notes"
      else
        start=--session-id
        session=$(new_session_id)
        ticket=$(get "/tickets/$id") || { sleep 3 && ticket=$(get "/tickets/$id"); } ||
          log "can't read ticket $id; if this is a repeat run, its prompt won't say so"
        prompt="$(intro)

$task$(repeat_note "$ticket")$( ((steps)) && unchecked_steps "$id")$notes"
      fi
      update_state "$id" '.session = ($v | fromjson) | del(.stopped, .limitHit) | .runStart = (now | floor)' \
        "$(jq -nc --arg id "$session" --arg checkout "$PWD" --arg worker "$worker" --argjson fix "$fix" \
          '{id: $id, checkout: $checkout, worker: $worker} + if $fix == 1 then {fix: true} else {} end')"
      run_claude "$id" "$prompt" "$start" "$session"
      code=$?
      # When the run started and ended, so that TRIAGE doesn't take the pull request comments it posted (without the
      # marker) for feedback. The last 20 runs are kept.
      update_state "$id" '.runs = ((.runs // []) + [[.runStart // (now | floor), (now | ceil)]])[-20:] | del(.runStart)'
      # The loop is stopping (see the INT/TERM trap): the run keeps its session and its work, for the next one to resume.
      if [[ -n $stopping ]]; then exit 0; fi
      # The session is gone (e.g. claude's history was cleared): run again at once as a new session, with the whole
      # prompt. A session from another checkout isn't: claude --resume finds a session id in any project directory,
      # and the resumed run works in this one (checked with Claude Code 2.1.304).
      if [[ $code != 0 && $start == --resume && -z $claude_stopped && -z $claude_stop_requested && -z $claude_limit_stopped &&
        $claude_errors == *"No conversation found"* ]]; then
        log "can't resume the session of the previous run on $id; starting a new one"
        session=
        continue
      fi
      break
    done
    if [[ $code == 0 && ${AGENT_LOOP_CLEAN:-0} == 1 ]]; then rm -f "$(run_file)"; fi
    checkout "" >/dev/null # back to the default branch between runs, keeping the work of a run that didn't finish
  else
    code=1
    claude_result="Can't update the checkout from origin; the loop's log has git's error."
    log "can't update the checkout for $id"
  fi
  if [[ $code == 0 ]]; then
    # The snapshot replaces the state, but the session stays for the next run to resume (the ticket's own again after
    # a fix run), and the run times stay for TRIAGE.
    write_state "$id" "$(read_state "$id" | jq -c --argjson snapshot "$snapshot" \
      '$snapshot + (. | {runs, sessionTotals} | with_entries(select(.value != null))) +
        if .session.fix then (. | {session: .mainSession} | with_entries(select(.value != null)))
        elif .session then {session: (.session | del(.why) + {done: true})} else {} end')"
    remove_scratch "$id"
    return 0
  fi
  if [[ -n $claude_stop_requested ]]; then
    # A person stopped the run, most likely to give the agent new instructions: not a failure, and nothing of the run
    # is lost. Its session stays for the next run to resume, with why it stopped; so does its scratch directory, and
    # with AGENT_LOOP_CLEAN=1 the checkout above kept its work (save_work: the run didn't succeed, so its RUN_FILE is
    # still there) for the next run to put back. That run waits for feedback this one wasn't handed (see `stopped`
    # in TRIAGE), so it doesn't simply pick up what it was stopped from.
    write_state "$id" "$(read_state "$id" | jq -c --argjson snapshot "$snapshot" --arg why "$claude_stop_requested \
stopped it to give you new instructions: read the newest comments on the ticket (and on its pull request, if it has \
one) first, and follow them where they differ from what you were doing" '.session.why = $why
      | .stopped = ($snapshot | {activity, issue, review, inline, local} | with_entries(select(.value != null)))')"
    log "ticket $id: its run stopped at $claude_stop_requested's request; resuming it once there is new feedback"
    note "$id" "Stopped the agent's run at $claude_stop_requested's request. It resumes, where it left off, once \
there is new feedback, such as a comment."
    return 0
  fi
  if [[ -n $claude_limit_stopped ]]; then
    # The board wrote the comment on the ticket and told people when it said to stop (POST /tickets/:id/limit-hits).
    # `stopped` counts from that hit, not from what the run was handed: a comment from before it doesn't start a run.
    seen=$(get "/tickets/$id/activity?afterId=$(jq -r '.activity // 0' <<<"$snapshot")" |
      jq '[.[] | select(.type == "limit_hit") | .id] | max // 0') || seen=0
    log "ticket $id: its run was stopped at $claude_limit_stopped; not starting another until a person comments"
    write_state "$id" "$(read_state "$id" | jq -c --argjson snapshot "$snapshot" --arg fp "$fingerprint" \
      --argjson now "$(date +%s)" --argjson ci "$ci_runs" --argjson max "$MAX_ATTEMPTS" --argjson seen "${seen:-0}" \
      --argjson hit "$limit_hit" --arg why "it was stopped at a hardware limit, $claude_limit_stopped" '
      . + {failures: $max, failedAt: $now, failedFor: $fp, ciRuns: $ci, limitHit: $hit} | .session.why = $why
      | .stopped = ($snapshot | {activity: ([.activity // 0, $seen] | max), issue, review, inline, local}
          | with_entries(select(.value != null)))')"
    return 0
  fi
  if [[ -n $claude_stopped ]]; then
    # Someone took the ticket away from the agent, so this isn't a failure. The next round puts it back in the queue
    # (see requeue) or forgets it.
    update_state "$id" 'del(.session, .mainSession)'
    remove_scratch "$id"
    note "$id" "Stopped the agent's run on this ticket: $claude_stopped."
    return 0
  fi
  log "claude exited with status $code on $id"
  if [[ -z $api_key_budget && $code != 124 ]] && limit=$(grep -iE -m1 "$USAGE_LIMIT_PATTERN" <<<"$claude_result") &&
    alias=$(limit_model "$limit"); then
    # Out of the run's model's own usage (e.g. the week's Fable usage), not the whole plan's: only runs on that model
    # wait for it, and claim-next skips new tickets on it, while tickets on other models go on being worked. The API
    # key doesn't stand in for it. The ticket's claim (if its first run hasn't finished) doesn't hold back claiming
    # meanwhile (see pending_claims).
    until=$(limit_reset "$limit")
    printf '%s\n' "$until" >"$(model_pause_file "$alias")"
    log "$alias usage limit reached ($limit); no runs on $alias until $(date -d "@$until" '+%F %T'), runs on other \
models go on"
    update_state "$id" '.session.why = "it ran out of \($v) usage" | .heldFor = $v' "$alias"
    note "$id" "Out of $alias usage, so this run stopped. Claude said: \"$limit\". The loop starts no runs on $alias, \
and claims no new tickets on it, until $(date -d "@$until" '+%-I:%M%P %Z on %b %-d') (or until the board's Claude usage \
shows it is back, if that is sooner), then resumes this one where it left off. Tickets on other models go on meanwhile; \
to have this one worked sooner, set it to another model."
    return 0
  fi
  if [[ -z $api_key_budget && $code != 124 ]] && limit=$(grep -iE -m1 "$USAGE_LIMIT_PATTERN" <<<"$claude_result") &&
    has_api_key && get /system/claude-usage | jq -e '.apiKey.usable' >/dev/null 2>&1; then
    # Out of Claude usage, but the board lets runs go on the agents' API key: no pause, and not the ticket's fault.
    # Runs on every ticket go on the key until the limit resets (see use_api_key), starting with this one's next run,
    # which resumes this one where it left off.
    until=$(limit_reset "$limit")
    printf '%s\n' "$until" >"$API_KEY_FILE"
    log "Claude usage limit reached ($limit); runs go on the API key until $(date -d "@$until" '+%F %T')"
    update_state "$id" '.session.why = $v' "it ran out of Claude usage; this run goes on the agents' API key instead"
    note "$id" "Out of Claude usage, so this run stopped. Claude said: \"$limit\". The board lets agents go on on \
their API key, so the next run resumes this one on it, and runs on any ticket go on the key until $(date -d "@$until" \
'+%-I:%M%P %Z on %b %-d') (or until the board's Claude usage shows it is back, if that is sooner). Its cost is billed \
to the key's API credits."
    return 0
  fi
  if [[ -n $api_key_budget && $code != 124 ]] &&
    limit=$(grep -iE -m1 "$API_CREDIT_PATTERN" <<<"$claude_result"$'\n'"$claude_errors"); then
    # The API key is out of credits: wait for the plan's limit to reset, as without the key.
    until=$(read_until "$API_KEY_FILE")
    ((until > $(date +%s))) || until=$(limit_reset "")
    rm -f "$API_KEY_FILE"
    printf '%s\n' "$until" >"$PAUSE_FILE"
    paused_until=$until
    log "the API key is out of credits ($limit); waiting until $(date -d "@$until" '+%F %T') for Claude usage"
    update_state "$id" '.session.why = $v' "the agents' API key ran out of credits"
    note "$id" "The agents' API key is out of API credits, so this run stopped. Claude said: \"$limit\". The loop \
starts no runs on any ticket until $(date -d "@$until" '+%-I:%M%P %Z on %b %-d'), when Claude usage is back (or sooner, \
if the board's Claude usage shows it), then resumes this one where it left off."
    return 0
  fi
  if [[ $code != 124 ]] && limit=$(grep -iE -m1 "$USAGE_LIMIT_PATTERN" <<<"$claude_result"); then
    # Out of Claude usage: not the ticket's fault, so it doesn't count as a failure. Nothing can run until the limit
    # resets, so the whole loop waits for that.
    paused_until=$(limit_reset "$limit")
    printf '%s\n' "$paused_until" >"$PAUSE_FILE"
    log "Claude usage limit reached ($limit); waiting until $(date -d "@$paused_until" '+%F %T')"
    update_state "$id" '.session.why = $v' "it ran out of Claude usage"
    note "$id" "Out of Claude usage, so this run stopped. Claude said: \"$limit\". The loop starts no runs on any \
ticket until $(date -d "@$paused_until" '+%-I:%M%P %Z on %b %-d') (or until the board's Claude usage shows it is back, if \
that is sooner), then resumes this one where it left off."
    return 0
  fi
  if [[ $claude_subtype == error_max_turns ]]; then
    # Counted as failed as many times as are retried (MAX_ATTEMPTS), so it waits for feedback, but its session stays
    # for that run to carry on (see above). A fix run's session stays a fix run's, with the ticket's own still aside.
    why="it reached the board's limit of ${max_turns:-its} turns per run (Max turns per run in Board settings)"
    log "ticket $id: $why; not retrying it until there is new feedback"
    write_state "$id" "$(read_state "$id" | jq -c --arg fp "$fingerprint" --argjson now "$(date +%s)" \
      --argjson ci "$ci_runs" --argjson max "$MAX_ATTEMPTS" --arg why "$why" \
      '. + {failures: $max, failedAt: $now, failedFor: $fp, ciRuns: $ci} | .session.why = $why')"
    note "$id" "Agent run stopped: $why. It isn't retried, as a new run would most likely reach the limit too. Comment \
on the ticket to have the agent carry on where it left off (raise the limit first if the work needs more turns)."
    return 0
  fi
  if [[ $claude_subtype == error_max_budget_usd ]]; then
    why="it went on the agents' API key and reached its spending cap of \$$api_key_budget (the board's cap per run on the \
key, or what was left of the month's)"
  elif [[ $code == 124 ]]; then
    why="it ran longer than the $TICKET_TIMEOUT timeout (TICKET_TIMEOUT) and was stopped"
  elif [[ $code == 137 ]]; then
    if [[ -n $limit_hit ]] && ((EPOCHSECONDS - $(jq .at <<<"$limit_hit") < 30)); then
      why="claude itself was killed (SIGKILL) as the run hit $(limit_label "$limit_hit")"
    elif [[ -n $guardrails ]] && limits_watched; then
      why="claude was killed (SIGKILL), but not for a hardware limit: the kernel counted no kill for memory as it ended"
    else
      why="claude was killed (SIGKILL). What for wasn't measured, as the loop doesn't watch for hardware limits here \
(see docs/agents.md)"
    fi
  else
    why="claude exited with status $code"
    [[ -n $claude_result ]] && why+=". Its last output: \"$(tail -n 1 <<<"$claude_result" | cut -c 1-300)\""
  fi
  write_state "$id" "$(read_state "$id" | jq -c --arg fp "$fingerprint" --argjson now "$(date +%s)" \
    --argjson ci "$ci_runs" --argjson hit "${limit_hit:-null}" '. + {failures: (if .failedFor == $fp then (.failures // 0) + 1 else 1 end),
      failedAt: $now, failedFor: $fp, ciRuns: $ci} | if $hit then .limitHit = $hit else . end
      | if .mainSession then .session = .mainSession else del(.session) end | del(.mainSession)
      | if $ci == 0 then del(.capNoted) else . end')"
  remove_scratch "$id"
  note "$id" "Agent run failed: $why. It is retried with backoff, up to $MAX_ATTEMPTS runs in a row; after that, \
new feedback such as a ticket comment retries it."
}

# What a run that resumes the ticket's session (the given state's `session`) is told before its task: what it
# continues, that runs in other sessions fixed merge conflicts or failing CI meanwhile, its name if another worker ran
# the session before (e.g. the ticket's model changed since), and the checkout to work in if the session ran in another
# one. The intro, the board's description and the checklist are earlier in the conversation, so they aren't sent again.
resumed_prompt() {
  local id=$1 state=$2 previous was
  previous=$(jq -r '.session.checkout // ""' <<<"$state")
  was=$(jq -r '.session.worker // ""' <<<"$state")
  if [[ $(jq -r '.session.done // false' <<<"$state") == true ]]; then
    printf '%s' "This continues your conversation on ticket $id: your previous run on it finished, and the loop \
started this one for what follows. What you were told earlier in this conversation still holds (the board's \
conventions, the marker line, and your name unless this says otherwise); read the ticket or the pull request again \
only for what you need."
  else
    printf '%s' "This continues your previous run on ticket $id, which stopped before it finished: $(jq -r \
      '.session.why // "the loop running it was stopped, for example by a restart"' <<<"$state"). Carry on from where \
you left off rather than starting over, and check what is already done (on the ticket, the branch and the pull \
request) before doing it again."
  fi
  [[ $(jq -r '.session.fixedElsewhere // false' <<<"$state") != true ]] || printf '%s' "
Since your previous run, the loop ran others on this ticket in sessions of their own, to fix merge conflicts or \
failing CI: the pull request's branch may have changed or been rebased since you last saw it, and their ticket \
comments say what they did."
  [[ -z $was || $was == "$worker" ]] || printf '%s' "
Your name for this run (agent field and X-Actor header) is $worker, not $was: the loop runs it with $model at $effort \
effort."
  [[ -z $previous || $previous == "$PWD" ]] || printf '%s' "
Earlier in this conversation you worked in $previous. This run is in $PWD, another checkout of the same repository: \
work only in $PWD from now on, and leave $previous alone, as another run may be using it."
}

intro() {
  printf '%s' "Use the ultrakanban skill. KANBAN=$KANBAN, BOARD=$BOARD.
Your name (agent field and X-Actor header): $worker. Use exactly this name: it says that you are the $AGENT agent
running $model at $effort effort.
This is a non-interactive run started by scripts/agent-loop.sh: do the work, then exit. Don't wait for review; the loop
starts a new run when feedback arrives. If you need an answer from a human, ask in a ticket comment and exit.
People often comment while you work, and this prompt only has what was there when the run started. Just before you
submit the ticket for review or post your closing comment, read its activity again (and the pull request's comments, if
it has one), and handle anything new first.
If the ticket's description has a checklist (- [ ] step), check off each step as soon as you finish it with
POST $KANBAN/api/tickets/<id>/checklist/<index> (0-based) instead of editing the description. Do it right then, not all
at once before submitting: people follow the ticket's progress by it. Check off only what you did; leave a step you
skipped or that doesn't apply unchecked and say why in your review comment.
End every pull request comment, review and inline reply you post with this exact line, so the loop doesn't mistake
your own replies for feedback:
$MARKER"
  local board description local_repo
  board=$(board) || board='{}'
  # A board with a local repository: the checkout's origin is that repository, and there is no GitHub to go to.
  local_repo=$(jq -r '.board.localRepoPath // ""' <<<"$board")
  [[ -z $local_repo ]] || printf '%s' "

This board's repository is a local one, not on GitHub: origin is $(git remote get-url origin 2>/dev/null ||
    printf '%s' "$local_repo") on this machine. Don't use gh or GitHub for it. Push your branch to origin (a new branch
of your own: a branch checked out there can't be pushed to), then open the pull request on the board instead of with
gh pr create, which links it to the ticket: POST $KANBAN/api/tickets/<id>/local-pull-request with
{\"head\":\"<your branch>\",\"title\":...,\"body\":...}. Then submit the ticket for review as usual, with the
pull request's \"url\" (/b/$BOARD/pr/<number>). A person reviews and merges it on the board.
Its comments, inline ones included (those have a \"path\" and \"line\"), are in
GET $KANBAN/api/boards/$BOARD/pull-requests/<number>, and its diff in .../diff. Reply on it with
POST $KANBAN/api/boards/$BOARD/pull-requests/<number>/comments and {\"body\":...}, adding the \"path\", \"line\"
and \"side\" of the comment you answer to reply inline, with the marker line at the end. Push fixes to its branch on origin."
  # The board's description holds conventions for every ticket on it, so each run gets it rather than having to look.
  description=$(jq -r '.board.description // "" | gsub("^\\s+|\\s+$"; "")' <<<"$board") || description=
  [[ -z $description ]] || printf '%s' "

The board's description (its conventions for every ticket on it; follow them unless the ticket says otherwise):

$description"
}

# The ticket's checklist steps that aren't checked yet, with their indexes, for its prompt; nothing when there are none.
unchecked_steps() {
  local steps
  steps=$(get "/tickets/$1/checklist" | jq -r 'map(select(.checked | not) | "\(.index): \(.text)") | join("\n")') ||
    return 0
  [[ -z $steps ]] || printf '%s' "

The ticket's checklist steps that aren't checked yet (index: step). Make them your task list, and check each one off on
the board as soon as it's done:
$steps"
}
