# Plans (see Plan in shared/domain.ts): a goal someone gives the board, that its agent turns into a proposal of epics,
# tags and tickets with their blockers, and revises with people's comments until someone approves it, which creates
# them. Between the feedback on its tickets and claiming a new ticket, the loop takes the plan that has waited for it
# longest (handle_plans) and runs claude on it. A plan run only reads the repository: it changes no files and opens no
# pull request, and posts its revision to the board itself (POST /plans/:id/revisions).
# Part of agent-loop.sh, which sources it; the settings it uses are described there.

# Tells the board the run on a plan goes on, what it is doing (run_step) and the tokens it has used so far (run_tokens).
# Sets stop_requested_by to who asked for the run to stop (empty when no one did), and plan_gone when the run no longer
# has the plan: it posted its revision, or someone discarded, approved or deleted the plan.
plan_heartbeat() {
  local body response status
  body=$(jq -nc --arg step "${run_step:-}" --arg tokens "${run_tokens:-}" '
    (if $step == "" then {} else {step: $step} end) + (if $tokens == "" then {} else {tokens: ($tokens | tonumber)} end)')
  response=$(post "/plans/$1/heartbeat" "$body" "$AGENT")
  status=${response##*$'\n'}
  plan_gone=
  [[ $status == 404 || $status == 409 ]] && plan_gone=1
  stop_requested_by=$(jq -r '.stopRequested.by // empty' <<<"${response%$'\n'*}" 2>/dev/null) || stop_requested_by=
}

# The plan's latest revision number, or nothing if the plan can't be read.
plan_revision() { get "/plans/$1" | jq -r '.revision // empty'; }

# Sends heartbeats for the run (process pid) on a plan while it goes on, every TICKET_CHECK_SECONDS and whenever its
# latest tool call changes (read every RUN_STEP_SECONDS), as watch_run does for tickets. Stops the run, writing why to
# the given file, when someone asks for that, or when the plan no longer waits for it without the run having posted a
# revision (the board took it away: discarded, approved or deleted). A run that posted its revision is left to exit.
watch_plan() {
  local id=$1 pid=$2 file=$3 output=$4 revision=$5 step checked=$SECONDS interval=$TICKET_CHECK_SECONDS now
  local run_tokens= plan_gone=
  trap - INT TERM
  ((RUN_STEP_SECONDS > 0 && RUN_STEP_SECONDS < interval)) && interval=$RUN_STEP_SECONDS
  plan_heartbeat "$id"
  while sleep "$interval" && kill -0 "$pid" 2>/dev/null; do
    step=
    ((RUN_STEP_SECONDS > 0)) && step=$(current_step "$output")
    if [[ -n $step && $step != "$run_step" ]]; then
      run_step=$step
    elif ((SECONDS - checked < TICKET_CHECK_SECONDS)); then
      continue
    fi
    checked=$SECONDS
    run_tokens=$(current_tokens "$output")
    plan_heartbeat "$id"
    if now=$(reserve_hold "$model"); then
      printf 'reserve\t%s\n' "$now" >"$file"
      log "plan $id: usage reserve reached ($now); suspending its run"
      kill -TERM "$pid"
      return
    fi
    if [[ -n $stop_requested_by ]]; then
      printf 'requested\t%s\n' "$stop_requested_by" >"$file"
      log "plan $id: $stop_requested_by asked for its run to stop; stopping it"
      kill -TERM "$pid"
      return
    fi
    [[ -n $plan_gone ]] || continue
    now=$(plan_revision "$id")
    if [[ -n $now ]] && ((now > revision)); then
      # The run posted its revision, which ended its claim: it exits by itself.
      return
    fi
    printf 'taken\t%s\n' "the plan no longer waits for the agent: it was approved, discarded or deleted" >"$file"
    log "plan $id: it no longer waits for the agent; stopping its run"
    kill -TERM "$pid"
    return
  done
}

# What a run on a plan is told: who it is, that it plans and changes nothing, what the board has (its description,
# epics, tags and open tickets, so the plan reuses them and can wait for them), and how to post its revision. The
# skill's plan section has the rest: the proposal's format, and what makes a good plan.
PLAN_GUIDE=.claude/skills/ultrakanban/SKILL.md
plan_intro() {
  local id=$1 board description epics tags tickets guide
  board=$(board) || board='{}'
  printf '%s' "Use the ultrakanban skill to talk to the board. KANBAN=$KANBAN, BOARD=$BOARD.
Your name (agent field and X-Actor header): $worker. Use exactly this name.
This is a non-interactive run started by scripts/agent-loop.sh to write the next revision of plan $id. You are
planning, not implementing: read the repository as much as you need to plan well, but change no files, make no commits
or branches, and open no pull requests. Nothing you propose exists until a person approves the plan, and then the board
creates it all at once.
Read the plan first: GET $KANBAN/api/plans/$id gives its goal, its granularity, its revisions so far and \"feedback\":
the comments since your last revision, each with the lines (\"anchor\") or the ticket or epic (\"itemKey\") it is on.
Then post the revision: POST $KANBAN/api/plans/$id/revisions with {\"body\": <the write-up, markdown>,
\"proposal\": {\"epics\", \"tags\", \"tickets\", \"questions\"}, \"summary\": <one line: what this revision changed>,
\"replies\": [{\"comment\": <id>, \"body\": ..., \"resolve\": true}]}: reply to every comment in \"feedback\", resolving
it when you did what it asks. If the board turns the proposal down (400 invalid_proposal), fix what its error lists
and post it again. When something is unclear, don't stop to ask: post a complete plan on your best assumptions and put
what you need answered in \"questions\". Exit once the revision is posted."
  epics=$(jq -r '[.epics[]?.title] | join(", ")' <<<"$board")
  tags=$(jq -r '[.tags[]?.name] | join(", ")' <<<"$board")
  # The tickets not finished yet, for blockers on them ("#12") and to avoid planning what is already there.
  tickets=$(jq -r '(.board.doneColumnId // (.columns | last | .id)) as $done
    | (.columns | map({key: .id, value: .name}) | from_entries) as $names
    | [.tickets[]? | select(.archived | not) | select(.columnId != $done)
        | select(($names[.columnId] // "" | ascii_downcase) != "cancelled")]
    | .[:80] | map("#\(.number) \(.title) (\($names[.columnId] // "?"))") | join("\n")' <<<"$board" 2>/dev/null)
  [[ -z $epics ]] || printf '%s' "

The board's epics (refer to one by its title to put tickets in it, rather than proposing it again): $epics"
  [[ -z $tags ]] || printf '%s' "

The board's tags (use them rather than new ones that mean the same): $tags"
  [[ -z $tickets ]] || printf '%s' "

The board's unfinished tickets (a ticket of the plan can wait for one with \"#<number>\" in its blockedBy; don't plan
what one of them already covers):
$tickets"
  description=$(jq -r '.board.description // "" | gsub("^\\s+|\\s+$"; "")' <<<"$board") || description=
  [[ -z $description ]] || printf '%s' "

The board's description (its conventions for every ticket on it; the tickets you plan should follow them):

$description"
  # The skill's section on plans: the proposal's format and what makes a good plan. Runs get WORKER.md, the short
  # skill for working tickets, which doesn't have it.
  guide=$(awk '/^## Plans$/ { on = 1 } on && /^## / && !/^## Plans$/ { exit } on' "$PLAN_GUIDE" 2>/dev/null)
  [[ -z $guide ]] || printf '%s' "

From the ultrakanban skill:

$guide"
  # Each ticket of the plan gets the model and effort its agent works it at, from the skill's guide (in "Creating
  # tickets", which the plan section refers to).
  models=$(awk '/^### Choosing the model and effort$/ { on = 1; next } on && /^##/ { exit } on' "$PLAN_GUIDE" \
    2>/dev/null)
  printf '%s' "

Give every ticket of the proposal an agentModel and an agentEffort, picked for what that ticket takes: you have read
the code it changes, so you know better than the board's default (which would otherwise work every ticket at the same
setting).${models:+

Choosing the model and effort, from the ultrakanban skill:
$models}"
}

# Takes the plan that has waited longest for the agent, if any, and runs claude to write its next revision: its first
# draft, or one that answers the comments sent since. Returns 1 when no plan waits, or when the loop can't run claude
# right now, so the loop goes on with tickets.
#
# A plan's runs carry on one claude session, kept in the plan's state (STATE_DIR/plan-<id>.json), so a revision
# starts from everything the earlier runs read rather than exploring the repository again. A run that failed starts a
# new session next time; the board counts its failures and backs off (see PLAN_MAX_ATTEMPTS).
handle_plans() {
  local response status plan id number title revision state session start prompt code summary usage output errors \
    stopped kind reason scratch= run started feedback limit until alias posted
  [[ $CONFLICTS_ONLY == 1 || $PLANS != 1 ]] && return 1
  paused && return 1
  board | jq -e '.board.agentEnabled != false' >/dev/null 2>&1 || return 1
  response=$(post "/boards/$BOARD/plans/claim-next" "$(jq -nc --arg agent "$AGENT" '{agent: $agent}')" "$AGENT")
  status=${response##*$'\n'}
  plan=${response%$'\n'*}
  if [[ $status != 200 ]]; then
    [[ $status == 404 && $plan == *no_plan_available* ]] || log "plan claim failed (HTTP ${status:-none}): $plan"
    return 1
  fi
  id=$(jq -r .id <<<"$plan")
  number=$(jq -r .number <<<"$plan")
  title=$(jq -r .title <<<"$plan")
  revision=$(jq -r .revision <<<"$plan")
  feedback=$(jq -r '.feedback | length' <<<"$plan")
  use_worker "$(jq -r '.agentModel // ""' <<<"$plan")" "$(jq -r '.agentEffort // ""' <<<"$plan")"
  [[ -n $(jq -r '.agentEffort // ""' <<<"$plan") ]] || use_worker "$model" "$PLAN_EFFORT"
  if model_paused "$model" || reserve_hold "$model" >/dev/null; then
    post "/plans/$id/claim" '{}' "$AGENT" DELETE >/dev/null
    return 1
  fi
  log "plan P$number ($id): $( ((revision)) && echo "revising it for $feedback comment(s)" || echo drafting it) as \
$worker: $title"

  if ! checkout "" >/dev/null; then
    post "/plans/$id/claim" "$(jq -nc '{error: "the loop could not update its checkout of the repository"}')" "$AGENT" \
      DELETE >/dev/null
    return 0
  fi
  state=$(read_state "plan-$id")
  session=$(jq -r '.session // ""' <<<"$state")
  # A run that didn't post its revision (stopped, out of usage, or the loop stopped) is carried on where it left off.
  output=$(mktemp) && errors=$(mktemp) && stopped=$(mktemp) || return 1
  use_skills
  run_args=(${claude_args[@]+"${claude_args[@]}"})
  if ! use_docker "$id"; then
    post "/plans/$id/claim" "$(jq -nc --arg e "can't run it in Docker: $docker_error" '{error: $e}')" "$AGENT" \
      DELETE >/dev/null
    rm -f "$output" "$errors" "$stopped"
    return 0
  fi
  while :; do
    if [[ -n $session && $(jq -r '.done // false' <<<"$state") == true ]]; then
      start=--resume
      prompt="This continues your conversation on plan $id: you posted revision $revision, and people have commented \
since. Your name for this run is $worker. Read the plan again (GET $KANBAN/api/plans/$id) for its \"feedback\", and post \
revision $((revision + 1)) that answers it, replying to each comment, as before. Exit once it is posted."
    elif [[ -n $session ]]; then
      start=--resume
      prompt="This continues your previous run on plan $id, which stopped before it posted a revision: $(jq -r \
        '.why // "the loop running it was stopped"' <<<"$state"). Your name for this run is $worker. Read the plan again \
(GET $KANBAN/api/plans/$id) for feedback sent since, carry on from where you left off, and post revision \
$((revision + 1)). Exit once it is posted."
    else
      start=--session-id
      session=$(new_session_id)
      prompt="$(plan_intro "$id")"
      ((revision)) && prompt+="

The plan has $revision revision(s) already (another session wrote them): start from the latest, and answer the \
feedback since it."
    fi
    if ! ((${#docker_args[@]})) && scratch=$(make_scratch "plan-$id"); then
      prompt+="

Put scratch files in \$TMPDIR ($scratch), not in /tmp."
    fi
    # The session's last totals stay, for what this run adds to them (session_usage).
    write_state "plan-$id" "$(jq -c --arg s "$session" \
      '{session: $s} + ({sessionTotals} | with_entries(select(.value != null)))' <<<"$(read_state "plan-$id")")"
    run=$(new_session_id)
    run_scope "$run" "plan-$id"
    started=$(date +%s)
    run_step=$( ((revision)) && echo "Reading the feedback" || echo "Reading the goal")
    (
      export ULTRAKANBAN_RUN=$run
      if [[ -n $scratch ]]; then export TMPDIR=$scratch; fi
      unset AGENT_API_KEY AGENT_API_KEY_FILE
      exec ${scope_args[@]+"${scope_args[@]}"} timeout --foreground -k "${TICKET_KILL_AFTER:-30}" "$TICKET_TIMEOUT" \
        ${docker_args[@]+"${docker_args[@]}"} claude -p ${run_args[@]+"${run_args[@]}"} \
        ${skill_args[@]+"${skill_args[@]}"} --model "$model" --effort "$effort" \
        --output-format stream-json --verbose "$start" "$session"
    ) <<<"$prompt" >"$output" 2>"$errors" &
    running=$!
    inhibit_sleep "plan $id" "$running"
    : >"$stopped"
    watch_plan "$id" "$running" "$stopped" "$output" "$revision" &
    watcher=$!
    wait "$running"
    code=$?
    while kill -0 "$running" 2>/dev/null; do wait "$running"; code=$?; done
    kill "$watcher" 2>/dev/null
    wait "$watcher" 2>/dev/null
    if ((${#docker_args[@]})); then "$DOCKER" rm --force "$(container "$id")" >/dev/null 2>&1; fi
    stop_leftovers "plan-$id" "$run"
    running= watcher=
    claude_errors=$(<"$errors")
    summary=$(jq -cnR --arg cwd "$PWD" "$RUN_SUMMARY" "$output" 2>/dev/null) || summary='{}'
    claude_result=$(jq -r 'if .result then .result.result // empty else .output // [] | join("\n") end' <<<"$summary")
    if usage=$(jq -c '.result // empty' <<<"$summary" | jq -ce --arg agent "$worker" --argjson apiKey false \
      "$USAGE" 2>/dev/null); then
      usage=$(session_usage "plan-$id" "$session" "$usage")
      response=$(post "/plans/$id/usage" "$usage")
      [[ ${response##*$'\n'} == 201 ]] || log "can't record the token usage of the run on plan $id: ${response%$'\n'*}"
    fi
    # The session is gone (e.g. claude's history was cleared): start again at once as a new one.
    if [[ $code != 0 && $start == --resume && $claude_errors == *"No conversation found"* && ! -s $stopped ]]; then
      log "can't resume the session of plan $id; starting a new one"
      session=
      continue
    fi
    break
  done
  IFS=$'\t' read -r kind reason <"$stopped"
  rm -f "$output" "$errors" "$stopped"
  checkout "" >/dev/null
  if [[ -n $stopping ]]; then
    post "/plans/$id/claim" '{}' "$AGENT" DELETE >/dev/null
    exit 0
  fi
  posted=$(plan_revision "$id")
  if [[ -n $posted ]] && ((posted > revision)); then
    log "plan P$number ($id): posted revision $posted in $(($(date +%s) - started))s"
    update_state "plan-$id" '.done = true'
    remove_scratch "plan-$id"
    return 0
  fi
  case $kind in
    reserve)
      post "/plans/$id/claim" '{}' "$AGENT" DELETE >/dev/null
      update_state "plan-$id" '.why = $v' "the usage reserve was reached ($reason)"
      return 0
      ;;
    requested)
      post "/plans/$id/claim" '{}' "$AGENT" DELETE >/dev/null
      update_state "plan-$id" '.why = $v' "$reason stopped it"
      return 0
      ;;
    taken)
      rm -f "$(state_file "plan-$id")"
      remove_scratch "plan-$id"
      return 0
      ;;
  esac
  note_rejected "" "$summary"
  if [[ $code != 124 ]] && limit=$(grep -iE -m1 "$USAGE_LIMIT_PATTERN" <<<"$claude_result"); then
    # Out of usage: not the plan's fault. Its session stays for the next run to resume.
    post "/plans/$id/claim" '{}' "$AGENT" DELETE >/dev/null
    update_state "plan-$id" '.why = "it ran out of Claude usage"'
    if alias=$(limit_model "$limit"); then
      until=$(limit_reset "$limit")
      printf '%s\n' "$until" >"$(model_pause_file "$alias")"
      log "$alias usage limit reached ($limit) on plan $id; no runs on $alias until $(date -d "@$until" '+%F %T')"
    else
      paused_until=$(limit_reset "$limit")
      printf '%s\n' "$paused_until" >"$PAUSE_FILE"
      log "Claude usage limit reached ($limit) on plan $id; waiting until $(date -d "@$paused_until" '+%F %T')"
    fi
    return 0
  fi
  if ((code == 0)); then
    reason="the run ended without posting a revision"
    [[ -n $claude_result ]] && reason+=". Its last output: \"$(tail -n 1 <<<"$claude_result" | cut -c 1-300)\""
  elif ((code == 124)); then
    reason="it ran longer than the $TICKET_TIMEOUT timeout (TICKET_TIMEOUT) and was stopped"
  else
    reason="claude exited with status $code"
    [[ -n $claude_result ]] && reason+=". Its last output: \"$(tail -n 1 <<<"$claude_result" | cut -c 1-300)\""
  fi
  log "plan P$number ($id): $reason"
  # A new session next time: resuming this one would likely fail the same way.
  rm -f "$(state_file "plan-$id")"
  remove_scratch "plan-$id"
  post "/plans/$id/claim" "$(jq -nc --arg e "$reason" '{error: $e}')" "$AGENT" DELETE >/dev/null
  return 0
}
