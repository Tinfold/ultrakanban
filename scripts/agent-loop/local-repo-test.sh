#!/usr/bin/env bash
# Checks that prepare_local_repo makes a board's local repository one the agent can clone and start from, and leaves
# alone what it shouldn't touch: bash scripts/agent-loop/local-repo-test.sh
set -u
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=checkout.sh
source "$here/checkout.sh"

tmp=$(mktemp -d) || exit 1
trap 'rm -rf "$tmp"' EXIT
# Git configured only by this test, with an identity (but for the test without one).
unset GIT_DIR GIT_WORK_TREE GIT_AUTHOR_NAME GIT_AUTHOR_EMAIL GIT_COMMITTER_NAME GIT_COMMITTER_EMAIL EMAIL
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=$tmp/gitconfig
printf '[init]\n\tdefaultBranch = main\n' >"$tmp/no-identity"
printf '[user]\n\tname = Someone\n\temail = someone@example.com\n' | cat "$tmp/no-identity" - >"$GIT_CONFIG_GLOBAL"

fail=0
# prep <path>: runs prepare_local_repo, keeping its status in $status and what it printed in $out.
prep() {
  out=$(prepare_local_repo "$1" 2>&1)
  status=$?
}
# expect <name> <status> <test...>: prep ended with that status, and the test holds.
expect() {
  local name=$1 want=$2
  shift 2
  if [[ $status == "$want" ]] && "$@"; then
    echo "ok   $name"
  else
    echo "FAIL $name (status $status: $out)"
    fail=1
  fi
}
commits() { git -C "$1" rev-list --count HEAD 2>/dev/null || echo 0; }
empty_first_commit() { [[ $(commits "$1") == 1 && -z $(git -C "$1" ls-tree HEAD) ]]; }
is() { [[ $1 == "$2" ]]; }
# What the agent does with it: a clone, and a worktree of the clone (which fails on a repository without commits).
clonable() { git clone --quiet "$1" "$tmp/clone" && git -C "$tmp/clone" worktree add --quiet --detach "$tmp/worktree"; }

prep "$tmp/missing"
expect "a missing path fails, with nothing made there" 1 test ! -e "$tmp/missing"

mkdir "$tmp/empty"
prep "$tmp/empty"
expect "an empty folder fails, untouched" 1 test ! -e "$tmp/empty/.git"

git init --quiet "$tmp/new"
prep "$tmp/new"
expect "a new repository gets an empty first commit" 0 empty_first_commit "$tmp/new"
expect "which the agent can clone and make worktrees of" 0 clonable "$tmp/new"
prep "$tmp/new"
expect "and is left as it is the next time" 0 is "$(commits "$tmp/new")/$out" 1/

mkdir "$tmp/files" && echo x >"$tmp/files/a"
prep "$tmp/files"
expect "a folder with files that isn't a repository fails, untouched" 1 test ! -e "$tmp/files/.git"

git init --quiet "$tmp/staged" && echo a >"$tmp/staged/a" && git -C "$tmp/staged" add a && echo b >"$tmp/staged/b"
prep "$tmp/staged"
expect "a repository without commits gets an empty first commit" 0 empty_first_commit "$tmp/staged"
expect "by the identity git is configured with" 0 is "$(git -C "$tmp/staged" log -1 --format=%an)" Someone
expect "keeping what was staged and the files" 0 is "$(git -C "$tmp/staged" status --porcelain)" $'A  a\n?? b'

git init --quiet "$tmp/used" && git -C "$tmp/used" commit --quiet --allow-empty -m first
head=$(git -C "$tmp/used" rev-parse HEAD)
prep "$tmp/used"
expect "a repository with commits is left as it is" 0 is "$(git -C "$tmp/used" rev-parse HEAD)/$out" "$head/"

git -C "$tmp/used" checkout --quiet --orphan new
prep "$tmp/used"
expect "a new branch checked out while others have commits fails, with no commit made" 1 \
  test -z "$(git -C "$tmp/used" for-each-ref refs/heads/new)"

git init --quiet --bare "$tmp/bare.git"
prep "$tmp/bare.git"
expect "a bare repository without commits gets an empty first commit" 0 empty_first_commit "$tmp/bare.git"

git init --quiet "$tmp/outer" && mkdir "$tmp/outer/inner" && echo x >"$tmp/outer/inner/a"
prep "$tmp/outer/inner"
expect "a folder in another repository fails, with no commit made there" 1 is "$(commits "$tmp/outer")" 0

GIT_CONFIG_GLOBAL=$tmp/no-identity
git init --quiet "$tmp/anonymous"
prep "$tmp/anonymous"
expect "without an identity, the first commit is by ultrakanban" 0 \
  is "$(git -C "$tmp/anonymous" log -1 --format='%an <%ae> %cn <%ce>')" \
  'ultrakanban <ultrakanban@localhost> ultrakanban <ultrakanban@localhost>'
exit $fail
