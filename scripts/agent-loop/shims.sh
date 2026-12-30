# shellcheck shell=bash
# systemd-run and systemctl for agent runs, so that what a run asks the user's systemd for stays under its hardware
# limits. The loop writes a command for each, which sources this file and calls `shim <name> <arguments>`, in a folder
# that is first in the PATH of a run (see write_shims in run.sh). Each ends in the real command, or in a refusal.
#
# They keep an agent from leaving its limits by accident or for convenience; they are no security boundary. What calls
# /usr/bin/systemd-run or the user bus directly gets past them. The loop's sweep (sweep_escaped in run.sh) finds that by
# the run's marker in its environment. A process that has dropped its environment too (env -i), a unit the agent writes a
# file for and starts, and containers it starts aren't caught: only running agents as another user or in a container of
# their own would close that.

shim() {
  local shim=$1 own=${ULTRAKANBAN_RUN_SLICE:-} agents=app-ultrakanban real=
  shift
  # The run's slice, and the agents' slice it is in. A loop inside a run (such as this repository's tests) nests its
  # runs' slices in the run's own: app-ultrakanban-run<id>-run<id>.slice.
  if [[ $own =~ ^(.+)-run[0-9a-f]{32}\.slice$ ]]; then
    agents=${BASH_REMATCH[1]}
    while [[ $agents =~ ^(.+)-run[0-9a-f]{32}$ ]]; do agents=${BASH_REMATCH[1]}; done
  else
    own=
  fi
  shim_find_real
  case $shim in
    systemd-run) shim_systemd_run "$@" ;;
    systemctl) shim_systemctl "$@" ;;
  esac
}

# Sets real to the command the shim stands in for: the next one in the PATH.
shim_find_real() {
  local dir dirs
  IFS=: read -ra dirs <<<"$PATH:/usr/bin:/bin"
  for dir in "${dirs[@]}"; do
    [[ -n $dir && -x $dir/$shim && ! -d $dir/$shim && ! $dir/$shim -ef $0 ]] || continue
    real=$dir/$shim
    return
  done
  echo "$shim: command not found" >&2
  exit 127
}

# Ends the shim with why, and the run's limits, from what the loop exports to it (export_limits in guardrails.sh).
shim_refuse() {
  local memory=${ULTRAKANBAN_MEMORY_MAX:-} limits=
  [[ $memory =~ ^[0-9]+$ ]] && limits+=", $((memory / 1048576)) MB of memory"
  [[ -n ${ULTRAKANBAN_CPUS:-} ]] && limits+=", $ULTRAKANBAN_CPUS CPU core(s)"
  [[ -n ${ULTRAKANBAN_TASKS_MAX:-} ]] && limits+=", $ULTRAKANBAN_TASKS_MAX processes"
  limits=${limits#, }
  echo "$shim: refused in an agent run: $1. The run and everything it starts stay within its hardware limits:" \
    "${limits:-those of $agents.slice}." >&2
  exit 1
}

# systemd-run: starts the unit in the run's own slice, so that a limit the caller sets for it nests under the run's and
# those of all runs together. A slice that a person set up inside the agents' slice is left as asked for. Refuses what
# can't be held to the limits.
shim_systemd_run() {
  # The options that take a value and those that don't. Any other is refused, as it could hide where the command starts.
  local with_value=' unit property description slice expand-environment service-type uid gid nice working-directory '
  with_value+='root-directory setenv background json output job-mode '
  local without_value=' scope user slice-inherit no-block remain-after-exit wait send-sighup same-dir same-root-dir '
  without_value+='pty pty-late pipe quiet verbose collect shell ignore-failure no-pager no-ask-password '
  local -A long=([u]=unit [p]=property [E]=setenv [r]=remain-after-exit [d]=same-dir [R]=same-root-dir [t]=pty
    [T]=pty-late [P]=pipe [q]=quiet [v]=verbose [G]=collect [S]=shell [h]=help [H]=host [M]=machine [C]=capsule)
  local user= scope= slice= args=() name letter letters first files keep=

  while (($#)); do
    case $1 in
      --) shift; break ;;
      --*)
        name=${1#--} name=${name%%=*}
        shim_check_option "$name" "--$name"
        if [[ $with_value != *" $name "* ]]; then
          shim_add_option "$name"
        elif [[ $1 == *=* ]]; then
          shim_add_option "$name" "${1#*=}"
        else
          (($# > 1)) || shim_refuse "--$name needs a value"
          shim_add_option "$name" "$2"
          shift
        fi
        ;;
      -?*)
        letters=${1#-}
        while [[ -n $letters ]]; do
          letter=${letters:0:1} letters=${letters:1}
          name=${long[$letter]:-$letter}
          shim_check_option "$name" "-$letter"
          if [[ $with_value != *" $name "* ]]; then
            shim_add_option "$name"
          elif [[ -n $letters ]]; then
            shim_add_option "$name" "$letters"
            letters=
          else
            (($# > 1)) || shim_refuse "-$letter needs a value"
            shim_add_option "$name" "$2"
            shift
          fi
        done
        ;;
      *) break ;;
    esac
    shift
  done
  [[ -n $user ]] || shim_refuse "without --user it asks for a unit of the system, outside the agents' slice"
  [[ -n $own ]] || shim_refuse "the run has no slice of its own to start the unit in"

  # Left as asked for: a slice nested in the run's own, or one inside the agents' slice that a person set up, which has a
  # unit file or drop-ins of its own (those in slice.d are every slice's).
  [[ -z $slice || $slice == *.slice ]] || slice+=.slice
  if [[ $slice =~ ^[A-Za-z0-9_.:-]+$ && $slice == "$agents"-*.slice ]]; then
    if [[ $slice == "${own%.slice}"-*.slice ]]; then
      keep=1
    elif [[ ! $slice =~ -run[0-9a-f]{32}(-|\.slice$) ]]; then
      files=$(systemctl --user show "$slice" -p FragmentPath -p DropInPaths --value 2>/dev/null)
      [[ $files != *"/$slice"* ]] || keep=1
    fi
  fi
  [[ -n $keep ]] || slice=$own

  # Before the caller's, so that those win: the end of the run doesn't wait long for the unit to stop, and a service,
  # which doesn't get the caller's environment, has the run's marker.
  first=(--slice="$slice" --property=TimeoutStopSec=5)
  [[ -n $scope || -z ${ULTRAKANBAN_RUN:-} ]] || first+=(--setenv="ULTRAKANBAN_RUN=$ULTRAKANBAN_RUN")
  exec "$real" "${first[@]}" ${args[@]+"${args[@]}"} -- "$@"
}

# shim_check_option <name> <as given>: refuses the options that can't be held to the limits, or aren't known.
shim_check_option() {
  case $1 in
    help | version) exec "$real" "--$1" ;;
    system) shim_refuse "a unit of the system is outside the agents' slice; use --user" ;;
    host | machine | capsule) shim_refuse "$2 starts the unit with another service manager, outside the agents' slice" ;;
    on-* | timer-property | path-property | socket-property)
      shim_refuse "$2 starts the unit later, when the run and its limits may be gone; start it now, without that"
      ;;
  esac
  [[ $with_value == *" $1 "* || $without_value == *" $1 "* ]] ||
    shim_refuse "can't tell what the option $2 does (options have to be written in full)"
}

# shim_add_option <name> [value]: adds the option to args, or sets slice if it names one.
shim_add_option() {
  case $1 in
    user) user=1 ;;
    scope) scope=1 ;;
    slice) slice=$2; return ;;
    slice-inherit) return ;;
    property)
      if [[ $2 =~ ^[[:space:]]*Slice[[:space:]]*=[[:space:]]*(.*)$ ]]; then slice=${BASH_REMATCH[1]}; return; fi
      ;;
    job-mode) [[ $2 != isolate ]] || shim_refuse "--job-mode=isolate stops everything else" ;;
  esac
  args+=("--$1${2+=$2}")
}

# systemctl: with --user it reads anything, but doesn't change or stop the agents' slice, the slices in it, the board,
# the loops or the runs, nor what they all depend on. A run may still change what it started itself.
shim_systemctl() {
  # Options whose value can be an argument of its own, which isn't the command or a unit then.
  local with_value=' -t --type --state -p --property -P --job-mode -n --lines -o --output -H --host -M --machine -C '
  with_value+='--capsule --kill-whom --kill-who --kill-value -s --signal --what --root --image --image-policy '
  with_value+='--timestamp --preset-mode --message --check-inhibitors --drop-in --when --legend --reboot-argument '
  with_value+='--boot-loader-menu --boot-loader-entry '
  local arg user= command= units=() options=1 skip= job_mode= unit match
  for arg; do
    if [[ -n $skip ]]; then
      [[ $skip != --job-mode ]] || job_mode=$arg
      skip=
    elif [[ -n $options && $arg == -* ]]; then
      case $arg in
        --) options= ;;
        --us | --use | --user) user=1 ;;
        --job-mode=*) job_mode=${arg#*=} ;;
        -h | --help | --version) exec "$real" "$@" ;;
        *) [[ $with_value != *" $arg "* ]] || skip=$arg ;;
      esac
    elif [[ -z $command ]]; then
      command=$arg
    else
      units+=("$arg")
    fi
  done
  [[ -n $user ]] || exec "$real" "$@"

  case $command in
    '' | list-* | is-* | status | show | cat | help | get-default | show-environment | whoami) exec "$real" "$@" ;;
    exit | halt | poweroff | reboot | kexec | soft-reboot | suspend | hibernate | hybrid-sleep | sleep | \
      suspend-then-hibernate | default | rescue | emergency | isolate | switch-root | set-default | cancel)
      shim_refuse "systemctl --user $command would stop the agents' loops"
      ;;
    # Everything started later would have the run's marker too, and be killed for it.
    set-environment | unset-environment | import-environment)
      shim_refuse "systemctl --user $command changes the environment of what others start later"
      ;;
  esac
  [[ $job_mode != isolate ]] || shim_refuse "--job-mode=isolate would stop the agents' loops"

  for unit in ${units[@]+"${units[@]}"}; do
    unit=${unit##*/}
    if [[ $unit == *[*?[]* ]]; then
      # A pattern is for the units that are loaded, of any type.
      while read -r match _; do
        shim_protect "$match"
      done < <("$real" --user list-units --all --plain --no-legend -- "$unit" 2>/dev/null)
    else
      [[ $unit =~ \.(service|scope|slice|target|socket|timer|path|mount|automount|swap|device)$ ]] || unit+=.service
      shim_protect "$unit"
    fi
  done
  exec "$real" "$@"
}

# Refuses the command for a unit that it would take out of the limits, or that isn't the run's to change.
shim_protect() {
  case $1 in
    -.slice | app.slice | "$agents".slice | "$agents"-*.slice | init.scope | basic.target | shutdown.target | \
      exit.target | ultrakanban.service | ultrakanban-agent.service | ultrakanban-agent@*.service | \
      ultrakanban-run-*.scope)
      shim_is_own "$1" ||
        shim_refuse "systemctl --user $command on $1 would change or stop the agents' limits, the board, a loop or a run"
      ;;
  esac
}

# Whether the run started the unit: a slice nested in its own, or something in its own that isn't the run itself.
shim_is_own() {
  local group
  [[ -n $own ]] || return 1
  [[ $1 != "${own%.slice}"-*.slice ]] || return 0
  [[ $1 != *.slice && $1 != "ultrakanban-run-${ULTRAKANBAN_RUN:-}.scope" ]] || return 1
  group=$("$real" --user show -p ControlGroup --value -- "$1" 2>/dev/null)
  [[ $group == */"$own"/* ]]
}
