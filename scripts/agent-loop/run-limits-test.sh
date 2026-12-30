#!/usr/bin/env bash
# Checks the loop's part of the hardware limits, with whole loops (agent-loop.sh) against a stub board and a stub claude:
# one run at a time over two boards, the least free disk space, a run's own limits on its scope and in its environment
# and prompt, what it starts with systemd-run in and outside its slice, and that nothing changes where limits aren't supported: bash scripts/agent-loop/run-limits-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[[ $(uname -s) == Linux ]] || { echo "skip: hardware limits are only supported on Linux"; exit 0; }
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT

unset GIT_DIR GIT_WORK_TREE AGENT_LOOP_CLEAN CONFLICTS_ONLY LOOP_ID WATCH_FILES CLAUDE_ARGS AGENT_API_KEY_FILE
unset ULTRAKANBAN_MEMORY_MAX ULTRAKANBAN_CPUS ULTRAKANBAN_TASKS_MAX
export PATH=$tmp/bin:$PATH
mkdir "$tmp/bin"

# The stub board: a board's tickets left to claim are the lines of $TEST/<board>/todo; what it is told goes in files
# next to that. The limits are $TEST/guardrails, and it can't be reached for them without that file.
cat >"$tmp/bin/curl" <<'STUB'
#!/usr/bin/env bash
method=GET body= url= status=
while (($#)); do
  case $1 in
    -X) method=$2; shift ;;
    -d) body=$2; shift ;;
    -w) status=1; shift ;;
    -H | -o) shift ;;
    http*) url=${1#*/api} ;;
  esac
  shift
done
dir=$TEST/$BOARD
ticket() { jq -nc --arg id "$1" '{id: $id, number: 1, title: $id, version: 1, columnId: "p", tagIds: [], assignee: "claude/opus/medium"}'; }
code=200
case "$method $url" in
  "GET /events"*) sleep 60 ;;
  "GET /system/guardrails") cat "$TEST/guardrails" 2>/dev/null || exit 22 ;;
  "GET /boards/"*)
    jq -nc '{board: {doneColumnId: "d", reviewColumnId: "r"}, tags: [], tickets: [], columns: [
      {id: "t", name: "Todo", position: 0}, {id: "p", name: "In progress", position: 1}, {id: "d", name: "Done", position: 2}]}'
    ;;
  "POST "*/tickets/claim-next)
    id=$(head -n 1 "$dir/todo")
    if [[ -n $id ]]; then
      sed -i 1d "$dir/todo"
      echo "$id" >>"$dir/claimed"
      ticket "$id"
    else
      echo '{"error":{"code":"no_ticket_available"}}'
      code=404
    fi
    ;;
  "POST "*/plans/claim-next)
    if [[ -e $dir/plan ]]; then
      rm "$dir/plan"
      echo '{"id": "plan", "number": 1, "title": "P", "revision": 0, "feedback": []}'
    else
      echo '{"error":{"code":"no_plan_available"}}'
      code=404
    fi
    ;;
  "POST /tickets/"*/comments) jq -r .body <<<"$body" >>"$dir/notes" ;;
  "PUT "*/claim-error) jq -r .message <<<"$body" >>"$dir/claim-errors" ;;
  "GET /tickets/"*/*) echo '[]' ;;
  "GET /tickets/"*) ticket "${url##*/}" ;;
  *) echo '{}' ;;
esac
[[ -z $status ]] || echo "$code"
STUB
# The stub claude notes when it runs, and what it is told of its limits.
cat >"$tmp/bin/claude" <<'STUB'
#!/usr/bin/env bash
echo "start $BOARD" >>"$TEST/runs"
dir=$TEST/$BOARD
cat >"$dir/prompt"
env | grep '^ULTRAKANBAN_[MCT]' | sort >"$dir/env"
unit=$(sed -n 's|.*/\(ultrakanban-run-.*\.scope\)$|\1|p' /proc/self/cgroup)
[[ -z $unit ]] || systemctl --user show "$unit" -p MemoryMax -p MemorySwapMax -p CPUQuotaPerSecUSec -p TasksMax | sort >"$dir/scope"
unset unit
[[ ! -e $TEST/work ]] || . "$TEST/work"
# Left running, as a dev server would be: it mustn't keep the run's slot.
setsid env -i sleep 4 >/dev/null 2>&1 &
sleep "${RUN_SECONDS:-1}"
echo "end $BOARD" >>"$TEST/runs"
echo '{"type":"result","subtype":"success","result":"Done"}'
STUB
# The disk has as much free space as $TEST/free says, in KB.
cat >"$tmp/bin/df" <<'STUB'
#!/usr/bin/env bash
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/x 900000000 0 %s 1%% /\n' "$(cat "$TEST/free")"
STUB
printf '#!/usr/bin/env bash\necho "[]"\n' >"$tmp/bin/gh"
chmod +x "$tmp"/bin/*

fail=0
loops=()
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}
# limits <supported> <perRun> <jq for more changes>: the board's answer; 4 GB, 3.5 cores and 900 processes together.
limits() {
  jq -nc --argjson supported "$1" --argjson own "${2:-null}" '{supported: $supported, enforcement: {}, effective: {
    memoryMaxBytes: 4294967296, swapMaxBytes: 0, cpuCores: 3.5, tasksMax: 900, perRun: $own, minFreeDiskBytes: 10737418240,
    maxParallelRuns: 1}}'"${3:+ | $3}" >"$TEST/guardrails"
}
# Starts a loop for the board, whose tickets are the other arguments.
start() {
  local board=$1
  shift
  mkdir -p "$TEST/$board/checkout"
  git init --quiet "$TEST/$board/checkout"
  printf '%s\n' "$@" >"$TEST/$board/todo"
  (
    cd "$TEST/$board/checkout" || exit 1
    KANBAN=http://board.invalid BOARD=$board STATE_DIR=$TEST/$board/state IDLE_SECONDS=${IDLE:-2} INHIBIT_SLEEP=0 \
      RUN_SCOPE=${SCOPE:-0} RUN_STEP_SECONDS=0 exec "$here/../agent-loop.sh"
  ) >"$TEST/$board/log" 2>&1 &
  loops+=($!)
}
stop() {
  kill "${loops[@]}" 2>/dev/null
  wait "${loops[@]}" 2>/dev/null
  loops=()
}
# Waits up to 30 seconds for a file to have that many lines with the text.
await() {
  local i
  for ((i = 0; i < 300; i++)); do
    (($(lines "$1" "$2") >= $3)) && return
    sleep 0.1
  done
  echo "     (gave up waiting for $3 x '$2' in ${1#"$TEST"/})"
}
# The most runs that went at the same time.
most() { awk '$1 == "start" { if (++now > most) most = now } $1 == "end" { now-- } END { print most + 0 }' "$TEST/runs"; }
has() { grep -qF -- "$2" "$1" 2>/dev/null && echo yes || echo no; }
lines() { cat "$1" 2>/dev/null | grep -c -- "$2"; }

own='{"memoryMaxBytes": 1073741824, "swapMaxBytes": null, "cpuCores": 1.5, "tasksMax": null}'

one_at_a_time() {
  echo "Two boards, one run at a time:"
  limits true
  # Longer than a loop tries for the slot before it says that it waits.
  export RUN_SECONDS=3
  # One that would only look again after a minute takes the slot as soon as it is free.
  IDLE=60 start a a1 a2
  IDLE=60 start b b1 b2
  await "$TEST/runs" end 4
  check "  every ticket had its run" "$(sort "$TEST/runs" | uniq -c | xargs)" "2 end a 2 end b 2 start a 2 start b"
  check "  never two at once" "$(most)" 1
  check "  the boards take turns" "$(grep start "$TEST/runs" | head -n 2 | sort -u | wc -l)" 2
  check "  waiting for the slot is logged" "$(cat "$TEST"/?/log | grep -q 'waiting for one to end' && echo yes)" yes
  stop
}

slot_taken() {
  echo "With the slot taken:"
  limits true
  mkdir "$RUN_SLOTS_DIR"
  exec {taken}>"$RUN_SLOTS_DIR/1.lock" && flock "$taken"
  IDLE=1 start c c1
  touch "$TEST/c/plan"
  await "$TEST/c/log" 'waiting for one to end' 1
  sleep 4
  check "  no ticket is claimed" "$(lines "$TEST/c/claimed" .)" 0
  check "  nor a plan" "$(ls "$TEST/c/plan")" "$TEST/c/plan"
  check "  it is logged once" "$(lines "$TEST/c/log" 'waiting for one to end')" 1
  flock -u "$taken"
  await "$TEST/runs" end 2
  check "  the plan and the ticket run once it is free" "$(xargs <"$TEST/runs")" "start c end c start c end c"
  stop
}

disk_low() {
  echo "Below the minimum free disk space:"
  limits true
  echo 9999999 >"$TEST/free"
  IDLE=1 start d d1
  await "$TEST/d/claim-errors" . 2
  check "  no ticket is claimed" "$(lines "$TEST/d/claimed" .)" 0
  check "  the board is told why" "$(head -n 1 "$TEST/d/claim-errors")" \
    "less than 10 GB is free on the agents' disk, the minimum for starting a run"
  check "  it is logged once" "$(lines "$TEST/d/log" 'not starting runs')" 1
  # The last good settings hold while the board can't be reached for them.
  rm "$TEST/guardrails"
  await "$TEST/d/claim-errors" . 4
  check "  nor without an answer from the board" "$(lines "$TEST/d/claimed" .)" 0
  echo 99999999 >"$TEST/free"
  await "$TEST/runs" end 1
  check "  with enough space again, it runs" "$(xargs <"$TEST/runs")" "start d end d"
  check "  and the board is told" "$(tail -n 1 "$TEST/d/claim-errors")" null
  stop
}

unsupported() {
  echo "Where limits aren't supported:"
  limits false "$own"
  echo 1 >"$TEST/free"
  export RUN_SECONDS=4
  SCOPE=1 start e e1
  SCOPE=1 start f f1
  await "$TEST/runs" end 2
  export RUN_SECONDS=1
  check "  runs go side by side, with a full disk" "$(most)" 2
  check "  without slots" "$(ls "$RUN_SLOTS_DIR" 2>/dev/null)" ""
  check "  the board hears nothing" "$(cat "$TEST/e/claim-errors" 2>/dev/null)" ""
  check "  the environment has no limits" "$(cat "$TEST/e/env")" ""
  check "  nor has the prompt" "$(has "$TEST/e/prompt" 'Hardware limits')" no
  [[ ! -e $TEST/e/scope ]] || check "  nor has the scope" "$(grep -c '=infinity$' "$TEST/e/scope")" 3
  stop
}

own_limits() {
  echo "A run's own limits, in a systemd scope:"
  limits true "$own"
  SCOPE=1 start g g1
  touch "$TEST/g/plan"
  await "$TEST/runs" end 1
  check "  a plan's scope has them" "$(grep -E '^(CPU|MemoryMax)' "$TEST/g/scope" | xargs)" "CPUQuotaPerSecUSec=1.500000s MemoryMax=1073741824"
  check "  its prompt too" "$(has "$TEST/g/prompt" '1 GB of memory')" yes
  rm "$TEST/g/scope" "$TEST/g/env"
  await "$TEST/runs" end 2
  check "  a ticket's scope has them" "$(grep -E '^(CPU|MemoryMax)' "$TEST/g/scope" | xargs)" "CPUQuotaPerSecUSec=1.500000s MemoryMax=1073741824"
  check "  the environment has them, and the shared one" "$(xargs <"$TEST/g/env")" \
    "ULTRAKANBAN_CPUS=1.5 ULTRAKANBAN_MEMORY_MAX=1073741824 ULTRAKANBAN_TASKS_MAX=900"
  check "  the prompt says which are its own" "$(has "$TEST/g/prompt" "1 GB of memory (in bytes in \$ULTRAKANBAN_MEMORY_MAX) \
and 1.5 CPU core(s) (\$ULTRAKANBAN_CPUS) for this run alone, and 900 processes (\$ULTRAKANBAN_TASKS_MAX) shared with all")" yes
  stop
}

shared_limits() {
  echo "With only the limits for all runs together:"
  limits true null '.enforcement.cpuCores = {level: "none", reason: "no controller"}'
  SCOPE=1 start h h1
  await "$TEST/runs" end 1
  check "  the scope has none of its own" "$(grep -c '=infinity$' "$TEST/h/scope")" 3
  check "  the environment has those the machine enforces" "$(xargs <"$TEST/h/env")" \
    "ULTRAKANBAN_MEMORY_MAX=4294967296 ULTRAKANBAN_TASKS_MAX=900"
  check "  the prompt says they are shared" "$(has "$TEST/h/prompt" "4 GB of memory (in bytes in \$ULTRAKANBAN_MEMORY_MAX) \
and 900 processes (\$ULTRAKANBAN_TASKS_MAX) shared with all other agent runs.")" yes
}

# What the run started for "escapes" is told by its sleep's length; systemd-run makes it /usr/bin/sleep.
slept() { pgrep -xf "[^ ]*sleep $1" | head -n 1; }
escapes() {
  echo "Processes that a run starts with systemd-run:"
  limits true "$own"
  # $$ makes the lengths this test's own.
  export HELD=1$$.1 SERVICE=1$$.2 ESCAPED=1$$.3 BARE=1$$.4 APP=1$$.5 APP_NAME=uktest$$ RUN_SECONDS=10
  cat >"$TEST/work" <<'WORK'
note_cgroup() { sed -n 's/^0:://p' "/proc/$(pgrep -xf "[^ ]*sleep $2" | head -n 1)/cgroup" >"$dir/$1"; }
sed -n 's/^0:://p' /proc/self/cgroup >"$dir/run"
echo "$ULTRAKANBAN_RUN_SLICE" >"$dir/slice"
systemctl --user show "$ULTRAKANBAN_RUN_SLICE" -p MemoryMax -p CPUQuotaPerSecUSec | sort >"$dir/slice-limits"
systemd-run --user --scope -p MemoryMax=512M sleep "$HELD" 2>/dev/null &
systemd-run --user --quiet sleep "$SERVICE"
sleep 1
note_cgroup held "$HELD"
note_cgroup service "$SERVICE"
for unit in "$ULTRAKANBAN_RUN_SLICE" app-ultrakanban.slice "ultrakanban-run-$ULTRAKANBAN_RUN.scope"; do
  systemctl --user stop "$unit"
  systemctl --user set-property --runtime "$unit" MemoryMax=infinity
done 2>"$dir/refused"
/usr/bin/systemd-run --user --scope --quiet bash -c 'env -i sleep "$BARE" & sleep "$ESCAPED"; :' 2>/dev/null &
for ((i = 0; i < 20; i++)); do pgrep -xf "[^ ]*sleep $ESCAPED" && pgrep -xf "[^ ]*sleep $BARE" && break; sleep 0.1; done >"$dir/pids"
note_cgroup escaped "$ESCAPED"
/usr/bin/systemd-run --user --scope --quiet --unit="app-$APP_NAME-1.scope" sleep "$APP" 2>/dev/null &
WORK
  SCOPE=1 start i i1
  await "$TEST/i/escaped" . 1
  local i=0 slice inside
  while [[ -n $(slept "$ESCAPED")$(slept "$BARE") ]] && ((i++ < 60)); do sleep 0.1; done
  check "  one outside the agents' slice, with another without its environment" \
    "$(has "$TEST/i/escaped" /app-ultrakanban),$(tail -n 2 "$TEST/i/pids" | wc -l)" no,2
  check "  is killed within seconds, while the run goes on" "$(slept "$ESCAPED"),$(lines "$TEST/runs" end)" ",0"
  check "  with what else is in its unit" "$(slept "$BARE")" ""
  slice=$(cat "$TEST/i/slice") inside="*/app-ultrakanban.slice/*$slice/*"
  # shellcheck disable=SC2053 # a pattern
  check "  the run is in a slice of its own" "$([[ $(cat "$TEST/i/run") == $inside ]] && echo yes)" yes
  check "  which has its limits" "$(xargs <"$TEST/i/slice-limits")" "CPUQuotaPerSecUSec=1.500000s MemoryMax=1073741824"
  # shellcheck disable=SC2053
  check "  as is a scope it starts" "$([[ $(cat "$TEST/i/held") == $inside ]] && echo yes)" yes
  # shellcheck disable=SC2053
  check "  and a service" "$([[ $(cat "$TEST/i/service") == $inside ]] && echo yes)" yes
  check "  it can't change or stop its limits or itself" "$(lines "$TEST/i/refused" 'refused in an agent run')" 6
  check "  what it started within them goes on" "$([[ -n $(slept "$HELD") && -n $(slept "$SERVICE") ]] && echo yes)" yes
  await "$TEST/i/log" "moved app-$APP_NAME-" 1
  sleep 0.3
  # shellcheck disable=SC2053
  check "  an app that put itself in a scope outside is moved back" \
    "$([[ $(sed -n 's/^0:://p' "/proc/$(slept "$APP")/cgroup") == $inside ]] && echo yes),$(lines "$TEST/runs" end)" yes,0
  await "$TEST/runs" end 1
  for ((i = 0; i < 100; i++)); do
    [[ -n $(slept "$HELD")$(slept "$SERVICE")$(slept "$APP") ]] || break
    sleep 0.1
  done
  check "  until the run ends" "$(slept "$HELD")$(slept "$SERVICE")$(slept "$APP")" ""
  check "  with the run's slice" "$(systemctl --user show "$slice" -p ActiveState --value)" inactive
  # Where systemd put the app's scope.
  systemctl --user stop "app-$APP_NAME.slice" 2>/dev/null
  check "  the ticket says what was killed, once" "$(lines "$TEST/i/notes" "outside the agents' hardware limits.*sleep")" 1
  export RUN_SECONDS=1
  stop
}

# Each part has a folder ($TEST) with boards, limits and slots of its own, so they all run at the same time.
parts=(one_at_a_time slot_taken disk_low unsupported)
scopes=1
systemd-run --user --scope --quiet --collect true >/dev/null 2>&1 || scopes=
[[ -z $scopes ]] || parts+=(own_limits shared_limits escapes)
# Only the parts named as arguments, if any.
(($# == 0)) || parts=("$@")
pids=()
for part in "${parts[@]}"; do
  (
    export TEST=$tmp/$part RUN_SLOTS_DIR=$tmp/$part/slots
    mkdir "$TEST"
    echo 99999999 >"$TEST/free"
    trap stop EXIT
    "$part"
    exit "$fail"
  ) >"$tmp/$part.out" 2>&1 &
  pids+=($!)
done
for i in "${!parts[@]}"; do
  wait "${pids[i]}" || fail=1
  cat "$tmp/${parts[i]}.out"
done
[[ -n $scopes ]] || echo "skip a run's own limits: systemd-run can't start a scope here"
exit "$fail"
