#!/usr/bin/env bash
# Checks what the loop does when a run hits a hardware limit: which hits it finds, going by fake cgroup files, and what
# it tells the board and the agent; then whole loops (agent-loop.sh) against a stub board and a stub claude: the second
# hit stops the run for good, until a person comments, also when claude itself is killed; and, where systemd can start
# scopes, the same with a real limit: bash scripts/agent-loop/limit-hits-test.sh
#
# With CONTAINER_IMAGE=<image> (which needs bash and jq), also with runs in real containers of that image, of Docker's or
# of DOCKER's (such as podman).
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[[ $(uname -s) == Linux ]] || { echo "skip: hardware limits are only supported on Linux"; exit 0; }
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT

unset GIT_DIR GIT_WORK_TREE AGENT_LOOP_CLEAN CONFLICTS_ONLY LOOP_ID WATCH_FILES CLAUDE_ARGS AGENT_API_KEY_FILE LIMIT_CHECK_SECONDS
unset ULTRAKANBAN_AGENTS_CONTAINER ULTRAKANBAN_MEMORY_MAX ULTRAKANBAN_CPUS ULTRAKANBAN_TASKS_MAX

fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}
has() { grep -qF -- "$2" "$1" 2>/dev/null && echo yes || echo no; }
lines() { cat "$1" 2>/dev/null | grep -c -- "$2"; }

mkdir "$tmp/bin" "$tmp/systemd"
# Stubs of systemd's tools, for all but the real scopes. A unit has the cgroup $CGROUPS/slice or $CGROUPS/slice/<unit>.
cat >"$tmp/systemd/systemctl" <<'STUB'
#!/usr/bin/env bash
[[ $* == *ControlGroup* ]] || exit 0
if [[ $3 == app-ultrakanban.slice ]]; then
  echo /slice
else
  dir=$(find "$CGROUPS/slice" -type d -name "$3")
  [[ -z $dir ]] || echo "${dir#"$CGROUPS"}"
fi
STUB
# Runs the command with a cgroup directory for its scope, gone when the command ends, as a real one.
cat >"$tmp/systemd/systemd-run" <<'STUB'
#!/usr/bin/env bash
echo "$*" >>"$CGROUPS/started"
unit= slice=
while [[ $1 == -* ]]; do
  case $1 in
    -p) shift ;;
    # The last one holds.
    --slice=*) slice=${1#*=} ;;
    --unit=*) unit=${1#*=} ;;
    --) shift; break ;;
  esac
  shift
done
[[ -n $unit ]] || exec "$@"
[[ $slice == app-ultrakanban.slice ]] && slice=
dir=$CGROUPS/slice${slice:+/$slice}/$unit
mkdir -p "$dir"
for d in "$dir" ${slice:+"${dir%/*}"}; do
  printf 'oom 0\noom_kill 0\n' | tee "$d/memory.events" >"$d/memory.events.local"
  echo 'max 0' >"$d/pids.events"
  echo 1073741824 >"$d/memory.max"
done
SCOPE_DIR=$dir "$@" 2>/dev/null
code=$?
rm -r "$dir"
exit "$code"
STUB
printf '#!/usr/bin/env bash\ncat "$CGROUPS/journal" 2>/dev/null\n' >"$tmp/systemd/journalctl"
printf '#!/usr/bin/env bash\n' >"$tmp/systemd/busctl"

# The least free disk space is 10 GB here, a run's own memory limit 1 GB (or as given) and that of all runs 4 GB.
limits() {
  jq -nc --argjson own "${1:-1073741824}" '{supported: true, enforcement: {}, effective: {memoryMaxBytes: 4294967296,
    swapMaxBytes: 0, cpuCores: 3.5, tasksMax: 900, minFreeDiskBytes: 10737418240, maxParallelRuns: 1,
    perRun: (if $own == 0 then null else {memoryMaxBytes: $own, swapMaxBytes: 0, cpuCores: null, tasksMax: null} end)}}'
}

# Which hits are found, one check at a time. The time is EPOCHSECONDS, set by the test.
finding() {
  local slice=$TEST/cg/slice scope scratch=$TEST/scratch hits=0 board=up limit_stop space=99999999999 answer
  export CGROUPS=$TEST/cg
  STATE_DIR=$TEST GUARDRAILS_CGROUPS=$TEST/cg
  # shellcheck source=/dev/null
  for part in board guardrails run; do source "$here/$part.sh"; done
  PATH=$tmp/systemd:$PATH
  unset EPOCHSECONDS
  EPOCHSECONDS=1000 worker=claude/opus/high scope_base=(systemd-run) docker_args=() run_args=()
  guardrails=$(limits | jq -c '.effective + {enforcement}')
  scope=$slice/$(scope_unit r1)
  log() { echo "$*" >>"$TEST/log"; }
  # The board answers with the hits so far, or not at all.
  post() {
    [[ $board == up ]] || { printf '\n000'; return; }
    echo "$2" >>"$TEST/hits"
    hits=$(lines "$TEST/hits" .)
    printf '{"hits":%s,"stop":%s}\n201' "$hits" "$( ((hits > 1)) && echo true || echo false)"
  }
  disk_free() { echo "$space"; }
  events() { printf 'low 0\nhigh 0\nmax 7\noom %s\noom_kill %s\n' "$1" "$2"; }
  # begin: a new run with counters at zero, in a slice whose own aren't.
  begin() {
    rm -rf "$slice" "$TEST/hits"
    mkdir -p "$scope" "$scratch"
    events 3 5 >"$slice/memory.events"
    events 1 0 >"$slice/memory.events.local"
    echo 'max 4' >"$slice/pids.events.local"
    echo 4294967296 >"$slice/memory.max"
    echo 900 >"$slice/pids.max"
    watch_limits "$scratch"
    events 0 0 | tee "$scope/memory.events" >"$scope/memory.events.local"
    echo 'max 0' >"$scope/pids.events"
    echo 1073741824 >"$scope/memory.max"
    echo 700 >"$scope/pids.max"
    echo 20 | tee "$scope/pids.current" >"$scope/pids.peak"
    check_limits x r1
  }
  # next [<seconds>] [<exit status>]: a check that much later (10 seconds), and the hits recorded so far, in short.
  next() {
    EPOCHSECONDS=$((EPOCHSECONDS + ${1:-10}))
    check_limits x r1 ${2:+"$2"}
    answer=$(jq -r '"\(.limit) \(.scope) \(.value)" + if .process then " \(.process)" else "" end' "$TEST/hits" 2>/dev/null |
      paste -sd, -)
  }

  echo "Finding hits:"
  begin
  next
  check "  none without one" "$answer" ""
  events 1 3 | tee "$scope/memory.events" >"$scope/memory.events.local"
  echo "oom-kill:constraint=CONSTRAINT_MEMCG,oom_memcg=/slice/$(scope_unit r1),task_memcg=/slice/$(scope_unit r1),task=my node,pid=7,uid=1000" >"$CGROUPS/journal"
  next
  check "  three kills at the run's own memory limit are one, with the process" "$answer" "memory run 1073741824 my node"
  check "  sent with the run and the agent" "$(jq -r '"\(.agent) \(.run)"' "$TEST/hits")" "claude/opus/high r1"
  check "  the run goes on" "$limit_stop" ""
  check "  the agent is told" "$(<"$limit_dir/hit")" "This run just hit a hardware limit: the memory limit for a single \
run (1 GB), and the kernel killed \`my node\`. This is hit 1 of 2: the run is stopped at the second. Don't run the same \
thing again as it was: use less (smaller batches, fewer workers), or say on the ticket what it needs."
  rm "$CGROUPS/journal"
  events 2 4 | tee "$scope/memory.events" >"$scope/memory.events.local"
  next 3
  check "  another kill in the next check is the same hit" "$(lines "$TEST/hits" .)" 1
  next
  check "  and stays it" "$(lines "$TEST/hits" .)" 1
  events 2 5 >"$scope/memory.events"
  next
  check "  one later is another, here at the shared limit" "$answer" "memory run 1073741824 my node,memory all 4294967296"
  check "  the board says to stop" "$(jq -c '[.limit, .scope, .hits, .stop]' <<<"$limit_stop")" '["memory","all",2,true]'

  begin
  echo 'max 9' >"$scope/pids.events"
  next
  check "  a process refused at the run's own limit" "$answer" "tasks run 700"
  begin
  # Older kernels count it in the run's cgroup, whoever's limit it was.
  echo max >"$scope/pids.max"
  echo 'max 1' >"$scope/pids.events"
  next
  check "  one at the shared limit, on an older kernel" "$answer" "tasks all 900"
  begin
  echo 'max 5' >"$slice/pids.events.local"
  next
  check "  one at the shared limit that another run used up isn't this run's" "$answer" ""
  echo 'max 6' >"$slice/pids.events.local"
  echo 600 >"$scope/pids.peak"
  next
  check "  one that this run used up is" "$answer" "tasks all 900"
  begin
  space=9999999999
  next
  check "  the disk below its minimum" "$answer" "disk all 10737418240"
  next
  space=9000000000 && next
  check "  is one hit while it stays there" "$(lines "$TEST/hits" .)" 1
  space=7000000000 && next
  check "  and another with a quarter of the minimum gone" "$(lines "$TEST/hits" .)" 2
  space=99999999999

  # With a slice of its own, what the run starts with systemd-run is in that, beside the scope.
  run_slice=app-ultrakanban-runr1.slice scope=$slice/app-ultrakanban-runr1.slice
  begin
  mkdir "$scope/$(scope_unit r1)"
  echo 700 >"$scope/$(scope_unit r1)/pids.max"
  events 1 1 >"$scope/memory.events"
  next
  check "  a kill in the run's slice, outside its scope" "$answer" "memory run 1073741824"
  begin
  mkdir "$scope/$(scope_unit r1)"
  echo 700 >"$scope/$(scope_unit r1)/pids.max"
  echo max >"$scope/pids.max"
  echo 'max 1' >"$scope/$(scope_unit r1)/pids.events"
  next
  check "  a process refused in the scope, at its own limit" "$answer" "tasks run 700"
  run_slice= scope=$slice/$(scope_unit r1)

  begin
  events 1 1 | tee "$scope/memory.events" >"$scope/memory.events.local"
  board=down
  next
  check "  a hit the board doesn't answer is logged" "$(lines "$TEST/log" "can't record")" 1
  board=up
  next
  check "  and recorded later, once" "$answer" "memory run 1073741824"
  next
  check "  not again" "$(lines "$TEST/hits" .)" 1

  begin
  events 1 1 | tee "$scope/memory.events" >"$scope/memory.events.local"
  eval "real_$(declare -f cgroup_count)"
  cgroup_count() {
    real_cgroup_count "$@"
    [[ $1 == "$slice"/memory.events || $2 != oom_kill ]] || rm -rf "$scope"
  }
  next
  check "  one whose cgroup goes while it is read is still the run's own" "$answer" "memory run 1073741824"
  eval "$(declare -f real_cgroup_count | sed '1s/real_//')"

  echo "Claude itself killed, its scope gone:"
  begin
  rm -r "$scope"
  next 10 137
  check "  no hit if the kernel counted no kill" "$answer" ""
  events 4 6 >"$slice/memory.events"
  next 10 1
  check "  nor for another exit status" "$answer" ""
  events 4 7 >"$slice/memory.events"
  next 10 137
  check "  a hit of the run's own limit otherwise" "$answer" "memory run 1073741824"
  begin
  rm -r "$scope"
  events 4 6 >"$slice/memory.events"
  events 2 0 >"$slice/memory.events.local"
  next 10 137
  check "  or of the shared one, if that ran out" "$answer" "memory all 4294967296"

  echo "The agent's hook:"
  hook() { bash "$LIMIT_HOOK" "$limit_dir" <<<"{\"hook_event_name\":\"$1\"}"; }
  begin
  check "  says nothing without a hit" "$(hook PostToolUse)" ""
  events 1 1 | tee "$scope/memory.events" >"$scope/memory.events.local"
  (sleep 1; check_limits x r1) &
  answer=$(hook PostToolUseFailure)
  wait $!
  check "  waits for the watcher after a kill, and answers for its event" \
    "$(jq -r '.hookSpecificOutput | "\(.hookEventName): \(.additionalContext[:40])"' <<<"$answer")" \
    "PostToolUseFailure: This run just hit a hardware limit: the "
  check "  says it once" "$(hook PostToolUse)" ""
  use_limit_hook x
  check "  goes in claude's settings" "$(jq -c '.hooks | map_values(length)' <<<"${run_args[1]}")" '{"PostToolUse":1,"PostToolUseFailure":1}'
  echo '{"hooks":{"PostToolUse":[{"matcher":"Edit","hooks":[]}]},"model":"m"}' >"$TEST/settings.json"
  run_args=(--verbose "--settings=$TEST/settings.json")
  add_settings x ultracode '. + {ultracode: true}'
  use_limit_hook x
  check "  next to what CLAUDE_ARGS and ultracode have there" \
    "$(jq -c '[.model, .ultracode, (.hooks | map_values(length))]' <<<"${run_args[1]#--settings=}")" \
    '["m",true,{"PostToolUse":2,"PostToolUseFailure":1}]'
  answer=$(jq -r '.hooks.PostToolUseFailure[0].hooks[0].command' <<<"${run_args[1]#--settings=}")
  check "  its command runs" "$(sh -c "$answer" <<<'{}'; echo $?)" 0

  echo "In the agents container, whose cgroup all runs share:"
  scope_base=() run_args=()
  uname() { [[ ${1:-} == -r ]] && echo 6.8.0-generic || echo Linux; }
  export ULTRAKANBAN_AGENTS_CONTAINER=1 GUARDRAILS_CGROUPS=$TEST/container
  # As begin, in a container that has counted kills before.
  begin_contained() {
    rm -rf "$GUARDRAILS_CGROUPS" "$TEST/hits"
    mkdir -p "$GUARDRAILS_CGROUPS"
    events 2 6 | tee "$GUARDRAILS_CGROUPS/memory.events" >"$GUARDRAILS_CGROUPS/memory.events.local"
    echo 'max 4' | tee "$GUARDRAILS_CGROUPS/pids.events" >"$GUARDRAILS_CGROUPS/pids.events.local"
    echo 2147483648 >"$GUARDRAILS_CGROUPS/memory.max"
    echo 512 >"$GUARDRAILS_CGROUPS/pids.max"
    watch_limits "$scratch"
  }
  begin_contained
  next
  check "  what it counted before the run is no hit" "$answer" ""
  events 3 7 | tee "$GUARDRAILS_CGROUPS/memory.events" >"$GUARDRAILS_CGROUPS/memory.events.local"
  (sleep 1; check_limits x r1) &
  check "  the agent's hook waits for the watcher" "$(hook PostToolUseFailure | jq -r '.hookSpecificOutput.additionalContext[:75]')" \
    "This run just hit a hardware limit: the memory limit all agent runs share ("
  wait $!
  next 0
  check "  a kill is one at the limit all share, with the container's value" "$answer" "memory all 2147483648"
  begin_contained
  events 3 7 | tee "$GUARDRAILS_CGROUPS/memory.events" >"$GUARDRAILS_CGROUPS/memory.events.local"
  next 10 137
  check "  also when it was claude itself" "$answer" "memory all 2147483648"
  begin_contained
  echo 'max 5' | tee "$GUARDRAILS_CGROUPS/pids.events" >"$GUARDRAILS_CGROUPS/pids.events.local"
  next
  next
  check "  a refused process too, once" "$answer" "tasks all 512"
  uname() { [[ ${1:-} == -r ]] && echo 6.10.14-linuxkit || echo Linux; }
  watch_limits "$scratch"
  check "  not on Docker Desktop" "$limit_dir" ""
  unset -f uname
  unset ULTRAKANBAN_AGENTS_CONTAINER

  guardrails=
  watch_limits "$scratch"
  check "Nothing is watched where limits aren't supported" "$limit_dir" ""
}

# The stub board, with one ticket. Its activity is $TEST/activity; the hits since a person last commented, as the board
# counts them, the lines of $TEST/counted.
cat >"$tmp/bin/curl" <<'STUB'
#!/usr/bin/env bash
method=GET body= url= status= actor=
while (($#)); do
  case $1 in
    -X) method=$2; shift ;;
    -d) body=$2; shift ;;
    -w) status=1; shift ;;
    -H) [[ $2 != X-Actor:* ]] || actor=${2#X-Actor: }; shift ;;
    -o | --max-time) shift ;;
    http*) url=${1#*/api} ;;
  esac
  shift
done
cd "$TEST" || exit 1
assignee=null
[[ ! -e claimed ]] || assignee='"claude/opus/medium"'
ticket=$(jq -nc --argjson assignee "$assignee" '{id: "x", number: 1, title: "T", version: 1, columnId: "p", tagIds: [],
  pullRequest: null, assignee: $assignee}')
add() { echo "$1" | jq -c --argjson id "$(($(wc -l <activity) + 1))" '{id: $id} + .' >>activity; }
code=200
case "$method $url" in
  "GET /events"*) sleep 60 ;;
  "GET /system/guardrails") cat guardrails ;;
  "GET /boards/"*)
    jq -nc --argjson ticket "$ticket" '{board: {doneColumnId: "d", reviewColumnId: "r"}, tags: [],
      tickets: [$ticket | select(.assignee)], columns: [{id: "t", name: "Todo", position: 0},
      {id: "p", name: "In progress", position: 1}, {id: "d", name: "Done", position: 2}]}'
    ;;
  "POST "*/tickets/claim-next)
    if [[ -e claimed ]]; then echo '{"error":{"code":"no_ticket_available"}}'; code=404; else touch claimed; echo "$ticket"; fi
    ;;
  "POST "*/plans/claim-next) echo '{"error":{"code":"no_plan_available"}}'; code=404 ;;
  "POST "*/limit-hits)
    jq -c --argjson at "$(date +%s%3N)" '. + {at: $at}' <<<"$body" >>hits
    echo hit >>counted
    count=$(wc -l <counted)
    stop=$( ((count > 1)) && echo true || echo false)
    add "$(jq -nc --argjson stop "$stop" '{type: "limit_hit", actor: "claude/opus/medium", data: {stop: $stop}}')"
    ((count != 2)) || add '{"type":"comment","actor":"claude/opus/medium","data":{"body":"Stopped. Should it try again?"}}'
    echo "{\"hits\":$count,\"stop\":$stop}"
    code=201
    ;;
  "POST "*/comments) jq -r .body <<<"$body" >>comments; echo '{}'; code=201 ;;
  "POST "*/runs) jq -r .outcome <<<"$body" >>records; echo '{}'; code=201 ;;
  "GET "*/activity*)
    after=0
    [[ $url != *afterId=* ]] || after=${url##*=}
    jq -cs --argjson after "$after" 'map(select(.id > $after))' activity
    ;;
  "GET /tickets/x") jq -c --argjson docker "${CONTAINED:-false}" '. + {agentDocker: $docker}' <<<"$ticket" ;;
  "GET /tickets/"*) echo '[]' ;;
  *) echo '{}' ;;
esac
[[ -z $status ]] || printf '\n%s\n' "$code"
STUB
# The stub claude. Its nth run does what $TEST/run-<n> says (a script), after noting its prompt and arguments. For that:
#   hog    a command that takes more memory than the run may, which the kernel kills
#   hook   what the settings have run after a failed tool call; notes what it answers
cat >"$tmp/bin/claude" <<'STUB'
#!/usr/bin/env bash
n=$(($(cat "$TEST/runs" 2>/dev/null | wc -l) + 1))
echo "$n" >>"$TEST/runs"
cat >"$TEST/prompt-$n"
echo "$*" >"$TEST/args-$n"
while (($#)); do
  [[ $1 != --settings ]] || command=$(jq -r '.hooks.PostToolUseFailure[0].hooks[0].command' <<<"$2")
  shift
done
kill_counted() {
  local file
  for file in "$SCOPE_DIR/memory.events.local" "$SCOPE_DIR/memory.events" "${SCOPE_DIR%/*}/memory.events" \
    "$CGROUPS/slice/memory.events"; do
    awk '{ print $1, $2 + 1 }' "$file" >"$file.new" && mv "$file.new" "$file"
  done
}
hog() { if [[ -n ${REAL:-} ]]; then tail /dev/zero; else kill_counted; fi 2>/dev/null; date +%s%3N >>"$TEST/killed"; }
hook() { sh -c "$command" <<<'{"hook_event_name":"PostToolUseFailure"}' | jq -r .hookSpecificOutput.additionalContext >>"$TEST/told"; }
[[ ! -e $TEST/run-$n ]] || source "$TEST/run-$n"
echo '{"type":"result","subtype":"success","result":"Done"}'
STUB
printf '#!/usr/bin/env bash\necho "[]"\n' >"$tmp/bin/gh"
# A disk with enough space, whatever this machine has.
printf '#!/usr/bin/env bash\necho Filesystem\necho "/dev/x 900000000 0 99999999 1%% /"\n' >"$tmp/bin/df"
chmod +x "$tmp"/bin/* "$tmp"/systemd/*

loop=
start() {
  mkdir -p "$TEST/checkout" "$TEST/cg/slice"
  git init --quiet "$TEST/checkout"
  : >"$TEST/activity"
  printf 'oom 0\noom_kill 0\n' | tee "$TEST/cg/slice/memory.events" >"$TEST/cg/slice/memory.events.local"
  (
    cd "$TEST/checkout" || exit 1
    export PATH=$tmp/bin:$PATH CGROUPS=$TEST/cg
    if [[ -n ${CONTAINED:-} ]]; then
      export DOCKER_IMAGE=$CONTAINER_IMAGE DOCKER_ARGS="--env TEST --env REAL --volume $TEST:$TEST \
--volume $tmp/bin/claude:/usr/local/bin/claude:ro"
    fi
    if [[ -z ${REAL:-} ]]; then export PATH=$tmp/systemd:$PATH GUARDRAILS_CGROUPS=$TEST/cg; fi
    KANBAN=http://board.invalid BOARD=b STATE_DIR=$TEST/state RUN_SLOTS_DIR=$TEST/slots IDLE_SECONDS=1 INHIBIT_SLEEP=0 \
      LIMIT_CHECK_SECONDS=1 RETRY_SECONDS=1 RUN_STEP_SECONDS=0 exec "$here/../agent-loop.sh"
  ) >"$TEST/log" 2>&1 &
  loop=$!
}
stop() { kill "$loop" 2>/dev/null; wait "$loop" 2>/dev/null; }
# Waits up to 20 seconds for a file to have that many lines with the text. Without them, the rest of the part has nothing
# to check, so it ends there.
await() {
  local i
  for ((i = 0; i < 200; i++)); do
    (($(lines "$1" "$2") >= $3)) && return
    sleep 0.1
  done
  echo "FAIL (gave up waiting for $3 x '$2' in ${1#"$TEST"/})"
  exit 1
}
person_comments() {
  : >"$TEST/counted"
  jq -nc --argjson id "$(($(wc -l <"$TEST/activity") + 1))" \
    '{id: $id, type: "comment", actor: "Someone", data: {body: "Please try again with less"}}' >>"$TEST/activity"
}

# A run whose commands are killed twice, with a child of its own that goes on. Its limit is 1 GB, a real one 64 MB.
stopped_run() {
  local own=1073741824 amount='1 GB'
  [[ -z ${REAL:-} ]] || own=67108864 amount='64 MB'
  echo "The second hit${REAL:+, with a real limit}${CONTAINED:+, in a container}:"
  limits "$own" >"$TEST/guardrails"
  cat >"$TEST/run-1" <<'RUN'
(trap '' TERM; echo $BASHPID >"$TEST/child"; while :; do sleep 0.2; done) &
# After the watcher's first look, which finds the scope.
sleep 1.5
hog; hook
# Not at once: that would be the same hit.
sleep 2.5
hog
sleep 60
RUN
  start
  await "$TEST/hits" . 1
  await "$TEST/killed" . 1
  check "  the first is on the ticket within 5 seconds" \
    "$( (($(head -n 1 "$TEST/hits" | jq .at) - $(head -n 1 "$TEST/killed") < 5000)) && echo yes)" yes
  check "  with the limit's value" "$(head -n 1 "$TEST/hits" | jq -c '[.limit, .scope, .value]')" "[\"memory\",\"run\",$own]"
  [[ -z ${REAL:-} ]] || echo "     (the process killed, if the kernel's log can be read: $(head -n 1 "$TEST/hits" | jq -r .process))"
  await "$TEST/told" . 1
  check "  the agent is told after the tool call" "$(grep -c "the memory limit for a single run ($amount).*hit 1 of 2" "$TEST/told")" 1
  await "$TEST/records" . 1
  check "  the second one kills the run" "$(cat "$TEST/records")" killed
  if [[ -n ${CONTAINED:-} ]]; then
    check "  with its container" "$("${DOCKER:-docker}" ps --all --quiet --filter name=ultrakanban-b-x-)" ""
  else
    check "  with what it started" "$(kill -0 "$(<"$TEST/child")" 2>/dev/null || echo gone)" gone
  fi
  # Several rounds of the loop, with a wait of a second each, and past the first retry.
  sleep 5
  check "  nothing retries it" "$(lines "$TEST/runs" .)" 1
  check "  the loop adds no comment to the board's" "$(cat "$TEST/comments" 2>/dev/null)" ""
  check "  two hits in all" "$(lines "$TEST/hits" .)" 2
  limits 2147483648 >"$TEST/guardrails"
  person_comments
  await "$TEST/runs" . 2
  await "$TEST/records" . 2
  check "  a person's comment starts a run" "$(tail -n 1 "$TEST/records")" finished
  check "  which resumes the session" "$(has "$TEST/args-2" --resume)" yes
  check "  knows why the last one stopped" "$(has "$TEST/prompt-2" "The last run on this ticket hit a hardware limit: \
the memory limit for a single run ($amount)")" yes
  check "  and the limit's value now" "$(has "$TEST/prompt-2" "That limit is now 2 GB.")" yes
  check "  and has the comment" "$(has "$TEST/prompt-2" "Please try again with less")" yes
  [[ -n ${REAL:-} ]] || check "  its scope goes on after a kill" "$(grep -c -- '--unit=.*OOMPolicy=continue' "$TEST/cg/started")" 2
}

# Claude itself killed, in one run and then in its retry.
killed_claude() {
  local own=1073741824 amount='1 GB'
  [[ -z ${REAL:-} ]] || own=67108864 amount='64 MB'
  echo "Claude itself killed${CONTAINED:+, in a container}:"
  limits "$own" >"$TEST/guardrails"
  # At the memory limit the first time, and by something else than the kernel the third time.
  printf '%s\n' "$([[ -n ${REAL:-} ]] && echo 'exec tail /dev/zero' || echo 'kill_counted; kill -KILL $$')" | tee "$TEST/run-1" >"$TEST/run-2"
  start
  await "$TEST/runs" . 2
  check "  the first run is retried" "$(lines "$TEST/comments" 'It is retried')" 1
  check "  the ticket says what was measured" "$(has "$TEST/comments" "claude itself was killed (SIGKILL) as the run hit the \
memory limit for a single run ($amount)")" yes
  check "  the next run's prompt names the limit" "$(has "$TEST/prompt-2" "The last run on this ticket hit a hardware \
limit: the memory limit for a single run ($amount), and the kernel killed ")" yes
  check "  and that it failed" "$(has "$TEST/prompt-2" "That run failed.")" yes
  await "$TEST/records" . 2
  sleep 5
  check "  the second one ends it for good" "$(lines "$TEST/runs" .)" 2
  check "  without another comment" "$(lines "$TEST/comments" .)" 1
  check "  each was one hit" "$(jq -r '"\(.limit) \(.scope)"' "$TEST/hits" | xargs)" "memory run memory run"
  echo 'kill -KILL $$' >"$TEST/run-3"
  person_comments
  await "$TEST/comments" . 2
  check "  a kill that wasn't for memory is no hit" "$(lines "$TEST/hits" .)" 2
  check "  and the ticket says so" "$(lines "$TEST/comments" 'but not for a hardware limit')" 1
}

# Each part has a folder ($TEST) with a board, limits and cgroups of its own, so they all run at the same time.
parts=(finding stopped_run killed_claude)
if systemd-run --user --scope --quiet --collect -p MemoryMax=64M -p MemorySwapMax=0 -p OOMPolicy=continue true >/dev/null 2>&1 &&
  grep -qw memory "/sys/fs/cgroup$(systemctl --user show -p ControlGroup --value)/cgroup.controllers" 2>/dev/null; then
  parts+=(real)
else
  echo "skip a real limit: systemd-run can't start a scope with one here"
fi
[[ -z ${CONTAINER_IMAGE:-} ]] || parts+=(container container_killed)
pids=()
for part in "${parts[@]}"; do
  (
    export TEST=$tmp/$part
    mkdir "$TEST"
    trap 'code=$?; [[ -z $loop ]] || stop; ((!code)) || [[ ! -e $TEST/log ]] || sed "s/^/     | /" "$TEST/log"; exit $code' EXIT
    case $part in
      real) export REAL=1 && stopped_run ;;
      container) export REAL=1 CONTAINED=true && stopped_run ;;
      container_killed) export REAL=1 CONTAINED=true && killed_claude ;;
      *) "$part" ;;
    esac
    exit "$fail"
  ) >"$tmp/$part.out" 2>&1 &
  pids+=($!)
done
for i in "${!parts[@]}"; do
  wait "${pids[i]}" || fail=1
  cat "$tmp/${parts[i]}.out"
done
exit "$fail"
