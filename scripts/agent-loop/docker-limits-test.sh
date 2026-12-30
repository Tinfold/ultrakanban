#!/usr/bin/env bash
# Checks the hardware limits of runs in containers with a stub docker: the arguments made of the board's limits, for
# Docker and for rootless podman, what DOCKER_ARGS overrides, none where limits aren't supported; the hits found; and the
# disk Docker is on: bash scripts/agent-loop/docker-limits-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[[ $(uname -s) == Linux ]] || { echo "skip: hardware limits are only supported on Linux"; exit 0; }
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
unset GIT_DIR GIT_WORK_TREE DOCKER_ARGS GH_TOKEN

fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}

mkdir -p "$tmp/bin" "$tmp/state" "$tmp/checkout" "$tmp/cg/slice" "$tmp/data"
# Says it is the one $STUB/kind names; its container is $STUB/container ("<pid> <id>") and was OOMKilled if $STUB/oomed
# is there.
cat >"$tmp/bin/docker" <<'STUB'
#!/usr/bin/env bash
kind=$(<"$STUB/kind")
case "$1 $*" in
  --version*) [[ $kind == docker ]] && echo "Docker version 29" || echo "podman version 5" ;;
  info*Rootless*) echo "$([[ $kind == rootless ]] && echo true || echo false)|systemd|[cpu io memory pids]|$STUB/data" ;;
  info*) echo "true|true|true|true|true|$STUB/data" ;;
  inspect*OOMKilled*) [[ -e $STUB/oomed ]] && echo true || echo false ;;
  inspect*) cat "$STUB/container" 2>/dev/null ;;
esac
STUB
printf '#!/usr/bin/env bash\nexit 1\n' | tee "$tmp/bin/gh" >"$tmp/bin/journalctl"
# The agents' slice is $tmp/cg/slice, and the user manager's cgroup $tmp/cg.
cat >"$tmp/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
case $* in *ControlGroup*app-ultrakanban.slice* | *app-ultrakanban.slice*ControlGroup*) echo /slice ;; *ControlGroup*) echo / ;; esac
STUB
# Docker's disk has 5 GB free, any other 90 GB.
cat >"$tmp/bin/df" <<'STUB'
#!/usr/bin/env bash
echo Filesystem
for dir; do
  [[ $dir == -* ]] || echo "/dev/x 900000000 0 $([[ $dir == "$STUB/data" ]] && echo 5242880 || echo 94371840) 1% /"
done
STUB
chmod +x "$tmp"/bin/*
export STUB=$tmp PATH=$tmp/bin:$PATH
cd "$tmp/checkout" && git init --quiet . || exit 1

STATE_DIR=$tmp/state GUARDRAILS_CGROUPS=$tmp/cg BOARD=b KANBAN=http://board.invalid DOCKER=docker DOCKER_IMAGE=image
LOOP_ACTOR=claude-loop scope_base=() docker_args=()
# shellcheck source=/dev/null
for part in board guardrails run; do source "$here/$part.sh"; done
echo 'cpu io memory pids' | tee "$tmp/cg/cgroup.controllers" >"$tmp/cg/slice/cgroup.controllers"
: >"$tmp/cg/memory.swap.max"
in_docker=true
get() {
  case $1 in
    /tickets/x) echo "{\"agentDocker\": $in_docker}" ;;
    /boards/*) echo "{\"board\": {\"agentDocker\": $in_docker}}" ;;
    /system/guardrails) cat "$tmp/guardrails" ;;
  esac
}
post() { echo "$2" >>"$tmp/posted"; printf '{"hits":1,"stop":false}\n201'; }
log() { echo "$*" >>"$tmp/log"; }

# settings <supported> <perRun>: 12 GB, 3 GB of swap, 10 cores and 1000 processes together, for 3 runs.
settings() {
  jq -nc --argjson supported "$1" --argjson own "$2" '{supported: $supported, enforcement: {}, effective: {
    memoryMaxBytes: 12884901888, swapMaxBytes: 3221225472, cpuCores: 10, tasksMax: 1000, perRun: $own,
    minFreeDiskBytes: 10737418240, maxParallelRuns: 3}}' >"$tmp/guardrails"
  read_guardrails
}
# The arguments with the limits, of those the container is started with.
args() {
  use_docker x || echo "failed: $docker_error"
  printf '%s\n' "${docker_args[@]}" | grep -A1 -xE -- '--(memory|memory-swap|cpus|pids-limit|cpu-shares|blkio-weight|cgroup-parent)' |
    grep -vx -- -- | paste -sd' '
}
low='--cpu-shares 205 --blkio-weight 100'

echo "Arguments:"
echo docker >"$tmp/kind"
settings true null
check "  a share of the combined limits without per-run ones" "$(args)" \
  "--memory 4294967296 --memory-swap 5368709120 --cpus 3.33 --pids-limit 333 $low"
settings true '{"memoryMaxBytes": 2147483648, "swapMaxBytes": 0, "cpuCores": 1.5, "tasksMax": 500}'
check "  the per-run limits" "$(args)" "--memory 2147483648 --memory-swap 2147483648 --cpus 1.5 --pids-limit 500 $low"
settings true '{"memoryMaxBytes": 2147483648, "swapMaxBytes": null, "cpuCores": null, "tasksMax": null}'
check "  a share for what has no per-run limit" "$(args)" \
  "--memory 2147483648 --memory-swap 3221225472 --cpus 3.33 --pids-limit 333 $low"
settings true null
check "  DOCKER_ARGS go first, with nothing that clashes" "$(DOCKER_ARGS='-m 8g --cpus=2' && args)" \
  "--pids-limit 333 $low"
use_docker x
check "  the image comes last" "${docker_args[-1]}" image
run_limits
check "  the run is told them, as its own" "$(jq -c '[.memory.value, .cpus.value, .tasks.value, .memory.own]' <<<"$limits")" \
  '[4294967296,3.33,333,true]'
check "  its container stays until the loop asked how it ended" "$(printf '%s\n' "${docker_args[@]}" | grep -cx -- --rm)" 0
echo podman >"$tmp/kind"
check "  podman as root is outside the agents' slice" "$(args)" \
  "--memory 4294967296 --memory-swap 5368709120 --cpus 3.33 --pids-limit 333 $low"
echo rootless >"$tmp/kind"
check "  rootless podman is in it" "$(args)" \
  "--cgroup-parent app-ultrakanban.slice --memory 4294967296 --memory-swap 5368709120 --cpus 3.33 --pids-limit 333 $low"
settings false null
check "  none where limits aren't supported" "$(args)" ""
use_docker x
check "  and the container is removed as before" "$(printf '%s\n' "${docker_args[@]}" | grep -cx -- --rm)" 1

echo "Enforcement:"
all='{"memoryMaxBytes":{"level":"enforced","reason":null},"swapMaxBytes":{"level":"none","reason":"no"}}'
check "  rootless podman's is the slice's" "$(docker_enforcement "$all" "")" "$all"
echo docker >"$tmp/kind"
check "  Docker's is partial" "$(docker_enforcement "$all" "" | jq -r 'map_values("\(.level): \(.reason)")[]')" \
  "partial: Docker runs: the combined limit is split evenly between runs
none: no"

echo "Hits:"
unset EPOCHSECONDS
EPOCHSECONDS=1000 worker=claude/opus/high run_args=()
scope=$tmp/cg/docker-abc.scope
process_cgroup() { group=$cgroup_path; }
events() { printf 'oom %s\noom_kill %s\n' "$1" "$2" >"$scope/memory.events"; }
begin() {
  rm -rf "$scope" "$tmp/posted" "$tmp/oomed"
  mkdir -p "$scope"
  events 0 0
  echo 'max 0' >"$scope/pids.events"
  echo 4294967296 >"$scope/memory.max"
  echo 333 >"$scope/pids.max"
  echo "$$ abc" >"$tmp/container"
  cgroup_path=/docker-abc.scope
  printf 'oom 0\noom_kill 0\n' | tee "$tmp/cg/slice/memory.events" >"$tmp/cg/slice/memory.events.local"
  use_docker x
  watch_limits "$tmp/scratch"
  check_limits x r1
}
next() {
  EPOCHSECONDS=$((EPOCHSECONDS + 10))
  check_limits x r1 ${1:+"$1"}
  answer=$(jq -r '"\(.limit) \(.scope) \(.value)"' "$tmp/posted" 2>/dev/null | paste -sd, -)
}
settings true null
in_docker=true
# The free disk space is checked further down.
disk_hit() { return 1; }
begin
check "  the hook and its folder are in the container" "$(printf '%s\n' "${docker_args[@]}" | grep -cE "source=($limit_dir|$LIMIT_HOOK),")" 2
use_limit_hook x
check "  the hook reads the container's own cgroup" "$(jq -r '.hooks.PostToolUse[0].hooks[0].command' <<<"${run_args[1]}" |
  grep -c ' /sys/fs/cgroup$')" 1
next
check "  none without one" "$answer" ""
events 1 1
next
check "  a kill at the container's limit" "$answer" "memory run 4294967296"
check "  the next run is told what the limit is" "$(limit_hit_note "{\"limitHit\":$(<"$limit_dir/last")}" | grep -c 'That limit is still 4 GB')" 1
begin
echo 'max 3' >"$scope/pids.events"
next
check "  a process refused" "$answer" "tasks run 333"
begin
rm -r "$scope"
printf 'oom 0\noom_kill 4\n' >"$tmp/cg/slice/memory.events"
next 137
check "  a killed container isn't one by itself, nor for kills in the slice" "$answer" ""
touch "$tmp/oomed"
next 137
check "  but is when Docker says it was for memory" "$answer" "memory run 4294967296"
echo rootless >"$tmp/kind"
begin
rm -r "$scope"
printf 'oom 0\noom_kill 1\n' >"$tmp/cg/slice/memory.events"
next 137
check "  rootless podman's is in the slice's counts" "$answer" "memory run 4294967296"
begin
rm -r "$scope"
printf 'oom 1\noom_kill 1\n' | tee "$tmp/cg/slice/memory.events" >"$tmp/cg/slice/memory.events.local"
next 137
check "  also when the shared limit was reached" "$answer" "memory all 12884901888"
echo docker >"$tmp/kind"
begin
cgroup_path=/some/other
check "  a process of another machine isn't taken for the container's" "$(container_cgroup x || echo none)" none

echo "Free disk space:"
rm -f "$tmp/log"
in_docker=true
refresh_board
check "  Docker's disk counts" "$(disk_ready && echo ready || echo low)" low
check "  and the log names it" "$(grep -c "less than 10 GB is free on Docker's disk ($tmp/data)" "$tmp/log")" 1
in_docker=false docker_used=
refresh_board
check "  not without runs in Docker" "$(disk_ready && echo ready || echo low)" ready
exit "$fail"
