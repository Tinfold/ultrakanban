#!/usr/bin/env bash
# Checks the runs of a question (a ticket tagged question, without a pull request), with a stub claude: the prompt and
# arguments of its first run and of a follow-up, that what it leaves in the checkout is dropped and reported, and that
# other tickets get what they got before, but for bug reports, which are reproduced before the plan: bash scripts/agent-loop/question-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
# Before board.sh, which uses it as it loads.
STATE_DIR=$tmp/state
# shellcheck source=triage.sh
source "$here/triage.sh"
# shellcheck source=board.sh
source "$here/board.sh"
# shellcheck source=checkout.sh
source "$here/checkout.sh"
# shellcheck source=run.sh
source "$here/run.sh"
# shellcheck source=tickets.sh
source "$here/tickets.sh"

unset GIT_DIR GIT_WORK_TREE GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL EMAIL
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=$tmp/gitconfig
printf '[init]\n\tdefaultBranch = main\n[user]\n\tname = Someone\n\temail = someone@example.com\n' >"$GIT_CONFIG_GLOBAL"
{
  git init --quiet "$tmp/origin" && git -C "$tmp/origin" commit --quiet --allow-empty -m first &&
    git clone --quiet "$tmp/origin" "$tmp/clone"
} || exit 1
# The loop's checkouts discard local changes, so never anywhere but in the clone made here.
cd "$tmp/clone" || exit 1

STATE_DIR=$tmp/state PAUSE_FILE=$tmp/state/paused-until
mkdir -p "$STATE_DIR/github"
AGENT=claude LOOP_ACTOR=claude-loop MODEL=opus EFFORT=high WORKER=claude/opus/high BOARD=b KANBAN=http://kanban
TODO_COLUMN=Todo BACKLOG_COLUMN=Backlog IN_PROGRESS_COLUMN='In progress' CANCELLED_COLUMN=Cancelled
CONFLICTS_ONLY=0 CLAIM_LIMIT=1 MAX_BUILD_GB=0 AGENT_LOOP_CLEAN=1 claim_held='' reserve_held='' stopping=''
declare -A model_held=()
IDLE_SECONDS=1 TICKET_TIMEOUT=60 TICKET_CHECK_SECONDS=30 RUN_STEP_SECONDS=0 INHIBIT_SLEEP=0 RUN_SCOPE=0
RETRY_SECONDS=600 MAX_ATTEMPTS=3 MAX_CI_RUNS=2 MAX_CONFLICT_RUNS=2 MARKER='<!-- ultrakanban:claude -->'
USAGE_LIMIT_PATTERN='usage limit' API_CREDIT_PATTERN='credit balance' api_key_budget='' gh_login='' followup=''
running='' watcher='' scope_base=() claude_args=(--disallowedTools CronCreate)
head=$(git rev-parse HEAD)

# The stub claude, only on this test's PATH: keeps its arguments and prompt, does what $tmp/act says and finishes.
mkdir "$tmp/bin"
cat >"$tmp/bin/claude" <<STUB
#!/usr/bin/env bash
printf '%s\n' "\$*" >"$tmp/args"
cat >"$tmp/prompt"
[[ ! -f "$tmp/act" ]] || . "$tmp/act" >/dev/null 2>&1
echo '{"type": "result", "subtype": "success", "result": "ok"}'
STUB
chmod +x "$tmp/bin/claude"
PATH=$tmp/bin:$PATH

# The board, with the ticket $the_ticket (x), which has the activity $said; on_disk is its localRepoPath.
the_ticket='' said='[]' on_disk=null
get() {
  case $1 in
    /boards/b\?*)
      jq -nc --argjson ticket "$the_ticket" --argjson local "$on_disk" '{board: {doneColumnId: "d",
        reviewColumnId: "r", approvalSize: "S", localRepoPath: $local},
        columns: [{id: "t", name: "Todo", position: 0}, {id: "p", name: "In progress", position: 1},
          {id: "r", name: "In review", position: 2}, {id: "d", name: "Done", position: 3}],
        tags: [{id: "q", name: "Question"}, {id: "o", name: "other"},
          {id: "bug", name: "bug"}], tickets: [$ticket]}'
      ;;
    /tickets/x) printf '%s\n' "$the_ticket" ;;
    /tickets/x/activity*) printf '%s\n' "$said" ;;
    *) echo '[]' ;;
  esac
}
post() { printf '%s\n200\n' "$the_ticket"; }
log() { :; }
use_api_key() { return 1; }
reserve_hold() { return 1; }
watch_run() { :; }
end_run() { :; }
record_run() { :; }
note() { printf '%s\n' "$2" >>"$tmp/notes"; }

# a_ticket <tag id> <column> [assignee]
a_ticket() {
  the_ticket=$(jq -nc --arg tag "$1" --arg column "$2" --arg assignee "${3:-}" '{id: "x", number: 1, title: "A",
    version: 1, columnId: $column, tagIds: [$tag], pullRequest: null,
    assignee: (if $assignee == "" then null else $assignee end)}')
  board_json=''
}
# run <claim_next or handle_feedback> [what the stub claude does]
run() {
  rm -f "$tmp/args" "$tmp/prompt" "$tmp/act" "$tmp/notes"
  [[ -z ${2:-} ]] || printf '%s\n' "$2" >"$tmp/act"
  # A failed claim would hold back the next one.
  if [[ $1 == claim_next ]]; then rm -f "$(state_file x)"; fi
  "$1" >/dev/null 2>&1
  prompt=$(cat "$tmp/prompt" 2>/dev/null) args=$(cat "$tmp/args" 2>/dev/null) notes=$(cat "$tmp/notes" 2>/dev/null)
}
fail=0
check() {
  if [[ $2 == "$3" ]]; then echo "ok   $1"; else echo "FAIL $1: want '$3', got '$2'"; fail=1; fi
}
# has <text> <part>...: yes or no for each part.
has() {
  local text=$1 part out=()
  shift
  for part in "$@"; do if [[ $text == *"$part"* ]]; then out+=(yes); else out+=(no); fi; done
  echo "${out[*]}"
}
work() { git rev-parse --verify --quiet refs/ultrakanban/work/x >/dev/null && echo kept || echo dropped; }
state() { printf '%s %s %s' "$(git status --porcelain | wc -l)" "$(git rev-parse HEAD)" "$(git branch --format='%(refname:short)' --list 'q-*' | xargs)"; }
no_edits='--disallowedTools Edit,Write,NotebookEdit'

# The origin to make links from; git itself goes on using the clone's.
origin_url=git@github.com:o/r.git
git() { if [[ $* == 'remote get-url origin' ]]; then echo "$origin_url"; else command git "$@"; fi; }

for origin_url in git@github.com:o/r.git https://github.com/o/r https://me@github.com/o/r.git ssh://git@github.com/o/r.git; do
  a_ticket q t
  check "the link base for $origin_url" "$(has "$(question_rules)" "https://github.com/o/r/blob/$head/server/db.ts#L120")" yes
done
origin_url=git@github.com:o/r.git

a_ticket q t
run claim_next
check "a question's first run is read-only, with the link base" \
  "$(has "$prompt" 'answer the question' 'read only' "link base (the commit checked out now): https://github.com/o/r/blob/$head/" '/tickets/x/review')" "yes yes yes yes"
check "and has no plan step or branch to make" \
  "$(has "$prompt" 'post your plan' 'create your branch' "Don't post a plan")" "no no yes"
check "it has no edit tools, on top of those no run has" "$(has "$args" "$no_edits" '--disallowedTools CronCreate')" "yes yes"
check "one that leaves nothing isn't reported" "$notes" ""
session=$(jq -r .session.id "$(state_file x)")

a_ticket q r claude/opus/high
said='[{"id": 5, "type": "comment", "actor": "Ann", "data": {"body": "And where is it tested?"}}]'
run handle_feedback
check "a follow-up resumes the session" "$(has "$args" "--resume $session" "$no_edits")" "yes yes"
check "to answer in a ticket comment, read-only" \
  "$(has "$prompt" 'And where is it tested?' 'one ticket' '/tickets/x/comments' 'read only' "blob/$head/")" "yes yes yes yes yes"
check "with nothing about pushing" "$(has "$prompt" 'Commit and push' 'force-with-lease')" "no no"

on_disk='"/srv/repo"' said='[]'
a_ticket q t
run claim_next
check "a local repository's question cites path:line" \
  "$(has "$prompt" 'path:line' 'github.com' 'Push your branch' 'local one, not on GitHub')" "yes no no yes"
on_disk=null

# What a run leaves behind.
run claim_next 'echo x >left-over'
check "changes are dropped" "$(state) $(work)" "0 $head  dropped"
check "and reported" "$(has "$notes" 'read-only' 'dropped: changed files' 'commit,' 'branch `')" "yes yes no no"
run claim_next 'git commit --allow-empty -m one; git commit --allow-empty -m two'
check "commits are dropped" "$(state) $(work)" "0 $head  dropped"
check "and reported" "$(has "$notes" '2 new commits' 'dropped: changed files')" "yes no"
run claim_next 'git checkout -b q-one; echo x >f; git add f; git commit -m one; git checkout --detach origin/main; git branch q-two'
check "branches are dropped" "$(state) $(work)" "0 $head  dropped"
check "and reported" "$(has "$notes" '1 new commit,' '`q-one`' '`q-two`')" "yes yes yes"
run claim_next 'echo x >left-over; exit 1'
check "so is what a failed run leaves" "$(state) $(work) $(has "$notes" 'dropped: changed files')" "0 $head  dropped yes"

git branch q-old
git worktree add --quiet --detach "$tmp/other"
run claim_next "git checkout -b q-mine; git -C '$tmp/other' branch q-other"
check "but not another worktree's branches, or older ones" "$(state)" "0 $head q-old q-other"
check "nor are they reported" "$(has "$notes" '`q-mine`' 'q-other' 'q-old')" "yes no no"
git worktree remove --force "$tmp/other"
git branch --quiet -D q-old q-other

# The loop was killed during the run: the next one's save_work finds what it left.
record_start x 1
echo x >left-over
rm -f "$tmp/notes"
save_work 2>/dev/null
check "and what a run the loop was killed in leaves" "$(state) $(work) $(has "$(cat "$tmp/notes")" 'dropped: changed files')" \
  "0 $head  dropped yes"

# Tickets that aren't questions.
a_ticket o t
run claim_next 'git checkout -b q-mine; echo x >left-over; exit 1'
check "another ticket's run is as before" \
  "$(has "$prompt" 'post your plan with its size estimate' 'create your branch from it' 'read only' 'blob/')" "yes yes no no"
check "with its edit tools" "$(has "$args" 'NotebookEdit')" no
check "and its unfinished work is kept" "$(work) $(has "$notes" 'read-only')" "kept no"
rm -f "$(state_file x)"
a_ticket o r claude/opus/high
said='[{"id": 5, "type": "comment", "actor": "Ann", "data": {"body": "Rename it too"}}]'
run handle_feedback
check "so is its run for feedback" "$(has "$prompt" 'Commit and push to that branch' 'read only' 'unfinished work')" "yes no yes"
check "which has its edit tools" "$(has "$args" 'NotebookEdit')" no
rm -f "$(state_file x)"

# Bug reports: only the description's opening line makes a ticket one. description <text> sets the ticket's.
description() { the_ticket=$(jq -c --arg text "$1" '.description = $text' <<<"$the_ticket"); }
plan_first='Before you start the work, post your plan with its size estimate (POST http://kanban/api/tickets/x/plan, see the skill). If the ticket then waits for approval'
said='[]'
a_ticket o t
description $'**Bug report:** the menu stays open\n\nSteps'
run claim_next
check "a bug report is reproduced before its plan" \
  "$(has "$prompt" 'reproduce the bug first' 'Once you have reproduced it' '/tickets/x/plan' 'If the ticket then waits for approval' "$plan_first")" \
  "yes yes yes yes no"
check "and stays in progress when it can't be" "$(has "$prompt" "don't submit it for review" 'leave the ticket in progress')" "yes yes"
for text in 'The menu stays open' 'See the **Bug report:** below'; do
  a_ticket bug t
  description "$text"
  run claim_next
  check "a ticket tagged bug that says '$text' is planned first" "$(has "$prompt" "$plan_first" 'reproduce')" "yes no"
done
a_ticket o p claude/opus/high
description '**Bug report:** the menu stays open'
said='[{"id": 5, "type": "comment", "actor": "claude/opus/high", "data": {"body": "Which browser?"}}]'
echo '{"activity": 5}' >"$(state_file x)"
run handle_feedback
check "one waiting for an answer isn't run" "$prompt" ""
said=$(jq -c '. + [{"id": 6, "type": "comment", "actor": "Ann", "data": {"body": "ok"}}]' <<<"$said")
run handle_feedback
check "until a person replies" "$(has "$prompt" 'Ticket comment from Ann')" yes

a_ticket q r claude/opus/high
the_ticket=$(jq -c '.pullRequest = {url: "https://github.com/o/r/pull/2", number: 2}' <<<"$the_ticket")
check "a question with a pull request is worked like any other" \
  "$(jq --argjson tags '[{"id": "q", "name": "Question"}]' "$QUESTION"'question($tags)' <<<"$the_ticket")" false
exit $fail
