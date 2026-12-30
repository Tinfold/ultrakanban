#!/usr/bin/env bash
# Checks how the updater container (deploy/updater.sh) holds the agents container to the board's hardware limits, with a
# stub docker and a stub board: bash scripts/agent-loop/updater-limits-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
tmp=$(mktemp -d) || exit 1
updater=
trap '[[ -z $updater ]] || kill "$updater" 2>/dev/null; rm -rf "$tmp"' EXIT
fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}

mkdir "$tmp/bin" "$tmp/repo"
export FAKE=$tmp
# The agents container is the id in $FAKE/id, with the limits in $FAKE/now, as docker inspect prints them.
cat >"$tmp/bin/docker" <<'STUB'
#!/usr/bin/env bash
case "$*" in
  info*) cat "$FAKE/system" ;;
  *config_files* | *json*) echo '{}' ;;
  inspect*compose.project*) echo project ;;
  ps*) [[ $* == *project=project*service=agents* ]] && cat "$FAKE/id" ;;
  inspect*HostConfig*) cat "$FAKE/now" ;;
  update*)
    echo "$*" >>"$FAKE/updates"
    [[ ! -e $FAKE/refuse ]] || { echo "refused" >&2; exit 1; }
    awk -v cpus="$7" '{ printf "%s %s %.0f %s %s\n", $3, $5, cpus * 1e9, $9, $11 }' <<<"$*" >"$FAKE/now"
    ;;
esac
STUB
cat >"$tmp/bin/curl" <<'STUB'
#!/usr/bin/env bash
case "$*" in *system/guardrails*) cat "$FAKE/board" ;; *) echo '{"state":"idle"}' ;; esac
STUB
printf '#!/usr/bin/env bash\nshift; exec "$@"\n' >"$tmp/bin/su-exec"
chmod +x "$tmp"/bin/*

GB=$((1024 ** 3))
# board <memory> <cores> [<kind>] [<supported>]
board() {
  jq -nc --argjson memory "$1" --argjson cores "$2" --arg kind "${3:-container}" --argjson supported "${4:-true}" \
    '{supported: $supported, host: {kind: $kind}, effective: {memoryMaxBytes: $memory, swapMaxBytes: 1073741824,
      cpuCores: $cores, tasksMax: 900}}' >"$tmp/board.new" && mv "$tmp/board.new" "$tmp/board"
}
updates() { cat "$tmp/updates" 2>/dev/null | wc -l | xargs; }
# start <operating system>: the updater, with a container that has just been made.
start() {
  [[ -z $updater ]] || { kill "$updater"; wait "$updater" 2>/dev/null; }
  rm -f "$tmp/updates"
  echo "$1" >"$tmp/system"
  echo one >"$tmp/id"
  echo "1 1 1 1 0" >"$tmp/now"
  PATH=$tmp/bin:$PATH REPO=$tmp/repo HOSTNAME=updater POLL_SECONDS=2 GUARDRAILS_SECONDS=1 \
    bash "$here/../../deploy/updater.sh" >"$tmp/log" 2>&1 &
  updater=$!
}

board $((8 * GB)) 3.5
start "Debian GNU/Linux 12"
sleep 3
check "the board's limits are set" "$(cat "$tmp/updates" 2>/dev/null)" \
  "update --memory 8589934592 --memory-swap 9663676416 --cpus 3.500000000 --pids-limit 900 --cpu-shares 205 one"
board $((6 * GB)) 0.25
sleep 3
check "changed ones too, once" "$(updates) $(cat "$tmp/now")" "2 6442450944 7516192768 250000000 900 205"
echo two >"$tmp/id"
echo "4294967296 4294967296 1000000000 4096 0" >"$tmp/now"
sleep 3
check "and those of a container made anew" "$(updates) $(cat "$tmp/now")" "3 6442450944 7516192768 250000000 900 205"
touch "$tmp/refuse"
board $((5 * GB)) 2
sleep 4
check "a change Docker refuses is tried and logged once" "$(updates) $(grep -c "couldn't change" "$tmp/log")" "4 1"
rm "$tmp/refuse"
board $((4 * GB)) 2 systemd
sleep 3
check "nothing changes when the agents run on the machine itself" "$(updates)" 4
board $((4 * GB)) 2 container false
sleep 3
check "or limits aren't supported" "$(updates)" 4
board $((4 * GB)) 2
start "Docker Desktop"
sleep 3
check "or on Docker Desktop, whatever the board says" "$(updates)" 0
exit "$fail"
