# Checkouts in a dedicated clone, and keeping the work of runs that didn't finish.
# Part of agent-loop.sh, which sources it; the settings it uses are described there.

# In a dedicated clone, a run that doesn't finish (it failed, timed out, ran out of Claude usage, or the loop or the
# machine stopped) leaves its work in the checkout, and the next checkout would discard it. So each run records its
# ticket and starting commit in the checkout's git directory (RUN_FILE), and a successful run removes that record.
# While the record is there, the checkout's work belongs to that ticket, and save_work keeps it before anything is
# discarded: its local commits and all its changes, untracked files included, as one commit on top of them, under
# refs/ultrakanban/work/<ticket> (shared by the clone and its worktrees). The commit message names the branch it was on.
#
# A run on a question (run_on_ticket's `question`) is read-only, so nothing it leaves is kept: its record says so, with
# what drop_question_work needs to tell what the run left, and stays until that has dropped it, also after a successful
# run.
run_file() { printf '%s/ultrakanban-run' "$(git rev-parse --git-dir)"; }

# Records that a run on the given ticket starts in this checkout; the second argument is 1 for a question. The record's
# first line is the ticket and the starting commit, and for a question also `question` and how many entries HEAD's
# reflog has; the lines after it are then the local branches there are (name and commit).
record_start() {
  local start
  start="$1 $(git rev-parse HEAD)"
  if ((${2:-0})); then
    start+=" question $(git reflog show HEAD 2>/dev/null | wc -l)
$(git for-each-ref --format='%(refname:lstrip=2) %(objectname)' refs/heads)"
  fi
  printf '%s\n' "$start" >"$(run_file)"
}

save_work() {
  local file id base question reflog branch tree commit
  file=$(run_file) || return 1
  [[ -f $file ]] || return 0
  read -r id base question reflog <"$file"
  if [[ -n $id && $question == question ]]; then
    drop_question_work "$id" "$base" "${reflog:-0}" "$(tail -n +2 "$file")"
  elif [[ -n $id ]]; then
    branch=$(git branch --show-current)
    git add -A >/dev/null 2>&1
    if tree=$(git write-tree) && [[ $tree != $(git rev-parse 'HEAD^{tree}') || $(git rev-parse HEAD) != "$base" ]]; then
      commit=$(git commit-tree "$tree" -p HEAD -m "Unfinished work on ticket $id

branch: ${branch:--}") && git update-ref "refs/ultrakanban/work/$id" "$commit" ||
        { log "error: can't keep the unfinished work on $id; it is discarded"; rm -f "$file"; return 0; }
      log "kept the unfinished work on $id (${branch:-detached HEAD}) as refs/ultrakanban/work/$id"
    fi
  fi
  rm -f "$file"
}

# Discards what a question's run left in the checkout, given the ticket and the rest of its record (record_start), and
# when it left changes, new commits or new branches, says so in the log and on the ticket. The clone's worktrees share
# their branches, so a new one may be another run's: only those this checkout was on since the run started (HEAD's
# reflog, which each worktree has its own of) count as this run's, or any new one when there is no other worktree.
# Logs to stderr, as the output of checkout, which this may run in, is read.
drop_question_work() {
  local id=$1 base=$2 seen=$3 entries branch old left=() branches=() commits known=()
  local -A before=() visited=()
  while read -r branch old; do
    if [[ -n $branch ]]; then before[$branch]=$old known+=("$old"); fi
  done <<<"$4"
  [[ -z $(git status --porcelain 2>/dev/null) ]] || left+=("changed files")
  entries=$(($(git reflog show HEAD 2>/dev/null | wc -l) - seen))
  entries=$( ((entries > 0)) && git reflog show -n "$entries" --format='%H %gs' HEAD)
  # Commits of its own, not ones it only looked at: those are on origin, tagged or on a branch from before the run.
  commits=$({ git rev-parse HEAD; cut -d ' ' -f 1 <<<"$entries"; } | sed '/^$/d' | sort -u |
    xargs git rev-list --count --ignore-missing "^$base" ${known[@]+"${known[@]/#/^}"} \
      --not --remotes --tags --not)
  ((${commits:-0} == 0)) || left+=("$commits new commit$( ((commits == 1)) || echo s)")
  while read -r branch; do
    if [[ -n $branch ]]; then visited[$branch]=1; fi
  done < <(git branch --show-current; sed -n 's/^[0-9a-f]* checkout: moving from .* to //p' <<<"$entries")
  if (($(git worktree list --porcelain | grep -c '^worktree ') == 1)); then
    while read -r branch; do
      if [[ -z ${before[$branch]:-} ]]; then visited[$branch]=1; fi
    done < <(git for-each-ref --format='%(refname:lstrip=2)' refs/heads)
  fi
  git rebase --abort >/dev/null 2>&1
  git merge --abort >/dev/null 2>&1
  git reset --quiet --hard && git clean -fdq && git checkout --quiet --detach "$base" ||
    log "error: can't clean the checkout after the run on question $id" >&2
  for branch in "${!visited[@]}"; do
    git show-ref --verify --quiet "refs/heads/$branch" || continue
    # One another worktree is on is that one's.
    [[ -z $(git for-each-ref --format='%(worktreepath)' "refs/heads/$branch") ]] || continue
    if [[ -n ${before[$branch]:-} ]]; then
      git update-ref "refs/heads/$branch" "${before[$branch]}"
    else
      git branch --quiet -D "$branch" >/dev/null && branches+=("\`$branch\`")
    fi
  done
  if ((${#branches[@]})); then
    left+=("new local branch$( ((${#branches[@]} == 1)) || echo es) ${branches[*]}")
  fi
  ((${#left[@]})) || return 0
  left=$(printf '%s, ' "${left[@]}")
  log "ticket $id: its run was read-only (a question) but left ${left%, }; dropped" >&2
  note "$id" "The agent's run changed files or made commits or branches although it was read-only, as this ticket is a \
question. What it left in its checkout was dropped: ${left%, }. Anything it pushed is still on origin."
}

# Puts back a ticket's unfinished work saved by save_work: its branch (or a detached HEAD) with its local commits, and
# its changes uncommitted in the working tree. Prints where it is.
restore_work() {
  local ref=refs/ultrakanban/work/$1 branch
  git rev-parse --verify --quiet "$ref" >/dev/null || return 1
  branch=$(git log -1 --format=%B "$ref" | sed -n 's/^branch: //p')
  if [[ -n $branch && $branch != - ]]; then
    git checkout --quiet --ignore-other-worktrees -B "$branch" "$ref" || return 1
  else
    git checkout --quiet --detach "$ref" || return 1
    branch=
  fi
  git reset --quiet 'HEAD~1' || return 1
  git update-ref -d "$ref"
  printf '%s at %s\n' "${branch:+branch }${branch:-a detached HEAD}" "$(git rev-parse --short HEAD)"
}

# In a dedicated clone or worktree (AGENT_LOOP_CLEAN=1, set by agent-board.sh), puts the checkout on an up-to-date
# branch: the given one (a pull request's branch) if it exists on origin, otherwise the default branch, detached so
# that other worktrees can have it too. Local changes are discarded (after save_work keeps those of an unfinished run),
# so this never happens in a normal working copy. Fetches hold a lock in the repository, so loops in worktrees of one
# clone don't fetch at once. Prints the branch.
checkout() {
  local branch=$1 default lock
  if [[ ${AGENT_LOOP_CLEAN:-0} != 1 ]]; then
    git branch --show-current 2>/dev/null
    return 0
  fi
  save_work
  lock=$(git rev-parse --git-common-dir)/ultrakanban-fetch.lock || return 1
  flock "$lock" git fetch --prune --quiet origin || return 1
  default=$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null) ||
    { flock "$lock" git remote set-head origin --auto >/dev/null &&
      default=$(git symbolic-ref --short refs/remotes/origin/HEAD); } ||
    return 1
  default=${default#origin/}
  [[ -n $branch ]] && git rev-parse --verify --quiet "refs/remotes/origin/$branch" >/dev/null || branch=$default
  git rebase --abort >/dev/null 2>&1
  git merge --abort >/dev/null 2>&1
  git reset --quiet --hard && git clean -fdq || return 1
  clear_build_output
  if [[ $branch == "$default" ]]; then
    git checkout --quiet --detach "origin/$branch" || return 1
  else
    git checkout --quiet --ignore-other-worktrees -B "$branch" "origin/$branch" || return 1
  fi
  printf '%s\n' "$branch"
}

# Build output (ignored files such as target/ or node_modules/) is kept between runs so builds stay incremental, but it
# grows with every ticket: a Rust target/ reaches hundreds of GB. Once the checkout's ignored files take more than
# the board's agentMaxBuildGb, or MAX_BUILD_GB where it has none, they are all removed, except the ultrakanban skill
# agent-board.sh puts there. Cargo hardlinks its output, so du counts each file once.
clear_build_output() {
  local kb max
  max=$(board | jq -r '.board.agentMaxBuildGb // empty' 2>/dev/null)
  max=${max:-$MAX_BUILD_GB}
  [[ $max =~ ^[1-9][0-9]*$ ]] || return 0
  kb=$(git ls-files -z --others --ignored --exclude-standard --directory | xargs -0 -r du -sck | tail -1 | cut -f1)
  ((${kb:-0} > max * 1024 * 1024)) || return 0
  log "build output takes $((kb / 1024 / 1024)) GB, over the limit of $max GB: clearing it" >&2
  clear_ignored
}

# Removes the checkout's ignored files, except the ultrakanban skill agent-board.sh puts there.
clear_ignored() { git clean -fdXq -e '!/.claude/skills/ultrakanban/SKILL.md' -e '!/.claude/skills/ultrakanban/WORKER.md'; }

# In a dedicated clone or worktree, clears the checkout's build output when someone asked for it from the board's Disk
# usage dialog (the board's agentCleanupRequestedAt) since it last did. The loop calls this between runs, never during
# one. When it last did is kept in the checkout's own git directory, as each worktree has one.
clear_requested_build_output() {
  local requested marker
  [[ ${AGENT_LOOP_CLEAN:-0} == 1 ]] || return 0
  requested=$(board | jq -r '.board.agentCleanupRequestedAt // empty') || return 0
  marker=$(git rev-parse --absolute-git-dir)/ultrakanban-build-cleared || return 0
  [[ -n $requested && $(cat "$marker" 2>/dev/null) < $requested ]] || return 0
  log "clearing the build output, as asked from the board"
  clear_ignored && printf '%s\n' "$requested" >"$marker"
}

# Makes a board's local repository (its localRepoPath, ~/ expanded) one agent-board.sh can clone and the runs can start
# from, as git checks out nothing in a repository without commits: `prepare_local_repo <path>`. A repository without
# commits gets an empty first commit on the branch its HEAD names, made with plumbing so the repository's files and
# index (anything already staged) stay as they were; the board makes the same commit when its settings are saved (see
# prepareLocalRepository in server/local-git.ts). A repository that has commits is left as it is. Anything else fails,
# untouched: a missing path or a folder that isn't a repository (the board's settings offer to create one there), a
# folder inside some other repository, and a HEAD on a new branch while other branches have commits. Prints what it
# did, or why it failed.
prepare_local_repo() {
  local repo=$1 head tree commit identity=()
  if [[ ! -e $repo ]]; then
    echo "$repo (the board's local repository) isn't there. Create it from the board's settings (Create one), or" \
      "make it a git repository yourself"
    return 1
  elif ! git -C "$repo" rev-parse --git-dir >/dev/null 2>&1; then
    echo "$repo (the board's local repository) isn't a git repository. Make it one (git init) and commit what the" \
      "agent should start from, or create one from the board's settings if the folder is empty"
    return 1
  elif [[ -n $(git -C "$repo" rev-parse --show-prefix) ]]; then
    echo "$repo (the board's local repository) is a folder in the git repository" \
      "$(git -C "$repo" rev-parse --show-toplevel), not a repository of its own"
    return 1
  fi
  git -C "$repo" rev-parse --verify --quiet 'HEAD^{commit}' >/dev/null && return 0
  head=$(git -C "$repo" symbolic-ref --quiet --short HEAD) ||
    { echo "$repo (the board's local repository) has no commit checked out"; return 1; }
  if [[ -n $(git -C "$repo" for-each-ref --count=1 refs/heads) ]]; then
    echo "$repo (the board's local repository) is on $head, a branch with no commits yet; check out one that has some"
    return 1
  fi
  # Who it is by: the identity git is configured with, never a guessed one (as for the board's merges, see local-git.ts).
  git -C "$repo" -c user.useConfigOnly=true var GIT_COMMITTER_IDENT >/dev/null 2>&1 ||
    identity=(GIT_AUTHOR_NAME=ultrakanban GIT_AUTHOR_EMAIL=ultrakanban@localhost
      GIT_COMMITTER_NAME=ultrakanban GIT_COMMITTER_EMAIL=ultrakanban@localhost)
  # An empty old value: if a commit appeared meanwhile, it is kept and this fails.
  tree=$(git -C "$repo" mktree </dev/null) &&
    commit=$(env ${identity[@]+"${identity[@]}"} git -C "$repo" commit-tree "$tree" -m "Initial commit") &&
    git -C "$repo" update-ref -m "ultrakanban: initial commit" HEAD "$commit" "" ||
    { echo "can't make a first commit in $repo"; return 1; }
  echo "made an empty first commit on $head in $repo, the board's local repository, for the agent to start from"
}
