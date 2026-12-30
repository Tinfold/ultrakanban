#!/usr/bin/env bash
# Tests the hardware limits for all runs together against a fake systemd: the totals, the drop-in, reading back what is
# in force, other people's drop-ins and slices, and machines without support:
# bash scripts/agent-loop/guardrails-test.sh
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fails=0

# The fake systemd: the slice's properties are in $tmp/units/<unit>, and it has a cgroup under $tmp/cgroups. A reload
# applies the drop-ins of the folders below in the order of their file names, as systemd does.
export FAKE=$tmp XDG_CONFIG_HOME=$tmp/config XDG_RUNTIME_DIR=$tmp/run GUARDRAILS_CGROUPS=$tmp/cgroups
unset NO_SYSTEMD ULTRAKANBAN_AGENTS_CONTAINER GUARDRAILS_SLICE
slice=app-ultrakanban.slice
heavy=app-ultrakanban-heavy.slice
control=$XDG_CONFIG_HOME/systemd/user.control/$slice.d
mkdir -p "$tmp/bin" "$tmp/units" "$control" "$XDG_CONFIG_HOME/systemd/user/$slice.d" "$XDG_RUNTIME_DIR" \
  "$tmp/cgroups/manager/$slice"
echo "cpuset cpu io memory pids" >"$tmp/cgroups/manager/cgroup.controllers"
: >"$tmp/cgroups/manager/memory.swap.max"

cat >"$tmp/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
shift # --user
echo "$*" >>"$FAKE/calls"
slice=app-ultrakanban.slice
dirs=("$FAKE/config/systemd/user/$slice.d" "$FAKE/config/systemd/user.control/$slice.d" "$FAKE/run/systemd/user.control/$slice.d")
drop_ins() { find "${dirs[@]}" -name '*.conf' -printf '%f %p\n' 2>/dev/null | LC_ALL=C sort | cut -d' ' -f2-; }
# Sets a property of the slice, in the unit and in its cgroup (unless the test holds that back).
assign() {
  local name=${1%%=*} value=${1#*=} file live
  live=$value
  case $name in
    MemoryMax) file=memory.max ;;
    MemoryHigh) file=memory.high ;;
    MemorySwapMax) file=memory.swap.max ;;
    TasksMax) file=pids.max ;;
    CPUQuota)
      name=CPUQuotaPerSecUSec value=$((${value%\%} * 10))ms file=cpu.max
      live="$((${live%\%} * 1000)) 100000"
      ;;
    *) return ;;
  esac
  sed -i "/^$name=/d" "$FAKE/units/$slice"
  echo "$name=$value" >>"$FAKE/units/$slice"
  # The kernel's word for no limit; it rounds sizes down to pages.
  live=${live/infinity/max}
  [[ $file == memory* && $live != max ]] && live=$((live / 4096 * 4096))
  [[ -e $FAKE/stuck ]] || echo "$live" >"$FAKE/cgroups/manager/$slice/$file"
}
case $1 in
  show-environment) exit 0 ;;
  daemon-reload)
    while read -r file; do
      while read -r line; do [[ $line == *=* ]] && assign "$line"; done <"$file"
    done < <(drop_ins)
    ;;
  set-property)
    shift
    [[ $1 == --runtime ]] || { echo "not at runtime" >>"$FAKE/wrong"; exit 1; }
    [[ $2 == "$slice" ]] || { echo "set-property on $2" >>"$FAKE/wrong"; exit 1; }
    shift 2
    rm -f "$FAKE/stuck"
    mkdir -p "$FAKE/run/systemd/user.control/$slice.d"
    for property in "$@"; do
      printf '[Slice]\n%s\n' "$property" >"$FAKE/run/systemd/user.control/$slice.d/50-${property%%=*}.conf"
      assign "$property"
    done
    ;;
  list-units)
    # A run's own slice (see make_run_slice in run.sh), which isn't someone else's.
    echo "app-ultrakanban-run0123456789abcdef0123456789abcdef.slice loaded active active ultrakanban run on ticket x"
    [[ -e $FAKE/heavy ]] && echo "app-ultrakanban-heavy.slice loaded active active Slice /app/ultrakanban/heavy"
    ;;
  show)
    shift
    unit= names=() value=
    while (($#)); do
      case $1 in -p) names+=("$2"); shift ;; --value) value=1 ;; *) unit=$1 ;; esac
      shift
    done
    for name in "${names[@]}"; do
      case $name in
        ControlGroup)
          found=/manager${unit:+/$unit}
          [[ $unit == app-ultrakanban-* ]] && found=/manager/$slice/$unit
          ;;
        DropInPaths) found=$(drop_ins | paste -sd' ') ;;
        NeedDaemonReload) found=no ;;
        *) found=$(sed -n "s/^$name=//p" "$FAKE/units/$unit") ;;
      esac
      if [[ -n $value ]]; then echo "$found"; else echo "$name=$found"; fi
    done
    ;;
esac
exit 0
STUB
# The platform, which the test changes.
printf '#!/bin/sh\n[ "$1" != -r ] || { cat "$FAKE/release"; exit; }\ncat "$FAKE/uname"\n' >"$tmp/bin/uname"
echo Linux >"$tmp/uname"
echo 6.8.0-generic >"$tmp/release"
chmod +x "$tmp/bin/systemctl" "$tmp/bin/uname"
PATH=$tmp/bin:$PATH
# shellcheck source=guardrails.sh
. "$here/guardrails.sh"

check() {
  if [[ $2 == "$3" ]]; then echo "ok: $1"; else
    echo "FAIL: $1: got"$'\n'"$2"$'\n'"wanted"$'\n'"$3"
    fails=$((fails + 1))
  fi
}
in_force() { guardrails_limits "$slice" | jq -c '[.[]]'; }
GB=$((1024 ** 3))
limits() { jq -nc --argjson memory "$1" --argjson cores "$2" \
  '{memoryMaxBytes: $memory, swapMaxBytes: 2147483648, cpuCores: $cores, tasksMax: 8192, perRun: null}'; }
defaults=$(limits $((20 * GB)) 10)

check "memory and swap from /proc/meminfo" \
  "$(printf 'MemTotal:       32487508 kB\nMemFree:  1 kB\nSwapTotal:      1000 kB\n' | guardrails_meminfo)" "33267208192 1024000"
check "a machine without swap" "$(printf 'MemTotal: 2 kB\nSwapTotal: 0 kB\n' | guardrails_meminfo)" "2048 0"
check "size and free space from df" "$(printf '%s\n' 'Filesystem 1024-blocks Used Available Capacity Mounted on' \
  '/dev/nvme0n1p2 495911220 480000000 7429052 99% /home' | guardrails_df)" "507813089280 7607349248"
check "the machine as the board takes it" "$(guardrails_host "$tmp/not/there/yet" | jq -c \
  '[.platform, .kind, (.memoryBytes > 0), (.cpuCores > 0), (.diskBytes > .diskFreeBytes)]')" '["linux","systemd",true,true,true]'

check "the drop-in's limits" "$(guardrails_drop_in "$defaults" | grep -v '^#')" "[Slice]
MemoryMax=21474836480
MemoryHigh=infinity
MemorySwapMax=2147483648
CPUQuota=1000%
TasksMax=8192"
check "half cores are a quota in percent" "$(guardrails_drop_in "$(limits $GB 1.5)" | grep CPUQuota)" "CPUQuota=150%"

for span in 1.500000s=1.5 500ms=0.5 '1min 20s=80' 1h=3600 infinity=null; do
  printf 'CPUQuotaPerSecUSec=%s\nMemoryMax=infinity\nTasksMax=[not set]\n' "${span%=*}" >"$tmp/units/other.slice"
  check "a slice that isn't running, with ${span%=*} of CPU a second" \
    "$(guardrails_limits other.slice | jq -c '[.[]]')" "[null,null,null,${span#*=},null]"
done

now='{"memoryMaxBytes":21474836480,"memoryHighBytes":null,"swapMaxBytes":null,"cpuCores":8,"tasksMax":8192}'
check "what differs from what is in force, but for the rounding" \
  "$(guardrails_differing "$defaults" "$now" "memory swap cpu pids")" "MemorySwapMax=2147483648
CPUQuota=1000%"
check "a limit without its controller doesn't count" "$(guardrails_differing "$defaults" "$now" "memory pids")" ""
check "a MemoryHigh in force is switched off" \
  "$(guardrails_differing "$defaults" "${now/\"memoryHighBytes\":null/\"memoryHighBytes\":19327352832}" "memory pids")" \
  "MemoryHigh=infinity"

# What the owner's machine had: limits from set-property, and one from edit.
printf '[Slice]\nMemoryMax=30064771072\n' >"$control/50-MemoryMax.conf"
printf '[Slice]\nMemoryHigh=27917287424\n' >"$control/50-MemoryHigh.conf"
printf '[Slice]\n# TasksMax=1\nMemoryMax=32212254720\n' >"$XDG_CONFIG_HOME/systemd/user/$slice.d/override.conf"
printf '[Slice]\nCPUWeight=50\n# TasksMax=1\n' >"$XDG_CONFIG_HOME/systemd/user/$slice.d/weight.conf"
printf 'MemorySwapMax=2147483648\nCPUQuotaPerSecUSec=infinity\nTasksMax=8192\n' >"$tmp/units/$slice"
echo "max 100000" >"$tmp/cgroups/manager/$slice/cpu.max"
echo 2147483648 >"$tmp/cgroups/manager/$slice/memory.swap.max"
echo 8192 >"$tmp/cgroups/manager/$slice/pids.max"
systemctl --user daemon-reload
theirs() { find "$control" "$XDG_CONFIG_HOME/systemd/user/$slice.d" "$XDG_CONFIG_HOME/systemd/user.control/$heavy.d" \
  -name '*.conf' ! -name 'zz-ultra*' -exec sha256sum {} + | sort; }

# A slice of the owner's inside the agents' one.
mkdir -p "$XDG_CONFIG_HOME/systemd/user.control/$heavy.d" "$tmp/cgroups/manager/$slice/$heavy"
printf '[Slice]\nMemoryMax=25769803776\n' >"$XDG_CONFIG_HOME/systemd/user.control/$heavy.d/50-MemoryMax.conf"
printf 'MemoryMax=25769803776\nMemoryHigh=infinity\nMemorySwapMax=0\nCPUQuotaPerSecUSec=infinity\nTasksMax=infinity\n' \
  >"$tmp/units/$heavy"
(cd "$tmp/cgroups/manager/$slice/$heavy" && echo 25769803776 >memory.max && echo max >memory.high &&
  echo 0 >memory.swap.max && echo max >pids.max && echo 4096 >memory.current &&
  printf 'populated 1\nfrozen 0\n' >cgroup.events)
before=$(theirs)

check "before, the old overrides are in force" "$(in_force)" "[32212254720,27917287424,2147483648,null,8192]"
check "the first apply says what it changed" "$(guardrails_apply "$defaults")" "limits for all agent runs together, \
from the board: memory 30 GiB -> 20 GiB, memory before slowing down 26 GiB -> no limit, cores no limit -> 10"
check "the board's limits win over both overrides" "$(in_force)" "[21474836480,null,2147483648,10,8192]"
check "without setting them at runtime" "$(grep -c set-property "$tmp/calls")" 0
check "the overrides are listed" "$(guardrails_overrides)" "$control/50-MemoryHigh.conf
$control/50-MemoryMax.conf
$XDG_CONFIG_HOME/systemd/user/$slice.d/override.conf"
: >"$tmp/calls"
check "applying the same again says nothing" "$(guardrails_apply "$defaults")" ""
check "and reloads nothing" "$(grep -c 'daemon-reload\|set-property' "$tmp/calls")" 0

: >"$tmp/stuck"
check "a reload that didn't reach the cgroup is made up for at runtime" "$(guardrails_apply "$(limits $((10 * GB)) 10)" |
  head -1)" "something else sets limits of $slice; setting the board's at runtime: MemoryMax=10737418240"
check "and then in force" "$(in_force)" "[10737418240,null,2147483648,10,8192]"
check "what it set at runtime isn't an override" "$(guardrails_overrides | grep -c "$XDG_RUNTIME_DIR")" 0
guardrails_apply "$defaults" >/dev/null
check "it goes with the next change" "$(in_force) $(find "$XDG_RUNTIME_DIR" -name '*.conf' | wc -l)" \
  "[21474836480,null,2147483648,10,8192] 0"

printf '[Slice]\nTasksMax=99999\n' >"$XDG_CONFIG_HOME/systemd/user/$slice.d/zzz.conf"
systemctl --user daemon-reload
check "a drop-in sorted after the board's wins at first" "$(in_force)" "[21474836480,null,2147483648,10,99999]"
guardrails_apply "$defaults" >/dev/null
check "until the board's limit is set at runtime" "$(in_force)" "[21474836480,null,2147483648,10,8192]"
check "and it is listed" "$(guardrails_overrides | tail -1)" "$XDG_CONFIG_HOME/systemd/user/$slice.d/zzz.conf"
mkdir -p "$GUARDRAILS_RUNTIME_DIR"
printf '[Slice]\nCPUQuota=50%%\n' >"$GUARDRAILS_RUNTIME_DIR/50-CPUQuota.conf"
check "someone else's runtime limit is an override" "$(guardrails_overrides | grep -c CPUQuota)" 1
rm "$XDG_CONFIG_HOME/systemd/user/$slice.d/zzz.conf"

runs=$tmp/cgroups/manager/$slice/app-ultrakanban-run0123456789abcdef0123456789abcdef.slice
mkdir -p "$runs"
echo "populated 1" >"$runs/cgroup.events"
check "no slice of someone else's is active, only a run's" "$(guardrails_unmanaged)" "[]"
: >"$tmp/heavy"
check "an active one is reported with its limits" "$(guardrails_in_effect | jq -c .unmanaged)" '[{"unit":"app-ultrakanban-heavy.slice",'\
'"memoryMaxBytes":25769803776,"memoryHighBytes":null,"swapMaxBytes":0,"cpuCores":null,"tasksMax":null,"memoryBytes":4096}]'
guardrails_apply "$(limits $((12 * GB)) 4)" >/dev/null
check "an apply changes none of the person's files" "$(theirs)" "$before"
check "and calls nothing on their slice, or set-property without --runtime" "$(cat "$tmp/wrong" 2>/dev/null)" ""
printf 'populated 0\nfrozen 0\n' >"$tmp/cgroups/manager/$slice/$heavy/cgroup.events"
check "it is gone once nothing runs in it, though systemd keeps it active" "$(guardrails_unmanaged)" "[]"
rm "$tmp/heavy"
check "and once inactive" "$(guardrails_unmanaged)" "[]"

(
  cd "$tmp/cgroups/manager/$slice" || exit
  echo 1000 >memory.current; echo 10 >memory.swap.current; echo 7 >pids.current; echo "usage_usec 1000000" >cpu.stat
)
check "no usage without a loop" "$(guardrails_usage && echo usage)" ""
mkdir "$tmp/cgroups/manager/$slice/"{ultrakanban-agent@a.service,ultrakanban-run-1.scope}
mkdir "$runs/ultrakanban-run-2.scope"
guardrails_usage
check "the first look has no CPU to compare with" "$guardrails_used" ""
sleep 0.5
echo "usage_usec 2000000" >"$tmp/cgroups/manager/$slice/cpu.stat"
guardrails_usage
check "what the runs use" "$(jq -c '[.memoryBytes, .swapBytes, .tasks, .runs, (.cpuCores > 0.5 and .cpuCores <= 2)]' \
  <<<"$guardrails_used")" "[1000,10,7,2,true]"

supported() { guardrails_supported && echo yes || echo "$guardrails_reason"; }
levels() { guardrails_enforcement | jq -c 'map_values(.level)'; }
check "supported with all controllers" "$(supported)" yes
check "every limit is enforced" "$(levels)" \
  '{"memoryMaxBytes":"enforced","cpuCores":"enforced","tasksMax":"enforced","swapMaxBytes":"enforced"}'
echo "memory pids" >"$tmp/cgroups/manager/cgroup.controllers"
rm "$tmp/cgroups/manager/memory.swap.max"
check "supported without cpu and swap" "$(supported)" yes
check "with a reason for each" "$(guardrails_enforcement | jq -r '[.cpuCores, .swapMaxBytes][] | "\(.level): \(.reason)"')" \
  "none: the cpu controller isn't delegated to user services
none: the kernel doesn't count swap by cgroup"
echo "cpu memory" >"$tmp/cgroups/manager/cgroup.controllers"
check "not supported without pids" "$(supported)" "The pids controller isn't delegated to user services"
echo >"$tmp/cgroups/manager/cgroup.controllers"
check "not supported without any" "$(supported)" "The memory and pids controllers aren't delegated to user services"
check "without systemd" "$(NO_SYSTEMD=1 supported)" "Currently not supported without systemd user services"

# The agents container, which sees its own cgroup as the root.
(
  export NO_SYSTEMD=1 ULTRAKANBAN_AGENTS_CONTAINER=1 GUARDRAILS_CGROUPS=$tmp/container
  mkdir "$GUARDRAILS_CGROUPS" && cd "$GUARDRAILS_CGROUPS" || exit 1
  fails=0
  check "in the agents container, without cgroup v2" "$(supported)" "Currently not supported in a container without cgroup v2"
  echo $((8 * GB)) >memory.max; echo max >memory.high; echo 0 >memory.swap.max; echo "350000 100000" >cpu.max; echo 512 >pids.max
  check "in the agents container" "$(supported)" yes
  check "it says so" "$(guardrails_host "$tmp" | jq -c '[.platform, .kind]')" '["linux","container"]'
  check "its limits in effect" "$(guardrails_in_effect)" '{"inEffect":{"memoryMaxBytes":8589934592,"memoryHighBytes":null,'\
'"swapMaxBytes":0,"cpuCores":3.5,"tasksMax":512},"overrides":[],"unmanaged":[]}'
  wanted=$(jq -nc --argjson memory $((8 * GB + 100)) '{memoryMaxBytes: $memory, swapMaxBytes: 0, cpuCores: 3.5, tasksMax: 512}')
  enforced() { guardrails_enforcement "$1" "$(guardrails_limits)"; }
  check "enforced once the updater applied the board's" "$(enforced "$wanted" | jq -c 'map_values(.level)')" \
    '{"memoryMaxBytes":"enforced","swapMaxBytes":"enforced","cpuCores":"enforced","tasksMax":"enforced","perRun":"none",'\
'"minFreeDiskBytes":"enforced","maxParallelRuns":"enforced"}'
  check "but not limits for each run" "$(enforced "$wanted" | jq -r .perRun.reason)" "all runs share one container"
  check "nor one that differs" "$(enforced "$(jq -c '.memoryMaxBytes += 1048576' <<<"$wanted")" | jq -c '[.memoryMaxBytes, .tasksMax.level]')" \
    '[{"level":"none","reason":"the updater isn'\''t running: start it with --profile updater, or set the limits in docker-compose.yml"},"enforced"]'
  echo max >cpu.max
  check "nor without any" "$(enforced "$wanted" | jq -r .cpuCores.level)" none
  rm memory.swap.max
  check "nor swap the kernel doesn't count" "$(enforced "$wanted" | jq -r .swapMaxBytes.reason)" "the kernel doesn't count swap by cgroup"
  calls=$(cat "$tmp/calls")
  guardrails_apply "$wanted"
  check "nothing is applied from inside" "$(cat "$tmp/calls")" "$calls"

  echo 1000 >memory.current; echo 0 >memory.swap.current; echo 7 >pids.current; echo "usage_usec 1000000" >cpu.stat
  guardrails_runs() { echo 2; }
  guardrails_usage; sleep 0.5; echo "usage_usec 1500000" >cpu.stat; guardrails_usage
  check "what it uses" "$(jq -c '[.memoryBytes, .tasks, .runs, (.cpuCores > 0)]' <<<"$guardrails_used")" "[1000,7,2,true]"

  desktop() { echo "$1" >"$tmp/release"; echo "$(supported), $(guardrails_host "$tmp" | jq -c '[.platform, .kind]')"; }
  check "on Docker Desktop" "$(desktop 6.10.14-linuxkit)" 'Currently not supported on Docker Desktop, ["darwin","container"]'
  check "on Docker Desktop with WSL 2" "$(desktop 5.15.167.4-microsoft-standard-WSL2)" \
    'Currently not supported on Docker Desktop, ["windows","container"]'
  exit "$fails"
) || fails=$((fails + 1))
echo 5.15.167.4-microsoft-standard-WSL2 >"$tmp/release"
check "in WSL itself, with systemd, it is Linux" "$(guardrails_platform)" linux
echo Darwin >"$tmp/uname"
check "on macOS" "$(supported)" "Currently not supported on macOS"
check "which is what the machine says" "$(guardrails_host "$tmp" | jq -c '[.platform, .kind]')" '["darwin","none"]'
echo MINGW64_NT-10.0 >"$tmp/uname"
check "on Windows" "$(supported)" "Currently not supported on Windows"
exit $((fails > 0))
