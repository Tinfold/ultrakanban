#!/usr/bin/env bash
# The proof that the hardware limits hold: runs the real loop (agent-loop.sh) against a real board server, with real
# cgroups and processes that really eat memory: npm run test:guardrails (Linux with systemd user services; elsewhere it
# says why it can't run). It takes about a minute. The other tests of the guardrails use stubs.
#
# It can't freeze the machine it runs on:
# - Everything that eats memory is in a slice of this test's own with 512 MB, no swap and 128 processes, never in the
#   agents' app-ultrakanban.slice. Case 3's leaves that slice on purpose, in a scope with a limit of its own.
# - A hog stops by itself at 800 MB (HOG_MB), and doesn't start where it isn't held to a limit.
# - All of it runs under `timeout`, and the slice, the scopes, the server and the loop are removed however it ends.
# - The stub claude is in this test's temporary folder and on the PATH of its loop alone, and refuses to run elsewhere.
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
repo=$(cd "$here/../.." && pwd)

skip() { echo "skip: $1"; exit 0; }
[[ $(uname -s) == Linux ]] || skip "hardware limits are only supported on Linux"
for tool in systemd-run systemctl busctl jq curl node timeout flock git; do
  command -v "$tool" >/dev/null || skip "$tool isn't installed"
done
# The shims would put the test's units in the run's slice, where each hog would count as a hit of that run.
[[ -z ${ULTRAKANBAN_RUN_SLICE:-} ]] ||
  skip "this is an agent run, which keeps what it starts in its own slice; run it from a terminal"

if [[ -z ${STRESS_TEST_TIMED:-} ]]; then
  STRESS_TEST_TIMED=1 exec timeout -k 30 300 bash "${BASH_SOURCE[0]}"
fi

# Without a dash, which would nest it in a slice that stays behind.
name=ultrakanbanstress$$
export GUARDRAILS_SLICE=$name.slice
# shellcheck source=/dev/null
source "$here/guardrails.sh"
# In the runtime folder, so that a reboot removes it if this test couldn't.
GUARDRAILS_DROP_IN=$GUARDRAILS_RUNTIME/systemd/user/$GUARDRAILS_SLICE.d/zz-ultrakanban-guardrails.conf
guardrails_supported || skip "$guardrails_reason"
[[ " $(guardrails_controllers) " == *' swap '* ]] || skip "the kernel doesn't count swap by cgroup, so a hog could fill it"
(($(awk '$1 == "MemAvailable:" { print $2 }' /proc/meminfo) > 2 * 1024 * 1024)) || skip "less than 2 GB of memory is free"
[[ -d $repo/node_modules ]] || { echo "FAIL: node_modules is missing; run npm install first"; exit 1; }

MB=$((1024 * 1024))
HOG_MB=800
SLICE_MEMORY=$((512 * MB)) RUN_MEMORY=$((256 * MB)) SLICE_TASKS=128
tmp=$(mktemp -d) || exit 1
server= listener= loop=

cleanup() {
  local code=$? pid left i
  trap '' INT TERM HUP
  # The loop first, so that it doesn't start another run; TERM has it stop the one going on.
  for pid in $loop $listener $server; do kill "$pid" 2>/dev/null; done
  systemctl --user kill --signal=KILL "$name-escaped.scope" "$GUARDRAILS_SLICE" 2>/dev/null
  systemctl --user stop "$name-escaped.scope" "$GUARDRAILS_SLICE" 2>/dev/null
  for ((i = 0; i < 50; i++)); do
    left=
    for pid in $loop $listener $server; do ! kill -0 "$pid" 2>/dev/null || left+=" $pid"; done
    [[ -n $left ]] || break
    sleep 0.2
  done
  [[ -z $left ]] || kill -KILL $left 2>/dev/null
  # Again, for a run the loop was just starting.
  systemctl --user stop "$GUARDRAILS_SLICE" 2>/dev/null
  systemctl --user reset-failed "$name*" 2>/dev/null
  rm -rf "${GUARDRAILS_DROP_IN%/*}" "$GUARDRAILS_RUNTIME_DIR" "$GUARDRAILS_RUNTIME_LIST"
  systemctl --user daemon-reload
  left=$(systemctl --user list-units --all --plain --no-legend "$name*" 2>/dev/null | awk '{ print $1 }' | xargs)
  left+=$(pgrep -f "$tmp/" | xargs)
  if ((code)) && [[ -s $tmp/loop.log ]]; then sed 's/^/     | /' "$tmp/loop.log"; fi
  if [[ -n $left ]]; then
    echo "FAIL cleanup: still there: $left"
    code=1
  else
    echo "ok   cleanup: the test's slice, scopes, server and loop are gone"
  fi
  rm -rf "$tmp"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP
die() { echo "FAIL $1"; exit 1; }

mkdir -p "$tmp/bin" "$tmp/home" "$tmp/checkout" "$tmp/out"
git init --quiet "$tmp/checkout"

# hog <output> <MB> <seconds> [outside]: takes that much memory (tail keeps it all, as it has no line breaks), holds it
# that long, and notes how many bytes it got through in <output>.bytes. Only in the test's slice, unless told otherwise.
cat >"$tmp/hog" <<'HOG'
#!/usr/bin/env bash
sed -n "s/^0:://p" /proc/self/cgroup >"$1.cgroup"
[[ ${4:-} == outside ]] || grep -qF "/$GUARDRAILS_SLICE/" "$1.cgroup" || { echo "not in $GUARDRAILS_SLICE" >"$1.bytes"; exit 1; }
{ head -c "$2M" /dev/zero; sleep "$3"; } | tail | wc -c >"$1.bytes"
HOG

# The stub claude does what the case says, as an agent's tool calls would, and once per case. What it finds goes in $OUT.
cat >"$tmp/bin/claude" <<STUB
#!/usr/bin/env bash
export STRESS=$tmp HOG_MB=$HOG_MB SYSTEMD_RUN=$(command -v systemd-run)
STUB
cat >>"$tmp/bin/claude" <<'STUB'
if [[ ${STRESS_TEST:-} != "$STRESS" || $PWD != "$STRESS/checkout" || -z ${GUARDRAILS_SLICE:-} ]] ||
  ! grep -qF "/$GUARDRAILS_SLICE/" /proc/self/cgroup; then
  echo "This claude is a stub of guardrails-stress-test.sh and only runs in its loop" >&2
  exit 1
fi
cat >/dev/null
case=$(<"$STRESS/case") OUT=$STRESS/out/$(<"$STRESS/case")
echo "$ULTRAKANBAN_RUN" >>"$OUT/runs"
now() { date +%s%3N; }
# The cgroup of the run's slice, which its scope is in.
group=$(sed -n 's/^0:://p' /proc/self/cgroup)
group=/sys/fs/cgroup${group%/*}
# measure <output> <command>: runs it, and notes when it began and ended and what the run's slice counted.
measure() {
  local out=$1
  shift
  now >"$out.began"
  timeout 30 "$@" >/dev/null 2>&1
  now >"$out.ended"
  awk '$1 == "oom_kill" { print $2 }' "$group/memory.events" >"$out.kills"
  cat "$group/memory.peak" >"$out.peak" 2>/dev/null
  # The slice's own: the run's counts the refused process for a moment.
  cat "${group%/*}/pids.peak" >"$out.tasks" 2>/dev/null
}
finish() { echo '{"type":"result","subtype":"success","result":"Done"}'; exit 0; }
(($(wc -l <"$OUT/runs") == 1)) || finish
# After the watcher's first look, which finds the run's cgroup.
sleep 2
case $case in
  1 | 6) measure "$OUT/hog" "$STRESS/hog" "$OUT/hog" "$HOG_MB" 0 ;;
  2)
    command -v systemd-run >"$OUT/shim"
    measure "$OUT/hog" systemd-run --user --scope --quiet --collect -p MemoryMax=2G "$STRESS/hog" "$OUT/hog" "$HOG_MB" 0
    ;;
  3)
    # Past the shim. Held to a limit all the same, should the sweep not find it.
    measure "$OUT/hog" "$SYSTEMD_RUN" --user --scope --quiet --collect --unit="${GUARDRAILS_SLICE%.slice}-escaped" \
      -p MemoryMax=600M -p MemorySwapMax=0 "$STRESS/hog" "$OUT/hog" 300 25 outside
    finish
    ;;
  4)
    # What the run leaves behind: a child, one in a session of its own, one without its marker and a service.
    sleep 120 &
    setsid sleep 120 &
    env -i setsid sleep 120 &
    systemd-run --user --quiet --collect sleep 120
    measure "$OUT/hog" "$STRESS/hog" "$OUT/hog" "$HOG_MB" 0
    # Kills up to the watcher's next look are the same hit.
    sleep 7
    measure "$OUT/second" "$STRESS/hog" "$OUT/second" "$HOG_MB" 0
    sleep 60
    echo survived >"$OUT/survived"
    ;;
  5) measure "$OUT/burst" bash -c 'for ((i = 0; i < 150; i++)); do sleep 3 & done' ;;
esac
# For the watcher's next look, while the run's cgroup is still there.
sleep 4
finish
STUB
printf '#!/usr/bin/env bash\necho "[]"\n' >"$tmp/bin/gh"
chmod +x "$tmp/hog" "$tmp"/bin/*

# The server and the loop get none of the caller's settings, but keep the marker of a run this is part of.
clean=(env -i HOME="$tmp/home" TMPDIR="$tmp" LANG="${LANG:-C.UTF-8}" XDG_RUNTIME_DIR="$GUARDRAILS_RUNTIME"
  ${DBUS_SESSION_BUS_ADDRESS:+DBUS_SESSION_BUS_ADDRESS="$DBUS_SESSION_BUS_ADDRESS"}
  ${ULTRAKANBAN_RUN:+ULTRAKANBAN_RUN="$ULTRAKANBAN_RUN"})

# await <seconds> <command>: waits until it succeeds, at most that long.
await() {
  local end=$((SECONDS + $1))
  shift
  until "$@"; do
    ((SECONDS < end)) || return 1
    sleep 0.2
  done
}

# Where the board's notifications go: one line of JSON each.
: >"$tmp/notifications"
"${clean[@]}" PATH="$PATH" node -e '
  const { appendFileSync, writeFileSync } = require("node:fs")
  const server = require("node:http").createServer(async (request, response) => {
    let body = ""
    for await (const chunk of request) body += chunk
    appendFileSync(process.argv[1], body + "\n")
    response.end()
  })
  server.listen(0, "127.0.0.1", () => writeFileSync(process.argv[2], String(server.address().port)))
' "$tmp/notifications" "$tmp/listener-port" &
listener=$!
(
  cd "$repo" && exec "${clean[@]}" PATH="$PATH" PORT=0 HOST=127.0.0.1 ULTRAKANBAN_DB="$tmp/board.db" \
    node --experimental-strip-types --disable-warning=ExperimentalWarning server/index.ts
) >"$tmp/server.log" 2>&1 &
server=$!
await 15 test -s "$tmp/listener-port" || die "the listener for notifications didn't start"
await 15 grep -q 'listening on' "$tmp/server.log" || die "the server didn't start: $(<"$tmp/server.log")"
kanban=$(sed -n 's|.*listening on \(http://.*\)/api$|\1|p' "$tmp/server.log")

# api <method> <path> [<JSON>]
api() {
  curl -sf -m 10 -X "$1" "$kanban/api$2" -H 'Content-Type: application/json' -H 'X-Actor: Tester' ${3:+-d "$3"}
}
board=$(api POST /boards "$(jq -nc --arg url "http://127.0.0.1:$(<"$tmp/listener-port")/" '{name: "Stress test",
  columns: ["Backlog", "Todo", "In progress", "In review", "Done"], notifyUrl: $url}')") || die "can't create a board"
board_id=$(jq -r '.board.id // .id' <<<"$board")
api POST /system/guardrails/status "$(jq -nc --argjson host "$(guardrails_host "$tmp")" \
  --argjson enforcement "$(guardrails_enforcement)" '{host: $host, supported: true, enforcement: $enforcement}')" \
  >/dev/null || die "can't report the machine to the board"
api PUT /system/guardrails "$(jq -nc --argjson memory "$SLICE_MEMORY" --argjson tasks "$SLICE_TASKS" \
  '{memoryMaxBytes: $memory, swapMaxBytes: 0, tasksMax: $tasks, minFreeDiskBytes: 0, maxParallelRuns: 1}')" \
  >/dev/null || die "can't set the limits"

# The slice, with the board's limits as the supervisor sets them.
effective=$(api GET /system/guardrails | jq -ce .effective) || die "can't read the limits"
guardrails_apply "$effective" || die "can't set the limits of $GUARDRAILS_SLICE"
systemctl --user start "$GUARDRAILS_SLICE" || die "can't start $GUARDRAILS_SLICE"
# As the kernel has them, before anything is started that relies on them.
limits=$(systemd-run --user --scope --quiet --collect --slice="$GUARDRAILS_SLICE" bash -c '
  cd "/sys/fs/cgroup$(sed -n "s/^0:://p" /proc/self/cgroup)/.." && cat memory.max memory.high memory.swap.max pids.max' | xargs)
[[ $limits == "$SLICE_MEMORY max 0 $SLICE_TASKS" ]] || die "$GUARDRAILS_SLICE doesn't have its limits, but: $limits"

(
  cd "$tmp/checkout" && exec "${clean[@]}" PATH="$tmp/bin:$PATH" STRESS_TEST="$tmp" GUARDRAILS_SLICE="$GUARDRAILS_SLICE" \
    KANBAN="$kanban" BOARD="$board_id" STATE_DIR="$tmp/state" RUN_SLOTS_DIR="$tmp/slots" IDLE_SECONDS=1 INHIBIT_SLEEP=0 \
    PLANS=0 CLAIM_LIMIT=10 RETRY_SECONDS=1 TICKET_TIMEOUT=60 TICKET_KILL_AFTER=5 "$here/../agent-loop.sh"
) >"$tmp/loop.log" 2>&1 &
loop=$!

fail=0
# report <case> <what it shows> <what was measured>: passes if no `want` since the last one failed.
problems=()
want() { [[ $2 == "$3" ]] || problems+=("$1: want '$3', got '$2'"); }
at_most() { [[ $2 =~ ^-?[0-9]+$ ]] && (($2 <= $3)) || problems+=("$1: want at most $3, got '$2'"); }
report() {
  if ((${#problems[@]})); then
    echo "FAIL $1. $2 ($3)"
    printf '       %s\n' "${problems[@]}"
    fail=1
  else
    echo "ok   $1. $2 ($3)"
  fi
  problems=()
}
read_out() { cat "$out/$1" 2>/dev/null; }
mb() { if [[ $1 =~ ^[0-9]+$ ]]; then echo "$(($1 / MB)) MB"; else echo '?'; fi; }

ended() { api GET "/tickets/$ticket/runs" | jq -e 'length > 0' >/dev/null; }
# start_case <number>: has the loop run the stub on a new ticket, and waits for the run to end.
start_case() {
  out=$tmp/out/$1
  mkdir "$out"
  echo "$1" >"$tmp/case"
  ticket=$(api POST "/boards/$board_id/tickets" "{\"title\":\"Case $1\",\"column\":\"Todo\"}" | jq -r .id)
  [[ -n $ticket ]] || die "$1. can't create a ticket"
  await 60 ended || die "$1. its run didn't end within a minute"
  hits=$(api GET '/system/guardrails/hits?limit=200' | jq -c --arg id "$ticket" 'map(select(.ticketId == $id)) | reverse')
  activity=$(api GET "/tickets/$ticket/activity")
}
# How long after the given time (a file of the case's, in ms) the ticket's nth entry of limit_hit came, in ms.
hit_after() {
  jq -r --argjson n "$2" --argjson at "$(read_out "$1")" '[.[] | select(.type == "limit_hit")][$n].createdAt
    | (sub("\\.[0-9]+"; "") | fromdateiso8601) * 1000 + (capture("\\.(?<ms>[0-9]{3})").ms | tonumber) - $at' <<<"$activity"
}
the_hits() { jq -r 'map("\(.limit) \(.scope) \(.value)") | join(", ")' <<<"$hits"; }
# hog_killed <name> <limit>: the hog was killed at the limit, never having got through its 800 MB.
hog_killed() {
  local bytes
  bytes=$(read_out "$1.bytes")
  want "bytes the hog got through" "${bytes:-0}" 0
  # The kernel lets a little of its own memory go over a limit.
  at_most "the run's peak memory" "$(read_out "$1.peak")" "$(($2 + 8 * MB))"
  (($(read_out "$1.kills" || echo 0) > 0)) || problems+=("the run's memory.events counts no oom_kill")
}

start_case 1
hog_killed hog "$SLICE_MEMORY"
want "hits" "$(the_hits)" "memory all $SLICE_MEMORY"
want "hits in the ticket's activity" "$(jq -r '[.[] | select(.type == "limit_hit") | .data.value] | join(" ")' <<<"$activity")" \
  "$SLICE_MEMORY"
after=$(hit_after hog.ended 0)
at_most "ms until the hit was on the ticket" "$after" 10000
report 1 "A hog in a run is killed at the limit" "peak $(mb "$(read_out hog.peak)") of $HOG_MB MB, oom_kill \
$(read_out hog.kills), hit \"$(the_hits)\" after $after ms, process $(jq -r '.[0].process' <<<"$hits")"

start_case 2
want "systemd-run in the run" "$(read_out shim)" "$tmp/state/shims/systemd-run"
[[ $(read_out hog.cgroup) == */"$GUARDRAILS_SLICE"/* ]] || problems+=("the hog wasn't in the slice, but in $(read_out hog.cgroup)")
hog_killed hog "$SLICE_MEMORY"
want "hits" "$(the_hits)" "memory all $SLICE_MEMORY"
report 2 "A hog of systemd-run -p MemoryMax=2G is killed at the slice's limit" "peak $(mb "$(read_out hog.peak)"), in \
$(sed 's|.*user@[0-9]*.service||; s/-run[0-9a-f]*/-run…/' "$out/hog.cgroup"), hit \"$(the_hits)\""

start_case 3
[[ $(read_out hog.cgroup) != */"$GUARDRAILS_SLICE"/* ]] || problems+=("the hog was in the slice, not past the shim")
took=$(($(read_out hog.ended) - $(read_out hog.began)))
at_most "ms until it was killed" "$took" 10000
bytes=$(read_out hog.bytes)
want "bytes the hog got through" "${bytes:-0}" 0
noted=$(jq '[.[] | select(.type == "comment" and (.data.body | contains("outside the agents'\'' hardware limits")))] | length' \
  <<<"$activity")
want "comments about it" "$noted" 1
want "the escaped scope" "$(systemctl --user is-active "$name-escaped.scope")" inactive
report 3 "A hog past the shim is killed by the sweep" "after $took ms, in \
$(sed 's|.*user@[0-9]*.service||' "$out/hog.cgroup"), $noted comment on the ticket"

start_case 4
hog_killed hog "$SLICE_MEMORY"
want "hits" "$(the_hits)" "memory all $SLICE_MEMORY, memory all $SLICE_MEMORY"
want "hits that stopped the run" "$(jq -c 'map(.stopped)' <<<"$hits")" '[false,true]'
want "how the run ended" "$(api GET "/tickets/$ticket/runs" | jq -r '.[0].outcome')" killed
run=$(head -n 1 "$out/runs")
left=$(grep -lzxF "ULTRAKANBAN_RUN=$run" /proc/[0-9]*/environ 2>/dev/null | wc -l)
want "processes with the run's marker" "$left" 0
# Its slice has the processes without the marker too.
run_group=$(guardrails_cgroup "$name-run${run//-/}.slice")
in_slice=$([[ -z $run_group ]] || find "$run_group" -name cgroup.procs -exec cat {} + 2>/dev/null)
want "processes in the run's slice" "$in_slice" ""
# Several rounds of the loop, and past a retry.
sleep 6
state=$(api GET "/tickets/$ticket")
want "the ticket waits for a person" "$(jq -r '.waitingSince != null and .limitStop != null' <<<"$state")" true
comments=$(api GET "/tickets/$ticket/activity" | jq '[.[] | select(.type == "comment")] | length')
want "comments" "$comments" 1
sent=$(jq -s --arg id "$ticket" 'map(select(.ticketId == $id)) | length' "$tmp/notifications")
want "notifications" "$sent" 1
want "runs" "$(wc -l <"$out/runs")" 1
report 4 "The second hit stops the run, and the ticket waits" "$left processes left, $comments comment, \
$sent notification, $(wc -l <"$out/runs") run"

start_case 5
want "hits" "$(the_hits)" "tasks all $SLICE_TASKS"
at_most "most processes in the slice" "$(read_out burst.tasks)" "$SLICE_TASKS"
report 5 "A fork burst past TasksMax is a hit" "150 asked for, at most $(read_out burst.tasks) at once, hit \"$(the_hits)\""

# Below the least the API takes for a limit (512 MB), so in the database.
node --disable-warning=ExperimentalWarning -e '
  const { DatabaseSync } = require("node:sqlite")
  const database = new DatabaseSync(process.argv[1])
  database.exec("PRAGMA busy_timeout = 5000")
  const settings = JSON.parse(database.prepare("SELECT settings FROM guardrails WHERE id = 1").get().settings)
  settings.perRun = { memoryMaxBytes: Number(process.argv[2]), swapMaxBytes: 0, cpuCores: null, tasksMax: null }
  database.prepare("UPDATE guardrails SET settings = ? WHERE id = 1").run(JSON.stringify(settings))
' "$tmp/board.db" "$RUN_MEMORY" || die "6. can't set the limit of a single run"
start_case 6
hog_killed hog "$RUN_MEMORY"
want "hits" "$(the_hits)" "memory run $RUN_MEMORY"
report 6 "With a limit per run, the hog is killed at that" "peak $(mb "$(read_out hog.peak)"), hit \"$(the_hits)\""

exit "$fail"
