#!/usr/bin/env bash
# Tests saving the agents' API key (change_api_key in agent-supervisor.sh) and reading it (has_api_key in board.sh), with
# a fake board and Anthropic: bash scripts/agent-loop/api-key-test.sh
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
fails=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok: $1"; else
    echo "FAIL: $1: got $2, wanted $3"
    fails=$((fails + 1))
  fi
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
AGENT_HOME=$work/home API_KEY_PATH=$work/home/api-key KANBAN=http://board AGENT_API_KEY=
agents_fields='{"runsIn":"machine"}'
eval "$(sed -n '/^api_key_fields() {$/,/^}$/p;/^change_api_key() {$/,/^}$/p' "$here/../agent-supervisor.sh")"

# The board asks for `asked`; Anthropic answers `status_answer`, given the key on stdin only.
curl() {
  if [[ $* == *api.anthropic.com* ]]; then
    printf '%s\n' "$*" >"$work/arguments"
    cat >"$work/config"
    printf '%s' "$status_answer"
  else
    echo '{"state":"requested"}'
  fi
}
send() {
  case $1 in
    */take) echo "$asked" ;;
    */status) printf '%s' "$2" >"$work/status" ;;
    /system/agents) printf '%s' "$2" >"$work/agents" ;;
  esac
}
ask() { asked=$1 status_answer=${2:-200}; change_api_key >"$work/log"; }

ask '{"action":"save","key":"sk-ant-one"}'
check "saves the key" "$(cat "$API_KEY_PATH")" sk-ant-one
check "for this user only" "$(stat -c %a "$API_KEY_PATH")" 600
check "reports it done" "$(jq -c . "$work/status")" '{"state":"done","message":null}'
check "checks in with where it is from" "$(jq -c . "$work/agents")" '{"runsIn":"machine","apiKey":true,"apiKeySource":"app"}'
check "gives Anthropic the key" "$(cat "$work/config")" 'header = "x-api-key: sk-ant-one"'
check "keeps it off command lines and out of the log" "$(cat "$work/arguments" "$work/log" | grep -c sk-ant)" 0

ask '{"action":"save","key":"sk-ant-bad"}' 401
check "keeps the old key when Anthropic turns the new one down" "$(cat "$API_KEY_PATH")" sk-ant-one
check "and says so" "$(jq -r .state "$work/status")" failed
ask '{"action":"save","key":"sk-ant-two"}' 000
check "saves a key it couldn't check" "$(cat "$API_KEY_PATH")" sk-ant-two
check "and says that it couldn't" "$(jq -r '.state + " " + .message' "$work/status" | grep -c "^done .*couldn't be asked")" 1
ask '{"action":"save","key":"sk-ant-three"}' 403
check "nor saves one it isn't allowed to use" "$(cat "$API_KEY_PATH")" sk-ant-two

eval "$(sed -n '/^own_api_key=/p;/^has_api_key() {$/,/^}$/p' "$here/board.sh")"
export AGENT_API_KEY
own_api_key=sk-ant-env AGENT_API_KEY_FILE=$API_KEY_PATH
has_api_key
check "a run uses the saved key first" "$AGENT_API_KEY" sk-ant-two
check "without passing it on to other commands" "$(env | grep -c sk-ant)" 0
ask '{"action":"remove","key":null}'
check "removes the key" "$([[ -e $API_KEY_PATH ]] && echo there || echo gone)" gone
has_api_key
check "then a run uses the environment's" "$AGENT_API_KEY" sk-ant-env
own_api_key=
check "or none" "$(has_api_key && echo some || echo none)" none
check "leaves no other files" "$(ls -A "$AGENT_HOME")" ""

exit $((fails > 0))
