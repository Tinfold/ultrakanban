# Handing tickets to runs: closed pull requests, requeued tickets, new feedback and claiming new tickets.
# Part of agent-loop.sh, which sources it; the settings it uses are described there.

# Moves a ticket whose pull request was closed without merging to the cancelled column.
cancel() {
  local id=$1 number=$2 pr_url=$3 cancelled=$4 holder=$5 response
  if [[ -z $cancelled ]]; then
    log "error: ticket #$number ($id): $pr_url was closed without merging, but the board has no \
\"$CANCELLED_COLUMN\" column; leaving the ticket alone"
    return 1
  fi
  response=$(post "/tickets/$id/release" "$(jq -nc --arg agent "$holder" --arg moveTo "$cancelled" \
    '{agent: $agent, moveTo: $moveTo}')" "$holder")
  if [[ ${response##*$'\n'} != 200 ]]; then
    log "error: ticket #$number ($id): can't move it to $CANCELLED_COLUMN: ${response%$'\n'*}"
    return 1
  fi
  note "$id" "Pull request $pr_url was closed without merging, so the ticket moved to $CANCELLED_COLUMN."
  forget "$id"
  log "ticket #$number ($id): $pr_url was closed without merging; moved it to $CANCELLED_COLUMN"
}

# Releases a ticket in the todo column or one before it (someone moved it back there), so that it is claimed again
# like any other ticket, and forgets its state and unfinished work.
requeue() {
  local id=$1 number=$2 holder=$3 column=$4 response
  response=$(post "/tickets/$id/release" "$(jq -nc --arg agent "$holder" '{agent: $agent}')" "$holder")
  if [[ ${response##*$'\n'} != 200 ]]; then
    log "error: ticket #$number ($id): can't release it from $column: ${response%$'\n'*}"
    return 1
  fi
  forget "$id"
  if [[ ${AGENT_LOOP_CLEAN:-0} == 1 ]]; then git update-ref -d "refs/ultrakanban/work/$id" 2>/dev/null; fi
  if [[ ${column,,} == "${TODO_COLUMN,,}" ]]; then
    note "$id" "The ticket is back in $column, so the agent released it. It will be claimed again from there like \
any other ticket."
  else
    note "$id" "The ticket was moved to $column, so the agent released it. Move it to $TODO_COLUMN when it should be \
worked on again."
  fi
  log "ticket #$number ($id): moved back to $column; released it"
}

# Reads a GitHub pull request's comments, reviews and inline review comments into the caller's issue, reviews and
# inline: `read_pr_comments <repo> <number>`. Fails when one of them can't be read.
read_pr_comments() {
  issue=$(gh_list "repos/$1/issues/$2/comments?per_page=100") &&
    reviews=$(gh_list "repos/$1/pulls/$2/reviews?per_page=100") &&
    inline=$(gh_list "repos/$1/pulls/$2/comments?per_page=100")
}

# Sets the worker for a run only to fix merge conflicts (trigger conflict) or failing CI (trigger ci): the board's
# setting for those, from the conflict model, conflict effort, CI model and CI effort, tab-separated. Returns 1 for
# any other run.
use_fix_worker() {
  local conflict_model conflict_effort ci_model ci_effort
  IFS=$'\t' read -r conflict_model conflict_effort ci_model ci_effort <<<"$2"
  case $1 in
    conflict) use_worker "$conflict_model" "$conflict_effort" ;;
    ci) use_worker "$ci_model" "$ci_effort" ;;
    *) return 1 ;;
  esac
}

# Reassigns a ticket held under another of the agent's names (another model or effort, or the bare agent name) to
# the worker set by use_worker, in one versioned update.
adopt() {
  local id=$1 number=$2 holder=$3 version=$4 response
  [[ $holder == "$worker" ]] && return 0
  response=$(post "/tickets/$id" "$(jq -nc --arg assignee "$worker" --argjson version "$version" \
    '{assignee: $assignee, ifVersion: $version}')" "$LOOP_ACTOR" PATCH)
  if [[ ${response##*$'\n'} != 200 ]]; then
    log "error: ticket #$number ($id): can't reassign it from $holder to $worker: ${response%$'\n'*}"
    return 1
  fi
  log "ticket #$number ($id): reassigned from $holder to $worker"
}

# What the loop reads of a pull request, from gh pr list or gh pr view.
PR_FIELDS=state,updatedAt,mergeable,mergeStateStatus,headRefOid,headRefName,baseRefOid,baseRefName

# The link of a local pull request (on the board, for a board with a local repository): its board and number.
LOCAL_PR='^(https?://[^/]+)?/b/([[:alnum:]_-]+)/pr/([0-9]+)([/?#].*)?$'

# Reads an open pull request's comments, reviews, inline comments and checks into issue, reviews, inline and ci. They
# are kept in STATE_DIR/github/<ticket>.json and used again while the pull request (gh pr list or view) is unchanged:
# same updatedAt and head commit, no checks still running, and read less than PR_RECHECK_SECONDS ago. Each of the
# calls this spares costs GitHub API rate limit, several per pull request and round. Returns 1 if GitHub can't be read.
read_pr_feedback() {
  local id=$1 url=$2 repo=$3 number=$4 pr=$5 file sha cached now
  file="$STATE_DIR/github/$id.json"
  sha=$(jq -r .headRefOid <<<"$pr")
  now=$(date +%s)
  cached=$(jq -c --arg url "$url" --arg sha "$sha" --argjson pr "$pr" --argjson now "$now" \
    --argjson max "$PR_RECHECK_SECONDS" 'select(.url == $url and .sha == $sha and $pr.updatedAt != null
      and .updatedAt == $pr.updatedAt and .ci.pending == false and $now - .at < $max)' "$file" 2>/dev/null)
  if [[ -n $cached ]]; then
    issue=$(jq -c .issue <<<"$cached") reviews=$(jq -c .reviews <<<"$cached") inline=$(jq -c .inline <<<"$cached")
    ci=$(jq -c .ci <<<"$cached")
    return 0
  fi
  # The account the agent posts from (see TRIAGE), read once.
  [[ -n $gh_login ]] || gh_login=$(gh api user --jq .login </dev/null 2>/dev/null) || gh_login=
  read_pr_comments "$repo" "$number" || { log "can't read the comments on $url"; return 1; }
  ci=$(ci_status "$repo" "$sha") || { log "can't read the checks on $url"; return 1; }
  printf '%s\n' "$issue" "$reviews" "$inline" "$ci" |
    jq -cs --arg url "$url" --arg sha "$sha" --argjson pr "$pr" --argjson now "$now" \
      '{url: $url, sha: $sha, updatedAt: $pr.updatedAt, at: $now, issue: .[0], reviews: .[1], inline: .[2], ci: .[3]}' \
      >"$file.tmp" && mv "$file.tmp" "$file" || rm -f "$file.tmp"
}

# The jq function question($tags): whether a ticket is a question that is answered in a comment, given its board's tags:
# tagged `question` (in any case) and without a pull request, as one with a pull request is worked like any other.
QUESTION='def question($tags): (.tagIds // []) as $ids | .pullRequest == null
  and any($tags[]?; (.name | ascii_downcase) == "question" and (.id | IN($ids[])));'

# The jq function bugreport: whether a ticket is a bug report from the create dialog's Bug tab, by the line that writes
# first. The `bug` tag doesn't make it one. Its bug is reproduced before the plan is posted (see the skill's Bug reports).
BUG_REPORT='def bugreport: (.description // "") | startswith("**Bug report:**");'

# Checks the tickets the agent holds and handles the first one that needs work. Returns 1 if none did. A conflict loop
# (CONFLICTS_ONLY) only handles tickets in the review column whose pull request has merge conflicts, and the human
# feedback on the ticket it last ran (its `followup`) that came in during that run: left to the loops that work tickets,
# that feedback could wait hours for one of them to be free.
handle_feedback() {
  local board review cancelled idle tickets file id number column holder version ticket_model ticket_effort pr_url repo pr_number \
    queued approval conflicts pr pr_state branch listed open_prs list after ci issue reviews inline comments activity \
    state triage items ci_note next fix_runs fix local_repo question task
  claim_lock -s
  # Read again under the claim lock: the round's board may be from before another loop claimed a ticket, which would
  # look as if the agent didn't hold it (see claim_lock), and the rest of the round reads this fresher copy.
  refresh_board
  board=$(board) || { claim_unlock; log "can't read board $BOARD"; return 1; }
  # A board with a local repository has nothing on GitHub to read: its pull requests are local ones, on the board.
  local_repo=$(jq -r '.board.localRepoPath // ""' <<<"$board")
  review=$(jq -r '.board.reviewColumnId // ""' <<<"$board")
  cancelled=$(jq -r --arg name "$CANCELLED_COLUMN" \
    '[.columns[] | select((.name | ascii_downcase) == ($name | ascii_downcase)) | .id][0] // ""' <<<"$board")
  idle=$(idle_columns "$board") || { claim_unlock; log "can't read the columns of board $BOARD"; return 1; }
  # The model and effort for runs only to fix merge conflicts, then for those only to fix failing CI.
  fix_runs=$(jq -r '.board | [.agentConflictModel // "sonnet", .agentConflictEffort // "medium",
    .agentCiModel // "sonnet", .agentCiEffort // "medium"] | @tsv' <<<"$board")
  tickets=$(jq -r --arg agent "$AGENT" --arg cancelled "$cancelled" --argjson idle "$idle" \
    "$QUESTION"'(.board.doneColumnId // "") as $done | .tags as $tags
    | .tickets[] | select(.assignee | . != null and (. == $agent or startswith($agent + "/")))
    | select(.columnId != $done and .columnId != $cancelled)
    | [.id, .number, .columnId, .assignee, .version, .agentModel // "-", .agentEffort // "-", .pullRequest.url // "-",
       .pullRequest.repo // "-", .pullRequest.number // "-",
       ($idle[.columnId] | if .queued then .name else "-" end), .approval // "-", .pullRequest.conflicts // false,
       (if question($tags) then 1 else 0 end)]
    | @tsv' \
    <<<"$board")
  board=

  # Forget tickets the agent no longer holds, and their unfinished work.
  for file in "$STATE_DIR"/*.json "$STATE_DIR"/*.lock "$STATE_DIR"/github/*.json; do
    [[ -e $file && $file != */claim.lock ]] || continue
    id=${file##*/}
    id=${id%.*}
    [[ $'\n'$tickets == *$'\n'"$id"$'\t'* ]] && continue
    rm -f "$file"
    if [[ $file == "$STATE_DIR/$id.json" ]]; then remove_scratch "$id"; fi
  done
  if [[ ${AGENT_LOOP_CLEAN:-0} == 1 ]]; then
    for id in $(git for-each-ref --format='%(refname:lstrip=3)' refs/ultrakanban/work/); do
      [[ $'\n'$tickets == *$'\n'"$id"$'\t'* ]] || git update-ref -d "refs/ultrakanban/work/$id"
    done
  fi
  claim_unlock

  # The open pull requests of the repositories the tickets' pull requests are in, listed once per repository as they
  # come up: {repo: {number: pull request}}. One that isn't listed (closed, merged, or the list failed) is read alone.
  listed=$'\n' open_prs='{}'
  while IFS=$'\t' read -r -u 3 id number column holder version ticket_model ticket_effort pr_url repo pr_number queued \
    approval conflicts question; do
    [[ -n $id ]] || continue
    # The board's view of the pull request (synced from GitHub every minute) spares a conflict loop reading GitHub for
    # tickets without conflicts; whether there are any now is checked with GitHub below.
    [[ $CONFLICTS_ONLY == 1 && $id != "$followup" && ($column != "$review" || $conflicts != true) ]] && continue
    # Another loop is working this one.
    unlock_ticket
    lock_ticket "$id" || continue
    if [[ $queued != - ]]; then
      requeue "$id" "$number" "$holder" "$queued"
      continue
    fi
    pr=null pr_state= branch= ci=null issue='[]' reviews='[]' inline='[]' comments='[]'
    if [[ $pr_url =~ $LOCAL_PR ]]; then
      # A local pull request, on the board rather than on GitHub (a board with a local repository): read from the
      # board, its comments (inline ones too) count as feedback as GitHub's do, and its merge conflicts with its base
      # branch as GitHub's do (by its head and base commits, as mergeable and the ref oids). It has no checks.
      pr=$(get "/boards/${BASH_REMATCH[2]}/pull-requests/${BASH_REMATCH[3]}") || { log "can't read $pr_url"; continue; }
      pr_state=$(jq -r '.state | ascii_upcase' <<<"$pr")
      if [[ $pr_state == OPEN ]]; then
        branch=$(jq -r .head <<<"$pr")
        comments=$(jq -c .comments <<<"$pr")
        pr=$(jq -c --arg url "$KANBAN/b/${BASH_REMATCH[2]}/pr/${BASH_REMATCH[3]}" \
          '{state: "OPEN", headRefName: .head, baseRefName: .base, url: $url,
            headRefOid: .mergeability.headSha, baseRefOid: .mergeability.baseSha,
            mergeable: (.mergeability | if . == null then "UNKNOWN" elif .conflicts != [] then "CONFLICTING"
              else "MERGEABLE" end)}' <<<"$pr")
      fi
    elif [[ $pr_url != - && -z $local_repo ]]; then
      if [[ $repo != - && $listed != *$'\n'"$repo"$'\n'* ]]; then
        listed+="$repo"$'\n'
        list=$(gh pr list --repo "$repo" --state open --limit 1000 --json "number,$PR_FIELDS" </dev/null |
          jq -c --arg repo "$repo" \
            '{($repo): (map({key: (.number | tostring), value: del(.number)}) | from_entries)}') &&
          open_prs=$(printf '%s\n' "$open_prs" "$list" | jq -cs add) || log "can't list the pull requests of $repo"
      fi
      pr=$(jq -c --arg repo "$repo" --arg number "$pr_number" '.[$repo][$number] // empty' <<<"$open_prs")
      [[ -n $pr ]] || pr=$(gh pr view "$pr_url" --json "$PR_FIELDS" </dev/null) ||
        { log "can't read $pr_url"; continue; }
      pr_state=$(jq -r .state <<<"$pr")
      if [[ $pr_state == OPEN ]]; then
        branch=$(jq -r .headRefName <<<"$pr")
        if ! read_pr_feedback "$id" "$pr_url" "$repo" "$pr_number" "$pr"; then continue; fi
      fi
    fi
    if [[ $pr_state == CLOSED && $column == "$review" ]]; then
      cancel "$id" "$number" "$pr_url" "$cancelled" "$holder" && { unlock_ticket; return 0; }
      continue
    fi
    [[ $pr_state == OPEN ]] || pr=null

    state=$(read_state "$id")
    # Only the activity newer than what the state has already seen (the lower of its snapshot and its stopped run's).
    after=$(jq -r '[.activity // 0, (.stopped | objects | .activity // 0)] | min' <<<"$state")
    activity=$(get "/tickets/$id/activity?afterId=$after") || { log "can't read the activity of $id"; continue; }
    triage=$(printf '%s\n' "$activity" "$pr" "$ci" "$issue" "$reviews" "$inline" "$comments" "$state" |
      jq -cs --arg agent "$AGENT" --arg loop "$LOOP_ACTOR" --arg marker "$MARKER" --arg working "$IN_PROGRESS_COLUMN" \
        --argjson inreview "$([[ -n $review && $column == "$review" ]] && echo true || echo false)" \
        --arg ghlogin "$gh_login" \
        --argjson now "$(date +%s)" --argjson retry "$RETRY_SECONDS" --argjson max "$MAX_ATTEMPTS" \
        --argjson maxci "$MAX_CI_RUNS" --argjson maxconflict "$MAX_CONFLICT_RUNS" "$TRIAGE") ||
      { log "can't triage $id"; continue; }
    activity= pr= ci= issue= reviews= inline= comments=

    if [[ $(jq -r '.infraNote != null' <<<"$triage") == true ]]; then
      ci_note=$(jq -r '.infraNote | "CI on \(.sha[:7]) didn'"'"'t run properly, so no agent run was started for it: "
        + (.infra | map("\(.name) (\(.why))") | join("; "))' <<<"$triage")
      log "ticket #$number ($id): $ci_note"
      note "$id" "$ci_note. Someone needs to check CI (billing and spending limits, runners, approvals)." notify
      update_state "$id" '.infraNoted = $v' "$(jq -r .infraNote.sha <<<"$triage")"
    fi
    if [[ $(jq -r .capNote <<<"$triage") == true ]]; then
      log "ticket #$number ($id): $MAX_CI_RUNS runs in a row for failing CI; not starting more until a human comments"
      note "$id" "The agent made $MAX_CI_RUNS runs in a row for failing CI with no human feedback in between, so the \
loop stopped starting runs for CI on this ticket. Comment on the ticket to let it try again." notify
      update_state "$id" '.capNoted = true'
    fi
    if [[ $(jq -r .conflictCapNote <<<"$triage") == true ]]; then
      log "ticket #$number ($id): $MAX_CONFLICT_RUNS runs in a row for merge conflicts; not starting more until a human comments"
      note "$id" "The agent made $MAX_CONFLICT_RUNS runs in a row for merge conflicts with no human feedback in between, \
so the loop stopped starting runs for conflicts on this ticket. Comment on the ticket to let it try again." notify
      update_state "$id" '.conflictCapNoted = true'
    fi
    if [[ $CONFLICTS_ONLY == 1 ]] && ! jq -e --arg id "$id" --arg followup "$followup" \
      '.conflicted or ($id == $followup and .human)' <<<"$triage" >/dev/null; then
      [[ $id == "$followup" ]] && followup=
      continue
    fi
    [[ $(jq -r .run <<<"$triage") == true ]] || continue

    # A run only to fix merge conflicts or failing CI also starts a session of its own (see run_on_ticket).
    fix=1
    use_fix_worker "$(jq -r '.trigger // ""' <<<"$triage")" "$fix_runs" ||
      { fix=0; use_worker "${ticket_model#-}" "${ticket_effort#-}"; }
    if model_paused "$model"; then
      # Out of this model's own usage (see model_pause_file): the ticket waits for it, the others go on.
      [[ ${model_held[$id]:-} == "$model_paused_until" ]] || log "ticket #$number ($id): waiting until \
$(date -d "@$model_paused_until" '+%F %T') for $model usage"
      model_held[$id]=$model_paused_until
      continue
    fi
    if reserve_hold "$model" >/dev/null; then
      continue
    fi
    unset 'model_held[$id]'
    adopt "$id" "$number" "$holder" "$version" || continue
    items=$(jq -r '.items | map(.text) | join("\n\n---\n\n")' <<<"$triage")
    run_step=$(jq -r '.items | map(.text | split("\n")[0] | rtrimstr(":")) | join("; ")' <<<"$triage")
    log "ticket #$number ($id): $run_step"
    run_step=${run_step:0:200}
    if [[ $approval == pending ]]; then
      next="The ticket's plan waits for a person to approve it, so don't start the work yet: answer the feedback above,
post a revised plan (POST $KANBAN/api/tickets/$id/plan) if it asks for changes to the plan, and exit."
    else
      next="If the ticket isn't in review yet, keep working it and submit it for review, unless the feedback above says
otherwise."
    fi
    [[ $CONFLICTS_ONLY == 1 ]] && followup=$id
    task="Ticket $id is already yours. The loop started this run for this new feedback:

$items

"
    if ((question)); then
      task+="The ticket is a question. If it is in review, you answered it already: answer the follow-up above in one ticket
comment (POST $KANBAN/api/tickets/$id/comments), then exit. If it isn't in review yet, answer the question in its
description, with the feedback above, and submit it for review (POST $KANBAN/api/tickets/$id/review) with the answer as
\`comment\` (markdown) and no \`pullRequest\`, then exit."
    else
      task+="The new feedback is above; fetch more only if you need context. Address everything above: answer questions, make the requested changes, fix failing checks, and resolve merge
conflicts by rebasing the pull request's branch onto the base branch (not by merging the base branch in), keeping both
sides' changes in every conflict: check that git diff origin/<base>...HEAD shows only the pull request's own changes.
Commit and push to that branch, with git push --force-with-lease after a rebase.
Reply where each piece of feedback was given: on the pull request for pull request feedback (with the marker line).
$next$(
      [[ $(jq -r .ci <<<"$triage") == true ]] && printf '%s' "
Failing CI started this run. First find out from the failing job's log whether the failure comes from the code. If it
doesn't (billing or spending limits, runners or infrastructure, a flaky test unrelated to the change, missing
secrets), don't push anything: explain what you found in the ticket comment and exit.")
Finish with a ticket comment summarising what you did, then exit."
    fi
    run_on_ticket "$id" "$task" "$(jq -c .snapshot <<<"$triage")" "$(jq -r .fingerprint <<<"$triage")" "$(jq -r .ciRuns <<<"$triage")" "$branch" \
      "$([[ $approval == pending ]] && echo 0 || echo 1)" "$fix" "$question"
    unlock_ticket
    return 0
  done 3<<<"$tickets"
  unlock_ticket
  return 1
}

# Whether the agent may take a ticket from the backlog column: the board allows it and has that column, and the
# in-progress column holds fewer than CLAIM_LIMIT (the board's parallel runs) tickets of the agent's own (assigned to
# a name ours() accepts). Its tickets already in progress take up the slots, so the backlog isn't pulled into progress
# while they're being worked; tickets there that other agents or people hold, or nobody does, don't.
backlog_on() {
  board | jq -e --arg name "$BACKLOG_COLUMN" --arg progress "$IN_PROGRESS_COLUMN" \
    --arg agent "$AGENT" --arg loop "$LOOP_ACTOR" --argjson limit "$CLAIM_LIMIT" '
    def column($n): first(.columns[] | select((.name | ascii_downcase) == ($n | ascii_downcase)) | .id) // null;
    def ours: . != null and (. == $agent or . == $loop or startswith($agent + "/"));
    column($progress) as $p
    | .board.agentBacklog and column($name) != null
      and ([.tickets[] | select($p != null and .columnId == $p and (.assignee | ours))] | length) < $limit' >/dev/null
}

# How many tickets the agent claimed whose first run hasn't finished yet: going, failed (waiting to be retried, or
# for feedback after MAX_ATTEMPTS) or stopped. Their state still has the claim; a run that finishes drops it. Those
# waiting for their model's own usage (heldFor, see model_pause_file) don't count, so tickets on other models are
# claimed meanwhile.
pending_claims() {
  local files=("$STATE_DIR"/*.json)
  [[ -e ${files[0]} ]] || { echo 0; return; }
  local reserved
  reserved=$(get /system/claude-usage 2>/dev/null | jq -c '[.modelLimitsReached[]?.label | ascii_downcase
    | [splits("[^a-z]+")][] | select(IN("fable", "opus", "sonnet", "haiku"))]' 2>/dev/null)
  jq -s --argjson paused "$(paused_models)" --argjson reserved "${reserved:-[]}" \
    'map(select(type == "object" and .claim == true and (.heldFor as $m | any(($paused + $reserved)[]; . == $m) | not))) | length' \
    "${files[@]}" 2>/dev/null || echo 0
}

# Claims the next ticket from the given column; prints the response body and then the HTTP status on its own line.
# Tickets on models whose own usage ran out (see model_pause_file) are skipped.
claim_from() {
  post "/boards/$BOARD/tickets/claim-next" "$(jq -nc --arg agent "$worker" --arg column "$1" \
    --arg moveTo "$IN_PROGRESS_COLUMN" --argjson skip "$(paused_models)" \
    '{agent: $agent, column: $column, moveTo: $moveTo} + if $skip == [] then {} else {skipModels: $skip} end')"
}

# What a new session is told about a repeating ticket that was sent back (repeat.runs above 0), from the ticket's JSON:
# without it, the history of earlier runs looks like this run's work, and the ticket like it is already done. Prints
# nothing for any other ticket. A linked pull request is this run's own, as sending the ticket back unlinks the last one.
# A question's run (run_on_ticket's question) isn't told to make a branch.
repeat_note() {
  local runs pr_url
  runs=$(jq -r '.repeat.runs // 0' <<<"$1") && ((runs > 0)) || return 0
  pr_url=$(jq -r '.pullRequest.url // empty' <<<"$1")
  printf '%s' "
This is a new run of a repeating ticket, which the board sends back from the done column to be worked again. In its \
activity, everything before the latest \`repeated\` entry is from earlier runs: useful as background, but none of it is \
this run's work, so it doesn't make the ticket done."
  if ((${question:-0})); then
    printf '%s' " Answer it again from the current default branch."
  elif [[ -n $pr_url ]]; then
    printf '%s' " The linked pull request, $pr_url, is this run's own."
  else
    printf '%s' " Do the work again from the current default branch, on a new branch with a new name and with a new pull \
request. If there is nothing to change, or the result is research rather than a code change, submit it for review \
without a pull request, with a comment on what you checked, what you found and did not find, and why."
  fi
}

# Claims the next ticket from the todo column (then the backlog column, if the board allows it) and works it.
# Returns 1 if there was nothing to claim, or if CLAIM_LIMIT claimed tickets are still waiting for their first run
# to finish: those are worked (or retried) first, rather than claiming ticket after ticket while runs keep failing.
# A conflict loop (CONFLICTS_ONLY) never claims one.
claim_next() {
  local response status ticket id snapshot pending plan_note= plan_step tags question=0 task
  [[ $CONFLICTS_ONLY == 1 ]] && return 1
  paused && return 0
  use_worker "" ""
  claim_lock -x
  pending=$(pending_claims)
  if ((pending >= CLAIM_LIMIT)); then
    claim_unlock
    [[ $claim_held == "$pending" ]] || log "not claiming more tickets: $pending claimed ticket(s) haven't finished \
their first run yet (CLAIM_LIMIT $CLAIM_LIMIT)"
    claim_held=$pending
    return 1
  fi
  claim_held=
  response=$(claim_from "$TODO_COLUMN")
  status=${response##*$'\n'}
  ticket=${response%$'\n'*}
  if [[ $status == 404 && $ticket == *no_ticket_available* ]] && backlog_on; then
    response=$(claim_from "$BACKLOG_COLUMN")
    status=${response##*$'\n'}
    ticket=${response%$'\n'*}
  fi
  if [[ $status == 429 && $ticket == *usage_reserve_reached* ]]; then
    # Agents leave the rest of the week's or the current session's Claude usage to people (the usage reserve, set on
    # the overview next to the Claude usage). Tickets the agent holds still get runs; only claiming waits, and the
    # board says why.
    claim_unlock
    [[ -n $reserve_held ]] || log "not claiming new tickets: $(jq -r '.error.message // empty' <<<"$ticket")"
    reserve_held=1
    return 1
  fi
  if [[ -n $reserve_held && ($status == 200 || $ticket == *no_ticket_available*) ]]; then
    log "Claude usage is below the usage reserve again: claiming new tickets"
    reserve_held=
  fi
  if [[ $status != 200 ]]; then
    claim_unlock
    [[ $status == 404 && $ticket == *no_ticket_available* ]] || log "claim failed (HTTP ${status:-none}): $ticket"
    return 1
  fi

  id=$(jq -r .id <<<"$ticket")
  log "ticket #$(jq -r .number <<<"$ticket") ($id): claimed: $(jq -r .title <<<"$ticket")"
  if ! lock_ticket "$id"; then
    # Can't happen while every loop takes the claim lock; leave the ticket to whichever loop has it.
    claim_unlock
    log "ticket #$(jq -r .number <<<"$ticket") ($id): another loop is already working it"
    return 0
  fi
  # The claim can't know the ticket's model and effort beforehand, so a ticket that sets them is handed to that
  # worker now.
  use_worker "$(jq -r '.agentModel // ""' <<<"$ticket")" "$(jq -r '.agentEffort // ""' <<<"$ticket")"
  adopt "$id" "$(jq -r .number <<<"$ticket")" "$WORKER" "$(jq -r .version <<<"$ticket")" || use_worker "" ""
  # Everything on the ticket so far is handed to this run. Until it succeeds, the claim itself counts as feedback,
  # so a failed or interrupted run is retried with backoff.
  snapshot=$(get "/tickets/$id/activity" | jq -c '{activity: (map(.id) | max // 0)}') || snapshot='{}'
  # A re-claimed ticket may already have a pull request. Its comments and reviews so far may ask for changes no run was
  # handed (they came while no one held the ticket, or another agent did), so this run is told to read them (pr_note),
  # and they go into the snapshot too rather than coming back as new feedback. A local one is read from the board, and
  # its comments are counted as TRIAGE counts them.
  local pr_url pr_repo pr_number pr_board issue reviews inline comments pr_note=
  pr_url=$(jq -r '.pullRequest.url // empty' <<<"$ticket")
  pr_repo=$(jq -r '.pullRequest.repo // empty' <<<"$ticket")
  pr_number=$(jq -r '.pullRequest.number // empty' <<<"$ticket")
  if [[ $pr_url =~ $LOCAL_PR ]]; then
    pr_board=${BASH_REMATCH[2]} pr_number=${BASH_REMATCH[3]}
    pr_note="
The ticket already has a local pull request, $pr_url: read its comments, inline ones included, first (GET \
$KANBAN/api/boards/$pr_board/pull-requests/$pr_number, see the skill), and address what they ask for that isn't done \
yet."
    if comments=$(get "/boards/$pr_board/pull-requests/$pr_number" | jq -e '.comments | length'); then
      snapshot=$(jq -c --arg pr "$KANBAN/b/$pr_board/pr/$pr_number" --argjson seen "$comments" \
        '. + {local: {pr: $pr, seen: $seen}}' <<<"$snapshot") || true
    fi
  elif [[ -n $pr_repo && -n $pr_number ]]; then
    pr_note="
The ticket already has a pull request, $pr_url: read its comments, reviews and inline \
review comments first (see the skill), and address what they ask for that isn't done yet."
    if read_pr_comments "$pr_repo" "$pr_number"; then
      snapshot=$(jq -c --argjson i "$issue" --argjson r "$reviews" --argjson c "$inline" \
        '. + {issue: ([$i[].id] | max // 0), review: ([$r[].id] | max // 0), inline: ([$c[].id] | max // 0)}' \
        <<<"$snapshot") || true
    fi
  fi
  write_state "$id" "$(jq -c '. + {claim: true}' <<<"$snapshot")"
  # A repeat run starts clean: the new state has no session, and no unfinished work from an earlier run is put back.
  # handle_feedback drops that work once it sees the ticket in the done column or unassigned, but the ticket may have
  # come back before it did (e.g. the board couldn't be read that round).
  if [[ ${AGENT_LOOP_CLEAN:-0} == 1 ]] && jq -e '(.repeat.runs // 0) > 0' <<<"$ticket" >/dev/null; then
    save_work
    git update-ref -d "refs/ultrakanban/work/$id" 2>/dev/null
  fi
  claim_unlock
  run_step="Working the ticket"
  tags=$(board | jq -c '.tags // []') || tags='[]'
  if jq -e --argjson tags "$tags" "$QUESTION"'question($tags)' <<<"$ticket" >/dev/null; then
    question=1 run_step="Answering the question"
    task="Ticket $id is already claimed for you and in progress. Work only this ticket; do not claim another.
It is a question: answer the question in its description from the repository. Then submit it for review (POST \
$KANBAN/api/tickets/$id/review) with the answer as \`comment\` (markdown) and no \`pullRequest\`, and exit."
    run_on_ticket "$id" "$task" "$snapshot" claim 0 "" 1 0 "$question"
    unlock_ticket
    return 0
  fi
  if board | jq -e '.board.approvalSize == null' >/dev/null 2>&1; then
    plan_note=" No plans wait for approval on this board, so for a small ticket a one-line plan is enough (or skip it)."
  fi
  plan_step="Before you start the work, post your plan with its size estimate (POST $KANBAN/api/tickets/$id/plan, see the skill).$plan_note"
  if jq -e "$BUG_REPORT"'bugreport' <<<"$ticket" >/dev/null; then
    plan_step="It is a bug report: read its attachments and reproduce the bug first, before you post a plan or change product code (see Bug \
reports in the skill). If you can't reproduce it, or it is already fixed or intended behavior, don't submit it for review: \
say so in a ticket comment, with what you tried and your questions, leave the ticket in progress and exit.
Once you have reproduced it, and before you fix it, post your plan with the cause, how you reproduced it and its size \
estimate (POST $KANBAN/api/tickets/$id/plan, see the skill)."
  fi
  run_on_ticket "$id" "Ticket $id is already claimed for you and in progress. Work only this ticket; do not claim another.
Take it through to review and exit after submitting it. If it is tagged question, submit it for review with the answer \
as the comment and no pull request.$pr_note
$plan_step If \
the ticket then waits for approval (its \"approval\" is \"pending\"), stop there and exit: the loop starts a new run once \
someone approves the plan." "$snapshot" "claim"
  unlock_ticket
  return 0
}
