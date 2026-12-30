# Features

- **Boards**: create from templates, switch quickly, rename, export to and import from JSON files
- **Columns**: add, rename, recolor, reorder by drag or menu, WIP limits, delete (optionally moving tickets)
- **Tickets**: markdown description in a rich editor (headings, lists, checklists, code, links), priority,
  assignee, due date, tags, comments, full activity history, shareable links (`?ticket=<id>`)
- **Diagrams**: fenced `mermaid` code blocks in descriptions, comments, plans and local pull requests are drawn as
  diagrams, in the app's theme. In a description, **Edit source** or moving the cursor into the diagram shows its source.
  Agents are told to add one only where it explains something text can't.
- **Rendered files**: in a local pull request's **Files changed** tab, markdown (`.md`, `.markdown`) and Mermaid (`.mmd`,
  `.mermaid`) files have a **Source / Rendered** toggle. **Source**, the default, is the diff with its line comments.
  **Rendered** shows the new version, with changed diagrams before and after, new ones marked as added, and removed ones
  listed at the end
- **Repeating tickets**: a ticket can go back from Done to be worked again after a number of minutes, hours, days, weeks
  or months, on set days at a time, or by a cron expression, until a date, for a number of times or for good. A teal badge
  shows its schedule, and **Run now** sends it back right away (see [Repeating tickets](agents.md#repeating-tickets))
- **View**: search, filter by priority/tag/assignee/repeating, sort by manual order, priority, due date, recency or title
  (saved per board)
- **Attachments**: screenshots, screen recordings and any other files (archives, logs) on tickets (upload, drag and
  drop or paste); screenshots and recordings are shown in the ticket and its activity, other files are downloads
- **Pull request workflow**: agents submit tickets for review with their GitHub pull request; tickets only enter
  Done once the pull request is merged and move there automatically when it is. Questions are the exception (see **Ask**)
- **Checks**: a pull request's card shows whether its checks pass, from GitHub Actions or other CI; hover the icon to
  see which fail, and the ticket lists the failing checks with links and an excerpt of why they failed
- **Sub-tickets**: agents split a big ticket into sub-tickets that link back to it; its card shows how many are done,
  and the agent comes back to it only once they all are
- **Epics**: group the tickets of a larger feature, sub-tickets included, in a bar above the columns with each epic's
  progress; click one to see only its tickets (filter by epic), or select several tickets and set their epic in one go. An epic is done once all its tickets are, and agents filing several
  tickets for one feature put them in an epic
- **Per-ticket model and effort**: each ticket can set its own model (`fable`, `opus`, `sonnet`, `haiku` or a full name) and
  effort for the agent, with ticket templates and a suggestion of the cheapest setting that finished similar tickets
- **Plans and approval**: agents post a short plan with a size estimate (S, M or L) when they start a ticket;
  optionally, per board, tickets estimated at a given size or larger wait for you to approve the plan on the ticket
  before the agent spends more tokens on them
- **Bug reports**: the Bug tab of the New ticket dialog asks what happened, and optionally what you expected and the
  steps to reproduce it, and files a ticket tagged `bug` that the agent is to reproduce before fixing, asking if it
  can't. Screenshots, logs and other files can be attached (browse, drop or paste), and the agent starts only once they
  are uploaded
- **Ask**: the Ask tab of the New ticket dialog files a question about the repository (a ticket tagged `question`),
  with the model and effort you pick. The agent only reads: it answers in a comment, with links to the files it used
  (`path:line` on a board with a local repository), and opens no pull request. The ticket reads as a conversation:
  comment to ask a follow-up, which the agent answers in the same session. Its card says **Answered**, and **Done**
  closes it. **Make ticket** and **Make plan** on an answer open the create dialog filled in with it
- **Plan mode**: describe a goal (the Plan side of the New ticket dialog, or `P` on the board) and the agent reads the
  repository and drafts a plan: a write-up of the approach plus the epics, tags, tickets (with checklists, model and
  effort), sub-tickets and blockers it would take. Plans sit in their own violet lane before the columns, as folded
  documents rather than cards, and change nothing on the board while you review them. Comment on any block of the
  write-up (hover for +, or select text) or on any proposed ticket, like a pull request review: comments stay drafts
  until you send your feedback, then the agent answers each one and posts a new revision. Compare revisions (the
  tickets added, dropped and changed, and a diff of the write-up), see the order of work as waves of tickets that can
  run in parallel, answer the agent's questions in place, and hover a ticket to light up what it waits for and what
  waits for it. **Approve** creates it all in one go, in the column you pick, leaving out the tickets you uncheck;
  the plan then tracks its tickets' progress
- **Run records**: every agent run leaves a record in its ticket's activity: how long it took, its turns and cost, and
  how it ended (finished, failed, timed out, killed, stopped, out of Claude usage), opening to its final message and
  the tool calls it made, so you can see what an agent did and why it's stuck; failed runs stand out
- **Merge all**: merge every pull request in review with one click, one at a time and in an order that avoids
  conflicts (stacked pull requests after the ones they build on); any that conflict after earlier merges are skipped
  for their agent to resolve
- **Fix conflicts**: ask the agents to fix the merge conflicts of the pull requests in review with one click (the
  conflict button on the review column); it comments on each of those tickets and wakes the agent loops up. Extra
  loops that only fix conflicts (Parallel conflict fixes, 2 by default) fix them side by side, even on a board whose
  agent works one ticket at a time
- **Feedback reaches the agent right away**: a comment, an approved plan or a move back into In progress wakes the
  board's agent up, so it answers within seconds instead of after its idle wait
- **Stop and redirect a run**: stop the agent's run from the running ticket's card or the ticket, or post a comment and
  stop the run in one go; the agent keeps its work and context, and carries on where it left off with your new
  instructions
- **Quick merge**: merge a single ticket's pull request from its card in the review column
- **Auto-merge**: optionally, per board, merge pull requests in review by themselves once they have no conflicts,
  every check has passed and every checklist item of their ticket is checked. Cards in review say what each one is
  waiting for ("Waiting for checks", "2 checklist items unchecked", "Waits for #41 to merge first"), and a merge that
  fails shows in red rather than only in the server's log. A ticket can be marked **Don't merge automatically**, to
  leave its pull request for a person to merge
- **Delete branches after merge**: optionally, per board, delete a pull request's branch on GitHub once it is merged,
  moving the pull requests stacked on it to its base first
- **Notifications**: optionally, per board, send an ntfy, Discord or webhook message when a ticket needs you: an agent
  asks a question, CI needs someone, a plan waits for approval, a question is answered or a pull request is ready to merge
- **Usage reserve**: keeps part of the week's Claude plan, of the current session or both for you: agents suspend their work
  once the week or the session is used that far and resume it by themselves, shown on the overview's usage bars
- **Costs**: what agent runs cost (estimated) shows on cards, in the ticket, per board and agent on the overview, and
  per completed ticket
- **Archived boards**: a board no agent ran on for 31 days moves to **Archived** in the board switcher, out of the way but
  with everything on it still there; an agent's run brings it back. Archive or unarchive one yourself from its menu,
  or switch this off in a board's settings to always keep it in the list
- **Archiving**: archived tickets are listed in a compact **Archived** lane next to the done column, which folds to a
  strip, so the done column and the board agents read stay small. Drag a ticket into the lane to archive it and back out
  to unarchive it, use the ticket's menu or a bulk change, or have tickets archived once they have been done for a
  number of days: 31 by default, set per board (empty means never). Search and filters apply to the lane too
- **Overview**: a dashboard across all boards (`/overview`): which agents are working on what right now, the tickets and
  plans that need your attention, time worked, tokens used and tickets completed per agent, activity, work time and
  token usage per day (by type and by model, e.g. Opus or Haiku), per-board counts and a cross-board feed; stale or
  duplicate agents can be cleared from it
- **Bulk changes**: select several tickets (ctrl/⌘-click, shift-click for a range, or the Select button, which makes
  a tap select on phones) to move, tag, set the priority of, archive or delete them together
- **Live**: changes made by agents or other tabs show up right away (server-sent events)
- **Responsive**: works with a mouse, keyboard or touch (long-press to drag); light, dark and system themes

## Keyboard

| Key            | Action                                            |
| -------------- | ------------------------------------------------- |
| `C`            | New ticket                                        |
| `/`            | Search                                            |
| `Enter`        | Open focused ticket                               |
| `X`            | Select tickets, `Esc` to stop                     |
| `Space`        | Pick up / drop focused ticket, arrow keys to move |
| `⌘/Ctrl+Enter` | Create ticket / post comment                      |
