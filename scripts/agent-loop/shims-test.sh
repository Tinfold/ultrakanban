#!/usr/bin/env bash
# Checks the systemd-run and systemctl that agent runs get (shims.sh), with stubs for the real ones: which slice a unit
# goes in, what is refused, and that a run can't change the limits, the loops or other runs. run-limits-test.sh checks
# them with the real systemd: bash scripts/agent-loop/shims-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
STATE_DIR=$tmp/state
# shellcheck source=guardrails.sh
source "$here/guardrails.sh"
# shellcheck source=run.sh
source "$here/run.sh"

run=01234567-89ab-cdef-0123-456789abcdef
own=app-ultrakanban-run${run//-/}.slice
other=app-ultrakanban-run$(printf 'f%.0s' {1..32}).slice
heavy=app-ultrakanban-heavy.slice

# The stubs print their arguments, each in brackets. The real systemctl says that a person set up the heavy slice, but
# not made.slice, which only has what every slice does, and what is in the run's slice.
mkdir "$tmp/bin"
printf '#!/usr/bin/env bash\nprintf "[%%s]" "$@"\n' >"$tmp/bin/systemd-run"
cat >"$tmp/bin/systemctl" <<'STUB'
#!/usr/bin/env bash
group=/user.slice/user@1000.service/app.slice/app-ultrakanban.slice
case "$*" in
  *"show app-ultrakanban-heavy.slice -p FragmentPath"*)
    printf '\n/run/slice.d/10-all.conf /home/me/.config/systemd/user.control/app-ultrakanban-heavy.slice.d/50-MemoryMax.conf\n' ;;
  *"-p FragmentPath"*) printf '\n/run/slice.d/10-all.conf\n' ;;
  *"-p ControlGroup"*"-- mine.service" | *"-p ControlGroup"*"-- ultrakanban-run-nested.scope")
    echo "$group/$ULTRAKANBAN_RUN_SLICE/${*: -1}" ;;
  *"-p ControlGroup"*) echo "$group/${*: -1}" ;;
  *"list-units --all"*"-- ultra"*) echo "ultrakanban-agent@b.service loaded active running A loop" ;;
  *"list-units --all"*"-- mine"*) echo "mine.service loaded active running Mine" ;;
  *) printf '[%s]' "$@" ;;
esac
STUB
chmod +x "$tmp"/bin/*
PATH=$tmp/bin:$PATH
write_shims || exit 1
export ULTRAKANBAN_RUN=$run ULTRAKANBAN_RUN_SLICE=$own
export ULTRAKANBAN_MEMORY_MAX=1073741824 ULTRAKANBAN_CPUS=1.5 ULTRAKANBAN_TASKS_MAX=900
PATH=$shims:$PATH

fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}
# starts <what> <slice> <the other arguments> -- <arguments>: what the real systemd-run gets for these.
starts() {
  local what=$1 slice=$2 rest=$3 marker="[--setenv=ULTRAKANBAN_RUN=$run]"
  shift 4
  [[ $rest != *'[--scope]'* ]] || marker=
  check "$what" "$(systemd-run "$@" 2>&1)" "[--slice=$slice][--property=TimeoutStopSec=5]$marker$rest"
}
# passes and refuses <arguments>: whether the real command gets them as they are, or nothing.
passes() { check "passes  $*" "$("$@" 2>&1)" "$(shift; printf '[%s]' "$@")"; }
refuses() {
  local said code
  said=$("$@" 2>&1)
  code=$?
  check "refuses $*" "$code,$(grep -c "^$1: refused in an agent run: .*1024 MB of memory, 1.5 CPU core(s), 900 processes" <<<"$said")" 1,1
}

starts "a scope goes in the run's slice, with the limit it asks for" "$own" \
  '[--user][--scope][--property=MemoryMax=20G][--][sleep][60]' -- --user --scope -p MemoryMax=20G sleep 60
starts "a service too, with the run's marker" "$own" '[--user][--unit=x][--][sleep][60]' -- --user --unit x sleep 60
starts "short options together" "$own" '[--user][--quiet][--collect][--property=MemoryMax=1G][--][a]' -- --user -qGpMemoryMax=1G a
starts "another slice is replaced" "$own" '[--user][--scope][--][a]' -- --user --scope --slice=background.slice a
starts "as an argument of its own" "$own" '[--user][--scope][--][a]' -- --user --scope --slice background a
starts "as a property" "$own" '[--user][--scope][--][a]' -- --user --scope -p Slice=background.slice a
starts "or inherited" "$own" '[--user][--scope][--][a]' -- --user --scope --slice-inherit --slice=x a
starts "the agents' slice itself too, as the run's limits are in its own" "$own" '[--user][--scope][--][a]' -- \
  --user --scope --slice=app-ultrakanban.slice a
starts "and another run's" "$own" '[--user][--scope][--][a]' -- --user --scope --slice="$other" a
starts "and one nobody set up" "$own" '[--user][--scope][--][a]' -- --user --scope --slice=app-ultrakanban-made.slice a
starts "and one that only looks like it" "$own" '[--user][--scope][--][a]' -- --user --scope --slice=app-ultrakanbanana.slice a
starts "a slice a person set up inside it stays" "$heavy" '[--user][--scope][--][a]' -- --user --scope --slice="$heavy" a
starts "without its .slice too" "$heavy" '[--user][--scope][--][a]' -- --user --scope --slice="${heavy%.slice}" a
nested=${own%.slice}-run$(printf 'e%.0s' {1..32}).slice
starts "and one nested in the run's" "$nested" '[--user][--scope][--][a]' -- --user --scope --slice="$nested" a
starts "the command's own options are left alone" "$own" '[--user][--scope][--][a][--slice=x][--system][b c]' -- \
  --user --scope a --slice=x --system 'b c'
starts "after -- too" "$own" '[--user][--scope][--][a][-H]' -- --user --scope -- a -H

refuses systemd-run --scope sleep 1
refuses systemd-run --user --system sleep 1
refuses systemd-run --user -M me@.host sleep 1
refuses systemd-run --user --on-active=60 sleep 1
refuses systemd-run --user --timer-property=Persistent=yes sleep 1
refuses systemd-run --user --job-mode=isolate sleep 1
refuses systemd-run --user --sli=x sleep 1
refuses systemd-run --user --unit
(unset ULTRAKANBAN_RUN_SLICE; refuses systemd-run --user sleep 1 "(without a slice of its own)"; exit "$fail") || fail=1
check "--help is the real one's" "$(systemd-run --user --help)" "[--help]"

for unit in app-ultrakanban.slice app.slice "$heavy" "$own" "$other" ultrakanban.service ultrakanban-agent ultrakanban-agent@b \
  ultrakanban-run-other.scope "ultrakanban-run-$run.scope" 'ultra*'; do
  refuses systemctl --user stop "$unit"
done
for command in edit revert kill restart freeze mask; do refuses systemctl --user "$command" app-ultrakanban.slice; done
refuses systemctl --user set-property --runtime app-ultrakanban.slice MemoryMax=infinity
refuses systemctl set-property app-ultrakanban.slice MemoryMax=infinity --user
refuses systemctl --user kill -s KILL mine.service ultrakanban-agent@b.service
refuses systemctl --user start --job-mode isolate mine.target
refuses systemctl --user exit
refuses systemctl --user import-environment
passes systemctl --user
passes systemctl --user show app-ultrakanban.slice -p MemoryMax
passes systemctl --user status ultrakanban-agent@b.service
passes systemctl --user is-active ultrakanban-agent@b
passes systemctl --user -t slice list-units 'app-*'
passes systemctl --user daemon-reload
passes systemctl --user stop mine.service
passes systemctl --user stop 'mine*'
passes systemctl --user stop ultrakanban-run-nested.scope
passes systemctl --user stop "$nested"
passes systemctl --user restart someone-elses.service
passes systemctl status sshd
exit "$fail"
