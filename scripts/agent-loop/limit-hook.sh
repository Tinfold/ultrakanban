#!/usr/bin/env bash
# A hook of claude's, run after each tool call of a run that is watched for hardware limits (see use_limit_hook in
# run.sh and check_limits in guardrails.sh): gives the agent the limit hit the run's watcher left in the given directory,
# if there is a new one, as context next to the tool's result. It says nothing otherwise.
#
# A killed command ends before the watcher's next look, so when the run's cgroup counts more than the watcher has seen,
# this waits for it. In a container that cgroup is somewhere else than for the watcher: at the second argument.
input=$(cat)
dir=${1:-}
[[ -d $dir ]] || exit 0

count() {
  local name value
  {
    while read -r name value; do [[ $name != "$2" ]] || { echo "$value"; return; }; done
  } 2>/dev/null <"$1"
  echo 0
}

for ((i = 0; i < 75; i++)); do
  [[ ! -e $dir/hit ]] || break
  read -r cgroup kills _ tasks _ 2>/dev/null <"$dir/seen" || break
  cgroup=${2:-$cgroup}
  (($(count "$cgroup/memory.events" oom_kill) > kills || $(count "$cgroup/pids.events" max) > tasks)) || break
  sleep 0.2
done
# Taken with a rename, so that only one of several tool calls that end together tells it.
mv "$dir/hit" "$dir/hit.$$" 2>/dev/null || exit 0
# An image may not have jq: claude also reads what a hook that ends with 2 has to say.
command -v jq >/dev/null || { cat "$dir/hit.$$" >&2; rm -f "$dir/hit.$$"; exit 2; }
jq -c --rawfile hit "$dir/hit.$$" \
  '{hookSpecificOutput: {hookEventName: (.hook_event_name // "PostToolUse"), additionalContext: $hit}}' <<<"$input"
rm -f "$dir/hit.$$"
