#!/usr/bin/env bash
# Keeps one agent loop running for every board whose agent is switched on (board settings in the app), and stops
# the loops of boards that are switched off or deleted. Runs on the host as the ultrakanban-agent systemd user
# service, because the agents need your claude login, gh auth and git.
#
# Each loop is its own systemd user unit, ultrakanban-agent@<board>, running agent-board.sh. systemd restarts a loop
# that dies (with backoff), gives each one its own log in the journal, and stopping a unit kills everything it
# started, so no processes are left behind. This script only decides which units should run.
#
# Where there are no systemd user services (the agents container, macOS), or with NO_SYSTEMD=1, it runs the loops itself
# as its child processes instead: it restarts one that dies (waiting 30 s, doubling up to 15 min) and stops them all
# when it stops. Their logs go to its own output, each line marked with the board.
#
# It also keeps the installed scripts, skill and systemd units up to date. install-services.sh notes the checkout it
# installed them from and that checkout's default branch commit, in AGENT_HOME/installed-from. When that branch moves
# (you pull), this script copies the branch's versions over the installed ones: each agent loop starts again with them
# before its next run (see agent-board.sh), and this script restarts itself. Other branches checked out there change
# nothing.
#
# And it updates ultrakanban itself when someone asks for it in the app (the update button in the header): it moves
# that checkout to origin's default branch (whatever it had checked out, keeping its local changes in a stash and
# commits of its own on a backup branch), rebuilds and restarts the board (ultrakanban.service's compose project), and
# reports how it went. Every poll it checks in with the checkout's version and how many commits it is behind origin (fetched
# every UPDATE_FETCH_SECONDS), which the app shows next to the button.
#
# And every CLAUDE_USAGE_SECONDS it reads how much of the Claude plan's usage limits is used, with your claude login (as
# /usage in claude does), and reports it to the board for the overview. The board can't: it runs in a container.
#
# And it switches every board's agents off and on again from the header: switched off, it stops all the loops (and the
# containers their runs used) and starts none, until they are switched on again. It checks for that every few seconds,
# and reports which loops run after each poll, which the header shows.
#
# And it saves the agents' API key for when Claude usage runs out (see AgentApiKey in shared/domain.ts) when someone enters
# it in the app: in AGENT_HOME/api-key, which only this user can read. The board only passes it on.
#
# And every DISK_USAGE_SECONDS it measures the disk space each board's agent folder takes (its clone, worktrees and loop
# state, in AGENT_HOME/boards/<board>), and reports it to the board for the overview.
#
# And it holds all the agent runs together to the hardware limits set on the board (GET /api/system/guardrails; the ones
# recommended for this machine while nobody set any), so they can't freeze the machine: it writes them to a drop-in of
# app-ultrakanban.slice whenever they change, within a few seconds and without stopping the runs. Every
# GUARDRAILS_SECONDS it checks that they are still in force and reports the machine, and every GUARDRAILS_USAGE_SECONDS
# while a loop is running, what the runs use. In the agents container on Linux, the updater container applies them
# (deploy/updater.sh), and this reports which are in force. Elsewhere it just reports the machine. See
# agent-loop/guardrails.sh.
#
# Settings: KANBAN (default http://localhost:4317), POLL_SECONDS (default 30), UPDATE_FETCH_SECONDS (default 900),
# CLAUDE_USAGE_SECONDS (default 300), DISK_USAGE_SECONDS (default 1800), GUARDRAILS_SECONDS (default 120),
# GUARDRAILS_USAGE_SECONDS (default 12), NO_SYSTEMD and ULTRAKANBAN_AGENT_HOME.

set -uo pipefail

KANBAN=${KANBAN:-http://localhost:4317}
POLL_SECONDS=${POLL_SECONDS:-30}
UPDATE_FETCH_SECONDS=${UPDATE_FETCH_SECONDS:-900}
CLAUDE_USAGE_SECONDS=${CLAUDE_USAGE_SECONDS:-300}
DISK_USAGE_SECONDS=${DISK_USAGE_SECONDS:-1800}
GUARDRAILS_SECONDS=${GUARDRAILS_SECONDS:-120}
GUARDRAILS_USAGE_SECONDS=${GUARDRAILS_USAGE_SECONDS:-12}
AGENT_HOME=${ULTRAKANBAN_AGENT_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/ultrakanban-agent}
self=$(readlink -f "$0")
# What agent runs start their containers with, as in agent-loop.sh; empty when there is neither.
if [[ -z ${DOCKER:-} ]]; then
  DOCKER=docker
  command -v docker >/dev/null || ! command -v podman >/dev/null || DOCKER=podman
fi
command -v "$DOCKER" >/dev/null || DOCKER=
systemd=1
[[ -z ${NO_SYSTEMD:-} ]] && systemctl --user show-environment >/dev/null 2>&1 || systemd=
# The installed files and where they come from in the checkout. The agent loop's parts are added from the checkout
# (see update_scripts), so that a new part is installed without listing it here.
INSTALLED=(bin/agent-loop.sh:scripts/agent-loop.sh bin/agent-board.sh:scripts/agent-board.sh
  bin/agent-supervisor.sh:scripts/agent-supervisor.sh skill/SKILL.md:.claude/skills/ultrakanban/SKILL.md
  skill/WORKER.md:.claude/skills/ultrakanban/WORKER.md)
# The systemd units install-services.sh installed from deploy/, kept up to date the same way. Not ultrakanban.service,
# which it fills in for this machine.
UNIT_DIR=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user
UNITS=(ultrakanban-agent.service ultrakanban-agent@.service app-ultrakanban.slice)

# Without its part for the hardware limits this script still does the rest, such as installing what is missing.
guardrails=${self%/*}/agent-loop/guardrails.sh
if [[ -r $guardrails ]]; then
  # shellcheck source=agent-loop/guardrails.sh
  . "$guardrails"
else
  echo "$guardrails is missing: not applying the hardware limits for agent runs"
  guardrails=
fi

# The checkout's default branch, as origin has it (main when it doesn't say).
default_branch() {
  local branch
  branch=$(git -C "$1" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null) || branch=origin/main
  echo "${branch#origin/}"
}

# Copies the installed files, and the systemd units when they are installed, from the checkout's default branch when it
# has moved since they were installed. A changed slice takes effect at once. Each agent loop's unit restarts itself with
# a changed ultrakanban-agent@.service between runs (see agent-board.sh); a changed ultrakanban-agent.service takes
# effect the next time it starts, as restarting it would stop every run.
update_scripts() {
  local checkout installed branch commit entry target tmp unit part updated= units= missing= unit_dir= entries
  [[ -n $systemd && -f $UNIT_DIR/ultrakanban-agent.service ]] && unit_dir=$UNIT_DIR
  { read -r checkout && read -r installed; } 2>/dev/null <"$AGENT_HOME/installed-from" || return 0
  branch=$(default_branch "$checkout")
  commit=$(git -C "$checkout" rev-parse --verify --quiet "$branch^{commit}" 2>/dev/null) || return 0
  # Every part of the agent loop on the branch (agent-loop.sh stops when one is missing), but not their tests.
  entries=("${INSTALLED[@]}")
  while read -r part; do
    [[ $part == *.sh && $part != *-test.sh ]] && entries+=("bin/agent-loop/${part##*/}:$part")
  done < <(git -C "$checkout" ls-tree --name-only "$commit" scripts/agent-loop/ 2>/dev/null)
  # A file that isn't installed yet is copied even when the commit is the same: an older version of this script may
  # have installed that commit without it.
  if [[ $commit == "$installed" ]]; then
    for entry in "${entries[@]}"; do
      [[ -f $AGENT_HOME/${entry%%:*} ]] || missing=1
    done
    for unit in ${unit_dir:+"${UNITS[@]}"}; do
      [[ -f $unit_dir/$unit ]] || missing=1
    done
    [[ -n $missing ]] || return 0
  fi

  for entry in "${entries[@]}"; do
    target=$AGENT_HOME/${entry%%:*}
    mkdir -p "${target%/*}" && tmp=$(mktemp "$target.XXXXXX") || continue
    # Replaced with a rename, never overwritten: a running bash script reads its file as it goes.
    if git -C "$checkout" show "$commit:${entry#*:}" >"$tmp" 2>/dev/null && ! cmp -s "$tmp" "$target" &&
      chmod "$([[ $target == *.sh ]] && echo 755 || echo 644)" "$tmp" && mv -f "$tmp" "$target"; then
      updated+=" ${entry%%:*}"
    else
      rm -f "$tmp"
    fi
  done
  for unit in ${unit_dir:+"${UNITS[@]}"}; do
    target=$unit_dir/$unit
    tmp=$(mktemp "$target.XXXXXX") || continue
    if git -C "$checkout" show "$commit:deploy/$unit" >"$tmp" 2>/dev/null && ! cmp -s "$tmp" "$target" &&
      chmod 644 "$tmp" && mv -f "$tmp" "$target"; then
      units+=" $unit"
    else
      rm -f "$tmp"
    fi
  done
  if [[ -n $units ]]; then
    systemctl --user daemon-reload
    updated+=$units
  fi
  printf '%s\n%s\n' "$checkout" "$commit" >"$AGENT_HOME/installed-from"
  [[ -n $updated ]] || return 0
  echo "updated$updated to $branch at ${commit:0:7} in $checkout"
  if [[ $updated == *agent-supervisor.sh* || $updated == *agent-loop/guardrails.sh* ]]; then
    echo "restarting with the new scripts"
    # A login running in the background carries on: the new one looks after it.
    ULTRAKANBAN_LOGIN_PID=$login_pid exec "$self"
  fi
}

# Sends JSON to the board as the supervisor: `send <path under /api> <json, or @- for stdin> [method]`. Prints the answer.
send() {
  curl -sf -X "${3:-POST}" "$KANBAN/api$1" -H 'Content-Type: application/json' -H 'X-Actor: agent-supervisor' -d "$2"
}

# Posts to the board's update status (see reportAppUpdateSchema): `report <json>`. Prints the status it answers with.
report() { send /system/update/status "$1"; }

# The checkout's version and commit, and how far its default branch is behind and ahead of origin, as report fields.
checkout_state() {
  local checkout=$1 branch=$2 behind ahead
  behind=$(git -C "$checkout" rev-list --count "$branch..origin/$branch" 2>/dev/null) || behind=null
  ahead=$(git -C "$checkout" rev-list --count "origin/$branch..$branch" 2>/dev/null) || ahead=null
  jq -nc --arg version "$(git -C "$checkout" log -1 --format='%h %s' 2>/dev/null)" --argjson behind "$behind" \
    --argjson ahead "$ahead" --arg commit "$(git -C "$checkout" rev-parse HEAD 2>/dev/null)" \
    '{version: (if $version == "" then null else $version end), behind: $behind, ahead: $ahead,
      commit: (if $commit == "" then null else $commit end)}'
}

last_fetch=
interrupted=1
# Checks in with the board, and updates it when someone has asked for that.
check_in() {
  local checkout branch fields status
  { read -r checkout; } 2>/dev/null <"$AGENT_HOME/installed-from" || return 0
  branch=$(default_branch "$checkout")
  if [[ -z $last_fetch ]] || ((SECONDS - last_fetch >= UPDATE_FETCH_SECONDS)); then
    GIT_TERMINAL_PROMPT=0 timeout 60 git -C "$checkout" fetch --quiet origin "$branch" 2>/dev/null
    last_fetch=$SECONDS
  fi
  fields=$(checkout_state "$checkout" "$branch")
  status=$(report "$fields") || return 0
  # An update this script was doing when it stopped (it doesn't restart itself until it has reported on one).
  if [[ -n $interrupted && $(jq -r .state <<<"$status") == running ]]; then
    report '{"state":"failed","message":"The agent supervisor stopped during the update. Ask for it again."}' >/dev/null
  fi
  interrupted=
  [[ $(jq -r .state <<<"$status") == requested ]] && update_board "$checkout" "$branch"
}

# Before update_board moves the checkout to origin's branch, keeps what that would drop: local changes in a git stash,
# and commits that would be on no branch any more (the default branch's own, or a detached HEAD's) on a backup branch.
# Adds where to update_board's kept: `keep_local_work <git command for the checkout...>`.
keep_local_work() {
  local stamp output count identity=()
  stamp=$(date -u +%Y%m%d-%H%M%S)
  # The stash commit needs an author.
  "$@" config user.email >/dev/null ||
    identity=(-c user.name=ultrakanban-updater -c user.email=updater@ultrakanban.invalid)
  if [[ -n $("$@" status --porcelain --untracked-files=no) ]]; then
    if ! output=$("$@" ${identity[@]+"${identity[@]}"} stash push --quiet --message "ultrakanban update $stamp" 2>&1)
    then
      update_failed "Couldn't stash the checkout's local changes: $(tail -c 1500 <<<"$output")"
      return 1
    fi
    kept+="${kept:+, and }its local changes in the git stash \"ultrakanban update $stamp\""
  fi
  count=$("$@" rev-list --count "origin/$branch..refs/heads/$branch" 2>/dev/null) || count=0
  if ((count > 0)); then
    "$@" branch "ultrakanban-backup-$stamp" "refs/heads/$branch" || {
      update_failed "Couldn't keep $branch's own commits on the branch ultrakanban-backup-$stamp."
      return 1
    }
    kept+="${kept:+, and }$count commit(s) of $branch's own on the branch ultrakanban-backup-$stamp"
  fi
  "$@" symbolic-ref --quiet HEAD >/dev/null && return
  count=$("$@" rev-list --count HEAD --not --branches --remotes 2>/dev/null) || count=0
  if ((count > 0)); then
    "$@" branch "ultrakanban-backup-$stamp-detached" HEAD || {
      update_failed "Couldn't keep the detached HEAD's commits on the branch ultrakanban-backup-$stamp-detached."
      return 1
    }
    kept+="${kept:+, and }the detached HEAD's $count commit(s) on the branch ultrakanban-backup-$stamp-detached"
  fi
}

# Moves the checkout to origin's default branch, whatever it had checked out, then rebuilds and restarts the board on
# it: `update_board <checkout> <branch>`. It keeps what that would drop (see keep_local_work), and says where.
update_board() {
  local checkout=$1 branch=$2 output compose running commit waited=0 kept=
  update_failed() {
    echo "update failed: $1"
    report "$(jq -nc --arg message "$1${kept:+ Kept $kept.}" \
      --argjson fields "$(checkout_state "$checkout" "$branch")" '$fields + {state: "failed", message: $message}')" >/dev/null
  }
  # Taking the request fails when it was withdrawn meanwhile.
  report "$(jq -nc --arg message "Updating $checkout to origin/$branch" '{state: "running", message: $message}')" \
    >/dev/null || return 0
  echo "updating ultrakanban: moving $checkout to origin/$branch"

  if ! output=$(GIT_TERMINAL_PROMPT=0 timeout 300 git -C "$checkout" fetch --quiet origin "$branch" 2>&1); then
    update_failed "git fetch origin $branch failed: $(tail -c 1500 <<<"$output")"
    return
  fi
  last_fetch=$SECONDS
  keep_local_work git -C "$checkout" || return
  if ! output=$(git -C "$checkout" checkout --quiet -B "$branch" "origin/$branch" 2>&1); then
    update_failed "git checkout -B $branch origin/$branch failed: $(tail -c 1500 <<<"$output")"
    return
  fi

  if ! systemctl --user cat ultrakanban.service >/dev/null 2>&1; then
    update_failed "Moved to $(git -C "$checkout" log -1 --format='%h %s'), but the board doesn't run as ultrakanban.service \
(scripts/install-services.sh), so restart it yourself."
    return
  fi
  if command -v podman-compose >/dev/null; then
    compose=(podman-compose)
  elif docker compose version >/dev/null 2>&1; then
    compose=(docker compose)
  else
    update_failed "Moved to origin/$branch, but found neither podman-compose nor docker compose to rebuild the board with."
    return
  fi
  echo "rebuilding and restarting the board"
  # --force-recreate: podman-compose builds the new image with a plain --build but keeps the old container running.
  # ULTRAKANBAN_COMMIT: the commit the app is built from, so the app and this script can tell it runs this one.
  commit=$(git -C "$checkout" rev-parse HEAD)
  if ! output=$(ULTRAKANBAN_COMMIT=$commit "${compose[@]}" -f "$checkout/docker-compose.yml" up -d --build \
    --force-recreate 2>&1); then
    update_failed "Rebuilding the board failed: $(tail -c 1500 <<<"$output")"
    return
  fi
  # The app restarts with the new build; wait for it to answer again, so the report gets through.
  until running=$(curl -sf "$KANBAN/api/system/update") || ((waited >= 300)); do
    sleep 5
    ((waited += 5))
  done
  running=$(jq -r '.runningCommit // empty' <<<"$running" 2>/dev/null)
  if [[ -n $running && $running != "$commit" ]]; then
    update_failed "Rebuilt the board on ${commit:0:7}, but it still runs ${running:0:7}. Restart it yourself: \
${compose[*]} -f $checkout/docker-compose.yml up -d --force-recreate"
    return
  fi
  echo "updated ultrakanban to $(git -C "$checkout" log -1 --format='%h %s')"
  report "$(jq -nc --arg message "Updated to $(git -C "$checkout" log -1 --format='%h %s')${kept:+; kept $kept}" \
    --argjson fields "$(checkout_state "$checkout" "$branch")" '$fields + {state: "done", message: $message}')" \
    >/dev/null || echo "couldn't report the update to $KANBAN"
}

last_usage=
# Reports how much Claude usage is left to the board (see reportClaudeUsageSchema), every CLAUDE_USAGE_SECONDS.
report_claude_usage() {
  local credentials token plan usage body
  [[ -z $last_usage ]] || ((SECONDS - last_usage >= CLAUDE_USAGE_SECONDS)) || return 0
  last_usage=$SECONDS
  credentials=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.credentials.json
  token=$(jq -r '.claudeAiOauth.accessToken // empty' "$credentials" 2>/dev/null)
  plan=$(jq -r '.claudeAiOauth.subscriptionType // empty' "$credentials" 2>/dev/null)
  # A token from `claude setup-token`, which the agents container can be given instead of a login.
  [[ -n $token ]] || token=${CLAUDE_CODE_OAUTH_TOKEN:-}
  if [[ -z $token ]]; then
    body=$(jq -nc --arg error "No claude login found in $credentials. Log in on the Setup page, or run claude auth login where the agents run." \
      '{error: $error}')
  # The token goes to curl on stdin, not on its command line, where other users could read it.
  elif usage=$(printf 'header = "Authorization: Bearer %s"\n' "$token" |
    curl -sf --max-time 30 -K - -H 'anthropic-beta: oauth-2025-04-20' https://api.anthropic.com/api/oauth/usage) &&
    jq -e 'type == "object"' >/dev/null 2>&1 <<<"$usage"; then
    body=$(jq -nc --arg plan "$plan" --argjson usage "$usage" '{plan: ($plan | select(. != "")), usage: $usage}')
  else
    # Claude refreshes an expired login the next time it runs.
    body=$(jq -nc --arg plan "$plan" '{plan: ($plan | select(. != "")),
      error: "Claude didn\u0027t answer with the usage; the claude login may have expired. Running claude refreshes it."}')
  fi
  send /system/claude-usage "$body" >/dev/null || echo "couldn't report Claude usage to $KANBAN"
}

last_disk=
disk_pid=
# Reports the disk space of each board's agent folder to the board (see reportDiskUsageSchema), every
# DISK_USAGE_SECONDS: its clone, its worktrees for parallel runs, and the rest (the loop's state and the runs' scratch
# files). It measures in the background, at low priority, as a few hundred GB of checkouts take a while to go through.
report_disk_usage() {
  [[ -z $last_disk ]] || ((SECONDS - last_disk >= DISK_USAGE_SECONDS)) || return 0
  [[ -n $disk_pid ]] && kill -0 "$disk_pid" 2>/dev/null && return 0
  last_disk=$SECONDS
  (
    low=(nice -n 19)
    # Idle I/O priority where there is one and it is allowed.
    ionice -c 3 true 2>/dev/null && low+=(ionice -c 3)
    for dir in "$AGENT_HOME"/boards/*/; do
      dir=${dir%/}
      [[ -d $dir ]] || continue
      # One pass: the folder's top-level entries and the folder itself, in KiB.
      "${low[@]}" du -k -d 1 "$dir" 2>/dev/null | awk -F '\t' -v dir="$dir" -v board="${dir##*/}" '
        $2 == dir "/repo" { repo = $1 } $2 == dir "/worktrees" { worktrees = $1 } $2 == dir { total = $1 }
        END { if (total != "") printf "%s\t%.0f\t%.0f\t%.0f\n", board, repo * 1024, worktrees * 1024, (total - repo - worktrees) * 1024 }'
    done | jq -Rnc '{boards: [inputs | split("\t") | {boardId: .[0], repo: (.[1] | tonumber),
      worktrees: (.[2] | tonumber), state: (.[3] | tonumber)}]}' |
      send /system/disk-usage @- >/dev/null || echo "couldn't report the agents' disk usage to $KANBAN"
  ) &
  disk_pid=$!
}

# The board's limits for all runs together as last applied (JSON); empty where they can't be.
applied_limits=
last_guardrails=
guardrails_failed=
# In the agents container: the limits in force as last reported, and since when the board's have been others.
reported_limits= limits_wait=
# How long the updater has to apply a change before the limits are reported as not enforced.
GUARDRAILS_APPLY_SECONDS=15
# Reports this machine to the board (see reportGuardrailsSchema) and makes the limits it answers with the ones in force
# on the agents' slice, every GUARDRAILS_SECONDS, or at once when last_guardrails is empty.
report_guardrails() {
  local host answer enforcement in_effect
  [[ -n $guardrails ]] || return 0
  [[ -z $last_guardrails ]] || ((SECONDS - last_guardrails >= GUARDRAILS_SECONDS)) || return 0
  host=$(guardrails_host "$AGENT_HOME")
  if guardrails_supported && guardrails_contained; then
    # What is enforced depends on the limits it answers with, so that follows.
    answer=$(jq -nc --argjson host "$host" '{host: $host, supported: true}' | send /system/guardrails/status @-)
  elif [[ -z $guardrails_reason ]]; then
    enforcement=$(guardrails_enforcement)
    if [[ -n $DOCKER ]] && curl -sf -m 5 "$KANBAN/api/boards" | jq -e 'any(.[]; .agentDocker == true)' >/dev/null 2>&1; then
      enforcement=$(docker_enforcement "$enforcement" "$applied_limits")
    fi
    answer=$(jq -nc --argjson host "$host" --argjson enforcement "$enforcement" \
      '{host: $host, supported: true, enforcement: $enforcement}' | send /system/guardrails/status @-)
  else
    applied_limits=
    # With nothing left of what a machine that could enforce them reported.
    answer=$(jq -nc --argjson host "$host" --arg reason "$guardrails_reason" \
      --argjson enforcement "$([[ $(guardrails_kind) == systemd ]] && guardrails_enforcement || echo '{}')" \
      '{host: $host, supported: false, unsupportedReason: $reason, enforcement: $enforcement, inEffect: null,
        overrides: [], unmanaged: [], usage: null}' | send /system/guardrails/status @-)
  fi
  if [[ -z $answer ]]; then
    # Once: a board from before the limits doesn't take the report until it is updated.
    [[ -n $guardrails_failed ]] || echo "couldn't report this machine to $KANBAN for the agents' hardware limits"
    guardrails_failed=1
    return 0
  fi
  guardrails_failed= last_guardrails=$SECONDS
  [[ -z $guardrails_reason ]] || return 0
  applied_limits=$(jq -c '.effective // empty' <<<"$answer")
  [[ -z $applied_limits ]] || guardrails_apply "$applied_limits"
  in_effect=$(guardrails_in_effect)
  if [[ -n $applied_limits ]] && guardrails_contained; then
    reported_limits=$(jq -c .inEffect <<<"$in_effect") limits_wait=
    in_effect=$(jq -c --argjson enforcement "$(guardrails_enforcement "$applied_limits" "$reported_limits")" \
      '. + {enforcement: $enforcement}' <<<"$in_effect")
  fi
  send /system/guardrails/status @- <<<"$in_effect" >/dev/null
}

# Applies the limits when someone changed them on the board. In the agents container, reports them once the updater did, or
# when it hasn't for GUARDRAILS_APPLY_SECONDS.
check_guardrails() {
  local limits
  [[ -n $applied_limits ]] || return 0
  limits=$(curl -sf -m 5 "$KANBAN/api/system/guardrails" | jq -c '.effective // empty' 2>/dev/null)
  if guardrails_contained && [[ $(guardrails_limits) == "$reported_limits" ]]; then
    [[ -n $limits && $limits != "$applied_limits" ]] || { limits_wait=; return 0; }
    : "${limits_wait:=$SECONDS}"
    ((SECONDS - limits_wait >= GUARDRAILS_APPLY_SECONDS)) || return 0
  elif ! guardrails_contained; then
    [[ -n $limits && $limits != "$applied_limits" ]] || return 0
  fi
  [[ -n $limits ]] || return 0
  applied_limits=$limits
  last_guardrails=
  report_guardrails
}

last_guardrails_usage=
usage_reported=
# Reports what the runs use, every GUARDRAILS_USAGE_SECONDS while a loop is running, and once that none is any more.
# Says nothing when the board can't be reached: the next report is seconds away.
report_guardrails_usage() {
  [[ -n $applied_limits ]] || return 0
  [[ -z $last_guardrails_usage ]] || ((SECONDS - last_guardrails_usage >= GUARDRAILS_USAGE_SECONDS)) || return 0
  last_guardrails_usage=$SECONDS
  if guardrails_usage; then
    [[ -n $guardrails_used ]] || return 0
    usage_reported=1
  elif [[ -n $usage_reported ]]; then
    guardrails_used=null usage_reported=
  else
    return 0
  fi
  curl -sf -m 5 "$KANBAN/api/system/guardrails/status" -H 'Content-Type: application/json' \
    -H 'X-Actor: agent-supervisor' -d "{\"usage\":$guardrails_used}" >/dev/null
}

# The API key saved in the app, which the loops use before the AGENT_API_KEY they were started with (see agent-board.sh).
API_KEY_PATH=$AGENT_HOME/api-key
# Whether the agents have an API key, and where it is from, as fields of the check-in; never the key itself.
api_key_fields() {
  if [[ -s $API_KEY_PATH ]]; then
    echo '{"apiKey":true,"apiKeySource":"app"}'
  elif [[ -n ${AGENT_API_KEY:-} ]]; then
    echo '{"apiKey":true,"apiKeySource":"env"}'
  else
    echo '{"apiKey":false,"apiKeySource":null}'
  fi
}

# Saves or removes the API key as asked in the app, if asked (see AgentApiKeyChange), and reports how it went. The board
# hands the key out once. A key Anthropic turns down isn't saved; one it couldn't check is, with a note that says so.
change_api_key() {
  local change key status= message= note= tmp=
  [[ $(curl -sf "$KANBAN/api/system/agents/api-key" | jq -r '.state // empty' 2>/dev/null) == requested ]] || return 0
  change=$(send /system/agents/api-key/take '{}') || return 0
  if [[ $(jq -r .action <<<"$change") == remove ]]; then
    rm -f "$API_KEY_PATH" || message="Couldn't remove $API_KEY_PATH."
  else
    key=$(jq -r '.key // empty' <<<"$change")
    if [[ ! $key =~ ^sk-ant-[A-Za-z0-9_-]+$ ]]; then
      message="That isn't a Claude Console API key."
    else
      # The key goes to curl on stdin, not on its command line, where other users could read it.
      status=$(printf 'header = "x-api-key: %s"\n' "$key" | curl -s --max-time 20 -K - -o /dev/null -w '%{http_code}' \
        -H 'anthropic-version: 2023-06-01' https://api.anthropic.com/v1/models)
      if [[ $status == 401 || $status == 403 ]]; then
        message="Anthropic turned the key down. Check that you copied all of it and that it hasn't been deleted."
      # mktemp makes a file only this user can read or write.
      elif ! { mkdir -p "$AGENT_HOME" && tmp=$(mktemp "$API_KEY_PATH.XXXXXX") && printf '%s\n' "$key" >"$tmp" &&
        mv -f "$tmp" "$API_KEY_PATH"; }; then
        [[ -z $tmp ]] || rm -f "$tmp"
        message="Couldn't write $API_KEY_PATH."
      elif [[ $status != 200 ]]; then
        note="It is saved, but Anthropic couldn't be asked whether it works${status:+ (HTTP $status)}."
      fi
    fi
  fi
  echo "API key: ${message:-$(jq -r .action <<<"$change")d, as asked in the app}${note:+. $note}"
  # Checked in first, so the app knows of the key by the time it hears that it was saved.
  if [[ -n $agents_fields ]]; then
    agents_fields=$(jq -c --argjson key "$(api_key_fields)" '. + $key' <<<"$agents_fields")
    send /system/agents "$agents_fields" >/dev/null
  fi
  send /system/agents/api-key/status "$(jq -nc --arg message "$message" --arg note "$note" \
    'if $message == "" then {state: "done", message: (if $note == "" then null else $note end)} else {state: "failed", message: $message} end')" >/dev/null ||
    echo "couldn't tell $KANBAN how changing the API key went"
}

runs_in=machine
[[ -z ${ULTRAKANBAN_AGENTS_CONTAINER:-} ]] || runs_in=container
last_agents=
agents_fields=
# The login running in the background, if any (see run_login); kept across a restart with a new agent-supervisor.sh.
login_pid=${ULTRAKANBAN_LOGIN_PID:-}
unset ULTRAKANBAN_LOGIN_PID
# Checks in with where the agents run and which logins they have, for the board's Setup page (see
# reportAgentHostSchema), and starts a login the page asked for, or ends one the page waits for that isn't running here
# (from before the agents restarted, say), which nothing would finish otherwise. The logins are looked at every
# CLAUDE_USAGE_SECONDS, and after a login.
report_agents() {
  local github claude name email identity= state
  if [[ -z $last_agents ]] || ((SECONDS - last_agents >= CLAUDE_USAGE_SECONDS)); then
    last_agents=$SECONDS
    # gh prints GitHub's error as its output when it fails, e.g. for a login that expired.
    github=$(timeout 20 gh api user --jq .login 2>/dev/null) || github=
    if [[ -n ${CLAUDE_CODE_OAUTH_TOKEN:-} ]]; then
      claude=token
    elif ! claude=$(timeout 30 claude auth status --json 2>/dev/null | jq -er 'if .loggedIn then .email // "logged in" else "" end' 2>/dev/null); then
      # A claude without `auth status`: its login file is all there is to go by.
      claude=
      [[ -f ${CLAUDE_CONFIG_DIR:-$HOME/.claude}/.credentials.json ]] && claude='logged in'
    fi
    name=$(git config --global user.name)
    email=$(git config --global user.email)
    [[ -n $name && -n $email ]] && identity="$name <$email>"
    # `if` needs its `else`: jq 1.6 (the agents container's, Debian's and Ubuntu 22.04's) doesn't compile one without.
    agents_fields=$(jq -nc --arg runsIn "$runs_in" --arg github "$github" --arg claude "$claude" --arg git "$identity" \
      --argjson apiKey "$(api_key_fields)" '
      def orNull: if . == "" then null else . end;
      {runsIn: $runsIn, githubLogin: ($github | orNull), claudeAccount: ($claude | orNull), gitIdentity: ($git | orNull)}
        + $apiKey')
  fi
  state=$(send /system/agents "$agents_fields" | jq -r '.login.state // empty' 2>/dev/null) ||
    echo "couldn't check in with $KANBAN for its Setup page"
  if [[ $state == requested ]]; then
    start_login
  elif [[ $state == @(waiting|checking) ]] && ! { [[ -n $login_pid ]] && kill -0 "$login_pid" 2>/dev/null; }; then
    echo "ending the login the Setup page waits for: it isn't running here any more"
    login_report '{"state":"failed","message":"The login stopped before it finished, e.g. because the agents restarted. Log in again."}' >/dev/null
  fi
}

# Starts the login asked for, unless one is running already. It runs in the background, so the loops are looked after
# meanwhile.
start_login() {
  local login
  [[ -n $login_pid ]] && kill -0 "$login_pid" 2>/dev/null && return 0
  login=$(curl -sf "$KANBAN/api/system/agents/login") || return 0
  [[ $(jq -r '.state // empty' <<<"$login") == requested ]] || return 0
  # If it dies before reporting how it went, the page would wait and this would keep starting it: login_died reports it.
  (
    trap login_died EXIT
    run_login "$(jq -r .kind <<<"$login")" "$(jq -r .requestedAt <<<"$login")"
    trap - EXIT
  ) &
  login_pid=$!
}

login_died() {
  login_report '{"state":"failed","message":"The login stopped unexpectedly. The log of the agent supervisor says why."}' >/dev/null
}

# Posts to the login's status (see reportAgentLoginSchema): `login_report <json>`. Fails when the login is over or was
# cancelled.
login_report() {
  send /system/agents/login/status "$1"
}

# Runs `gh auth login` or `claude auth login` (`run_login <github|claude> <requestedAt>`) where the agents run, for the
# login asked for on the Setup page: it reports GitHub's one-time code or Claude's sign-in link for the page to show,
# gives claude the code pasted back on the page, and reports how it went. Stops when the login is cancelled or after
# 15 minutes, when the code or link has expired.
run_login() {
  local kind=$1 requested=$2 dir pid fd url user_code code login message= status deadline=$((SECONDS + 900)) shown= over= url_seen=
  echo "logging the agents in to $kind, as asked on the Setup page"
  if [[ $kind == github ]] && ! command -v gh >/dev/null; then
    message="gh isn't installed where the agents run. Install the GitHub CLI (https://github.com/cli/cli/blob/trunk/docs/install_linux.md), then log in again."
  elif [[ $kind == claude ]] && ! command -v claude >/dev/null; then
    message="Claude Code isn't installed where the agents run. Install it (npm install -g @anthropic-ai/claude-code), then log in again."
  fi
  if [[ -n $message ]]; then
    echo "the $kind login failed: $message"
    login_report "$(jq -nc --arg message "$message" '{state: "failed", message: $message}')" >/dev/null
    return
  fi
  dir=$(mktemp -d) && mkfifo "$dir/in" || {
    login_report '{"state":"failed","message":"Could not start the login."}' >/dev/null
    return
  }
  # gh uses GH_TOKEN instead of a login when it is set, and won't log in.
  if [[ $kind == github ]]; then
    GH_TOKEN='' GITHUB_TOKEN='' gh auth login --hostname github.com --git-protocol https --web --scopes workflow \
      <"$dir/in" >"$dir/out" 2>&1 &
  else
    # BROWSER: there's no browser to open where the agents run; the page shows the link.
    BROWSER=true claude auth login <"$dir/in" >"$dir/out" 2>&1 &
  fi
  pid=$!
  exec {fd}>"$dir/in" # its input stays open until the code is written to it

  while kill -0 "$pid" 2>/dev/null; do
    if ((SECONDS >= deadline)); then
      kill "$pid" 2>/dev/null
      login_report '{"state":"failed","message":"The login timed out after 15 minutes. Start it again."}' >/dev/null
      over=1
      break
    fi
    login=$(curl -sf "$KANBAN/api/system/agents/login")
    if [[ -n $login && ($(jq -r '.requestedAt // empty' <<<"$login") != "$requested" ||
      $(jq -r '.state // empty' <<<"$login") == @(done|failed)) ]]; then
      echo "the $kind login was cancelled or ran out of time"
      kill "$pid" 2>/dev/null
      over=1
      break
    fi
    if [[ -z $shown ]]; then
      if [[ $kind == github ]]; then
        # "! First copy your one-time code: ABCD-1234" (older gh) or "! One-time code (ABCD-1234) copied to clipboard".
        user_code=$(grep -i 'one-time code' "$dir/out" | grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}' | head -n 1)
        url=$(grep -o 'https://github.com/login/device' "$dir/out" | head -n 1)
        if [[ -n $url && -z $user_code ]]; then
          # The code may be a moment behind the link. If gh's wording is one we don't know, show what it said.
          url=
          : "${url_seen:=$SECONDS}"
          if ((SECONDS - url_seen >= 6)); then
            kill "$pid" 2>/dev/null
            message=$(sed 's/\x1b\[[0-9;]*[a-zA-Z]//g' "$dir/out" | grep -v '^[[:space:]]*$' | head -c 3000)
            echo "the github login did not show a code I could read: $message"
            login_report "$(jq -nc --arg message "Could not read the one-time code from gh. Start the login again. gh said: $message" \
              '{state: "failed", message: $message}')" >/dev/null
            over=1
            break
          fi
        fi
      else
        url=$(grep -o 'https://[^ ]*oauth/authorize[^ ]*' "$dir/out" | head -n 1)
      fi
      if [[ -n $url ]]; then
        login_report "$(jq -nc --arg url "$url" --arg code "${user_code:-}" \
          '{state: "waiting", url: $url, userCode: (if $code == "" then null else $code end)}')" >/dev/null || {
          kill "$pid" 2>/dev/null
          over=1
          break
        }
        shown=1
      fi
    elif [[ $kind == claude ]] && code=$(jq -r '.code // empty' <<<"$login") && [[ -n $code ]]; then
      login_report '{"state":"checking"}' >/dev/null && printf '%s\n' "$code" >&"$fd"
    fi
    sleep 2
  done
  wait "$pid"
  status=$?
  exec {fd}>&-
  if [[ -n $over ]]; then
    rm -rf "$dir"
    return
  fi
  # Its last line says why it failed (after claude's prompt for the code, on the same line).
  message=$(sed 's/\x1b\[[0-9;]*[a-zA-Z]//g' "$dir/out" | grep -v '^[[:space:]]*$' | tail -n 1 | sed 's/^.*if prompted > //')
  rm -rf "$dir"
  if ((status != 0)); then
    echo "the $kind login failed: $message"
    login_report "$(jq -nc --arg message "${message:-It stopped without saying why.}" \
      '{state: "failed", message: $message}')" >/dev/null ||
      echo "couldn't tell $KANBAN how the login ended"
    return
  fi

  if [[ $kind == github ]]; then
    login=$(gh api user --jq .login 2>/dev/null)
    after_github_login
    message="Logged in to GitHub as ${login:-?}."
  else
    login=$(claude auth status --json 2>/dev/null | jq -r '.email // empty' 2>/dev/null)
    message="Logged in to Claude${login:+ as $login}."
  fi
  echo "$message"
  login_report "$(jq -nc --arg message "$message" '{state: "done", message: $message}')" >/dev/null ||
    echo "couldn't tell $KANBAN how the login ended"
}

# After logging in to GitHub: git pushes with gh's login and commits as that GitHub user (unless git has a name and
# email already), and the board follows pull requests with the token if it has none.
after_github_login() {
  gh auth setup-git
  if [[ -z $(git config --global user.email) ]]; then
    git config --global user.name "$(gh api user --jq '.name // .login')"
    git config --global user.email "$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')"
  fi
  if [[ $(curl -sf "$KANBAN/api/system/setup" | jq -r '.github.auth // empty') == "" ]]; then
    # The token goes to curl on stdin, not on its command line.
    gh auth token | jq -Rc '{token: .}' | send /system/github-token @- PUT >/dev/null &&
      echo "gave the board the GitHub token"
  fi
}

# Waits POLL_SECONDS, but starts a login asked for on the Setup page within a few seconds, checks in again as soon as one
# finishes, and applies changed limits for the agent runs.
wait_poll() {
  local waited=0 switched
  while ((waited < POLL_SECONDS)); do
    sleep 3 &
    wait $!
    ((waited += 3))
    change_api_key
    check_guardrails
    report_guardrails_usage
    if [[ -n $login_pid ]]; then
      kill -0 "$login_pid" 2>/dev/null && continue
      wait "$login_pid" 2>/dev/null
      login_pid=
      last_agents=
      report_agents
    elif [[ $(curl -sf "$KANBAN/api/system/agents/login" | jq -r '.state // empty' 2>/dev/null) == requested ]]; then
      start_login
    fi
    # Switched off or on in the header meanwhile: see to it now rather than at the next poll.
    switched=$(curl -sf "$KANBAN/api/system/agents/services") || continue
    [[ $(jq -r '.changedAt // ""' <<<"$switched" 2>/dev/null) == "$changed_at" ]] || return 0
    # So is one board's agent, in the header or its settings.
    [[ $(jq -c '.wanted // []' <<<"$switched" 2>/dev/null) == "$seen_wanted" ]] || return 0
  done
}

# Whether every board's agents are switched off in the header, and when it was last switched there, as reconcile last
# found. Switching them on while they are on starts the loops that aren't running now, rather than after their wait;
# switching them on with restart also stops and starts the ones that are.
paused= changed_at= seen_switch= seen_wanted=
reconcile() {
  local boards response services wanted= id repo agent model effort concurrency settings state now= restart=
  # The switch first: a board switched on or off between the two is seen to again after the wait, not missed.
  response=$(curl -s -w '\n%{http_code}' "$KANBAN/api/system/agents/services")
  boards=$(curl -sf "$KANBAN/api/boards") || { echo "can't reach $KANBAN; leaving the loops as they are"; return; }
  case ${response##*$'\n'} in
    200)
      services=${response%$'\n'*}
      paused=$(jq -r '.paused // false' <<<"$services")
      [[ -n $seen_switch && $(jq -r '.changedAt // ""' <<<"$services") != "$changed_at" ]] && now=1
      [[ -n $now && $(jq -r '.restart // false' <<<"$services") == true ]] && restart=1
      changed_at=$(jq -r '.changedAt // ""' <<<"$services") seen_switch=1
      seen_wanted=$(jq -c '.wanted // []' <<<"$services")
      ;;
    # A board older than the switch: its agents are on.
    404) paused=false ;;
    # Anything else (a timeout, an error) keeps the last answer, so the loops don't start while switched off.
    *)
      [[ -n $paused ]] || { echo "can't read the agents switch from $KANBAN; leaving the loops as they are"; return; }
      echo "can't read the agents switch from $KANBAN; going by its last answer (paused: $paused)"
      ;;
  esac
  [[ $paused == true ]] || wanted=$(jq -r '.[] | select(.agentEnabled and (.githubRepo // .localRepoPath) != null)
    | [.id, .githubRepo // .localRepoPath, .agentName // "claude", .agentModel // "opus", .agentEffort // "medium",
       .agentConcurrency // 1, .agentConflictConcurrency // ""]
    | @tsv' <<<"$boards")

  while IFS=$'\t' read -r id repo agent model effort concurrency conflicts; do
    [[ -n $id ]] || continue
    # The conflict loops only when set, so that boards which leave them at the default keep the settings they had.
    settings="$repo $agent/$model/$effort x$concurrency${conflicts:++$conflicts}"
    if [[ $(cat "$AGENT_HOME/boards/$id/settings" 2>/dev/null) != "$settings" ]]; then
      # Replaced rather than written over, so the loops see it change even when it keeps its size and modification time.
      mkdir -p "$AGENT_HOME/boards/$id" && printf '%s\n' "$settings" >"$AGENT_HOME/boards/$id/settings.new" &&
        mv -f "$AGENT_HOME/boards/$id/settings.new" "$AGENT_HOME/boards/$id/settings"
      loop_state "$id"
      # A running loop watches the settings file and starts again with the new settings once its runs finish (see
      # agent-board.sh), as it does for updated scripts, rather than having them stopped here.
      if [[ $state == @(active|reloading) && -z $restart ]]; then
        echo "board $id: settings changed ($repo as $agent/$model/$effort, $concurrency at a time); its agent loop \
starts again with them once its runs finish"
        continue
      fi
      echo "board $id: starting its agent loop ($repo as $agent/$model/$effort, $concurrency at a time)"
      loop_restart "$id"
      continue
    fi
    loop_state "$id"
    case $state in
      active | reloading)
        if [[ -n $restart ]]; then
          echo "board $id: restarting its agent loop, as asked"
          loop_restart "$id"
        fi
        ;;
      deactivating) ;;
      activating)
        # Waiting to be started again after it stopped; started now when asked to in the header.
        if [[ -n $now ]]; then
          echo "board $id: agent loop waiting to start again; starting it now, as asked"
          unset 'not_before[$id]'
          loop_restart "$id"
        fi
        ;;
      *)
        [[ -n $now ]] && unset 'not_before[$id]'
        if ((SECONDS < ${not_before[$id]:-0})); then
          echo "board $id: agent loop stopped; starting it again in $((not_before[$id] - SECONDS)) s"
        else
          echo "board $id: agent loop is $state; starting it"
        fi
        loop_start "$id"
        ;;
    esac
  done <<<"$wanted"

  for id in $(loop_list); do
    [[ $'\n'$wanted == *$'\n'"$id"$'\t'* ]] && continue
    loop_state "$id"
    [[ $state == inactive ]] && continue
    if [[ $paused == true ]]; then
      echo "board $id: every board's agents are switched off; stopping its loop"
    else
      echo "board $id: agent switched off or board deleted; stopping its loop"
    fi
    loop_stop "$id"
    rm -f "$AGENT_HOME/boards/$id/settings"
  done
}

# Tells the board which boards' loops run, and the switch reconcile saw to, for the header.
report_services() {
  local id state running=()
  for id in $(loop_list); do
    loop_state "$id"
    [[ $state == @(active|reloading) ]] && running+=("$id")
  done
  # The ids go in as lines, not arguments: one starting with "-" (board ids can) would be taken for an option.
  printf '%s\n' ${running[@]+"${running[@]}"} | jq -Rnc --arg handledAt "$changed_at" \
    '{running: [inputs | select(. != "")], handledAt: (if $handledAt == "" then null else $handledAt end)}' |
    send /system/agents/services/status @- >/dev/null || echo "couldn't report the running loops to $KANBAN"
}

# The containers the board's runs used (see use_docker in agent-loop/run.sh): a run stopped along with its loop leaves
# its container running.
stop_containers() {
  local name
  [[ -n $DOCKER ]] || return 0
  while read -r name; do
    if [[ $name == "ultrakanban-$1-"* ]]; then
      echo "board $1: removing its run's container $name"
      "$DOCKER" rm --force "$name" >/dev/null 2>&1
    fi
  done < <("$DOCKER" ps --all --format '{{.Names}}' 2>/dev/null)
}

# The loops: systemd units, or this script's child processes without systemd (see the top).
declare -A pids=() failures=() started=() not_before=()
loop_list() {
  if [[ -n $systemd ]]; then
    systemctl --user list-units --all --plain --no-legend 'ultrakanban-agent@*.service' |
      awk '{sub(/^ultrakanban-agent@/, "", $1); sub(/\.service$/, "", $1); print $1}'
  else
    printf '%s\n' "${!pids[@]}"
  fi
}
# Sets state to the board's loop's state, as systemctl is-active says it.
loop_state() {
  local failed
  if [[ -n $systemd ]]; then
    state=$(systemctl --user is-active "ultrakanban-agent@$1.service")
  elif [[ -n ${pids[$1]:-} ]] && kill -0 "${pids[$1]}" 2>/dev/null; then
    state=active
  elif [[ -n ${pids[$1]:-} ]]; then
    # It stopped by itself: start it again after a wait that grows with each quick failure, as systemd does.
    ((SECONDS - started[$1] < 900)) || failures[$1]=0
    failed=${failures[$1]:-0}
    not_before[$1]=$((SECONDS + (failed < 5 ? 30 << failed : 900)))
    failures[$1]=$((failed + 1))
    unset 'pids[$1]'
    state=failed
  elif ((SECONDS < ${not_before[$1]:-0})); then
    state=activating # waiting to be started again
  else
    state=inactive
  fi
}
loop_start() {
  if [[ -n $systemd ]]; then
    systemctl --user reset-failed "ultrakanban-agent@$1.service" 2>/dev/null
    systemctl --user start "ultrakanban-agent@$1.service"
    return
  fi
  ((SECONDS >= ${not_before[$1]:-0})) || return 0
  "${self%/*}/agent-board.sh" "$1" > >(while IFS= read -r line; do printf 'board %s: %s\n' "$1" "$line"; done) 2>&1 &
  pids[$1]=$!
  started[$1]=$SECONDS
}
loop_stop() {
  local waited=0
  if [[ -n $systemd ]]; then
    systemctl --user stop "ultrakanban-agent@$1.service"
    systemctl --user reset-failed "ultrakanban-agent@$1.service" 2>/dev/null
    stop_containers "$1"
    return
  fi
  if [[ -n ${pids[$1]:-} ]]; then
    kill "${pids[$1]}" 2>/dev/null
    while kill -0 "${pids[$1]}" 2>/dev/null && ((waited++ < 30)); do sleep 1; done
    kill -KILL "${pids[$1]}" 2>/dev/null
  fi
  unset 'pids[$1]' 'failures[$1]' 'not_before[$1]'
  stop_containers "$1"
}
# Stopped and started rather than restarted, so the stopped runs' containers are removed in between.
loop_restart() {
  loop_stop "$1"
  loop_start "$1"
}
stop_all() {
  local id
  [[ -n $systemd ]] && return
  for id in "${!pids[@]}"; do loop_stop "$id"; done
}

trap 'kill $! ${login_pid:-} ${disk_pid:-} 2>/dev/null; stop_all; exit 0' INT TERM

echo "watching $KANBAN for boards with the agent switched on${systemd:+ (loops run as systemd user units)}"
while true; do
  check_in
  report_claude_usage
  report_disk_usage
  report_agents
  change_api_key
  update_scripts
  report_guardrails
  reconcile
  report_services
  wait_poll
done
