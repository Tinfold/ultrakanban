# shellcheck shell=bash
# The hardware limits for agent runs ("guardrails", see GET /api/system/guardrails): what this machine has, whether it
# can hold the runs to limits, the combined limits of all runs and what they use. Sourced by agent-supervisor.sh, which
# reports the machine to the board and applies what the board says, and by agent-loop.sh.
#
# What depends on the platform is behind guardrails_supported, guardrails_host, guardrails_apply, guardrails_in_effect
# and guardrails_usage. Two are implemented, both on Linux: systemd user services, where the limits are those of the slice
# all loops and runs are in, and the agents container (docker-compose.yml), where they are the container's own, which only
# the updater container can change (deploy/updater.sh). Anywhere else, Docker Desktop included, guardrails_supported fails,
# and nothing but guardrails_host may be called.
#
# The loop's part is at the end: the limits of a single run, the cap on parallel runs over all boards and the least free
# disk space, and what happens when a run hits a limit. It goes by the board's settings (read_guardrails in board.sh), which are empty where limits aren't
# supported; then all of it lets every run start as if it weren't there.

GUARDRAILS_SLICE=${GUARDRAILS_SLICE:-app-ultrakanban.slice}
GUARDRAILS_CGROUPS=${GUARDRAILS_CGROUPS:-/sys/fs/cgroup}
# The board's limits, as a drop-in of the slice, so that they hold from the start after a reboot, before the supervisor
# is up. systemd merges the drop-ins of all its directories sorted by file name and the last one wins: this one comes
# after what `systemctl --user set-property` (50-MemoryMax.conf) and `edit` (override.conf) write.
GUARDRAILS_DROP_IN=${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user/$GUARDRAILS_SLICE.d/zz-ultrakanban-guardrails.conf
# Where `set-property --runtime` writes, and the checksums of the files guardrails_apply had it write there.
GUARDRAILS_RUNTIME=${XDG_RUNTIME_DIR:-/run/user/$UID}
GUARDRAILS_RUNTIME_DIR=$GUARDRAILS_RUNTIME/systemd/user.control/$GUARDRAILS_SLICE.d
GUARDRAILS_RUNTIME_LIST=$GUARDRAILS_RUNTIME/ultrakanban-guardrails-$GUARDRAILS_SLICE

# The slice's properties for the board's effective limits: with the limit each one is (as guardrails_limits prints it),
# the controller it needs, and how far the kernel's value may be off (it rounds sizes down to whole pages).
# MemoryHigh is explicitly none, as one from elsewhere (an older version's, a set-property) would hold otherwise: over it
# the kernel slows down everything in the slice, and once there is no swap left, so much that a memory hog practically
# never gets to MemoryMax, where it would be killed. Page cache is taken back at MemoryMax too, before anything is killed.
# shellcheck disable=SC2016 # jq's variables
GUARDRAILS_JQ='
  def properties:
    ([.cpuCores * 100 | round, 1] | max) as $percent |
    [{name: "MemoryMax", value: "\(.memoryMaxBytes)", limit: "memoryMaxBytes", wanted: .memoryMaxBytes, needs: "memory", off: 65536},
     {name: "MemoryHigh", value: "infinity", limit: "memoryHighBytes", wanted: null, needs: "memory", off: 65536},
     {name: "MemorySwapMax", value: "\(.swapMaxBytes)", limit: "swapMaxBytes", wanted: .swapMaxBytes, needs: "swap", off: 65536},
     {name: "CPUQuota", value: "\($percent)%", limit: "cpuCores", wanted: ($percent / 100), needs: "cpu", off: 0.01},
     {name: "TasksMax", value: "\(.tasksMax)", limit: "tasksMax", wanted: .tasksMax, needs: "pids", off: 1}];'

# linux, darwin or windows (Git Bash and the like). A container of Docker Desktop's runs in a virtual machine, which the
# kernel's name tells: what that is on is a best guess.
guardrails_platform() {
  if [[ -n ${ULTRAKANBAN_AGENTS_CONTAINER:-} ]]; then
    case $(uname -r) in
      *[Mm]icrosoft* | *WSL2*) echo windows; return ;;
      *linuxkit*) echo darwin; return ;;
    esac
  fi
  case $(uname -s) in
    Darwin) echo darwin ;;
    MINGW* | MSYS* | CYGWIN*) echo windows ;;
    *) echo linux ;;
  esac
}

# What the runs live in here, which is what could limit them: systemd, container or none.
guardrails_kind() {
  if [[ -n ${ULTRAKANBAN_AGENTS_CONTAINER:-} ]]; then
    echo container
  elif [[ $(guardrails_platform) == linux && -z ${NO_SYSTEMD:-} ]] &&
    systemctl --user show-environment >/dev/null 2>&1; then
    echo systemd
  else
    echo none
  fi
}

# Whether this is the agents container, on a machine where it can have limits.
guardrails_contained() { [[ $(guardrails_kind) == container && $(guardrails_platform) == linux ]]; }

# Prints the directory of a user unit's cgroup, or of the user manager's own without a unit. Nothing when it has none
# now: a slice has one only while something runs in it.
guardrails_cgroup() {
  local group
  group=$(systemctl --user show ${1:+"$1"} -p ControlGroup --value 2>/dev/null)
  [[ -n $group && -d $GUARDRAILS_CGROUPS$group ]] && printf '%s\n' "$GUARDRAILS_CGROUPS$group"
}

# Prints the cgroup controllers user services can use here, and "swap" when the kernel counts swap by cgroup. Those of
# the user manager, not of the slice's parent, which only has the ones some unit in it uses so far.
guardrails_controllers() {
  local cgroup controllers=
  cgroup=$(guardrails_cgroup) || return 0
  { read -r controllers; } 2>/dev/null <"$cgroup/cgroup.controllers"
  [[ -e $cgroup/memory.swap.max ]] && controllers+=' swap'
  printf '%s\n' "$controllers"
}

# Whether this machine can hold all runs together to limits: with the memory and pids controllers at least (what else is
# missing, guardrails_enforcement says). Sets guardrails_reason to why not.
guardrails_supported() {
  local controllers controller missing=()
  guardrails_reason=
  case $(guardrails_platform)/$(guardrails_kind) in
    linux/container)
      # Its own cgroup is the root of what it sees, with cgroup v2.
      [[ -r $GUARDRAILS_CGROUPS/memory.max && -r $GUARDRAILS_CGROUPS/pids.max ]] ||
        guardrails_reason='Currently not supported in a container without cgroup v2'
      [[ -z $guardrails_reason ]]
      return
      ;;
    */container) guardrails_reason='Currently not supported on Docker Desktop' ;;
    darwin/*) guardrails_reason='Currently not supported on macOS' ;;
    windows/*) guardrails_reason='Currently not supported on Windows' ;;
    */none) guardrails_reason='Currently not supported without systemd user services' ;;
  esac
  [[ -z $guardrails_reason ]] || return 1
  controllers=$(guardrails_controllers)
  for controller in memory pids; do
    [[ " $controllers " == *" $controller "* ]] || missing+=("$controller")
  done
  ((${#missing[@]})) || return 0
  if ((${#missing[@]} == 1)); then
    guardrails_reason="The ${missing[0]} controller isn't delegated to user services"
  else
    guardrails_reason="The memory and pids controllers aren't delegated to user services"
  fi
  return 1
}

# Prints, by limit, whether the slice holds the runs to it, as the board's `enforcement`. Only of the combined limits.
# In the agents container, given the board's effective limits and those in force, of all limits: whether the updater
# applied them.
guardrails_enforcement() {
  if guardrails_contained; then
    # shellcheck disable=SC2016 # jq's variables
    jq -c --argjson now "$2" --argjson swap "$([[ -e $GUARDRAILS_CGROUPS/memory.swap.max ]] && echo true || echo false)" \
      "$GUARDRAILS_JQ"'
      def none($reason): {level: "none", reason: $reason};
      {level: "enforced", reason: null} as $enforced
      | (properties | map(select(.limit != "memoryHighBytes") | {key: .limit, value:
          (if .limit == "swapMaxBytes" and ($swap | not) then none("the kernel doesn'\''t count swap by cgroup")
           elif $now[.limit] != null and ($now[.limit] - .wanted | fabs) < .off then $enforced
           else none("the updater isn'\''t running: start it with --profile updater, or set the limits in docker-compose.yml")
           end)}) | from_entries)
        + {perRun: none("all runs share one container"), minFreeDiskBytes: $enforced, maxParallelRuns: $enforced}' <<<"$1"
    return
  fi
  jq -nc --arg controllers "$(guardrails_controllers)" '
    ($controllers | split(" ")) as $has
    | def needs($name): if ($has | index([$name])) then {level: "enforced", reason: null}
        else {level: "none", reason: "the \($name) controller isn'\''t delegated to user services"} end;
      {memoryMaxBytes: needs("memory"), cpuCores: needs("cpu"), tasksMax: needs("pids"),
       swapMaxBytes: (if ($has | index(["swap"])) then needs("memory")
         elif ($has | index(["memory"])) then {level: "none", reason: "the kernel doesn'\''t count swap by cgroup"}
         else needs("memory") end)}'
}

# Prints the total memory and swap in bytes from the text of /proc/meminfo on stdin.
guardrails_meminfo() {
  awk '$1 == "MemTotal:" { memory = $2 } $1 == "SwapTotal:" { swap = $2 }
    END { printf "%.0f %.0f\n", memory * 1024, swap * 1024 }'
}

# Prints the size and free space in bytes from the output of `df -Pk <folder>` on stdin.
guardrails_df() { awk 'NR > 1 { size = $2; free = $4 } END { printf "%.0f %.0f\n", size * 1024, free * 1024 }'; }

# Prints this machine as the board's `host`: `guardrails_host <folder on the agents' disk>`.
guardrails_host() {
  local dir=$1 memory swap cores size free
  if [[ -r /proc/meminfo ]]; then
    read -r memory swap < <(guardrails_meminfo </proc/meminfo)
  else
    memory=$(sysctl -n hw.memsize 2>/dev/null)
    # "total = 2048.00M  used = ..."
    swap=$(sysctl -n vm.swapusage 2>/dev/null | LC_ALL=C awk '{ printf "%.0f\n", $3 * 1024 * 1024 }')
  fi
  cores=$(nproc 2>/dev/null || sysctl -n hw.ncpu 2>/dev/null)
  # The folder may not be there yet.
  while [[ ! -d $dir && $dir == */* ]]; do dir=${dir%/*}; done
  read -r size free < <(LC_ALL=C df -Pk "${dir:-/}" 2>/dev/null | guardrails_df)
  jq -nc --arg platform "$(guardrails_platform)" --arg kind "$(guardrails_kind)" --argjson memory "${memory:-0}" \
    --argjson swap "${swap:-0}" --argjson cores "${cores:-1}" --argjson size "${size:-0}" --argjson free "${free:-0}" \
    '{platform: $platform, kind: $kind, memoryBytes: $memory, swapBytes: $swap, cpuCores: $cores, diskBytes: $size,
      diskFreeBytes: $free}'
}

# Prints the limits a slice really has now, whoever set them, null for none: those of its cgroup, and while it has none,
# those systemd will give it. In the agents container, the container's.
guardrails_limits() {
  local shown= cgroup=$GUARDRAILS_CGROUPS file
  if ! guardrails_contained; then
    shown=$(systemctl --user show "$1" -p MemoryMax -p MemoryHigh -p MemorySwapMax -p CPUQuotaPerSecUSec -p TasksMax \
      2>/dev/null) || return 1
    cgroup=$(guardrails_cgroup "$1")
  fi
  {
    printf '%s\n' "$shown"
    if [[ -n $cgroup ]]; then
      echo live=1
      for file in memory.max memory.high memory.swap.max cpu.max pids.max; do
        [[ -r $cgroup/$file ]] && printf '%s=%s\n' "$file" "$(<"$cgroup/$file")"
      done
    fi
  } | jq -Rnc '
    def amount: if . == null or . == "" or . == "infinity" or . == "max" or . == "[not set]" then null else tonumber end;
    # systemd writes the CPU time per second as a time span: 1.500000s, 500ms, 1min 20s.
    def cores: if . == null or . == "" or . == "infinity" then null else
      [scan("([0-9.]+)(h|min|ms|us|s)") | (.[0] | tonumber) * {h: 3600, min: 60, s: 1, ms: 0.001, us: 0.000001}[.[1]]]
      | add end;
    def quota: if . == null or startswith("max") then null else split(" ") | (.[0] | tonumber) / (.[1] | tonumber) end;
    (reduce inputs as $line ({}; ($line | index("=")) as $at
      | if $at then .[$line[:$at]] = $line[$at + 1:] else . end)) as $is
    # The size systemd set rather than the one the kernel rounded down from it.
    | def size($set; $file): ($is[$file] | amount) as $live
        | if $is.live == null then $set
          elif $live != null and $set != null and ($live - $set | fabs) < 65536 then $set else $live end;
      {memoryMaxBytes: size($is.MemoryMax | amount; "memory.max"),
       memoryHighBytes: size($is.MemoryHigh | amount; "memory.high"),
       swapMaxBytes: size($is.MemorySwapMax | amount; "memory.swap.max"),
       cpuCores: (if $is.live == null then $is.CPUQuotaPerSecUSec | cores else $is["cpu.max"] | quota end),
       tasksMax: (if $is.live == null then $is.TasksMax else $is["pids.max"] end | amount)}'
}

# Prints the text of the drop-in for the board's effective limits (JSON).
guardrails_drop_in() {
  jq -er "$GUARDRAILS_JQ"'
    "# The limits for all agent runs together, as set on the ultrakanban board (/api/system/guardrails). Written by its\n"
    + "# agent supervisor, which overwrites changes made here: change them on the board.\n[Slice]\n"
    + (properties | map("\(.name)=\(.value)\n") | add)' <<<"$1"
}

# Prints the properties (as set-property takes them) in which the limits in force differ from the board's effective
# ones, of those this machine can enforce: `guardrails_differing <effective> <in force> <controllers>`.
guardrails_differing() {
  jq -r --argjson now "$2" --arg controllers "$3" "$GUARDRAILS_JQ"'
    ($controllers | split(" ")) as $has | properties[] | .needs as $needs | select($has | index([$needs]))
    | select(if .wanted == null or $now[.limit] == null then $now[.limit] != .wanted
        else ($now[.limit] - .wanted | fabs) >= .off end) | "\(.name)=\(.value)"' <<<"$1"
}

# As guardrails_differing, reading what is in force until nothing differs, for 2 seconds at most: systemd can still be
# at it, and the kernel takes memory back before a lower limit is set.
guardrails_unmet() {
  local try now differing=
  for try in {1..10}; do
    ((try == 1)) || sleep 0.2
    now=$(guardrails_limits "$GUARDRAILS_SLICE") || return 0
    differing=$(guardrails_differing "$1" "$now" "$2")
    [[ -n $differing ]] || return 0
  done
  printf '%s\n' "$differing"
}

# Whether guardrails_apply had this file written (by set-property), and nobody changed it since.
guardrails_wrote() {
  [[ $1 == "$GUARDRAILS_RUNTIME_DIR"/* && -f $1 ]] &&
    grep -qxF -- "$(sha256sum "$1")" "$GUARDRAILS_RUNTIME_LIST" 2>/dev/null
}

# Prints what changed from one guardrails_limits to another, for the log; nothing when nothing did.
guardrails_change() {
  jq -nr --argjson old "$1" --argjson new "$2" '
    def size: if . == null then "no limit" else "\(. / 1073741824 * 100 | round / 100) GiB" end;
    def count: if . == null then "no limit" else "\(.)" end;
    def change($name; $limit; show): if $old[$limit] == $new[$limit] then empty
      else "\($name) \($old[$limit] | show) -> \($new[$limit] | show)" end;
    [change("memory"; "memoryMaxBytes"; size), change("memory before slowing down"; "memoryHighBytes"; size),
     change("swap"; "swapMaxBytes"; size), change("cores"; "cpuCores"; count), change("processes"; "tasksMax"; count)]
    | join(", ")'
}

# Makes the board's effective limits (JSON) the ones in force on the slice, without restarting anything in it. The
# drop-in is written only when it changes. If something else still wins (a drop-in sorted after it, a set-property since),
# the properties that differ are set at runtime too. The person's own drop-ins stay as they are. Nothing to do in the
# agents container: the updater, which has Docker, applies them.
guardrails_apply() {
  local effective=$1 text before after changes differing properties controllers property path tmp reload=
  ! guardrails_contained || return 0
  text=$(guardrails_drop_in "$effective") || { echo "can't read the board's limits for the agents: $effective"; return 1; }
  before=$(guardrails_limits "$GUARDRAILS_SLICE") || { echo "can't read the limits of $GUARDRAILS_SLICE"; return 1; }
  controllers=$(guardrails_controllers)
  if [[ $text != "$(cat "$GUARDRAILS_DROP_IN" 2>/dev/null)" ]]; then
    # Replaced with a rename, so systemd never reads half of it.
    if ! { mkdir -p "${GUARDRAILS_DROP_IN%/*}" && tmp=$(mktemp "${GUARDRAILS_DROP_IN%/*}/.guardrails.XXXXXX") &&
      printf '%s\n' "$text" >"$tmp" && chmod 644 "$tmp" && mv -f "$tmp" "$GUARDRAILS_DROP_IN"; }; then
      echo "can't write $GUARDRAILS_DROP_IN"
      [[ -z ${tmp:-} ]] || rm -f "$tmp"
      return 1
    fi
    # The old limits set at runtime, if they were.
    for path in "$GUARDRAILS_RUNTIME_DIR"/*.conf; do
      if guardrails_wrote "$path"; then rm -f "$path"; fi
    done
    rm -f "$GUARDRAILS_RUNTIME_LIST"
    reload=1
  elif [[ $(systemctl --user show "$GUARDRAILS_SLICE" -p NeedDaemonReload --value 2>/dev/null) == yes ]]; then
    reload=1
  fi
  [[ -z $reload ]] || systemctl --user daemon-reload

  differing=$(guardrails_unmet "$effective" "$controllers")
  if [[ -n $differing ]]; then
    mapfile -t properties <<<"$differing"
    echo "something else sets limits of $GUARDRAILS_SLICE; setting the board's at runtime: ${properties[*]}"
    systemctl --user set-property --runtime "$GUARDRAILS_SLICE" "${properties[@]}"
    for property in "${properties[@]}"; do
      path=$GUARDRAILS_RUNTIME_DIR/50-${property%%=*}.conf
      [[ -f $path ]] && ! guardrails_wrote "$path" && sha256sum "$path" >>"$GUARDRAILS_RUNTIME_LIST"
    done
    differing=$(guardrails_unmet "$effective" "$controllers")
    [[ -z $differing ]] || echo "$GUARDRAILS_SLICE still doesn't have the board's ${differing//$'\n'/ }"
  fi
  after=$(guardrails_limits "$GUARDRAILS_SLICE") || return 1
  changes=$(guardrails_change "$before" "$after")
  [[ -z $changes ]] || echo "limits for all agent runs together, from the board: $changes"
}

# Prints the slice's other drop-ins that set one of the limits, one per line.
guardrails_overrides() {
  local paths path
  read -ra paths < <(systemctl --user show "$GUARDRAILS_SLICE" -p DropInPaths --value 2>/dev/null)
  for path in ${paths[@]+"${paths[@]}"}; do
    [[ $path -ef $GUARDRAILS_DROP_IN ]] && continue
    grep -qE '^[[:space:]]*(MemoryMax|MemoryHigh|MemorySwapMax|CPUQuota|TasksMax)[[:space:]]*=' "$path" 2>/dev/null ||
      continue
    guardrails_wrote "$path" || printf '%s\n' "$path"
  done
}

# Prints the active slices inside the agents' slice, with their limits and memory, as the board's `unmanaged`. Those are
# someone else's, all but the ones the loops make for their runs (make_run_slice in run.sh), and are only ever read: never
# set, reverted or stopped. systemd keeps a slice active after the last thing in it ended, so one without processes
# doesn't count.
guardrails_unmanaged() {
  local unit limits cgroup memory
  while read -r unit _; do
    [[ $unit == "${GUARDRAILS_SLICE%.slice}"-*.slice && ! $unit =~ -run[0-9a-f]{32}(-|\.slice$) ]] || continue
    cgroup=$(guardrails_cgroup "$unit") && grep -qx 'populated 1' "$cgroup/cgroup.events" 2>/dev/null || continue
    limits=$(guardrails_limits "$unit") || continue
    memory=0
    { read -r memory; } 2>/dev/null <"$cgroup/memory.current"
    jq -c --arg unit "$unit" --argjson memory "${memory:-0}" '{unit: $unit} + . + {memoryBytes: $memory}' <<<"$limits"
  done < <(systemctl --user list-units --type=slice --state=active --plain --no-legend \
    "${GUARDRAILS_SLICE%.slice}-*.slice" 2>/dev/null) | jq -sc .
}

# Prints the limits in force, the other files that set them and the slices of others, as the board's fields.
guardrails_in_effect() {
  local limits
  if guardrails_contained; then
    guardrails_limits | jq -c '{inEffect: ., overrides: [], unmanaged: []}'
    return
  fi
  limits=$(guardrails_limits "$GUARDRAILS_SLICE") || limits=null
  guardrails_overrides | jq -Rnc --argjson limits "$limits" --argjson unmanaged "$(guardrails_unmanaged)" \
    '{inEffect: $limits, overrides: [inputs], unmanaged: $unmanaged}'
}

# Prints how many runs go on in the agents container, by the markers in their processes' environment.
guardrails_runs() {
  grep -ahzo '^ULTRAKANBAN_RUN=.*' /proc/[0-9]*/environ 2>/dev/null | sort -zu | tr -cd '\0' | wc -c
}

# Sets guardrails_used to what all runs use now, as the board's `usage`. Fails when no loop is running, but in the agents
# container, where it is what the whole container uses. The CPU is the
# average since the last call, so the first one leaves guardrails_used empty; not to be called in a subshell.
guardrails_cpu= guardrails_cpu_at=
guardrails_usage() {
  local cgroup loops scopes runs memory=0 swap=0 tasks=0 cpu='' at last=$guardrails_cpu last_at=$guardrails_cpu_at
  guardrails_used= guardrails_cpu=
  if guardrails_contained; then
    cgroup=$GUARDRAILS_CGROUPS runs=$(guardrails_runs)
  else
    cgroup=$(guardrails_cgroup "$GUARDRAILS_SLICE") || return 1
    loops=$(compgen -G "$cgroup/ultrakanban-agent@*.service") || return 1
    [[ -n $loops ]] || return 1
    # A run's scope is in the run's own slice, if it could be made.
    scopes=$(compgen -G "$cgroup/ultrakanban-run-*.scope"; compgen -G "$cgroup/*-run*.slice/ultrakanban-run-*.scope")
    runs=$(grep -c . <<<"$scopes")
  fi
  { read -r memory <"$cgroup/memory.current"; read -r swap <"$cgroup/memory.swap.current"
    read -r tasks <"$cgroup/pids.current"; read -r _ cpu <"$cgroup/cpu.stat"; } 2>/dev/null
  at=${EPOCHREALTIME//[!0-9]/}
  guardrails_cpu=$cpu guardrails_cpu_at=$at
  # The count starts again when the slice does.
  [[ -n $cpu && -n $last ]] && ((cpu >= last && at > last_at)) || return 0
  guardrails_used=$(jq -nc --argjson memory "${memory:-0}" --argjson swap "${swap:-0}" --argjson tasks "${tasks:-0}" \
    --argjson cpu "$((cpu - last))" --argjson time "$((at - last_at))" --argjson runs "$runs" \
    '{memoryBytes: $memory, swapBytes: $swap, cpuCores: ($cpu / $time * 100 | round / 100), tasks: $tasks,
      runs: $runs}')
}

# The loop's part (see agent-loop.sh). Everything below goes by guardrails: the board's effective limits, or empty.

# Where the loops of every board keep the locks of the run slots (see take_slot).
RUN_SLOTS_DIR=${RUN_SLOTS_DIR:-${ULTRAKANBAN_AGENT_HOME:-${XDG_DATA_HOME:-$HOME/.local/share}/ultrakanban-agent}/run-slots}
# The slot this loop holds (a file descriptor), if any, and whether it waits for one, which the log says once.
slot_fd= slot_wanted=
slots_failed=

# Takes one of the first maxParallelRuns slots for this loop's next run, unless it holds one already: a lock like the
# ticket locks, so the slot of a loop that dies is free again. Fails when all are taken. Loops hold a slot for a moment
# while they look for work too, so the first time it tries for 2 seconds.
take_slot() {
  local max n tries=5
  [[ -z $slot_fd ]] || return 0
  max=$(jq -r '.maxParallelRuns // empty' <<<"$guardrails")
  [[ -n $max ]] || { slot_wanted=; return 0; }
  if ! mkdir -p "$RUN_SLOTS_DIR" 2>/dev/null || [[ ! -w $RUN_SLOTS_DIR ]]; then
    [[ -n $slots_failed ]] || log "can't write to $RUN_SLOTS_DIR: not limiting how many runs go at once"
    slots_failed=1
    return 0
  fi
  [[ -z $slot_wanted ]] || tries=1
  while :; do
    for ((n = 1; n <= max; n++)); do
      exec {slot_fd}>"$RUN_SLOTS_DIR/$n.lock" && flock -n "$slot_fd" && { slot_wanted=; return 0; }
      close_slot
    done
    ((--tries)) || break
    sleep 0.5
  done
  [[ -n $slot_wanted ]] || log "not starting a run: $max run(s) are going on all boards together, the most the board's \
hardware limits allow; waiting for one to end"
  slot_wanted=1
  return 1
}

# Closes the slot in a process of its own (a run, its watcher), which mustn't keep it taken; the loop still holds it.
close_slot() {
  if [[ -n $slot_fd ]]; then exec {slot_fd}>&-; fi
  slot_fd=
}

# Gives the loop's slot back once its run and the cleanup after it are over, also when something it started (such as
# git's background maintenance) still has it open. Fails when it held none.
release_slot() {
  [[ -n $slot_fd ]] || return 1
  flock -u "$slot_fd"
  close_slot
}

# Runs in containers (use_docker in run.sh). A container of Docker's is a child of its daemon, outside the agents' slice,
# so each gets limits of its own: those of a single run where they are set, else its share of the combined ones, so that
# maxParallelRuns containers never add up to more. Rootless podman's containers can go in the agents' slice as well.

# Sets what is known of $DOCKER here: docker_podman and docker_rootless if it is podman, and rootless; docker_slice if its
# containers can go in the agents' slice; docker_root, where it keeps images and containers; and docker_has, what it can
# limit (memory, swap, cpu, pids, shares and io, each between spaces).
docker_podman= docker_rootless= docker_slice= docker_root= docker_has=
docker_host() {
  local memory swap cpu pids shares rootless manager controllers name
  docker_podman= docker_rootless= docker_slice= docker_root= docker_has=' '
  if "$DOCKER" --version 2>/dev/null | grep -qi podman; then
    docker_podman=1
    IFS='|' read -r rootless manager controllers docker_root < <("$DOCKER" info --format \
      '{{.Host.Security.Rootless}}|{{.Host.CgroupManager}}|{{.Host.CgroupControllers}}|{{.Store.GraphRoot}}' 2>/dev/null)
    [[ $rootless != true ]] || docker_rootless=1
    [[ $rootless != true || $manager != systemd ]] || docker_slice=1
    # As "[cpu io memory pids]".
    controllers=${controllers#[} && controllers=" ${controllers%]} "
    for name in memory cpu pids io; do [[ $controllers != *" $name "* ]] || docker_has+="$name "; done
    [[ $docker_has != *' cpu '* ]] || docker_has+='shares '
    [[ $docker_has != *' memory '* || " $(guardrails_controllers) " != *' swap '* ]] || docker_has+='swap '
  else
    IFS='|' read -r memory swap cpu pids shares docker_root < <("$DOCKER" info --format \
      '{{.MemoryLimit}}|{{.SwapLimit}}|{{.CPUCfsQuota}}|{{.PidsLimit}}|{{.CPUShares}}|{{.DockerRootDir}}' 2>/dev/null)
    for name in memory swap cpu pids shares; do [[ ${!name} != true ]] || docker_has+="$name "; done
    # It doesn't say, and warns at each run where it can't.
    ! grep -qw io "$GUARDRAILS_CGROUPS/cgroup.controllers" 2>/dev/null || docker_has+='io '
  fi
}

# The limits of a run's container, given the board's.
# shellcheck disable=SC2016 # jq's variables
CONTAINER_JQ='
  def container: . as $all | (.perRun // {}) as $own | ([.maxParallelRuns // 1, 1] | max) as $runs
    | def limit($name): $own[$name] // ($all[$name] / $runs);
      {memoryMaxBytes: (limit("memoryMaxBytes") | floor), swapMaxBytes: (limit("swapMaxBytes") | floor),
       cpuCores: (([limit("cpuCores") * 100 + 0.000001 | floor, 1] | max) / 100),
       tasksMax: ([limit("tasksMax") | floor, 1] | max)};'

# Whether DOCKER_ARGS sets the given option of docker run, or one that ours would clash with.
docker_args_set() {
  local options=--$1
  case $1 in
    memory) options='--memory|-m' ;;
    # Docker refuses a total below the memory.
    memory-swap) options='--memory-swap|--memory|-m' ;;
    cpus) options='--cpus|--cpu-quota|--cpu-period' ;;
    cpu-shares) options='--cpu-shares|-c' ;;
  esac
  [[ " ${DOCKER_ARGS:-} " =~ [[:space:]]($options)[=[:space:]0-9] ]]
}

# Sets docker_limits to the arguments of docker run that hold the next run's container to its limits (after docker_host),
# without those DOCKER_ARGS sets: a person's own go first. None where limits aren't supported.
docker_limits=()
docker_limit_args() {
  local name value
  docker_limits=()
  [[ -n $guardrails ]] || return 0
  [[ -z $docker_slice ]] || docker_args_set cgroup-parent || docker_limits+=(--cgroup-parent "$GUARDRAILS_SLICE")
  # The weights are a fifth of what a container has by default, as in app-ultrakanban.slice.
  while read -r name value; do
    docker_args_set "$name" || docker_limits+=("--$name" "$value")
  done < <(jq -r --arg has "$docker_has" "$CONTAINER_JQ"'
    ($has | split(" ")) as $has | def can($name): $has | index([$name]) != null;
    container
    | (select(can("memory")) | "memory \(.memoryMaxBytes)"),
      (select(can("memory") and can("swap")) | "memory-swap \(.memoryMaxBytes + .swapMaxBytes)"),
      (select(can("cpu")) | "cpus \(.cpuCores)"), (select(can("pids")) | "pids-limit \(.tasksMax)"),
      (select(can("shares")) | "cpu-shares 205"), (select(can("io")) | "blkio-weight 100")' <<<"$guardrails")
}

# Adds options to docker_args, before the image, which comes last.
docker_options() { docker_args=("${docker_args[@]:0:${#docker_args[@]}-1}" "$@" "${docker_args[-1]}"); }

# Prints the directory of the cgroup with the limits of the container of the run on a ticket. Fails when there is none
# here: it doesn't run (yet), or it does in a virtual machine.
container_cgroup() {
  local pid= name= group rest
  read -r pid name < <("$DOCKER" inspect --format '{{.State.Pid}} {{.Id}}' "$(container "$1")" 2>/dev/null)
  [[ $pid =~ ^[1-9][0-9]*$ && -n $name ]] || return 1
  process_cgroup "$pid"
  [[ $group == *"$name"* ]] || return 1
  # Podman can have the processes in a cgroup inside it.
  rest=${group#*"$name"}
  group=${group%"$rest"}${rest%%/*}
  [[ -d $GUARDRAILS_CGROUPS$group ]] && printf '%s\n' "$GUARDRAILS_CGROUPS$group"
}

# Whether Docker says that the kernel killed something for memory in the container of the run on a ticket, which ended.
container_oomed() {
  ((${#docker_args[@]})) &&
    [[ $("$DOCKER" inspect --format '{{.State.OOMKilled}}' "$(container "$1")" 2>/dev/null) == true ]]
}

# Prints the enforcement given (see guardrails_enforcement) as it is with runs in Docker, given the board's limits too
# (JSON, or empty): containers outside the agents' slice don't count against the combined limits.
docker_enforcement() {
  docker_host
  if [[ -n $docker_slice ]]; then printf '%s\n' "$1"; return; fi
  jq -c --argjson own "$(jq -c '.perRun // {}' <<<"${2:-null}")" '
    with_entries(.key as $name | if .value.level == "enforced" then .value = {level: "partial", reason:
      (if $own[$name] then "Docker runs: each is held to the per-run limit, but not all together to the combined one"
       else "Docker runs: the combined limit is split evenly between runs" end)} else . end)' <<<"$1"
}

# Docker's data folder, whose disk needs free space too, while runs go in containers.
docker_disk= docker_used=
# Sets docker_disk when the board has its runs in containers, or this loop had one for a ticket that asks for it
# (docker_used, see use_docker).
find_docker_disk() {
  docker_disk=
  [[ -n $docker_used ]] || board | jq -e '.board.agentDocker == true' >/dev/null 2>&1 || return 0
  docker_host
  docker_disk=$docker_root
}

# Prints the free space in bytes on the disk of the given folders, the lowest one if they are on several. Without any,
# those of STATE_DIR, the checkout and docker_disk.
disk_free() {
  (($#)) || set -- "$STATE_DIR" . ${docker_disk:+"$docker_disk"}
  LC_ALL=C df -Pk "$@" 2>/dev/null |
    awk 'NR > 1 && (least == "" || $4 < least) { least = $4 } END { if (least != "") printf "%.0f\n", least * 1024 }'
}

# Whether the disk of STATE_DIR and the checkout (and Docker's, see docker_disk) has the least free space for a run to start. If not, says so in the log
# (once) and on the board, where it shows as why the agent takes no ticket until it has. The file disk-low notes, for the
# loops sharing STATE_DIR, that the board was told.
disk_low=
disk_ready() {
  local min free= docker_free message response told=$STATE_DIR/disk-low where="the agents' disk"
  min=$(jq -r '.minFreeDiskBytes // 0' <<<"${guardrails:-null}")
  if ((min > 0)); then
    find_docker_disk
    free=$(disk_free "$STATE_DIR" .)
    if [[ -n $docker_disk ]] && docker_free=$(disk_free "$docker_disk") && [[ -n $docker_free ]] &&
      ((docker_free < ${free:-docker_free + 1})); then
      free=$docker_free where="Docker's disk ($docker_disk)"
    fi
  fi
  if ((min > 0)) && [[ -n $free ]] && ((free < min)); then
    # Without the space left, so that it stays the same failure on the board while that changes.
    message="less than $(guardrails_size "$min") is free on $where, the minimum for starting a run"
    [[ $disk_low == "$message" ]] || log "not starting runs: $message ($(guardrails_size "$free") free)"
    disk_low=$message
    : >"$told"
    post "/boards/$BOARD/claim-error" "$(jq -nc --arg message "$message" '{message: $message}')" "$LOOP_ACTOR" PUT >/dev/null
    return 1
  fi
  [[ -z $disk_low ]] || log "the agents' disk has enough free space again: starting runs"
  disk_low=
  if [[ -e $told ]]; then
    response=$(post "/boards/$BOARD/claim-error" '{"message":null}' "$LOOP_ACTOR" PUT)
    [[ ${response##*$'\n'} != 200 ]] || rm -f "$told"
  fi
  return 0
}

# Prints a size in bytes for people, as limitLabel in shared/guardrails.ts does.
guardrails_size() {
  jq -nr --argjson bytes "$1" '1073741824 as $gb | if $bytes < $gb then "\($bytes / 1048576 | round) MB"
    else "\($bytes / $gb * 10 | round / 10) GB" end'
}

# Whether a run may start now, by the board's settings read again. The loop then holds a slot until release_slot.
may_start() {
  read_guardrails
  disk_ready && take_slot
}

# Sets limit_args to the properties of the next run's scope that hold it to the limits of a single run, if any are set.
run_limit_args() {
  limit_args=()
  [[ -n $guardrails ]] || return 0
  mapfile -t limit_args < <(jq -r "$GUARDRAILS_JQ"'
    (.perRun // {} | with_entries(select(.value != null))) as $own
    | . + $own | properties[] | .limit as $limit | select($own | has($limit)) | "-p", "\(.name)=\(.value)"' <<<"$guardrails")
}

# Sets limits to the limits the next run is under, for its environment and prompt, as {memory, cpus, tasks}, each
# {value, own}: its own one (own) when set, or else the one it shares with all runs. Empty when it is under none, as when
# neither the run nor this loop is in the agents' slice or their container. Without those this machine can't enforce. A container has only
# limits of its own (docker_limits).
run_limits() {
  limits=
  [[ -n $guardrails ]] || return 0
  if ((${#docker_args[@]})); then
    limits=$(jq -Rnc '[inputs] | [range(0; length; 2) as $at | {key: .[$at], value: .[$at + 1]}] | from_entries as $set
      | {memory: "--memory", cpus: "--cpus", tasks: "--pids-limit"}
      | with_entries(select($set[.value]) | .value = {value: ($set[.value] | tonumber), own: true}) | select(. != {})' \
      < <(((${#docker_limits[@]})) && printf '%s\n' "${docker_limits[@]}"))
    return 0
  fi
  ((${#scope_base[@]})) || guardrails_contained || grep -qF "/$GUARDRAILS_SLICE/" /proc/self/cgroup 2>/dev/null || return 0
  limits=$(jq -c --argjson scoped "$((${#scope_base[@]} > 0))" '
    . as $all | (if $scoped == 1 then .perRun // {} else {} end) as $own
    | def limit($name): select($all.enforcement[$name].level != "none")
        | {value: ($own[$name] // $all[$name]), own: ($own[$name] != null)};
      ({memory: limit("memoryMaxBytes")} // {}) + ({cpus: limit("cpuCores")} // {}) + ({tasks: limit("tasksMax")} // {})
    | select(. != {})' <<<"$guardrails")
}

# Exports the run's limits (see run_limits) to it, in bytes and counts. Called in the run's own process.
export_limits() {
  local name value
  unset ULTRAKANBAN_MEMORY_MAX ULTRAKANBAN_CPUS ULTRAKANBAN_TASKS_MAX
  [[ -n $limits ]] || return 0
  while IFS='=' read -r name value; do export "$name=$value"; done < <(jq -r '
    {memory: "ULTRAKANBAN_MEMORY_MAX", cpus: "ULTRAKANBAN_CPUS", tasks: "ULTRAKANBAN_TASKS_MAX"} as $names
    | to_entries[] | "\($names[.key])=\(.value.value)"' <<<"$limits")
}

# Prints what the run's prompt says about its limits (see run_limits); nothing when it is under none.
limits_note() {
  [[ -n $limits ]] || return 0
  jq -r --arg size "$(guardrails_size "$(jq '.memory.value // 0' <<<"$limits")")" '
    def list: if length < 3 then join(" and ") else (.[:-1] | join(", ")) + " and " + .[-1] end;
    [(.memory // empty | {own, text: "\($size) of memory (in bytes in $ULTRAKANBAN_MEMORY_MAX)"}),
     (.cpus // empty | {own, text: "\(.value) CPU core(s) ($ULTRAKANBAN_CPUS)"}),
     (.tasks // empty | {own, text: "\(.value) processes ($ULTRAKANBAN_TASKS_MAX)"})]
    | (map(select(.own) | .text)) as $own | (map(select(.own | not) | .text)) as $shared
    | [if $own != [] then ($own | list) + " for this run alone" else empty end,
       if $shared != [] then ($shared | list) + " shared with all other agent runs" else empty end]
    | "\n\nHardware limits hold for this run and everything it starts: \(join(", and ")). "
      + "They can'\''t be raised from inside the run: work within them (such as with fewer parallel jobs) rather than "
      + "retry what hits one."' \
    <<<"$limits"
}

# Limit hits: while a run goes on, its watcher (watch_run) looks every LIMIT_CHECK_SECONDS whether the kernel killed
# something in it for memory, whether it was refused a process, or whether the disk went below its minimum. Each hit goes
# to the board (POST /tickets/:id/limit-hits), which counts them per ticket and answers whether to stop the run, and to
# the agent, through a hook of claude's (limit-hook.sh). Only for runs under the board's limits, in scopes of their own, in
# containers, or all together in the agents container. There the kernel only counts for the whole container, so what it
# kills or refuses is a hit of every run that goes on at the time, at the limit all share.
LIMIT_CHECK_SECONDS=${LIMIT_CHECK_SECONDS:-3}
# From this many hits on the board says to stop, as in shared/domain.ts.
LIMIT_HITS_BEFORE_STOP=2
LIMIT_HOOK=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/limit-hook.sh
# Where a run's hits are kept, in its scratch directory; empty when it isn't watched for them. In it:
#   seen     the counters as of the last check (see check_limits), which limit-hook.sh reads too
#   pending  the hits the board hasn't recorded yet, one JSON object per line
#   last     the last hit and when, with the board's answer once it has it: {limit, scope, value, process, container, at,
#            hits, stop}
#   hit      what to tell the agent, until limit-hook.sh takes it
limit_dir=

# Whether the next run is watched for hits where runs have limits.
limits_watched() { ((${#scope_base[@]} || ${#docker_args[@]})) || guardrails_contained; }

# Whether the run has no cgroup of its own, but shares the agents container's.
shares_container() { ! ((${#scope_base[@]} || ${#docker_args[@]})) && guardrails_contained; }

# The unit that holds all of a run, whose counters check_limits goes by: its slice (see run_scope), which also has what
# the run started with systemd-run, or without one its scope.
run_unit() { if [[ -n ${run_slice:-} ]]; then printf '%s\n' "$run_slice"; else scope_unit "$1"; fi; }

# Prints the directory of the cgroup that holds all of a run: run_cgroup <ticket> <run>. Fails when it has none now.
run_cgroup() {
  if shares_container; then printf '%s\n' "$GUARDRAILS_CGROUPS"; elif ((${#docker_args[@]})); then container_cgroup "$1"; else guardrails_cgroup "$(run_unit "$2")"; fi
}

# Prints the directory of the agents' slice's cgroup, unless the run isn't in it, as in a container of Docker's.
shared_cgroup() {
  if shares_container; then printf '%s\n' "$GUARDRAILS_CGROUPS"; elif ! ((${#docker_args[@]})) || [[ -n $docker_slice ]]; then guardrails_cgroup "$GUARDRAILS_SLICE"; else return 1; fi
}

# Sets limit_dir for the run about to start, given its scratch directory, with the counters as they are before it. A new
# scope's own start at zero; the agents container's have what was before.
watch_limits() {
  local slice counts='- 0 0 0'
  limit_dir=
  [[ -n $guardrails && -n ${1:-} ]] && limits_watched || return 0
  rm -rf "$1/.limits"
  mkdir -p "$1/.limits" || return 0
  limit_dir=$1/.limits
  # limit-hook.sh runs in the container.
  ((${#docker_args[@]})) && docker_options --mount "type=bind,source=$limit_dir,destination=$limit_dir" \
    --mount "type=bind,source=$LIMIT_HOOK,destination=$LIMIT_HOOK,readonly"
  slice=$(shared_cgroup)
  ! shares_container || counts="$slice $(cgroup_count "$slice/memory.events" oom_kill) \
$(cgroup_count "$slice/memory.events" oom) $(cgroup_count "$slice/pids.events" max)"
  printf '%s\n' "$counts 0 $(slice_counts "$slice") 0 -" >"$limit_dir/seen"
}

# Prints one of the counts in a cgroup's events file, 0 without it: cgroup_count <file> <name>.
cgroup_count() {
  local name value
  {
    while read -r name value; do
      [[ $name != "$2" ]] || { printf '%s\n' "$value"; return 0; }
    done
  } 2>/dev/null <"$1"
  echo 0
}

# Prints what a cgroup's file with a single value holds, if it is a number.
cgroup_value() {
  local value=
  { read -r value; } 2>/dev/null <"$1"
  [[ $value =~ ^[0-9]+$ ]] && printf '%s\n' "$value"
}

# Prints the counters of the slice (its cgroup's directory): the processes killed anywhere in it, how often it ran out of
# its own memory, and how often a process was refused for its own limit (kernels before 6.11 count that in the run's).
slice_counts() {
  printf '%s %s %s\n' "$(cgroup_count "$1/memory.events" oom_kill)" "$(cgroup_count "$1/memory.events.local" oom)" \
    "$(cgroup_count "$1/pids.events.local" max)"
}

# Prints the board's value of a limit now, nothing when there is none: limit_now <memory, tasks or disk> <run or all>
# [<1 for that of a run in a container, else 0>], by default as the run that goes on.
limit_now() {
  [[ -n $guardrails ]] || return 0
  jq -r --arg limit "$1" --arg scope "$2" --argjson contained "${3:-$((${#docker_args[@]} > 0))}" "$CONTAINER_JQ"'
    {memory: "memoryMaxBytes", tasks: "tasksMax", disk: "minFreeDiskBytes"}[$limit] as $name
    | (if $scope != "run" then . elif $contained == 1 then container else .perRun // {} end)[$name] // empty' <<<"$guardrails"
}

# Prints a limit's value for people: limit_amount <memory, tasks or disk> <value>.
limit_amount() { if [[ $1 == tasks ]]; then printf '%s processes\n' "$2"; else guardrails_size "$2"; fi; }

# Prints which limit a hit (JSON) was at, with its value then.
limit_label() {
  local limit scope value whose='all agent runs share'
  read -r limit scope value < <(jq -r '"\(.limit) \(.scope) \(.value)"' <<<"$1")
  [[ $scope != run ]] || whose='for a single run'
  case $limit in
    memory) printf 'the memory limit %s (%s)' "$whose" "$(limit_amount "$limit" "$value")" ;;
    tasks) printf 'the process limit %s (%s)' "$whose" "$(limit_amount "$limit" "$value")" ;;
    disk) printf "the minimum of free space on the agents' disk (%s)" "$(limit_amount "$limit" "$value")" ;;
  esac
}

# Prints the name of the process the kernel last killed in the unit (or container) with the given name, if this user may
# read the kernel's log.
killed_process() {
  [[ -n $1 && $1 != - ]] || return 0
  timeout 2 journalctl -k -q -o cat --no-pager --since "-30s" 2>/dev/null |
    sed -n "s/.*oom-kill:.*task_memcg=[^,]*$1[^,]*,task=\(.*\),pid=[0-9]*,uid=.*/\1/p" | tail -n 1
}

# Adds a hit to those the board is to record: add_limit_hit <run> <limit> <scope> <the cgroup it is the limit of>.
add_limit_hit() {
  local value= process= unit
  unit=$(run_unit "$1")
  ((${#docker_args[@]})) && unit=${cgroup##*/}
  case $2 in
    memory) value=$(cgroup_value "$4/memory.max") process=$(killed_process "$unit") ;;
    tasks) value=$(cgroup_value "$4/pids.max") ;;
  esac
  # What the kernel holds the run to, else (the scope is gone, or something outside the agents' slice ran out) the board's.
  [[ -n $value ]] || value=$(limit_now "$2" "$3")
  [[ -n $value ]] || value=$(limit_now "$2" all)
  jq -nc --arg limit "$2" --arg scope "$3" --argjson value "${value:-0}" --arg process "$process" \
    --argjson contained "$((${#docker_args[@]} > 0))" '{limit: $limit, scope: $scope, value: $value}
      + if $process == "" then {} else {process: $process} end + if $contained == 1 then {container: true} else {} end' \
    >>"$limit_dir/pending"
  jq -c --argjson at "$EPOCHSECONDS" '. + {at: $at}' < <(tail -n 1 "$limit_dir/pending") >"$limit_dir/last"
}

# Looks once for new limit hits of a run and records them: check_limits <ticket> <run> [<exit status>], with the status
# once the run failed. Sets limit_stop to the hit the board said to stop the run for (JSON), if it did.
#
# Several kills within a check are one hit, and so are those up to the next check: what one command does often falls
# on both sides of a check. The counters of a scope are gone with it as soon as nothing runs in it, as when claude itself
# is killed; then the slice's tell, which count its runs' kills too, or for a container outside the slice, Docker.
check_limits() {
  local id=$1 run=$2 code=${3:-} now=$EPOCHSECONDS slice scope dir same= gone= max shared=
  local cgroup kills ooms tasks peak slice_kills slice_ooms slice_tasks hit_at disk
  local kills_now ooms_now tasks_now peak_now slice_kills_now slice_ooms_now slice_tasks_now events
  limit_stop=
  ! shares_container || shared=1
  read -r cgroup kills ooms tasks peak slice_kills slice_ooms slice_tasks hit_at disk <"$limit_dir/seen" || return 0
  [[ $cgroup != - ]] || cgroup=$(run_cgroup "$id" "$run") || cgroup=-
  if ! ((${#docker_args[@]})); then
    scope=$cgroup${run_slice:+/$(scope_unit "$run")}
  elif [[ -d $cgroup/container ]]; then
    scope=$cgroup/container
  else
    scope=$cgroup
  fi
  slice_kills_now=$slice_kills slice_ooms_now=$slice_ooms slice_tasks_now=$slice_tasks
  slice=$(shared_cgroup) &&
    read -r slice_kills_now slice_ooms_now slice_tasks_now < <(slice_counts "$slice")
  # Read at once: the cgroup can go any moment, and a kill without its `oom` would pass for one at the shared limit.
  events=$(cat "$cgroup/memory.events" 2>/dev/null)
  if [[ -n $events || -r $cgroup/pids.events ]]; then
    kills_now=$(cgroup_count /dev/stdin oom_kill <<<"$events")
    # Also those of the cgroups in it: a limit of the run's was reached, not one of the agents' slice.
    ooms_now=$(cgroup_count /dev/stdin oom <<<"$events")
    tasks_now=$(cgroup_count "$cgroup/pids.events" max)
    # Kernels before 6.11 count a refused process only where it was asked for, such as in the scope in the run's slice.
    [[ $scope == "$cgroup" ]] || ((tasks_now += $(cgroup_count "$scope/pids.events" max)))
    peak_now=$(cgroup_value "$cgroup/pids.peak") || peak_now=0
  else
    gone=1 kills_now=$kills ooms_now=$ooms tasks_now=$tasks peak_now=$peak
  fi
  ((now - hit_at < 2 * LIMIT_CHECK_SECONDS)) && same=1

  if [[ -n $same ]]; then
    :
  elif ((kills_now > kills)); then
    # A cgroup whose limit was reached counts an `oom`.
    if [[ -z $shared ]] && ((ooms_now > ooms)); then add_limit_hit "$run" memory run "$cgroup"; else add_limit_hit "$run" memory all "$slice"; fi
    hit_at=$now
  elif [[ -n $gone && $code == 137 && -z $slice ]] && container_oomed "$id"; then
    add_limit_hit "$run" memory run "$cgroup"
    hit_at=$now
  elif [[ -n $gone && $code == 137 ]] && ((slice_kills_now > slice_kills)); then
    if ((slice_ooms_now == slice_ooms)) && [[ -n $(limit_now memory run) ]]; then
      add_limit_hit "$run" memory run "$cgroup"
    else
      add_limit_hit "$run" memory all "$slice"
    fi
    hit_at=$now
  elif ((tasks_now > tasks)); then
    # A scope always has a limit, systemd's default without one of the board's. One above the slice's is never reached.
    # The run's slice has none of its own without one of the board's; then it is the scope's.
    dir=$cgroup
    max=$(cgroup_value "$dir/pids.max") || { dir=$scope && max=$(cgroup_value "$dir/pids.max"); }
    if [[ -z $shared && -n $max ]] && ((max < $(cgroup_value "$slice/pids.max" || echo "$max + 1"))); then
      add_limit_hit "$run" tasks run "$dir"
    else
      add_limit_hit "$run" tasks all "$slice"
    fi
    hit_at=$now
  elif ((slice_tasks_now > slice_tasks)) && holds_most_tasks "$cgroup" "$slice" "$peak" "$peak_now"; then
    add_limit_hit "$run" tasks all "$slice"
    hit_at=$now
  elif [[ -z $code ]] && disk_hit; then
    add_limit_hit "$run" disk all ""
    hit_at=$now
  fi
  [[ ! -s $limit_dir/pending ]] || record_limit_hits "$id" "$run"
  # Last, as limit-hook.sh goes by it to know whether a kill was looked at.
  printf '%s\n' "$cgroup $kills_now $ooms_now $tasks_now $peak_now $slice_kills_now $slice_ooms_now $slice_tasks_now \
$hit_at $disk" >"$limit_dir/seen.new" && mv "$limit_dir/seen.new" "$limit_dir/seen"
}

# Whether the run is the one to blame for the process limit all runs share, which doesn't say whose process it refused:
# the run has more than half of that many, now or at a peak since the last check.
holds_most_tasks() {
  local max tasks
  max=$(cgroup_value "$2/pids.max") && tasks=$(cgroup_value "$1/pids.current") || return 1
  (($4 <= $3 || $4 < tasks)) || tasks=$4
  ((tasks * 2 > max))
}

# Whether the disk just went below its minimum, going by check_limits' disk (the free space at the last hit, or -). Once
# below, only another quarter of the minimum gone is a new hit, unless it was well above the minimum in between.
disk_hit() {
  local min free
  min=$(limit_now disk all)
  ((${min:-0} > 0)) && free=$(disk_free) && [[ -n $free ]] || return 1
  if [[ $disk == - ]]; then
    ((free < min)) || return 1
  elif ((free >= min + min / 10)); then
    disk=-
    return 1
  else
    ((free <= disk - min / 4)) || return 1
  fi
  disk=$free
}

# Sends the board the hits it hasn't recorded, and leaves the last one for the agent. A hit the board can't take now is
# sent again at the next check.
record_limit_hits() {
  local id=$1 run=$2 hits=() hit response status i
  mapfile -t hits <"$limit_dir/pending"
  for i in "${!hits[@]}"; do
    hit=${hits[i]}
    response=$(post "/tickets/$id/limit-hits" \
      "$(jq -c --arg agent "$worker" --arg run "$run" '{agent: $agent, run: $run} + del(.container)' <<<"$hit")" "$worker" POST 10)
    status=${response##*$'\n'}
    if [[ $status != 201 ]]; then
      log "ticket $id: can't record that its run hit $(limit_label "$hit"): ${response%$'\n'*} ($status)"
      # Refused, as when the ticket was deleted: it would be again.
      [[ $status != 4?? ]] || unset "hits[i]"
      continue
    fi
    unset "hits[i]"
    hit=$(jq -c --argjson answer "${response%$'\n'*}" --argjson at "$EPOCHSECONDS" \
      '. + ($answer | {hits, stop}) + {at: $at}' <<<"$hit")
    printf '%s\n' "$hit" >"$limit_dir/last"
    log "ticket $id: its run hit $(limit_label "$hit"), hit $(jq -r .hits <<<"$hit") of $LIMIT_HITS_BEFORE_STOP"
    if [[ $(jq -r .stop <<<"$hit") == true ]]; then
      limit_stop=$hit
    else
      tell_limit_hit "$hit" >"$limit_dir/hit.new" && mv "$limit_dir/hit.new" "$limit_dir/hit"
    fi
  done
  if ((${#hits[@]})); then printf '%s\n' "${hits[@]}" >"$limit_dir/pending"; else rm -f "$limit_dir/pending"; fi
}

# Prints what a hit (JSON) did, after the name of its limit.
limit_effect() {
  jq -r 'if .limit == "tasks" then ", so a new process was refused" elif .process then ", and the kernel killed `\(.process | gsub("`"; ""))`"
    elif .limit == "memory" then ", and the kernel killed a process" else "" end' <<<"$1"
}

# Prints what to do about a hit (JSON), for the agent.
limit_advice() {
  if [[ $(jq -r .limit <<<"$1") == disk ]]; then
    printf '%s' "Delete what you no longer need (such as old builds and clones in \$TMPDIR) before you write more, or say \
on the ticket what it needs."
  else
    printf '%s' "Don't run the same thing again as it was: use less (smaller batches, fewer workers), or say on the \
ticket what it needs."
  fi
}

# Prints what the agent is told about a hit (JSON) while the run goes on.
tell_limit_hit() {
  printf '%s\n' "This run just hit a hardware limit: $(limit_label "$1")$(limit_effect "$1"). This is hit \
$(jq -r .hits <<<"$1") of $LIMIT_HITS_BEFORE_STOP: the run is stopped at the second. $(limit_advice "$1")"
}

# Prints what a run's prompt says about the limit that ended the ticket's last one (the given state's `limitHit`), and
# its value now; nothing when none did.
limit_hit_note() {
  local hit limit scope value now
  hit=$(jq -c '.limitHit // empty' <<<"$1")
  [[ -n $hit ]] || return 0
  read -r limit scope value < <(jq -r '"\(.limit) \(.scope) \(.value)"' <<<"$hit")
  printf '\n\n%s' "The last run on this ticket hit a hardware limit: $(limit_label "$hit")$(limit_effect "$hit"). "
  if [[ $(jq -r .stop <<<"$hit") == true ]]; then
    printf '%s' "It was hit number $(jq -r .hits <<<"$hit"), so the run was stopped until a person commented. "
  else
    printf '%s' "That run failed. At the second hit since a person last commented, the run is stopped. "
  fi
  now=$(limit_now "$limit" "$scope" "$(jq 'if .container then 1 else 0 end' <<<"$hit")")
  if [[ -n $now ]]; then
    printf '%s' "That limit is $([[ $now == "$value" ]] && printf still || printf now) $(limit_amount "$limit" "$now"). "
  elif [[ -n $guardrails && $scope == run ]]; then
    printf '%s' "The board sets no such limit for a single run now; all agent runs share $(limit_amount "$limit" \
      "$(limit_now "$limit" all)"). "
  fi
  limit_advice "$hit"
}
